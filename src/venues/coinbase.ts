import { CBAdvancedTradeClient, CBAdvancedTradeGlobalClient } from 'coinbase-api';
import { book, credentials, network, exact, decimal, orderId, type Context } from './common.js';
import { check } from '../settings.js';
import type { Leg, Trader } from '../types.js';

export async function snapshot(c: Context) {
  if (c.spot) {
    const symbol = c.base + '-USD',
      client = new CBAdvancedTradeClient({}, network);
    const [r, { pricebook: b }] = await Promise.all([
      client.getPublicProduct({ product_id: symbol }),
      client.getPublicProductBook({ product_id: symbol, limit: 50 }),
    ]);
    check(
      r.product_id === symbol && !r.trading_disabled && !r.cancel_only && !r.post_only,
      'Inactive market',
    );
    const levels = (rows: typeof b.bids) => rows.map((v) => [v.price, v.size]);
    return book(
      c,
      symbol,
      {
        tick: r.price_increment || r.quote_increment,
        step: r.base_increment,
        minQty: r.base_min_size,
        minUsd: r.quote_min_size,
      },
      levels(b.bids),
      levels(b.asks),
    );
  }
  const symbol = c.base + '_USDC-PERPETUAL',
    client = new CBAdvancedTradeGlobalClient({}, network);
  const [r, b] = await Promise.all([
    client.getInstrument({ instrument_name: symbol }),
    client.getOrderBook({ instrument_name: symbol, depth: 20 }),
  ]);
  check(
    r.instrument_name === symbol &&
      r.is_active &&
      (r.instrument_type ?? r.future_type) === 'linear',
    'Unsupported contract',
  );
  const depth = book(
    c,
    symbol,
    { tick: r.tick_size, step: r.qty_tick_size ?? r.contract_size, minQty: r.min_trade_amount },
    b.bids,
    b.asks,
  );
  const tiers = r.tick_size_steps ?? [];
  const priceTiers = (Array.isArray(tiers) ? tiers : [tiers]).map((t) => {
    const tick = decimal(t.tick_size!);
    check(tick.mod(depth.tick).isZero(), 'Invalid tier tick');
    return { from: decimal(t.above_price!, true).toFixed(), tick: tick.toFixed() };
  });
  return { ...depth, priceTiers };
}
export function trader(leg: Leg): Trader {
  const keys = credentials('coinbase'),
    symbol = leg.instrument;
  if (leg.market === 'spot') {
    const c = new CBAdvancedTradeClient(keys, network);
    return {
      createTag: () => c.generateNewOrderId(),
      async openCount(cap) {
        const r = await c.getOrders({
          product_ids: [symbol],
          order_status: ['OPEN', 'PENDING', 'QUEUED', 'CANCEL_QUEUED'],
          limit: Math.min(cap, 100),
        });
        check(typeof r.has_next === 'boolean', 'Unknown pagination');
        return r.has_next ? cap : r.orders.length;
      },
      async submit(o) {
        const r = await c.submitOrder({
          client_order_id: o.tag,
          product_id: symbol,
          side: o.side === 'buy' ? 'BUY' : 'SELL',
          order_configuration: { sor_limit_ioc: { base_size: o.quantity, limit_price: o.price } },
        });
        check(r.success, 'Order rejected');
        return { id: orderId(r.success_response?.order_id) };
      },
      async fill(id) {
        const { order: r } = await c.getOrder({ order_id: id });
        check(r.order_id === id, 'Order mismatch');
        if (['FILLED', 'CANCELLED', 'EXPIRED', 'FAILED'].includes(r.status))
          return decimal(r.filled_size, true).toFixed();
      },
      cancel: (id) => c.cancelOrders({ order_ids: [id] }),
    };
  }
  const c = new CBAdvancedTradeGlobalClient(keys, network);
  return {
    createTag: () => c.generateNewOrderId(),
    async openCount() {
      return (await c.getOpenOrdersByInstrument({ instrument_name: symbol })).length;
    },
    async submit(o) {
      const params = {
        label: o.tag,
        instrument_name: symbol,
        amount: exact(o.quantity),
        price: exact(o.price),
        type: 'limit',
        time_in_force: 'immediate_or_cancel',
      } as const;
      const r = o.side === 'buy' ? await c.submitBuy(params) : await c.submitSell(params);
      return { id: orderId(r.order.order_id) };
    },
    async fill(id) {
      const r = await c.getOrderState({ order_id: id });
      check(r.order_id === id, 'Order mismatch');
      if (['filled', 'cancelled', 'rejected'].includes(r.order_state!))
        return decimal(r.filled_amount!, true).toFixed();
    },
    cancel: (id) => c.cancelOrder({ order_id: id }),
  };
}
