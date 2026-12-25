import { D } from './decimal.js';
import { randomUUID } from 'node:crypto';
import type { Book, Leg, Level, Opportunity, Plan, Settings, Side } from './types.js';
import { check } from './settings.js';

function depth(levels: Level[], target: D, quoteBudget = false) {
  let remaining = target,
    qty = new D(0),
    usd = new D(0);
  for (const [price, size] of levels) {
    const capacity = quoteBudget ? new D(size).mul(price) : new D(size);
    const used = D.min(remaining, capacity);
    qty = qty.plus(quoteBudget ? used.div(price) : used);
    usd = usd.plus(quoteBudget ? used : used.mul(price));
    remaining = remaining.minus(used);
    if (remaining.isZero()) return { qty, usd, worst: new D(price) };
  }
}
function edge(buy: Book, sell: Book, cost: D, proceeds: D, s: Settings) {
  const net = proceeds
    .mul(new D(1).minus(new D(s.fees[sell.exchange]).plus(s.slippageBps).div(10000)))
    .minus(cost.mul(new D(1).plus(new D(s.fees[buy.exchange]).plus(s.slippageBps).div(10000))));
  return { netUsd: net.toFixed(), netBps: net.div(cost).mul(10000).toFixed() };
}
export function opportunities(books: Book[], s: Settings): Opportunity[] {
  const result: Opportunity[] = [];
  for (const buy of books) {
    const purchase = depth(buy.asks, new D(s.notionalUsd), true);
    if (!purchase) continue;
    for (const sell of books) {
      if (buy.exchange === sell.exchange) continue;
      const sale = depth(sell.bids, purchase.qty);
      if (!sale) continue;
      const margin = edge(buy, sell, purchase.usd, sale.usd, s);
      if (new D(margin.netBps).lt(s.minEdgeBps) || new D(margin.netUsd).lte(0)) continue;
      result.push({
        buy: buy.exchange,
        sell: sell.exchange,
        quantity: purchase.qty.toFixed(),
        buyVwap: purchase.usd.div(purchase.qty).toFixed(),
        sellVwap: sale.usd.div(purchase.qty).toFixed(),
        ...margin,
      });
    }
  }
  return result.sort((a, b) => new D(b.netBps).cmp(a.netBps) || new D(b.netUsd).cmp(a.netUsd));
}
function commonStep(a: string, b: string) {
  const scale = D.max(new D(a).dp(), new D(b).dp()).toNumber();
  const factor = new D(10).pow(scale);
  const x = BigInt(factor.mul(a).toFixed(0)),
    y = BigInt(factor.mul(b).toFixed(0));
  let i = x,
    j = y;
  while (j) [i, j] = [j, i % j];
  return new D(String((x / i) * y)).div(factor);
}
export function roundDown(q: D, step: string | D) {
  return q.div(step).floor().mul(step);
}
export function meetsMinimum(leg: Leg, qty: D) {
  return qty.gt(0) && qty.gte(leg.minQty) && qty.mul(leg.price).gte(leg.minUsd);
}
function makeLeg(book: Book, side: Side, worst: D, s: Settings): Leg | undefined {
  const buy = side === 'buy';
  const buffered = worst.mul(new D(1).plus(((buy ? 1 : -1) * s.limitBufferBps) / 10000));
  let tick = new D(book.tick);
  if (book.exchange === 'hyperliquid') tick = D.max(tick, D.min(1, new D(10).pow(buffered.e - 4)));
  function round(grid: D) {
    const ticks = buffered.div(grid);
    return (buy ? ticks.ceil() : ticks.floor()).mul(grid);
  }
  let price = round(tick);
  for (const tier of [...(book.priceTiers ?? [])].sort((a, b) => new D(a.from).cmp(b.from))) {
    if (D.max(buffered, price).gte(tier.from)) {
      tick = D.max(tick, tier.tick);
      price = round(tick);
    }
  }
  const best = new D((buy ? book.asks : book.bids)[0][0]);
  const slippage = price.minus(best).abs().div(best).mul(10000).plus(s.slippageBps);
  if (!price.gt(0) || slippage.gt(s.maxSlippageBps)) return;
  const { asks, bids, ...rules } = book;
  return { ...rules, price: price.toFixed(), side };
}
export function buildPlan(books: Book[], s: Settings): Plan {
  check(s.notionalUsd <= s.maxNotionalUsd, 'Target exceeds notional cap');
  check(s.maxOpenOrders >= 2, 'Open-order cap must accommodate both planned legs');
  const plans: Plan[] = [];
  for (const o of opportunities(books, s)) {
    const a = books.find((b) => b.exchange === o.buy)!,
      b = books.find((b) => b.exchange === o.sell)!;
    const qty = roundDown(new D(o.quantity), commonStep(a.step, b.step));
    if (qty.isZero()) continue;
    const buy = makeLeg(a, 'buy', depth(a.asks, qty)!.worst, s);
    const sell = makeLeg(b, 'sell', depth(b.bids, qty)!.worst, s);
    if (!buy || !sell || ![buy, sell].every((leg) => meetsMinimum(leg, qty))) continue;
    const cost = qty.mul(buy.price),
      proceeds = qty.mul(sell.price);
    if (D.max(cost, qty.mul(b.bids[0][0])).gt(s.maxNotionalUsd)) continue;
    const metrics = edge(a, b, cost, proceeds, s);
    if (new D(metrics.netBps).lt(s.minEdgeBps) || new D(metrics.netUsd).lte(0)) continue;
    plans.push({ id: randomUUID(), settings: s, buy, sell, quantity: qty.toFixed(), ...metrics });
  }
  plans.sort((a, b) => new D(b.netBps).cmp(a.netBps));
  check(plans.length, 'No executable pair meets depth, minimums, IOC edge and hard caps');
  return plans[0];
}
export function flattenPlan(book: Book, residual: D, s: Settings) {
  const size = roundDown(residual, book.step);
  const sale = depth(book.bids, size);
  if (!sale || size.isZero()) return;
  const leg = makeLeg(book, 'sell', sale.worst, s);
  if (!leg || !meetsMinimum(leg, size) || size.mul(leg.price).gt(s.maxNotionalUsd)) return;
  return {
    exchange: leg.exchange,
    instrument: leg.instrument,
    side: leg.side,
    quantity: size.toFixed(),
    limitPrice: leg.price,
    timeInForce: 'IOC' as const,
    reduceOnly: leg.market === 'perp',
    dust: residual.minus(size).toFixed(),
  };
}
