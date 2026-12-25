import { randomBytes } from 'node:crypto';
import { RestClient } from 'gateio-api';
import { D } from '../decimal.js';
import {
  book,
  credentials,
  increment,
  network,
  decimal,
  units,
  exact,
  filled,
  countPage,
  orderId,
  type Context,
} from './common.js';
import { check } from '../settings.js';
import type { Leg, Trader } from '../types.js';

export async function snapshot(c: Context) {
  const client = new RestClient({}, network);
  const symbol = c.base + '_USDT';
  if (c.spot) {
    const [r, b] = await Promise.all([
      client.getSpotCurrencyPair({ currency_pair: symbol }),
      client.getSpotOrderBook({ currency_pair: symbol, limit: 50 }),
    ]);
    check(r.id === symbol && r.trade_status === 'tradable', 'Inactive market');
    return book(
      c,
      symbol,
      {
        tick: increment(r.precision!),
        step: increment(r.amount_precision!),
        minQty: r.min_base_amount,
        minUsd: r.min_quote_amount,
      },
      b.bids,
      b.asks,
    );
  }
  const params = { settle: 'usdt', contract: symbol } as const;
  const [r, b] = await Promise.all([
    client.getFuturesContract(params),
    client.getFuturesOrderBook({ ...params, limit: 50 }),
  ]);
  check(
    r.name === symbol && r.type === 'direct' && !r.in_delisting,
    'Expected active linear contract',
  );
  const levels = (rows: typeof b.bids) => rows.map((v) => [v.p, new D(v.s).abs().toFixed()]);
  return book(
    c,
    symbol,
    {
      tick: r.order_price_round!,
      step: r.enable_decimal ? r.order_size_min! : 1,
      unit: decimal(r.quanto_multiplier!).toFixed(),
      minQty: r.order_size_min,
    },
    levels(b.bids),
    levels(b.asks),
  );
}
export function trader(leg: Leg): Trader {
  const client = new RestClient(credentials('gateio'), network);
  const symbol = leg.instrument;
  if (leg.market === 'spot')
    return {
      createTag: () => 't-' + randomBytes(12).toString('hex'),
      async openCount(cap) {
        const limit = Math.min(cap, 100);
        return countPage(
          await client.getSpotOrders({ currency_pair: symbol, status: 'open', limit }),
          limit,
          cap,
        );
      },
      async submit(o) {
        const r = await client.submitSpotOrder({
          currency_pair: symbol,
          type: 'limit',
          account: 'spot',
          side: o.side,
          amount: o.quantity,
          price: o.price,
          time_in_force: 'ioc',
          text: o.tag,
        });
        return { id: orderId(r.id) };
      },
      async fill(id) {
        const r = await client.getSpotOrder({ order_id: id, currency_pair: symbol });
        check(r.id === id, 'Order mismatch');
        if (r.status === 'closed' || r.status === 'cancelled')
          return decimal(r.amount).minus(decimal(r.left!, true)).toFixed();
      },
      cancel: (id) => client.cancelSpotOrder({ order_id: id, currency_pair: symbol }),
    };
  return {
    createTag: () => 't-' + randomBytes(12).toString('hex'),
    async openCount(cap) {
      const limit = Math.min(cap, 100);
      return countPage(
        await client.getFuturesOrders({ settle: 'usdt', contract: symbol, status: 'open', limit }),
        limit,
        cap,
      );
    },
    async submit(o) {
      const r = await client.submitFuturesOrder({
        settle: 'usdt',
        contract: symbol,
        size: exact(units(o.quantity, leg)) * (o.side === 'buy' ? 1 : -1),
        price: o.price,
        tif: 'ioc',
        text: o.tag,
      });
      return { id: orderId(r.id) };
    },
    async fill(id) {
      const r = await client.getFuturesOrder({ settle: 'usdt', order_id: id });
      check(orderId(r.id) === id, 'Order mismatch');
      if (r.status === 'finished')
        return filled(new D(r.size).abs().minus(new D(r.left!).abs()).toFixed(), leg);
    },
    cancel: (id) => client.cancelFuturesOrder({ settle: 'usdt', order_id: id }),
  };
}
