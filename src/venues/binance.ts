import { MainClient, USDMClient } from 'binance';
import { book, credentials, decimal, network, exact, orderId, type Context } from './common.js';
import { check } from '../settings.js';
import type { Leg, Trader } from '../types.js';

export async function snapshot(c: Context) {
  const symbol = c.base + 'USDT';
  const client = c.spot ? new MainClient({}, network) : new USDMClient({}, network);
  const [meta, b] = await Promise.all([
    client instanceof MainClient ? client.getExchangeInfo({ symbol }) : client.getExchangeInfo(),
    client.getOrderBook({ symbol, limit: 50 }),
  ]);
  const r = meta.symbols.find((v) => v.symbol === symbol);
  check(
    r &&
      r.status === 'TRADING' &&
      (c.spot || ('contractType' in r && r.contractType === 'PERPETUAL')),
    'Inactive market',
  );
  const filters = [...r.filters];
  const price = filters.find((f) => f.filterType === 'PRICE_FILTER');
  const lot = filters.find((f) => f.filterType === 'LOT_SIZE');
  const min = filters.find((f) => f.filterType === 'NOTIONAL' || f.filterType === 'MIN_NOTIONAL');
  check(price && lot && min, 'Missing exchange filters');
  return book(
    c,
    symbol,
    {
      tick: price.tickSize,
      step: lot.stepSize,
      minQty: lot.minQty,
      minUsd: 'minNotional' in min ? min.minNotional : min.notional,
    },
    b.bids,
    b.asks,
  );
}
export function trader(leg: Leg): Trader {
  const { apiKey, apiSecret } = credentials('binance'),
    symbol = leg.instrument;
  const keys = { api_key: apiKey, api_secret: apiSecret };
  const c = leg.market === 'spot' ? new MainClient(keys, network) : new USDMClient(keys, network);
  return {
    createTag: () => c.generateNewOrderId(),
    async openCount() {
      return (
        await (c instanceof MainClient
          ? c.getOpenOrders({ symbol })
          : c.getAllOpenOrders({ symbol }))
      ).length;
    },
    async submit(o) {
      const params = {
        symbol,
        newClientOrderId: o.tag,
        side: o.side === 'buy' ? 'BUY' : 'SELL',
        type: 'LIMIT',
        timeInForce: 'IOC',
        quantity: exact(o.quantity),
        price: exact(o.price),
      } as const;
      const r = await c.submitNewOrder(params);
      return { id: orderId(r.orderId) };
    },
    async fill(id) {
      const r = await c.getOrder({ symbol, orderId: exact(id) });
      check(orderId(r.orderId) === id, 'Order mismatch');
      if (['FILLED', 'EXPIRED', 'CANCELED', 'REJECTED', 'EXPIRED_IN_MATCH'].includes(r.status))
        return decimal(r.executedQty, true).toFixed();
    },
    cancel: (id) => c.cancelOrder({ symbol, orderId: exact(id) }),
  };
}
