import { randomInt } from 'node:crypto';
import { SpotClient, FuturesClient } from '@siebly/htx-api';
import {
  book,
  credentials,
  env,
  network,
  increment,
  units,
  exact,
  filled,
  only,
  countPage,
  orderId,
  type Context,
} from './common.js';
import type { Leg, Trader } from '../types.js';
export async function snapshot(c: Context) {
  if (c.spot) {
    const symbol = (c.base + 'USDT').toLowerCase(),
      client = new SpotClient({}, network);
    const [{ data }, { tick: b }] = await Promise.all([
      client.getMarketSymbolsSettings({ symbols: symbol }),
      client.getMarketDepth({ symbol, type: 'step0' }),
    ]);
    const r = only(data, (v) => v.symbol === symbol);
    return book(
      c,
      symbol,
      { tick: increment(r.pp!), step: increment(r.ap!), minQty: r.minoa, minUsd: r.minov },
      b.bids,
      b.asks,
    );
  }
  const symbol = c.base + '-USDT',
    client = new FuturesClient({}, network);
  const [{ data }, { tick: b }] = await Promise.all([
    client.getLinearSwapContractInfo({ contract_code: symbol }),
    client.getLinearSwapMarketDepth({ contract_code: symbol, type: 'step0' }),
  ]);
  const r = only(data, (v) => v.contract_code === symbol && v.contract_status === 1);
  return book(
    c,
    symbol,
    { tick: r.price_tick, unit: r.contract_size, step: 1, minQty: 1 },
    b.bids,
    b.asks,
  );
}
export function trader(leg: Leg): Trader {
  const keys = credentials('htx'),
    symbol = leg.instrument;
  if (leg.market === 'spot') {
    const c = new SpotClient(keys, network),
      account = env('HTX_ACCOUNT_ID');
    return {
      createTag: () => c.generateNewOrderID(),
      async openCount(cap) {
        const size = Math.min(cap, 500);
        return countPage(
          (await c.getOpenOrders({ 'account-id': account, symbol, size })).data,
          size,
          cap,
        );
      },
      async submit(o) {
        const r = await c.submitOrder({
          'client-order-id': o.tag,
          'account-id': account,
          symbol,
          type: o.side === 'buy' ? 'buy-ioc' : 'sell-ioc',
          amount: o.quantity,
          price: o.price,
        });
        return { id: orderId(r.data) };
      },
      async fill(id) {
        const { data: r } = await c.getOrder({ orderId: id });
        if (['filled', 'partial-canceled', 'canceled'].includes(r.state)) return r['field-amount'];
      },
      cancel: (id) => c.cancelOrderById({ orderId: id }),
    };
  }
  const c = new FuturesClient(keys, network);
  return {
    createTag: () => String(randomInt(1, 2 ** 47)),
    async openCount() {
      return (await c.getLinearSwapIsolatedOpenOrders({ contract_code: symbol })).data.total_size;
    },
    async submit(o) {
      const r = await c.submitLinearSwapIsolatedOrder({
        client_order_id: Number(o.tag),
        contract_code: symbol,
        volume: exact(units(o.quantity, leg)),
        direction: o.side,
        price: o.price,
        lever_rate: 1,
        offset: 'open',
        order_price_type: 'ioc',
      });
      return { id: orderId(r.data.order_id_str) };
    },
    async fill(id) {
      const r = only(
        (await c.getLinearSwapIsolatedOrderInfo({ contract_code: symbol, order_id: id })).data,
        (v) => v.order_id_str === id,
      );
      if ([5, 6, 7].includes(r.status)) return filled(r.trade_volume, leg);
    },
    cancel: (id) => c.cancelLinearSwapIsolatedOrder({ contract_code: symbol, order_id: id }),
  };
}
