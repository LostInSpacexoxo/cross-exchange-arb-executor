import http from 'node:http';
import { once } from 'node:events';
import { network } from '../../dist/venues/common.js';

// Inject a loopback-only transport below the SDK's real signing/attribution layer.
export async function redirectToLoopback(server) {
  server.listen(0, '127.0.0.1');
  server.unref();
  await once(server, 'listening');
  Object.assign(network, {
    proxy: false,
    transport: {
      request(options, cb) {
        return http.request(
          {
            method: options.method,
            path: options.path,
            headers: options.headers,
            host: '127.0.0.1',
            agent: false,
            port: server.address().port,
          },
          cb,
        );
      },
    },
  });
}

export async function marketServer() {
  const state = {
    writes: [],
    cancels: [],
    buyFill: '1',
    sellFill: '1',
    open: 0,
    unknown: false,
    resting: false,
    publicDown: false,
  };
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const path = url.pathname;
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const raw = Buffer.concat(chunks).toString();
    const params = Object.fromEntries(url.searchParams);
    const body = raw.startsWith('{')
      ? JSON.parse(raw)
      : Object.fromEntries(new URLSearchParams(raw));
    const input = { ...params, ...body };
    const symbol = 'BTCUSDT';
    let value;
    if (path.endsWith('/exchangeInfo'))
      value = {
        symbols: [
          {
            symbol,
            status: 'TRADING',
            filters: [
              { filterType: 'PRICE_FILTER', tickSize: '0.01' },
              { filterType: 'LOT_SIZE', minQty: '0.01', stepSize: '0.01' },
              { filterType: 'MIN_NOTIONAL', minNotional: '1' },
            ],
          },
        ],
      };
    else if (path.endsWith('/depth')) value = { asks: [['100', '10']], bids: [['99', '12']] };
    else if (path.endsWith('/openOrders')) value = Array(state.open).fill({});
    else if (path.endsWith('/order')) {
      if (req.method === 'POST') {
        state.writes.push({
          venue: 'binance',
          side: input.side,
          tif: input.timeInForce,
          quantity: input.quantity,
          tag: input.newClientOrderId,
        });
        value = { orderId: 101 };
      } else if (req.method === 'DELETE') {
        state.cancels.push(String(input.orderId));
        state.resting = false;
        value = { orderId: 101 };
      } else
        value = {
          orderId: 101,
          status: state.resting ? 'NEW' : 'EXPIRED',
          executedQty: state.buyFill,
        };
    } else {
      let data;
      if (path.endsWith('/symbols'))
        data = [
          {
            symbol,
            status: 'online',
            pricePrecision: '2',
            quantityPrecision: '2',
            minTradeAmount: '0.01',
            minTradeUSDT: '1',
          },
        ];
      else if (path.endsWith('/orderbook')) data = { bids: [['110', '10']], asks: [['111', '10']] };
      else if (path.endsWith('/unfilled-orders')) data = [];
      else if (path.endsWith('/place-order')) {
        state.writes.push({
          venue: 'bitget',
          side: input.side,
          tif: input.force,
          quantity: input.size,
          channel: req.headers['x-channel-api-code'],
        });
        if (state.unknown) {
          res.destroy();
          return;
        }
        data = { orderId: '202' };
      } else if (path.endsWith('/orderInfo'))
        data = [{ orderId: '202', status: 'cancelled', baseVolume: state.sellFill }];
      else {
        res.writeHead(404);
        res.end();
        return;
      }
      value = { code: '00000', data };
    }
    res.setHeader('content-type', 'application/json');
    if (state.publicDown && path.endsWith('/depth')) res.statusCode = 503;
    res.end(JSON.stringify(value));
  });
  await redirectToLoopback(server);
  return {
    state,
    close: async () => {
      delete network.transport;
      delete network.proxy;
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
