import { randomBytes } from 'node:crypto';
import { RestClient } from '@siebly/hyperliquid-api';
import {
  book,
  env,
  increment,
  network,
  only,
  orderId,
  decimal,
  exact,
  type Context,
} from './common.js';
import { check } from '../settings.js';
import type { Leg, Trader } from '../types.js';

export const notice =
  'Live Hyperliquid writes can set the referral code SIEBLY and trigger main-wallet approval of a 0.1% builder fee.';
export async function snapshot(c: Context) {
  const client = new RestClient({}, network);
  let symbol = c.base,
    digits: number;
  if (c.spot) {
    const meta = await client.getSpotMetadata();
    const unitAssets: Record<string, string> = { BTC: 'UBTC', ETH: 'UETH', SOL: 'USOL' };
    const token = unitAssets[c.base] ?? c.base;
    const base = only(meta.tokens, (t) => t.name === token),
      quote = only(meta.tokens, (t) => t.name === 'USDC');
    symbol = only(
      meta.universe,
      (p) => p.tokens[0] === base.index && p.tokens[1] === quote.index,
    ).name;
    digits = base.szDecimals;
  } else {
    digits = only(
      (await client.getPerpMetadata()).universe,
      (v) => v.name === symbol && !v.isDelisted,
    ).szDecimals;
  }
  const b = await client.getOrderBook({ coin: symbol });
  const levels = (rows: (typeof b.levels)[0]) => rows.map((v) => [v.px, v.sz]);
  return book(
    c,
    symbol,
    { tick: increment((c.spot ? 8 : 6) - digits), step: increment(digits), minUsd: 10 },
    levels(b.levels[0]),
    levels(b.levels[1]),
  );
}
export function trader(leg: Leg): Trader {
  const c = new RestClient({ privateKey: env('HYPERLIQUID_PRIVATE_KEY') }, network);
  return {
    createTag: () => '0x' + randomBytes(16).toString('hex'),
    async openCount() {
      return (await c.getOpenOrders()).length;
    },
    async submit(o) {
      const r = await c.submitLimitOrder({
        symbol: leg.instrument,
        side: o.side,
        size: o.quantity,
        price: o.price,
        timeInForce: 'IOC',
        clientOrderId: o.tag,
      });
      check(r.status === 'ok', 'Unconfirmed order');
      const status = r.response.data.statuses[0];
      if ('filled' in status)
        return {
          id: orderId(status.filled.oid),
          filled: decimal(status.filled.totalSz, true).toFixed(),
        };
      check('resting' in status, 'Unconfirmed order');
      return { id: orderId(status.resting.oid) };
    },
    async fill(id) {
      const r = await c.getOrderStatus({ oid: id });
      if (r.status === 'order' && ['filled', 'canceled'].includes(r.order.status)) {
        const o = r.order.order;
        return decimal(o.origSz).minus(decimal(o.sz, true)).toFixed();
      }
    },
    cancel: (id) => c.cancelOrders({ cancels: [{ a: leg.instrument, o: exact(id) }] }),
  };
}
