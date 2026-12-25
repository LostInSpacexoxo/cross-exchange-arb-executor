import { RestClient } from 'okx-api';
import {
  book,
  credentials,
  env,
  network,
  decimal,
  units,
  filled,
  only,
  orderId,
  countPage,
  type Context,
} from './common.js';
import { check } from '../settings.js';
import type { Leg, Trader } from '../types.js';

export async function snapshot(c: Context) {
  const instId = c.base + (c.spot ? '-USDT' : '-USDT-SWAP'),
    client = new RestClient({}, network);
  const [meta, depth] = await Promise.all([
    client.getInstruments({ instId, instType: c.spot ? 'SPOT' : 'SWAP' }),
    client.getOrderBook({ instId, sz: '50' }),
  ]);
  const r = only(meta, (v) => v.instId === instId && v.state === 'live');
  check(
    c.spot || (r.ctType === 'linear' && r.ctValCcy === c.base),
    'Expected base-denominated linear swap',
  );
  const unit = c.spot
    ? '1'
    : decimal(r.ctVal)
        .mul(decimal(r.ctMult || '1'))
        .toFixed();
  return book(
    c,
    instId,
    { tick: r.tickSz, step: r.lotSz, minQty: r.minSz, unit },
    depth[0].bids,
    depth[0].asks,
  );
}
export function trader(leg: Leg): Trader {
  const c = new RestClient({ ...credentials('okx'), apiPass: env('OKX_API_PASSPHRASE') }, network),
    instId = leg.instrument;
  return {
    async openCount(cap) {
      const limit = Math.min(cap, 100);
      return countPage(
        await c.getOrderList({
          instId,
          instType: leg.market === 'spot' ? 'SPOT' : 'SWAP',
          limit: String(limit),
        }),
        limit,
        cap,
      );
    },
    async submit(o) {
      const [r] = await c.submitOrder({
        instId,
        tdMode: leg.market === 'spot' ? 'cash' : 'cross',
        side: o.side,
        ordType: 'ioc',
        sz: units(o.quantity, leg),
        px: o.price,
        clOrdId: o.tag,
      });
      check(r.sCode === '0', 'Order rejected');
      return { id: orderId(r.ordId) };
    },
    async fill(id) {
      const r = only(await c.getOrderDetails({ instId, ordId: id }), (v) => v.ordId === id);
      if (['filled', 'canceled', 'mmp_canceled'].includes(r.state)) return filled(r.accFillSz, leg);
    },
    cancel: (id) => c.cancelOrder({ instId, ordId: id }),
  };
}
