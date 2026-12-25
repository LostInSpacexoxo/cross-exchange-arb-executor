import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { planArbExecution, executeArbPlan, scanArbOpportunities } from '../dist/index.js';
import { marketServer } from './helpers/market-server.mjs';

const options = { exchanges: ['binance', 'bitget'], symbol: 'BTC/USDT', notionalUsd: 100 };
async function setup(t) {
  const server = await marketServer();
  const dir = await mkdtemp(join(tmpdir(), 'arb-test-'));
  const journal = join(dir, 'orders.jsonl');
  const names = [
    'BINANCE_API_KEY',
    'BINANCE_API_SECRET',
    'BITGET_API_KEY',
    'BITGET_API_SECRET',
    'BITGET_API_PASSPHRASE',
  ];
  const old = names.map((k) => process.env[k]);
  names.forEach((k) => {
    process.env[k] = randomBytes(24).toString('hex');
  });
  t.after(async () => {
    names.forEach((k, i) => {
      if (old[i] === undefined) delete process.env[k];
      else process.env[k] = old[i];
    });
    await server.close();
    await rm(dir, { recursive: true, force: true });
  });
  const plan = await planArbExecution(options);
  return {
    state: server.state,
    plan,
    journal,
    run: () => executeArbPlan(plan, { live: true, journal }),
    records: async () =>
      (await readFile(journal, 'utf8'))
        .trim()
        .split('\n')
        .map((l) => JSON.parse(l)),
  };
}
test('dry-run is keyless, live SDKs retain broker prefix and channel, replay is idempotent', async (t) => {
  const { plan, state, journal, records, run } = await setup(t);
  const preview = await executeArbPlan(plan, { journal });
  assert.equal(preview.status, 'dry-run');
  assert.equal(state.writes.length, 0);
  assert.equal((await run()).status, 'complete');
  assert.match(state.writes[0].tag, /^x-C5MUFJUJ/);
  assert.equal(state.writes[0].tif, 'IOC');
  assert.equal(state.writes[1].tif, 'ioc');
  assert.equal(state.writes[1].channel, 'hbnni');
  assert.equal((await executeArbPlan(plan.id, { live: true, journal })).status, 'complete');
  assert.equal(state.writes.length, 2);
  assert.deepEqual(
    (await records()).filter((e) => e.kind === 'fill').map((e) => e.quantity),
    ['1', '1'],
  );
  assert.ok(!(await readFile(journal, 'utf8')).includes(process.env.BITGET_API_KEY));
});
test('partial first leg sizes the hedge and confirmed residual produces a bounded flatten plan', async (t) => {
  const { state, run } = await setup(t);
  state.buyFill = '0.6';
  state.sellFill = '0.25';
  const r = await run();
  assert.equal(state.writes[1].quantity, '0.6');
  assert.equal(r.status, 'recovery-required');
  assert.equal(r.residual, '0.35');
  assert.equal(r.recovery.quantity, '0.35');
  assert.equal(r.recovery.limitPrice, '98.98');
});
test('zero fill never submits the hedge', async (t) => {
  const { state, run } = await setup(t);
  state.buyFill = '0';
  assert.equal((await run()).status, 'unfilled');
  assert.equal(state.writes.length, 1);
});
test('unknown second submission survives restart and blocks new attempts', async (t) => {
  const { state, run, journal } = await setup(t);
  state.unknown = true;
  const r = await run();
  assert.equal(r.status, 'unknown');
  assert.equal(r.bought, '1');
  assert.equal(r.residual, undefined);
  assert.equal((await run()).status, 'unknown');
  const next = await planArbExecution(options);
  await assert.rejects(executeArbPlan(next, { live: true, journal }), /reconciliation/);
  assert.equal(state.writes.length, 2);
});
test('resting IOC cancellation targets only its acknowledged exchange ID', async (t) => {
  const { state, run } = await setup(t);
  state.resting = true;
  assert.equal((await run()).status, 'complete');
  assert.deepEqual(state.cancels, ['101']);
});
test('both credentials, open-order cap and available books are checked before sending', async (t) => {
  const { state, run } = await setup(t);
  state.open = 2;
  await assert.rejects(run, /preflight/);
  state.open = 0;
  delete process.env.BITGET_API_KEY;
  await assert.rejects(run, /preflight/);
  state.publicDown = true;
  const scan = await scanArbOpportunities(options);
  assert.deepEqual(scan.unavailable, ['binance']);
  assert.equal(state.writes.length, 0);
});
test('locked and torn journals fail before any submission', async (t) => {
  const { run, journal, state } = await setup(t);
  await writeFile(journal + '.lock', 'occupied');
  await assert.rejects(run, /locked/);
  await rm(journal + '.lock');
  await writeFile(journal, '{');
  await assert.rejects(run, /Incomplete/);
  assert.equal(state.writes.length, 0);
});
test('restart after sell acknowledgement queries the original order and never resends', async (t) => {
  const { plan, run, journal, records, state } = await setup(t);
  await run();
  const lines = await records();
  const stop = lines.findIndex((e) => e.kind === 'ack' && e.side === 'sell');
  await writeFile(
    journal,
    lines
      .slice(0, stop + 1)
      .map((v) => JSON.stringify(v) + '\n')
      .join(''),
  );
  assert.equal((await executeArbPlan(plan.id, { live: true, journal })).status, 'complete');
  assert.equal(state.writes.length, 2);
});
test('a concurrent execution cannot pass the same journal lock', async (t) => {
  const { run, state } = await setup(t);
  const result = await Promise.allSettled([run(), run()]);
  assert.equal(result.filter((r) => r.status === 'fulfilled').length, 1);
  assert.match(result.find((r) => r.status === 'rejected').reason.message, /locked/);
  assert.equal(state.writes.length, 2);
});
