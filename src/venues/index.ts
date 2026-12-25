import * as gateio from './gateio.js';
import * as kucoin from './kucoin.js';
import * as coinbase from './coinbase.js';
import * as hyperliquid from './hyperliquid.js';
import * as kraken from './kraken.js';
import * as htx from './htx.js';
import * as binance from './binance.js';
import * as bybit from './bybit.js';
import * as okx from './okx.js';
import * as bitget from './bitget.js';
import type { Exchange, Leg, Settings } from '../types.js';
import { check } from '../settings.js';

const venues = { gateio, kucoin, coinbase, hyperliquid, kraken, htx, binance, bybit, okx, bitget };
const traceFlags = [
  'GATETRACE',
  'KUCOINTRACE',
  'CBTRACE',
  'KRAKENTRACE',
  'HTXTRACE',
  'BYBITTRACE',
  'BITGETTRACE',
  'NODE_DEBUG',
  'DEBUG',
];
const tracing = () => traceFlags.some((name) => Boolean(process.env[name]));
const startedWithTracing = tracing();
export function trader(leg: Leg) {
  check(
    !startedWithTracing && !tracing(),
    'Disable SDK and Node debug tracing before live execution',
  );
  return venues[leg.exchange].trader(leg);
}
export function snapshot(exchange: Exchange, s: Settings) {
  return venues[exchange].snapshot({
    exchange,
    symbol: s.symbol,
    base: s.symbol.split('/')[0],
    spot: s.market === 'spot',
    market: s.market,
    at: Date.now(),
  });
}
