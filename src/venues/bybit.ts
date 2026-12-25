import { RestClientV5 } from 'bybit-api';
import { book, credentials, network, orderId, type Context } from './common.js';
import { check } from '../settings.js';
import type { Leg, Trader } from '../types.js';

function result<T>(r: { retCode: number; result: T }): T {
  check(r.retCode === 0, 'Bybit request unsuccessful');
  return r.result;
}
export async function snapshot(c: Context) {
  const symbol = c.base + 'USDT',
    client = new RestClientV5({}, network);
  const category = c.spot ? 'spot' : 'linear';
  const [meta, b] = await Promise.all([
    client.getInstrumentsInfo({ symbol, category }),
    client.getOrderbook({ symbol, category, limit: 50 }),
  ]);
  const r = result(meta).list.find((v) => v.symbol === symbol);
  check(r && r.status === 'Trading', 'Inactive market');
  const lot = r.lotSizeFilter;
  check(
    c.spot || ('contractType' in r && r.contractType === 'LinearPerpetual'),
    'Expected linear perpetual',
  );
  return book(
    c,
    symbol,
    {
      tick: r.priceFilter.tickSize,
      step: 'qtyStep' in lot ? lot.qtyStep : lot.basePrecision,
      minQty: lot.minOrderQty,
      minUsd: 'minOrderAmt' in lot ? lot.minOrderAmt : lot.minNotionalValue,
    },
    result(b).b,
    result(b).a,
  );
}
export function trader(leg: Leg): Trader {
  const { apiKey: key, apiSecret: secret } = credentials('bybit');
  const c = new RestClientV5({ key, secret }, network),
    symbol = leg.instrument;
  const category = leg.market === 'spot' ? 'spot' : 'linear';
  return {
    async openCount(cap) {
      const r = result(
        await c.getActiveOrders({ category, symbol, limit: Math.min(cap, 50), openOnly: 0 }),
      );
      return r.nextPageCursor ? cap : r.list.length;
    },
    async submit(o) {
      const r = result(
        await c.submitOrder({
          category,
          symbol,
          side: o.side === 'buy' ? 'Buy' : 'Sell',
          orderType: 'Limit',
          timeInForce: 'IOC',
          qty: o.quantity,
          price: o.price,
          orderLinkId: o.tag,
        }),
      );
      return { id: orderId(r.orderId) };
    },
    async fill(id) {
      const r = result(await c.getHistoricOrders({ category, symbol, orderId: id })).list.find(
        (v) => v.orderId === id,
      );
      if (
        r &&
        ['Filled', 'Cancelled', 'PartiallyFilledCanceled', 'Rejected', 'Deactivated'].includes(
          r.orderStatus,
        )
      )
        return r.cumExecQty;
    },
    cancel: (id) => c.cancelOrder({ category, symbol, orderId: id }),
  };
}
