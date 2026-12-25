# cross-exchange-arb-executor

Install the CLI globally or add the ESM library to a project. Requires Node.js 20 or later.

```sh
npm install -g github:LostInSpacexoxo/cross-exchange-arb-executor
npm install github:LostInSpacexoxo/cross-exchange-arb-executor
```

**Hyperliquid live-write notice. Live Hyperliquid writes can set the referral code `SIEBLY` and trigger main-wallet approval of a 0.1% builder fee.** The CLI also prints this notice to stderr on live execution. [Hyperliquid SDK](https://github.com/sieblyio/hyperliquid-api)

Scan spot or linear perpetual books, compare the cost of buying and selling the same base quantity, and plan two IOC limit orders. Market reads are keyless. Execution defaults to a dry-run. The package uses the Siebly SDKs because they make request signing, WebSocket reconnects and TypeScript types easy to use. This CLI polls REST depth through those SDKs. The SDKs supply their order attribution. The package has no telemetry or postinstall script.

## Scan and watch

```sh
cross-exchange-arb-executor scan --symbol BTC/USDT --market spot --notional-usd 250
cross-exchange-arb-executor scan --symbol ETH/USDT --market perp --exchanges kraken,okx,hyperliquid --fee-bps kraken=5 --slippage-bps 2
cross-exchange-arb-executor watch --symbol SOL/USDT --exchanges gateio,kucoin,bybit --min-edge-bps 5 --interval-ms 3000 --cycles 20 --output opportunities.jsonl
```

A scan walks asks until the USD budget is spent, then walks bids for the resulting base quantity on each other available venue. Net USD equals sell proceeds less buy cost, each venue's taker fee and a slippage allowance on each leg. Net bps is net USD divided by buy cost, times 10,000. Positive opportunities meeting the threshold are sorted by net bps and then by net USD. A pair with insufficient depth drops out. A failed venue appears in `unavailable`. Watch emits one JSON object per cycle, including empty results, and polls continuously when `--cycles` is omitted.

USD, USDC and USDT are valued at parity for these estimates. The symbol selects the base asset and a USD-equivalent comparison. Most venues use USDT. Coinbase uses USD spot and USDC linear perpetuals, Kraken uses USD, and Hyperliquid uses USDC. For Hyperliquid spot, BTC, ETH and SOL refer to UBTC, UETH and USOL. The adapter resolves the token pair and book identifier from spot metadata. Exposure to those tokens and deviations from quote parity affect realized profit. The model excludes funding, borrowing, transfers and rebalancing costs. [Hyperliquid market identifiers](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint)

## Plan and execute

```sh
cross-exchange-arb-executor plan --symbol BTC/USDT --market perp --exchanges binance,bybit,okx --notional-usd 250 --min-edge-bps 8 --limit-buffer-bps 2 --max-notional-usd 300 --max-slippage-bps 15 --max-open-orders 2 --journal session.jsonl
cross-exchange-arb-executor execute --symbol ETH/USDT --market spot --exchanges coinbase,kraken --notional-usd 100 --journal preview.jsonl
```

The plan records both native instrument names, base quantity, base units per contract, increments, minima and IOC limits. It rounds quantity down to the shared lot grid, then rounds the buffered marginal depth price up for the buy and down for the sell. Both legs must meet their minimums. The worst-case edge at the rounded limits must cover fees, estimated slippage and the requested spread. The slippage cap includes the move from the best quote through depth, the limit buffer, tick rounding and the estimated slippage allowance.

The planner reserves two order slots and checks the notional cap against the target and both proposed legs. Live preflight also counts existing working orders for the two markets, or a wider account scope where the SDK returns account-wide orders. Other trading processes can change those counts. The cap applies at submission planning time. Favorable price improvement can change the final proceeds.

Both commands journal their plans. To execute a particular saved plan, set `PLAN_ID` to its printed `id`. A resumed plan carries its own settings.

```sh
cross-exchange-arb-executor execute --resume "$PLAN_ID" --journal session.jsonl
cross-exchange-arb-executor execute --resume "$PLAN_ID" --journal session.jsonl --live
```

Only `--live` submits orders. Live entry refreshes both books and rules, checks both credentials and open-order counts, and enforces the approved quantity and price limits. The buy must reach a terminal state before a sell is sent. The hedge is rounded down from the confirmed buy fill. A recheck of capacity and a 15-second limit on the local book snapshot age guard the second submission. Prefund both venues for the planned sides. Spot sells require inventory. Perpetual orders use the venue's supported account/position mode (one-way where applicable, isolated for HTX and Bitget, cross for OKX). Reported fills are gross base quantities. Fees charged in base currency can change the inventory left after a hedge.

### Execution journal and recovery

Use the same journal for every invocation trading the same inventory. Its exclusive lock serializes execution. Each plan, order intent, acknowledgement, terminal cumulative fill, cancellation intent and outcome is appended as JSONL and flushed to disk. Only an exchange ID acknowledged for this execution can be cancelled.

- `complete` means the confirmed gross fills match. `unfilled` means the first IOC filled zero. Replaying a completed plan returns its recorded outcome.
- `unknown` means a write or its final fill could not be confirmed. Resume using the same ID and journal. An acknowledged order can be queried again. An intent without an acknowledgement requires operator reconciliation using the journaled client tag.
- `recovery-required` records the known unmatched quantity. When current depth, quantity rules and caps allow, it includes a sell IOC proposal on the buy venue and any untradeable dust. A perpetual recovery proposal is marked reduce-only. Recovery submission is manual.
- An unresolved execution blocks new live plans in that journal. Inspect venue order history, fills and balances before closing the incident and starting a new journal. A process crash can leave a `.lock` file containing its PID. Verify the owner has exited before removing a stale lock. Retain the journal for reconciliation. A torn final record stops execution.

CLI exit status is 0 for successful commands, 1 for invalid input or failed planning/preflight, and 2 for unknown exposure, required recovery, or a single scan with fewer than two available venues.

### Credentials and defaults

Supply credentials only in the environment. For each selected venue except Hyperliquid, use the uppercase exchange ID followed by `_API_KEY` and `_API_SECRET`, for example `GATEIO_API_KEY` and `GATEIO_API_SECRET`. KuCoin, OKX and Bitget also require `KUCOIN_API_PASSPHRASE`, `OKX_API_PASSPHRASE` and `BITGET_API_PASSPHRASE` respectively. HTX spot also requires `HTX_ACCOUNT_ID`. Coinbase uses a CDP key and its private signing key. Hyperliquid uses `HYPERLIQUID_PRIVATE_KEY`. Disable SDK HTTP tracing and Node debug logging for live execution.

These are configurable fee assumptions in bps. Use `--fee-bps venue=N` once per override. Hyperliquid defaults allow for the builder fee.

| Exchange | Spot | Perp | npm | GitHub |
| --- | ---: | ---: | --- | --- |
| gateio | 20 | 5 | [gateio-api](https://www.npmjs.com/package/gateio-api) | [sieblyio/gateio-api](https://github.com/sieblyio/gateio-api) |
| kucoin | 10 | 6 | [kucoin-api](https://www.npmjs.com/package/kucoin-api) | [sieblyio/kucoin-api](https://github.com/sieblyio/kucoin-api) |
| coinbase | 120 | 6 | [coinbase-api](https://www.npmjs.com/package/coinbase-api) | [sieblyio/coinbase-api](https://github.com/sieblyio/coinbase-api) |
| hyperliquid | 17 | 15 | [@siebly/hyperliquid-api](https://www.npmjs.com/package/@siebly/hyperliquid-api) | [sieblyio/hyperliquid-api](https://github.com/sieblyio/hyperliquid-api) |
| kraken | 40 | 5 | [@siebly/kraken-api](https://www.npmjs.com/package/@siebly/kraken-api) | [sieblyio/kraken-api](https://github.com/sieblyio/kraken-api) |
| htx | 20 | 6 | [@siebly/htx-api](https://www.npmjs.com/package/@siebly/htx-api) | [sieblyio/htx-api](https://github.com/sieblyio/htx-api) |
| binance | 10 | 5 | [binance](https://www.npmjs.com/package/binance) | [sieblyio/binance](https://github.com/sieblyio/binance) |
| bybit | 10 | 6 | [bybit-api](https://www.npmjs.com/package/bybit-api) | [sieblyio/bybit-api](https://github.com/sieblyio/bybit-api) |
| okx | 10 | 5 | [okx-api](https://www.npmjs.com/package/okx-api) | [sieblyio/okx-api](https://github.com/sieblyio/okx-api) |
| bitget | 10 | 6 | [bitget-api](https://www.npmjs.com/package/bitget-api) | [sieblyio/bitget-api](https://github.com/sieblyio/bitget-api) |

## Observed CLI output

Live keyless 10-exchange scans (production public order books, no credentials required):

```sh
cross-exchange-arb-executor scan --symbol BTC/USDT --market spot --notional-usd 250 --min-edge-bps 0
```

```json
{"symbol":"BTC/USDT","market":"spot","venues":["gateio","kucoin","coinbase","hyperliquid","kraken","htx","binance","bybit","okx","bitget"],"unavailable":[],"opportunities":[]}
```

```sh
cross-exchange-arb-executor scan --symbol BTC/USDT --market perp --notional-usd 250 --min-edge-bps 0
```

```json
{"symbol":"BTC/USDT","market":"perp","venues":["gateio","kucoin","coinbase","hyperliquid","kraken","htx","binance","bybit","okx","bitget"],"unavailable":[],"opportunities":[]}
```


From a built checkout, these commands use the offline suite's loopback HTTP server. The published SDKs read deterministic test books. The prices below are fixture prices.

```sh
node --import ./test/helpers/cli-market.mjs dist/cli.js scan --exchanges binance,bitget
```

```json
{"symbol":"BTC/USDT","market":"spot","venues":["binance","bitget"],"unavailable":[],"opportunities":[{"buy":"binance","sell":"bitget","quantity":"1","buyVwap":"100","sellVwap":"110","netUsd":"9.748","netBps":"974.8"}]}
```

The same books yield the following dry-run limits and estimated net USD at those limits.

```sh
node --import ./test/helpers/cli-market.mjs dist/cli.js execute --exchanges binance,bitget --journal preview.jsonl | node --input-type=module -e "let input='';for await(const chunk of process.stdin) input+=chunk;const {status,plan}=JSON.parse(input);console.log(JSON.stringify({status,quantity:plan.quantity,buyLimit:plan.buy.price,sellLimit:plan.sell.price,netUsd:plan.netUsd}))"
```

```json
{"status":"dry-run","quantity":"1","buyLimit":"100.02","sellLimit":"109.97","netUsd":"9.698012"}
```

## ESM library

```ts
import {
  scanArbOpportunities, planArbExecution, executeArbPlan,
  type ScanOptions,
} from 'cross-exchange-arb-executor';

const options: ScanOptions = {
  symbol: 'ETH/USDT', market: 'perp', exchanges: ['gateio', 'okx'],
  notionalUsd: 100, fees: { gateio: 5, okx: 5 }, minEdgeBps: 3,
};
const scan = await scanArbOpportunities(options);
if (scan.opportunities.length) {
  const plan = await planArbExecution(options);
  const preview = await executeArbPlan(plan, { journal: 'preview.jsonl' });
  console.log(preview.status, plan.id);
}
```

`SUPPORTED_EXCHANGES` contains the ten venue IDs. Monetary values, native increments and quantities in plans and results are decimal strings. Scanning returns normalized books, unavailable venues and ranked opportunities. Planning fetches a new snapshot and throws if no pair meets its limits.

## Verification

Run `npm ci`, `npm run typecheck`, `npm run build` and `npm test` from the checkout. `npm run verify:package` installs the tarball and local Git HEAD into separate temporary consumers and checks the CLI and ESM exports. `npm run test:live` is an opt-in public BTC perpetual scan that requires all ten venues to respond. It reads production market data and requires no credentials.

MIT licensed.
