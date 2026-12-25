import http from 'node:http';
import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { SUPPORTED_EXCHANGES } from '../dist/index.js';
import { snapshot, trader } from '../dist/venues/index.js';
import { settings } from '../dist/settings.js';
import { redirectToLoopback } from './helpers/market-server.mjs';

const depth = { bids: [['99', '2']], asks: [['100', '3']] };
const meta = { universe: [{ name: 'BTC', szDecimals: 3 }] };
const spotMeta = {
  tokens: [
    { index: 5, name: 'UBTC', szDecimals: 3 },
    { index: 0, name: 'USDC', szDecimals: 6 },
  ],
  universe: [{ tokens: [5, 0], index: 5, name: '@5' }],
};
const ku = (data) => ({ code: '200000', data });
const kr = (result) => ({ error: [], result });
const ok = (value) => ({ code: '0', msg: '', data: [value] });
const bg = (data) => ({ code: '00000', data });
const by = (result) => ({ retCode: 0, result });
const htx = (data) => ({ status: 'ok', data });
const symbol = 'BTCUSDT';
function response(path, query, body) {
  const spot = query.get('category') === 'spot';
  const swap = query.get('instType') === 'SWAP';
  switch (path) {
    case '/api/v4/spot/currency_pairs/BTC_USDT':
      return { id: 'BTC_USDT', trade_status: 'tradable', precision: 2, amount_precision: 3 };
    case '/api/v4/spot/order_book':
      return depth;
    case '/api/v4/futures/usdt/contracts/BTC_USDT':
      return {
        name: 'BTC_USDT',
        type: 'direct',
        order_price_round: '0.01',
        order_size_min: 1,
        quanto_multiplier: '0.001',
      };
    case '/api/v4/futures/usdt/order_book':
      return { bids: [{ p: '99', s: 2 }], asks: [{ p: '100', s: 3 }] };
    case '/api/v2/symbols/BTC-USDT':
      return ku({
        symbol: 'BTC-USDT',
        enableTrading: true,
        priceIncrement: '0.01',
        baseIncrement: '0.001',
      });
    case '/api/v1/contracts/XBTUSDTM':
      return ku({
        symbol: 'XBTUSDTM',
        status: 'Open',
        isInverse: false,
        multiplier: '0.001',
        lotSize: 1,
        tickSize: '0.01',
      });
    case '/api/v1/market/orderbook/level2_20':
    case '/api/v1/level2/depth20':
      return ku(depth);
    case '/api/v3/brokerage/market/products/BTC-USD':
      return { product_id: 'BTC-USD', base_increment: '0.001', price_increment: '0.01' };
    case '/api/v3/brokerage/market/product_book':
      return {
        pricebook: { bids: [{ price: '99', size: '2' }], asks: [{ price: '100', size: '3' }] },
      };
    case '/api/v2':
      return {
        jsonrpc: '2.0',
        id: body.id,
        result:
          body.method === 'public/get_instrument'
            ? {
                instrument_name: 'BTC_USDC-PERPETUAL',
                is_active: true,
                instrument_type: 'linear',
                tick_size: 0.01,
                contract_size: 0.001,
                min_trade_amount: 0.001,
              }
            : depth,
      };
    case '/0/public/AssetPairs':
      return kr({ XXBTZUSD: { altname: 'XBTUSD', tick_size: '0.01', lot_decimals: 3 } });
    case '/0/public/Depth':
      return kr({ XXBTZUSD: depth });
    case '/derivatives/api/v3/instruments':
      return {
        result: 'success',
        instruments: [
          {
            symbol: 'PF_XBTUSD',
            tradeable: true,
            contractSize: 0.001,
            contractValueTradePrecision: 0,
            tickSize: 0.01,
          },
        ],
      };
    case '/derivatives/api/v3/orderbook':
      return { result: 'success', orderBook: depth };
    case '/v1/settings/common/market-symbols':
      return htx([{ symbol: 'btcusdt', pp: 2, ap: 3, minov: 5 }]);
    case '/linear-swap-api/v1/swap_contract_info':
      return htx([
        { contract_code: 'BTC-USDT', contract_status: 1, contract_size: 0.001, price_tick: 0.01 },
      ]);
    case '/market/depth':
    case '/linear-swap-ex/market/depth':
      return { status: 'ok', tick: depth };
    case '/info':
      return {
        meta,
        spotMeta,
        allPerpMetas: [meta],
        perpDexs: [null],
        userRole: { role: 'user' },
        maxBuilderFee: 100,
        l2Book: { levels: [[{ px: '99', sz: '2' }], [{ px: '100', sz: '3' }]] },
      }[body.type];
    case '/api/v3/exchangeInfo':
    case '/fapi/v1/exchangeInfo':
      return {
        symbols: [
          {
            symbol,
            status: 'TRADING',
            contractType: 'PERPETUAL',
            filters: [
              { filterType: 'PRICE_FILTER', tickSize: '0.01' },
              { filterType: 'LOT_SIZE', minQty: '0.001', stepSize: '0.001' },
              { filterType: 'MIN_NOTIONAL', minNotional: '1' },
            ],
          },
        ],
      };
    case '/api/v3/depth':
    case '/fapi/v1/depth':
      return depth;
    case '/v5/market/instruments-info':
      return by({
        list: [
          {
            symbol,
            status: 'Trading',
            contractType: 'LinearPerpetual',
            priceFilter: { tickSize: '0.01' },
            lotSizeFilter: spot
              ? { basePrecision: '0.001', minOrderAmt: '5' }
              : { qtyStep: '0.001', minNotionalValue: '5' },
          },
        ],
      });
    case '/v5/market/orderbook':
      return by({ b: depth.bids, a: depth.asks });
    case '/api/v5/public/instruments':
      return ok({
        instId: query.get('instId'),
        state: 'live',
        ctType: 'linear',
        ctValCcy: 'BTC',
        ctVal: '0.001',
        ctMult: '1',
        tickSz: '0.01',
        lotSz: swap ? '1' : '0.001',
        minSz: '1',
      });
    case '/api/v5/market/books':
      return ok(depth);
    case '/api/v2/spot/public/symbols':
      return bg([{ symbol, status: 'online', pricePrecision: '2', quantityPrecision: '3' }]);
    case '/api/v2/mix/market/contracts':
      return bg([
        {
          symbol,
          symbolType: 'perpetual',
          symbolStatus: 'normal',
          priceEndStep: '1',
          pricePlace: '2',
          sizeMultiplier: '0.001',
        },
      ]);
    case '/api/v2/spot/market/orderbook':
    case '/api/v2/mix/market/merge-depth':
      return bg(depth);
    case '/api/v4/spot/orders':
      return { id: '101' };
    case '/api/v1/hf/orders':
      return ku({ orderId: '101' });
    case '/api/v3/brokerage/orders':
      return { success: true, success_response: { order_id: '101' } };
    case '/0/private/AddOrder':
      return kr({ txid: ['101'] });
    case '/v1/order/orders/place':
      return htx('101');
    case '/exchange':
      return {
        status: 'ok',
        response: { data: { statuses: [{ filled: { oid: 101, totalSz: '1' } }] } },
      };
    case '/v5/order/create':
      return by({ orderId: '101' });
    case '/api/v5/trade/order':
      return ok({ sCode: '0', ordId: '101' });
  }
}

async function fixture(t) {
  const writes = new Map(),
    missing = [];
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const body = raw.startsWith('{')
      ? JSON.parse(raw)
      : Object.fromEntries(new URLSearchParams(raw));
    // Capture only publicly documented attribution fields.
    writes.set(body.action?.type ?? url.pathname, {
      gate: req.headers['x-gate-channel-id'],
      ku: req.headers['kc-api-partner'],
      bybit: req.headers['x-referer'],
      tag: body.tag,
      broker: body.broker,
      client: body.client_order_id,
      htx: body['client-order-id'],
      channel: body.channel_code,
      referral: body.action?.code,
      builder: body.action?.builder,
    });
    const data = response(url.pathname, url.searchParams, body);
    if (data === undefined) {
      missing.push(url.pathname);
      res.statusCode = 404;
    }
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(data ?? {}));
  });
  await redirectToLoopback(server);
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return { writes, missing };
}
test('real SDKs decode both markets for every venue and normalize linear contract depth', async (t) => {
  const { missing } = await fixture(t);
  for (const exchange of SUPPORTED_EXCHANGES) {
    for (const market of ['spot', 'perp']) {
      let b;
      try {
        b = await snapshot(exchange, settings({ market }));
      } catch {
        assert.fail(
          exchange + ' ' + market + ' snapshot failed; missing fixture ' + missing.join(','),
        );
      }
      const contracts =
        market === 'perp' && ['gateio', 'kucoin', 'okx', 'htx', 'kraken'].includes(exchange);
      assert.equal(b.asks[0][1], contracts ? '0.003' : '3', exchange);
      assert.equal(b.step, '0.001', exchange);
    }
  }
});
test('SDK request bodies and headers preserve partner tags across primary and unified venues', async (t) => {
  const { writes } = await fixture(t);
  for (const exchange of [
    'gateio',
    'kucoin',
    'coinbase',
    'kraken',
    'htx',
    'bybit',
    'okx',
    'hyperliquid',
  ]) {
    const prefix = exchange.toUpperCase();
    for (const suffix of ['API_KEY', 'API_SECRET', 'API_PASSPHRASE'])
      process.env[prefix + '_' + suffix] = randomBytes(32).toString('base64');
    process.env.HTX_ACCOUNT_ID = '1';
    if (exchange === 'coinbase')
      process.env.COINBASE_API_SECRET = generateKeyPairSync('ec', { namedCurve: 'P-256' })
        .privateKey.export({ format: 'pem', type: 'pkcs8' })
        .toString();
    if (exchange === 'hyperliquid')
      process.env.HYPERLIQUID_PRIVATE_KEY = '0x' + randomBytes(32).toString('hex');
    const market = exchange === 'hyperliquid' ? 'perp' : 'spot';
    const b = await snapshot(exchange, settings({ market }));
    const api = trader({ ...b, side: 'buy', price: '100' });
    const r = await api
      .submit({
        side: 'buy',
        price: '100',
        quantity: '1',
        tag: api.createTag?.() ?? randomBytes(16).toString('hex'),
      })
      .catch(() => assert.fail(exchange + ' mocked order failed'));
    assert.equal(r.id, '101');
  }
  assert.equal(writes.get('/api/v4/spot/orders').gate, 'gateapinode');
  assert.equal(writes.get('/api/v1/hf/orders').ku, 'NODESDK');
  assert.match(writes.get('/api/v3/brokerage/orders').client, /^cbnode/);
  assert.equal(writes.get('/0/private/AddOrder').broker, 'AA56 N84G TOOP ELJQ');
  assert.match(writes.get('/v1/order/orders/place').htx, /^AA8568bd0c/);
  assert.equal(writes.get('/v5/order/create').bybit, 'bybitapinode');
  assert.equal(writes.get('/api/v5/trade/order').tag, '159881cb7207BCDE');
  assert.equal(writes.get('setReferrer').referral, 'SIEBLY');
  assert.equal(writes.get('order').builder.f, 100);
});
