#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { appendFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import {
  planArbExecution,
  scanArbOpportunities,
  executeArbPlan,
  SUPPORTED_EXCHANGES,
} from './index.js';
import { check, settings } from './settings.js';
import { recordPlan } from './journal.js';
import { notice } from './venues/hyperliquid.js';
import type { Exchange, Market, ScanOptions } from './types.js';

const help = `cross-exchange-arb-executor 0.1.0
Usage: cross-exchange-arb-executor <scan|watch|plan|execute> [options]
  --symbol BASE/USDT       Default BTC/USDT
  --market spot|perp       Default spot
  --exchanges a,b,...      Default all ten venues
  --notional-usd N         Buy-side depth budget (100)
  --fee-bps venue=N        Override a taker fee; repeat for more venues
  --slippage-bps N         Estimated slippage per leg (2)
  --min-edge-bps N         Required net spread (1)
  --limit-buffer-bps N     IOC buffer beyond marginal depth price (2)
  --max-slippage-bps N     Cap from top of book per leg (30)
  --max-notional-usd N     Hard per-leg notional cap (1000)
  --max-open-orders N      Combined working-order cap for the two markets (2)
  --journal PATH           Execution journal (arb-execution.jsonl)
  --resume PLAN_ID         Execute a journaled plan or reconcile an execution
  --live                   Submit real IOC orders; execute defaults to dry-run
  --interval-ms N          Watch delay after each scan (5000)
  --cycles N               Stop watch after N scans (default continuous)
  --output PATH            Append watch results as JSONL
  --help, --version`;
const numeric = {
  'notional-usd': 'notionalUsd',
  'slippage-bps': 'slippageBps',
  'min-edge-bps': 'minEdgeBps',
  'limit-buffer-bps': 'limitBufferBps',
  'max-slippage-bps': 'maxSlippageBps',
  'max-notional-usd': 'maxNotionalUsd',
  'max-open-orders': 'maxOpenOrders',
} as const;
function number(raw: string) {
  check(
    /^\d+(?:\.\d+)?$/.test(raw) && Number.isFinite(Number(raw)),
    'Expected a nonnegative decimal number',
  );
  return Number(raw);
}
const print = (v: unknown) => console.log(JSON.stringify(v));
async function main(args: string[]) {
  if (!args.length || args.includes('--help')) {
    console.log(help);
    return;
  }
  if (args.length === 1 && args[0] === '--version') {
    console.log('0.1.0');
    return;
  }
  const [command, ...rest] = args;
  check(
    ['scan', 'watch', 'plan', 'execute'].includes(command),
    'Expected scan, watch, plan or execute. See --help.',
  );
  const fields = ['symbol', 'market', 'exchanges', ...Object.keys(numeric)];
  if (['plan', 'execute'].includes(command)) fields.push('journal');
  if (command === 'execute') fields.push('resume');
  if (command === 'watch') fields.push('interval-ms', 'cycles', 'output');
  const flagSpec: Record<string, { type: 'string' | 'boolean'; multiple?: boolean }> =
    Object.fromEntries(fields.map((k) => [k, { type: 'string' }]));
  flagSpec['fee-bps'] = { type: 'string', multiple: true };
  if (command === 'execute') flagSpec.live = { type: 'boolean' };
  let values;
  try {
    ({ values } = parseArgs({ args: rest, options: flagSpec, strict: true }));
  } catch {
    throw new Error('Invalid command option. See --help.');
  }
  const str = (k: string) => values[k] as string | undefined;
  const options: ScanOptions = {};
  if (str('symbol') !== undefined) options.symbol = str('symbol');
  if (str('market') !== undefined) options.market = str('market') as Market;
  if (str('exchanges') !== undefined)
    options.exchanges = str('exchanges')!.split(',') as Exchange[];
  for (const [k, v] of Object.entries(numeric))
    if (str(k) !== undefined) options[v] = number(str(k)!);
  for (const pair of (values['fee-bps'] as string[]) ?? []) {
    const [e, bps, ...extra] = pair.split('=');
    check(
      SUPPORTED_EXCHANGES.includes(e as Exchange) && extra.length === 0,
      'Expected --fee-bps venue=N',
    );
    (options.fees ??= {})[e as Exchange] = number(bps);
  }
  const s = settings(options);
  if (command === 'plan') {
    const plan = await planArbExecution(s);
    await recordPlan(plan, str('journal'));
    print(plan);
    return;
  }
  if (command === 'execute') {
    check(
      !str('resume') || Object.keys(options).length === 0,
      'A resumed plan uses its journaled settings',
    );
    let plan = str('resume') as string | Awaited<ReturnType<typeof planArbExecution>> | undefined;
    if (!plan) {
      try {
        plan = await planArbExecution(s);
      } catch (err) {
        if (values.live) console.error(notice);
        throw err;
      }
    }
    const result = await executeArbPlan(plan, {
      live: values.live === true,
      journal: str('journal'),
    });
    print(typeof plan === 'object' && !values.live ? { ...result, plan } : result);
    if (['unknown', 'recovery-required'].includes(result.status)) process.exitCode = 2;
    return;
  }
  const cycles =
    command === 'scan' ? 1 : str('cycles') === undefined ? Infinity : number(str('cycles')!);
  const interval = number(str('interval-ms') ?? '5000');
  check(
    (cycles === Infinity || Number.isSafeInteger(cycles)) &&
      cycles > 0 &&
      Number.isSafeInteger(interval) &&
      interval >= 1 &&
      interval <= 2147483647,
    'Invalid watch cycles or interval',
  );
  for (let i = 0; i < cycles; i++) {
    const r = await scanArbOpportunities(s);
    const row = {
      symbol: s.symbol,
      market: s.market,
      venues: r.books.map((b) => b.exchange),
      unavailable: r.unavailable,
      opportunities: r.opportunities,
    };
    print(row);
    if (str('output'))
      await appendFile(
        str('output')!,
        JSON.stringify({ at: new Date().toISOString(), ...row }) + '\n',
        { mode: 0o600 },
      );
    if (command === 'scan' && r.books.length < 2) process.exitCode = 2;
    if (i + 1 < cycles) await delay(interval);
  }
}
main(process.argv.slice(2)).catch((err) => {
  console.error(err instanceof Error ? err.message : 'Command failed');
  process.exitCode = 1;
});
