import { randomBytes } from 'node:crypto';
import { SpotClient, DerivativesClient } from '@siebly/kraken-api';
import {
  book,
  credentials,
  network,
  increment,
  exact,
  units,
  filled,
  only,
  orderId,
  type Context,
} from './common.js';
import { check } from '../settings.js';
import type { Leg, Trader } from '../types.js';

export async function snapshot(c: Context) {
  const asset = c.base === 'BTC' ? 'XBT' : c.base;
  if (c.spot) {
    const symbol = asset + 'USD',
      client = new SpotClient({}, network);
    const [meta, depth] = await Promise.all([
      client.getAssetPairs({ pair: symbol }),
      client.getOrderBook({ pair: symbol, count: 50 }),
    ]);
    const r = only(Object.values(meta.result), (v) => v.altname === symbol);
    const b = only(Object.values(depth.result), () => true);
    return book(
      c,
      symbol,
      {
        tick: r.tick_size || increment(r.pair_decimals),
        step: increment(r.lot_decimals),
        minQty: r.ordermin,
        minUsd: r.costmin,
      },
      b.bids,
      b.asks,
    );
  }
  const symbol = 'PF_' + asset + 'USD',
    client = new DerivativesClient({}, network);
  const [meta, { orderBook: b }] = await Promise.all([
    client.getInstruments(),
    client.getOrderbook({ symbol }),
  ]);
  const r = only(meta.instruments, (v) => v.symbol.toUpperCase() === symbol && v.tradeable);
  return book(
    c,
    symbol,
    { tick: r.tickSize!, unit: r.contractSize!, step: increment(r.contractValueTradePrecision!) },
    b.bids,
    b.asks,
  );
}
export function trader(leg: Leg): Trader {
  const keys = credentials('kraken'),
    symbol = leg.instrument;
  if (leg.market === 'spot') {
    const c = new SpotClient(keys, network);
    return {
      createTag: () => randomBytes(9).toString('hex'),
      async openCount() {
        return Object.keys((await c.getOpenOrders()).result.open).length;
      },
      async submit(o) {
        const r = await c.submitOrder({
          pair: symbol,
          type: o.side,
          ordertype: 'limit',
          volume: o.quantity,
          price: o.price,
          timeinforce: 'IOC',
          cl_ord_id: o.tag,
        });
        return { id: orderId(r.result.txid[0]) };
      },
      async fill(id) {
        const r = (await c.getOrders({ txid: id })).result[id];
        if (['closed', 'canceled', 'expired'].includes(r.status)) return r.vol_exec;
      },
      cancel: (id) => c.cancelOrder({ txid: id }),
    };
  }
  const c = new DerivativesClient(keys, network);
  return {
    async openCount() {
      return (await c.getOpenOrders()).openOrders.length;
    },
    async submit(o) {
      const r = await c.submitOrder({
        symbol,
        side: o.side,
        size: exact(units(o.quantity, leg)),
        limitPrice: exact(o.price),
        orderType: 'ioc',
        cliOrdId: o.tag,
      });
      return { id: orderId(r.sendStatus.order_id) };
    },
    async fill(id) {
      const r = only(
        (await c.getOrderStatus({ orderIds: [id] })).orders,
        (v) => v.order.orderId === id,
      );
      if (['FULLY_EXECUTED', 'CANCELLED', 'REJECTED'].includes(r.status))
        return filled(r.order.filled!, leg);
    },
    cancel: (id) => c.cancelOrder({ order_id: id }),
  };
}
