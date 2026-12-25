import { D } from './decimal.js';
import { randomBytes } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import { settings, check } from './settings.js';
import { buildPlan, flattenPlan, meetsMinimum, roundDown } from './pricing.js';
import { snapshot, trader } from './venues/index.js';
import { notice } from './venues/hyperliquid.js';
import { orderId, decimal } from './venues/common.js';
import { defaultJournal, findPlan, withJournal, type Journal, type Outcome } from './journal.js';
import type { Leg, Plan, Trader } from './types.js';

const maxAgeMs = 15000;
export interface ExecuteOptions {
  live?: boolean;
  journal?: string;
}
const fresh = (leg: Leg) => Date.now() >= leg.at && Date.now() - leg.at <= maxAgeMs;

async function confirm(j: Journal, plan: Plan, leg: Leg, api: Trader, size: D) {
  const { id } = plan,
    side = leg.side;
  const history = j.entries.filter((e) => e.id === id && 'side' in e && e.side === side);
  const done = history.find((e) => e.kind === 'fill');
  if (done?.kind === 'fill') return decimal(done.quantity, true);
  const ack = history.find((e) => e.kind === 'ack');
  let confirmed: string | undefined, exchangeId: string;
  if (ack?.kind === 'ack') {
    exchangeId = orderId(ack.orderId);
  } else {
    check(
      !history.some((e) => e.kind === 'intent'),
      'Unacknowledged submission requires reconciliation',
    );
    const order = {
      side,
      price: leg.price,
      quantity: size.toFixed(),
      tag: api.createTag?.() ?? randomBytes(16).toString('hex'),
    };
    await j.add(id, { kind: 'intent', ...order });
    const result = await api.submit(order);
    exchangeId = orderId(result.id);
    await j.add(id, { kind: 'ack', side, orderId: exchangeId });
    confirmed = result.filled;
  }
  for (let attempt = 0; confirmed === undefined && attempt < 4; attempt++) {
    if (attempt) await delay(250);
    confirmed = await api.fill(exchangeId);
  }
  if (confirmed === undefined) {
    // The only cancellation target comes from this submission's durable acknowledgement.
    if (!history.some((e) => e.kind === 'cancel-intent')) {
      await j.add(id, { kind: 'cancel-intent', side, orderId: exchangeId });
      await api.cancel(exchangeId);
    }
    confirmed = await api.fill(exchangeId);
  }
  check(confirmed !== undefined, 'IOC final status unknown');
  const quantity = decimal(confirmed, true);
  check(quantity.lte(size), 'Unexpected fill amount');
  await j.add(id, { kind: 'fill', side, quantity: quantity.toFixed() });
  return quantity;
}
async function capacity(buy: Trader, sell: Trader, cap: number, slots: number) {
  const counts = await Promise.all([buy.openCount(cap), sell.openCount(cap)]);
  check(
    counts.every((n) => Number.isSafeInteger(n) && n >= 0) && counts[0] + counts[1] + slots <= cap,
    'Open-order cap exceeded or unverified',
  );
}
async function refresh(plan: Plan) {
  const s = settings(plan.settings);
  check(
    s.exchanges.includes(plan.buy.exchange) &&
      s.exchanges.includes(plan.sell.exchange) &&
      plan.buy.exchange !== plan.sell.exchange,
    'Invalid plan venues',
  );
  const books = await Promise.all([
    snapshot(plan.buy.exchange, s),
    snapshot(plan.sell.exchange, s),
  ]);
  const p = buildPlan(books, s);
  check(
    p.buy.exchange === plan.buy.exchange &&
      p.sell.exchange === plan.sell.exchange &&
      new D(p.buy.price).lte(plan.buy.price) &&
      new D(p.sell.price).gte(plan.sell.price) &&
      p.buy.instrument === plan.buy.instrument &&
      p.sell.instrument === plan.sell.instrument,
    'Approved limits changed. Create a fresh plan.',
  );
  // Never increase the accepted quantity, even when the new depth would allow it.
  const quantity = D.min(decimal(plan.quantity), p.quantity);
  check(
    [p.buy, p.sell].every((l) => quantity.mod(l.step).isZero() && meetsMinimum(l, quantity)),
    'Approved quantity no longer valid',
  );
  const ratio = quantity.div(p.quantity);
  return {
    ...p,
    id: plan.id,
    quantity: quantity.toFixed(),
    netUsd: new D(p.netUsd).mul(ratio).toFixed(),
  };
}
async function run(j: Journal, original: Plan, live: boolean): Promise<Outcome> {
  const { id } = original;
  check(typeof id === 'string' && /^[a-f0-9-]{36}$/.test(id), 'Invalid plan ID');
  const records = j.entries.filter((e) => e.id === id);
  const saved = records.find((e) => e.kind === 'plan');
  if (saved?.kind === 'plan')
    check(isDeepStrictEqual(original, saved.plan), 'Plan differs from journal');
  else await j.add(id, { kind: 'plan', plan: original });
  async function finish(result: Outcome) {
    await j.add(id, { kind: 'outcome', result });
    return result;
  }
  if (!live) return finish({ status: 'dry-run', id });
  const completed = records.find(
    (e) =>
      e.kind === 'outcome' &&
      ['complete', 'unfilled', 'recovery-required'].includes(e.result.status),
  );
  if (completed?.kind === 'outcome') return completed.result;

  const pending = new Set<string>();
  for (const e of j.entries) {
    if (e.kind === 'intent') pending.add(e.id);
    if (e.kind === 'outcome' && ['complete', 'unfilled'].includes(e.result.status))
      pending.delete(e.id);
  }
  check(
    [...pending].every((p) => p === id),
    'Another execution in this journal requires reconciliation',
  );
  const started = records.filter((e) => e.kind === 'live-plan').at(-1);
  let plan: Plan, buyApi: Trader, sellApi: Trader;
  try {
    plan =
      started?.kind === 'live-plan' && pending.has(id) ? started.plan : await refresh(original);
    buyApi = trader(plan.buy);
    sellApi = trader(plan.sell);
    if (!pending.has(id)) {
      await capacity(buyApi, sellApi, plan.settings.maxOpenOrders, 2);
      check(fresh(plan.buy) && fresh(plan.sell), 'Stale depth');
      await j.add(id, { kind: 'live-plan', plan });
    }
  } catch {
    await j.add(id, { kind: 'preflight-failed' });
    throw new Error(
      'Live preflight failed. Check credentials, depth, approved limits, open orders and tracing.',
    );
  }

  let bought: D;
  try {
    bought = await confirm(j, plan, plan.buy, buyApi, decimal(plan.quantity));
  } catch {
    return finish({ status: 'unknown', id });
  }
  if (bought.isZero())
    return finish({ status: 'unfilled', id, bought: '0', sold: '0', residual: '0' });
  const hedge = roundDown(bought, plan.sell.step);
  const hedgeStarted = records.some((e) => e.kind === 'intent' && e.side === 'sell');
  let canHedge = meetsMinimum(plan.sell, hedge);
  if (canHedge && !hedgeStarted) {
    try {
      await capacity(buyApi, sellApi, plan.settings.maxOpenOrders, 1);
      canHedge = fresh(plan.sell);
    } catch {
      canHedge = false;
    }
  }
  let sold = new D(0);
  if (canHedge || hedgeStarted) {
    try {
      sold = await confirm(j, plan, plan.sell, sellApi, hedge);
    } catch {
      return finish({ status: 'unknown', id, bought: bought.toFixed() });
    }
  }
  const residual = bought.minus(sold);
  const result = {
    id,
    bought: bought.toFixed(),
    sold: sold.toFixed(),
    residual: residual.toFixed(),
  };
  if (residual.isZero()) return finish({ ...result, status: 'complete' });
  let recovery: ReturnType<typeof flattenPlan>;
  try {
    const b = await snapshot(plan.buy.exchange, plan.settings);
    recovery = flattenPlan(b, residual, plan.settings);
  } catch {
    /* Leave the confirmed residual available for manual reconciliation. */
  }
  return finish({ ...result, status: 'recovery-required', recovery });
}
export async function executeArbPlan(plan: Plan | string, options: ExecuteOptions = {}) {
  const live = options.live === true;
  if (live) process.stderr.write(notice + '\n');
  return withJournal(options.journal ?? defaultJournal, (j) =>
    run(j, typeof plan === 'string' ? findPlan(j.entries, plan) : plan, live),
  );
}
