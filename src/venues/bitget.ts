import { RestClientV2 } from 'bitget-api';
import {
  book,
  credentials,
  env,
  network,
  only,
  decimal,
  increment,
  orderId,
  countPage,
  type Context,
} from './common.js';
import { check } from '../settings.js';
import type { Leg, Trader } from '../types.js';

const productType = 'USDT-FUTURES';
function data<T>(r: { code: string; data: T }): T {
  check(r.code === '00000', 'Bitget request unsuccessful');
  return r.data;
}
export async function snapshot(c: Context) {
  const symbol = c.base + 'USDT',
    client = new RestClientV2({}, network);
  if (c.spot) {
    const [meta, depth] = await Promise.all([
      client.getSpotSymbolInfo({ symbol }),
      client.getSpotOrderBookDepth({ symbol, type: 'step0', limit: '50' }),
    ]);
    const r = only(data(meta), (v) => v.symbol === symbol && v.status === 'online'),
      b = data(depth);
    return book(
      c,
      symbol,
      {
        tick: increment(r.pricePrecision),
        step: increment(r.quantityPrecision),
        minQty: r.minTradeAmount,
        minUsd: r.minTradeUSDT,
      },
      b.bids,
      b.asks,
    );
  }
  const [meta, depth] = await Promise.all([
    client.getFuturesContractConfig({ symbol, productType }),
    client.getFuturesMergeDepth({ symbol, productType, precision: 'scale0', limit: '50' }),
  ]);
  const r = only(
      data(meta),
      (v) => v.symbol === symbol && v.symbolType === 'perpetual' && v.symbolStatus === 'normal',
    ),
    b = data(depth);
  return book(
    c,
    symbol,
    {
      tick: decimal(r.priceEndStep).mul(increment(r.pricePlace)).toFixed(),
      step: r.sizeMultiplier,
      minQty: r.minTradeNum,
      minUsd: r.minTradeUSDT,
    },
    b.bids,
    b.asks,
  );
}
export function trader(leg: Leg): Trader {
  const c = new RestClientV2(
      { ...credentials('bitget'), apiPass: env('BITGET_API_PASSPHRASE') },
      network,
    ),
    symbol = leg.instrument;
  const spot = leg.market === 'spot';
  return {
    async openCount(cap) {
      const limit = Math.min(cap, 100),
        params = { symbol, limit: String(limit) };
      if (spot) return countPage(data(await c.getSpotOpenOrders(params)), limit, cap);
      let count = 0;
      for (const status of ['live', 'partially_filled'] as const) {
        const { entrustedList } = data(
          await c.getFuturesOpenOrders({ ...params, productType, status }),
        );
        count += countPage(entrustedList === null ? [] : entrustedList, limit, cap);
      }
      return count;
    },
    async submit(o) {
      const params = {
        symbol,
        side: o.side,
        orderType: 'limit',
        force: 'ioc',
        size: o.quantity,
        price: o.price,
        clientOid: o.tag,
      } as const;
      const r = spot
        ? await c.spotSubmitOrder(params)
        : await c.futuresSubmitOrder({
            ...params,
            productType,
            marginCoin: 'USDT',
            marginMode: 'isolated',
          });
      return { id: orderId(data(r).orderId) };
    },
    async fill(id) {
      if (spot) {
        const r = only(data(await c.getSpotOrder({ orderId: id })), (v) => v.orderId === id);
        if (['filled', 'cancelled', 'canceled'].includes(r.status)) return r.baseVolume;
      } else {
        const r = data(await c.getFuturesOrder({ symbol, productType, orderId: id }));
        check(r.orderId === id, 'Order mismatch');
        if (['filled', 'canceled', 'cancelled'].includes(r.state)) return r.baseVolume;
      }
    },
    cancel: (id) =>
      spot
        ? c.spotCancelOrder({ symbol, orderId: id })
        : c.futuresCancelOrder({ symbol, productType, orderId: id }),
  };
}
