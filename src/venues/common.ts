import { D } from '../decimal.js';
import { check } from '../settings.js';
import type { Book, Exchange, Market, Level, Leg } from '../types.js';

export type Num = string | number;
export interface Context {
  exchange: Exchange;
  market: Market;
  symbol: string;
  base: string;
  spot: boolean;
  at: number;
}
export interface Rules {
  tick: Num;
  step: Num;
  minQty?: Num;
  minUsd?: Num;
  unit?: Num;
}
export const network = { timeout: 8000 };
export function decimal(v: Num, zero = false) {
  check(
    (typeof v === 'string' || typeof v === 'number') && String(v).length < 80,
    'Missing decimal',
  );
  const d = new D(v);
  check(d.isFinite() && d.e <= 30 && d.e >= -30 && (zero ? d.gte(0) : d.gt(0)), 'Invalid decimal');
  return d;
}
export function increment(n: Num) {
  check(
    n !== '' && n != null && Number.isInteger(Number(n)) && Math.abs(Number(n)) <= 24,
    'Invalid precision',
  );
  return new D(10).pow(-Number(n)).toFixed();
}
export function book(
  c: Context,
  instrument: string,
  rules: Rules,
  bids: readonly (readonly Num[])[],
  asks: readonly (readonly Num[])[],
): Book {
  const unit = 'unit' in rules ? decimal(rules.unit!) : new D(1);
  function levels(rows: readonly (readonly Num[])[], side: number): Level[] {
    check(rows.length, 'Empty order book');
    return rows
      .map(([p, q]): Level => [decimal(p).toFixed(), decimal(q).mul(unit).toFixed()])
      .sort((a, b) => side * new D(a[0]).cmp(b[0]));
  }
  const b = levels(bids, -1),
    a = levels(asks, 1);
  check(new D(b[0][0]).lt(a[0][0]), 'Crossed order book');
  return {
    exchange: c.exchange,
    symbol: c.symbol,
    market: c.market,
    instrument,
    bids: b,
    asks: a,
    at: c.at,
    unit: unit.toFixed(),
    tick: decimal(rules.tick).toFixed(),
    step: decimal(rules.step).mul(unit).toFixed(),
    minQty: decimal(rules.minQty ?? 0, true)
      .mul(unit)
      .toFixed(),
    minUsd: decimal(rules.minUsd ?? 0, true).toFixed(),
  };
}
export function only<T>(rows: T[], match: (row: T) => boolean): T {
  const found = rows.filter(match);
  check(found.length === 1, 'Instrument or order unavailable');
  return found[0];
}
export function env(name: string) {
  const value = process.env[name];
  check(value && value.trim(), 'Missing ' + name);
  return value;
}
export function credentials(e: Exchange) {
  return {
    apiKey: env(e.toUpperCase() + '_API_KEY'),
    apiSecret: env(e.toUpperCase() + '_API_SECRET'),
  };
}
export function filled(size: Num, leg: Leg) {
  return decimal(size, true).mul(leg.unit).toFixed();
}
export function units(size: string, leg: Leg) {
  return decimal(size).div(leg.unit).toFixed();
}
export function exact(v: string) {
  const n = Number(v);
  check(
    Number.isFinite(n) && new D(n).eq(v) && Math.abs(n) <= Number.MAX_SAFE_INTEGER,
    'Quantity exceeds SDK precision',
  );
  return n;
}
export function countPage(rows: unknown[], limit: number, cap: number) {
  check(Array.isArray(rows), 'Unknown open-order count');
  return rows.length >= limit ? cap : rows.length;
}
export function orderId(v: unknown) {
  check(
    (typeof v === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(v)) ||
      (typeof v === 'number' && Number.isSafeInteger(v) && v > 0),
    'Unconfirmed order ID',
  );
  return String(v);
}
