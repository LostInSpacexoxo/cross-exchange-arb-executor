import { SUPPORTED_EXCHANGES, type ScanOptions, type Settings } from './types.js';
export function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
export function settings(input: ScanOptions = {}): Settings {
  const fields = [
    'exchanges',
    'symbol',
    'market',
    'notionalUsd',
    'fees',
    'slippageBps',
    'minEdgeBps',
    'limitBufferBps',
    'maxSlippageBps',
    'maxOpenOrders',
    'maxNotionalUsd',
  ];
  check(
    Object.keys(input).every((k) => fields.includes(k)),
    'Unsupported scan option',
  );
  const spot = input.market !== 'perp';
  const s = {
    exchanges: [...SUPPORTED_EXCHANGES],
    symbol: 'BTC/USDT',
    market: 'spot' as const,
    notionalUsd: 100,
    slippageBps: 2,
    minEdgeBps: 1,
    limitBufferBps: 2,
    maxSlippageBps: 30,
    maxOpenOrders: 2,
    maxNotionalUsd: 1000,
    ...input,
    fees: {
      gateio: spot ? 20 : 5,
      kucoin: spot ? 10 : 6,
      coinbase: spot ? 120 : 6,
      hyperliquid: spot ? 17 : 15,
      kraken: spot ? 40 : 5,
      htx: spot ? 20 : 6,
      binance: spot ? 10 : 5,
      bybit: spot ? 10 : 6,
      okx: spot ? 10 : 5,
      bitget: spot ? 10 : 6,
      ...input.fees,
    },
  };
  check(['spot', 'perp'].includes(s.market), 'Expected spot or perp');
  s.symbol = s.symbol.toUpperCase();
  check(
    /^[A-Z0-9]{1,24}\/(USD|USDC|USDT)$/.test(s.symbol) &&
      !['USD', 'USDT', 'USDC'].includes(s.symbol.split('/')[0]),
    'Expected BASE/USD, BASE/USDC or BASE/USDT',
  );
  check(
    Array.isArray(s.exchanges) &&
      s.exchanges.length >= 2 &&
      s.exchanges.every((e) => SUPPORTED_EXCHANGES.includes(e)) &&
      new Set(s.exchanges).size === s.exchanges.length,
    'Select at least two distinct supported exchanges',
  );
  for (const [k, v] of Object.entries(s.fees)) {
    check(
      SUPPORTED_EXCHANGES.some((e) => e === k) && Number.isFinite(v) && v >= 0 && v < 10000,
      'Invalid taker fee',
    );
  }
  for (const v of [s.notionalUsd, s.maxNotionalUsd])
    check(Number.isFinite(v) && v > 0, 'Invalid notional');
  for (const v of [s.slippageBps, s.limitBufferBps, s.maxSlippageBps, s.minEdgeBps])
    check(Number.isFinite(v) && v >= 0 && v < 10000, 'Invalid basis points');
  check(Number.isSafeInteger(s.maxOpenOrders) && s.maxOpenOrders >= 1, 'Invalid open-order cap');
  return s;
}
