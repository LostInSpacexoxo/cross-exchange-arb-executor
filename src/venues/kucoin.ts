import { SpotClient, FuturesClient } from 'kucoin-api';
import {
  book,
  credentials,
  env,
  network,
  exact,
  units,
  filled,
  orderId,
  type Context,
} from './common.js';
import { check } from '../settings.js';
import type { Leg, Trader } from '../types.js';
export async function snapshot(c: Context) {
  if (c.spot) {
    const symbol = c.base + '-USDT',
      client = new SpotClient({}, network);
    const [{ data: r }, { data: b }] = await Promise.all([
      client.getSymbol({ symbol }),
      client.getOrderBookLevel20({ symbol }),
    ]);
    check(r.symbol === symbol && r.enableTrading, 'Inactive market');
    return book(
      c,
      symbol,
      { tick: r.priceIncrement, step: r.baseIncrement, minQty: r.baseMinSize, minUsd: r.minFunds },
      b.bids,
      b.asks,
    );
  }
  const symbol = (c.base === 'BTC' ? 'XBT' : c.base) + 'USDTM',
    client = new FuturesClient({}, network);
  const [{ data: r }, { data: b }] = await Promise.all([
    client.getSymbol({ symbol }),
    client.getPartOrderBookLevel2Depth20({ symbol }),
  ]);
  check(
    r.symbol === symbol && r.isInverse === false && r.status === 'Open',
    'Inactive linear contract',
  );
  return book(
    c,
    symbol,
    { tick: r.tickSize, unit: r.multiplier, step: r.lotSize, minQty: r.lotSize },
    b.bids,
    b.asks,
  );
}
export function trader(leg: Leg): Trader {
  const keys = { ...credentials('kucoin'), apiPassphrase: env('KUCOIN_API_PASSPHRASE') };
  const symbol = leg.instrument;
  if (leg.market === 'spot') {
    const c = new SpotClient(keys, network);
    return {
      async openCount() {
        return (await c.getHFActiveOrdersPaginated({ symbol, pageSize: 1 })).data.totalNum;
      },
      async submit(o) {
        const r = await c.submitHFOrder({
          symbol,
          side: o.side,
          type: 'limit',
          timeInForce: 'IOC',
          clientOid: o.tag,
          price: o.price,
          size: o.quantity,
        });
        return { id: orderId(r.data.orderId) };
      },
      async fill(id) {
        const { data: r } = await c.getHFOrderDetailsByOrderId({ orderId: id, symbol });
        check(r.id === id, 'Order mismatch');
        if (r.active === false) return r.dealSize;
      },
      cancel: (id) => c.cancelHFOrder({ orderId: id, symbol }),
    };
  }
  const c = new FuturesClient(keys, network);
  return {
    async openCount() {
      let count = 0;
      for (const side of ['buy', 'sell'] as const) {
        for (const type of ['limit', 'market', 'limit_stop', 'market_stop'] as const) {
          const { data } = await c.getOrders({ symbol, status: 'active', side, type, pageSize: 1 });
          check(
            Number.isSafeInteger(data.totalNum) && data.totalNum >= 0,
            'Invalid open order count',
          );
          count += data.totalNum;
        }
      }
      return count;
    },
    async submit(o) {
      const r = await c.submitOrder({
        symbol,
        side: o.side,
        type: 'limit',
        timeInForce: 'IOC',
        clientOid: o.tag,
        leverage: 1,
        price: o.price,
        size: exact(units(o.quantity, leg)),
      });
      return { id: orderId(r.data.orderId) };
    },
    async fill(id) {
      const { data: r } = await c.getOrderByOrderId({ orderId: id });
      check(r.id === id, 'Order mismatch');
      if (r.isActive === false) return filled(r.dealSize, leg);
    },
    cancel: (orderId) => c.cancelOrderById({ orderId }),
  };
}
