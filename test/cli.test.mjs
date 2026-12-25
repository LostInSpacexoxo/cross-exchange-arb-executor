import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const cli = (...args) =>
  execFileSync(
    process.execPath,
    ['--import', './test/helpers/cli-market.mjs', 'dist/cli.js', ...args],
    { encoding: 'utf8' },
  ).trim();
test('watch emits one JSONL record per cycle; plan and execute resume default to dry-run', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'arb-cli-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const output = join(dir, 'watch.jsonl'),
    journal = join(dir, 'execution.jsonl');
  const args = ['--exchanges', 'binance,bitget'];
  const rows = cli(
    'watch',
    ...args,
    '--cycles',
    '2',
    '--interval-ms',
    '1',
    '--output',
    output,
  ).split('\n');
  assert.equal(rows.length, 2);
  assert.equal(JSON.parse(rows[0]).opportunities[0].buy, 'binance');
  assert.equal((await readFile(output, 'utf8')).trim().split('\n').length, 2);
  const plan = JSON.parse(cli('plan', ...args, '--journal', journal));
  assert.equal(
    JSON.parse(cli('execute', '--resume', plan.id, '--journal', journal)).status,
    'dry-run',
  );
});
test('credentials are rejected as CLI options before making requests', () => {
  const r = spawnSync(process.execPath, ['dist/cli.js', 'execute', '--api-key', 'placeholder'], {
    encoding: 'utf8',
  });
  assert.equal(r.status, 1);
  assert.doesNotMatch(r.stderr, /placeholder/);
});
