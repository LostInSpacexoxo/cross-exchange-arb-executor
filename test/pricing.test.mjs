import test from 'node:test';
import assert from 'node:assert/strict';
import { opportunities, buildPlan } from '../dist/pricing.js';
import { settings } from '../dist/settings.js';

const book = (exchange, asks, bids, step) => ({
  exchange,
  instrument: 'BTCUSDT',
  market: 'spot',
  symbol: 'BTC/USDT',
  asks,
  bids,
  tick: '0.1',
  step,
  minQty: '0.01',
  minUsd: '1',
  unit: '1',
  at: Date.now(),
});
const books = [
  book(
    'binance',
    [
      ['10', '5'],
      ['12', '10'],
    ],
    [['9', '15']],
    '0.2',
  ),
  book('bitget', [['17', '20']], [['16', '20']], '0.3'),
];
const opts = settings({
  exchanges: ['binance', 'bitget'],
  notionalUsd: 110,
  fees: { binance: 10, bitget: 20 },
  slippageBps: 1,
  limitBufferBps: 1,
  maxSlippageBps: 3000,
});
test('VWAP spends target buy budget and sells exactly the acquired size', () => {
  const [o] = opportunities(books, opts);
  assert.equal(o.quantity, '10');
  assert.equal(o.buyVwap, '11');
  assert.equal(o.sellVwap, '16');
  assert.equal(o.netUsd, '49.543');
});
test('plan rounds common size to the intersection of both lot grids', () => {
  const p = buildPlan(books, opts);
  assert.equal(p.quantity, '9.6');
  assert.equal(p.buy.price, '12.1');
  assert.equal(p.sell.price, '15.9');
});
test('caps, minimums, IOC edge and insufficient depth fail closed', () => {
  for (const patch of [
    { maxNotionalUsd: 109 },
    { maxOpenOrders: 1 },
    { maxSlippageBps: 5 },
    { minEdgeBps: 4000 },
  ])
    assert.throws(() => buildPlan(books, { ...opts, ...patch }));
  assert.throws(() => settings({ maxOpenOrders: 0 }));
  assert.throws(() => buildPlan([{ ...books[0], minUsd: '200' }, books[1]], opts));
  assert.deepEqual(opportunities(books, { ...opts, notionalUsd: 500 }), []);
});
test('a rounded IOC limit respects the price tier at the threshold', () => {
  const b = { ...books[0], priceTiers: [{ from: '12.1', tick: '0.5' }] };
  assert.equal(buildPlan([b, books[1]], opts).buy.price, '12.5');
});
