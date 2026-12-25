# Cross-exchange arbitrage executor 0.1.0

## Goal

Ship an ESM library and CLI for keyless spot and linear perpetual depth comparisons and guarded sequential IOC execution.

## Decisions

- Install the ten published SDKs directly. Resolve public market identifiers, increments and contract multipliers before computing comparable base quantities. Treat USD, USDC and USDT as equal for estimates.
- Model both legs at the same base quantity. Apply fees, slippage and IOC limits conservatively and reject unsupported markets or insufficient depth.
- Default to simulation. Use only environment credentials in live mode, retain SDK attribution, and announce the Hyperliquid write implications.
- Journal plans and order intents durably before sending. Size the hedge from confirmed fills. Halt for reconciliation on ambiguous writes and record a flatten plan for confirmed residual exposure. Use sequential IOC and avoid account-wide cancellation.

## Acceptance criteria and tests

- All ten SDK adapters fetch depth and instrument rules. CLI scan, watch, plan and execute and typed library exports work from installed packages.
- Offline fixtures exercise market conversion, fee and depth arithmetic, caps, rounding, journal replay, broker attribution and two-leg IOC handling through local HTTP.
- Verify with typecheck, build, offline tests and packed/git consumer smoke tests. Provide an opt-in all-venue live public scan script. Do not contact production during development.

## Execution details

Reserve two open-order slots before sending the buy and recheck one slot before the hedge. Reprice both instruments inside the approved IOC limits on live entry. Persist each actual client tag, including SDK-generated prefixes. Resume acknowledged attempts by querying their venue order IDs. An intent without acknowledgement requires manual reconciliation. Known unmatched size yields a sell IOC recovery proposal with a fresh book and a reduce-only instruction for perpetuals.

Use Coinbase Global Derivatives for linear perpetuals and Advanced Trade for spot. Apply instrument tier ticks at the rounded price. Resolve the Hyperliquid BTC, ETH and SOL spot display names to UBTC, UETH and USOL through public metadata. Verify all twenty venue/market combinations and all ten SDKs' order attribution against loopback HTTP fixtures.
