# Polkaswap frontend performance and security review

The wallet can now start its live price subscription even if the optional Sorametrics feed stalls. The client checks the configured destination before sending an account request, limits each response and validates display values. Swap and wallet list changes also reduce waiting and repeated work. This review covers the changed frontend paths in the local checkout. It does not certify the deployed site, third-party services or the entire repository.

## Medium priority

### 1. Bound fallback reads and preserve live updates — addressed

The wallet awaits an initial price read before it subscribes to updates in [the wallet store](src/stores/wallet/index.ts#L924). Previously only bridge pages had a deadline, and all three reads buffered the entire JSON response. A stalled price response could hold up the subscription indefinitely.

[The shared request function](src/services/sorametrics.ts#L180) now sets a default 10-second deadline through the last chunk. [The reader](src/services/sorametrics.ts#L138) checks declared size and counts actual bytes, even if the header is missing or the response is compressed. Limits are 4 MiB for all tokens and 1 MiB for recent blocks or one bridge page. Invalid input yields no partial result. Timeout and cancellation release the stream. A malformed JSON error omits the response content.

The limits are frontend defaults chosen for this change. A larger response or a client without readable response streams will leave that feed unavailable. The [wallet integration test](tests/unit/stores/wallet/index.spec.ts) checks that a stalled fallback still leads to a live subscription with no invented prices. The [service tests](tests/unit/services/sorametrics.spec.ts) cover cancellation, split UTF-8 characters and oversized streams. See [MDN on streaming fetch responses](https://developer.mozilla.org/en-US/docs/Web/API/Fetch_API/Using_Fetch#streaming_the_response_body).

### 2. Validate REST destinations and minimize request data — addressed

Bridge history includes the account address in the request path. [The endpoint resolver](src/utils/indexerEndpoint.ts#L4) accepts a direct HTTPS base with an optional path prefix. Invalid bases disable the optional feed in [the store](src/stores/wallet/index.ts#L1113). The client checks the base again before constructing requests. It uses `credentials: 'omit'`, `redirect: 'error'` and `referrerPolicy: 'no-referrer'` in [the fetch options](src/services/sorametrics.ts#L210). The configured service still receives the queried account address. Operators must choose a trusted endpoint. See [MDN on fetch request options](https://developer.mozilla.org/en-US/docs/Web/API/RequestInit#redirect).

## Lower priority

### 3. Reject ambiguous links and malformed display data — addressed

[The shared external link helper](src/utils/externalLinks.ts#L31) rejects embedded credentials, missing authorities, backslashes and embedded control characters. The existing explicit development option for local HTTP links remains available. This check constrains syntax and scheme. It does not attest to a destination's reputation. See [Vue guidance for URL bindings](https://vuejs.org/guide/best-practices/security.html#url-injection).

[The Sorametrics parsers](src/services/sorametrics.ts#L70) skip invalid IDs and reserved object keys before converting quotes. They parse bounded decimal strings, including scientific notation, using BigNumber and FPNumber. Precision already lost in a JSON numeric literal cannot be recovered. Providers should send precise quotes as decimal strings. Block heights accept only safe nonnegative integers or digit strings, so empty values and booleans cannot become block zero. The optional feed keeps its existing positive-price rule. The primary indexer's zero and unavailable states, settlement verification and entitlement checks are unchanged.

## Performance evidence

| Path | Observed change | How it was checked |
| --- | --- | --- |
| [Swap route checks](src/features/swap/services/readiness.ts#L23) | One verified route releases the wait. Four per-exchange timers became one deadline. | With one stalled exchange and three immediate positive replies, the previous form waited 15 seconds. The new form resolved before advancing the simulated clock. The same RPCs are started. |
| [Wallet ordering](src/lib/soraneo-wallet/src/components/walletAssetsOrder.ts#L2) | Stable grouping uses one set lookup per asset. Reordering consumes visible rows by index. | For 1,000 assets with every fourth pinned, 9,548 array membership checks became 1,000 set lookups. Two runs measured median ordering times of 2.49–3.83 ms before and 0.03–0.07 ms after. |
| [Wallet filtering](src/lib/soraneo-wallet/src/components/WalletAssets.vue#L449) | Disabled filters skip classification and balance conversions. | Component tests count zero conversions during filtering with the zero-balance filter off. Hidden rows and rows rejected by earlier filters stay excluded. |
| [Virtual asset list](src/lib/soraneo-wallet/src/components/AssetList.vue#L188) | A post-render watcher replaces recurring readiness polling. | The vendored scroller with simulated dimensions measured once for simultaneous size and asset changes. Unmounting before readiness left zero timers. |

The ordering benchmark ran on Node 26.15.1 with distinct 32-byte hex addresses, 10 warm-ups and 51 timed iterations per run. It includes set construction, checks identical output and excludes browser rendering. Timing varies with host load. The [ordering test](tests/unit/lib/soraneo-wallet/components/walletAssetsOrder.spec.ts) checks the deterministic lookup count.

## Offline bot replay

The first full unit run stopped at the [168-hour replay](tests/unit/features/bot-trading/quant-round-trip.spec.ts#L967) after 130.7 seconds against a 90-second deadline. In a Node CPU profile of the six-week offline XOR/DAI fixture, 64% of 13,074 samples fell in [quote-target.ts](src/features/bot-trading/quote-target.ts) and 17% in [quant-loop.ts](src/features/bot-trading/quant-loop.ts).

For the five historical Dynamic policies, the ledger reuses rejected quotes for overlapping starts only when the market, decision rules, costs, clock interval and relevant ledger state match. It never reuses a fill or a rejection that depended on the session's opening lot cap. Explicit scenarios and live policies retain their own execution paths. The original [frozen replay source](docs/reports/smart-pairs/sources/quant-loop.ts.txt) matches the [study checksum](docs/reports/smart-pairs/protocol.lock.json#L8). The study lock, scorer and results are unchanged.

The offline test assigns contiguous starts to at most eight workers. Each evaluates the complete ledger against its original archive. The four policies still cover 22,184 weekly and 20,840 fortnightly simulations. Their six exact totals and the no-inventory check for every start passed in 5.92 and 5.09 seconds respectively on the focused rerun. In a repeat of the entire 156-file application group, all 1,912 tests passed and the two comparisons took 4.51 and 3.57 seconds. Both limits remain 90 seconds. Host contention varied during the runs, so these times are individual measurements. Five additional cases compare full output against explicit next-hour execution with shifted dates and different costs.

## Initial local verification

- The focused unit run passed 549 tests in 49 files. After test-only typing changes, the two wallet component suites passed again. All 13 translation checks passed.
- ESLint, Prettier and whitespace checks passed on the changed source and tests. A TypeScript compiler comparison on 14 changed TypeScript files found the same 120 diagnostics before and after, including 30 in the wallet store. This comparison excludes Vue templates.
- The production build succeeded in a separate output directory. Static feature parity found 45 route fragments and verified 8,441 relative imports across 836 reachable modules. The three relative entry assets were present. These checks used local files and mocked services. No deployment or live wallet test was performed.
- The full `yarn test:unit --bail=1` run stopped at the replay timeout above. The isolated retry also exceeded 90 seconds under heavy system load. The remaining unit files and the script project were not validated by this run.

## Follow-up suite results

The run across all 1,247 application files and 868 script files reported 95 application failures, 271 script failures and seven runner errors before retries. The full run overlapped the replay edits. The final replay group passed as described above. All 13 translation checks passed, and the follow-up build verified 45 routes, 836 modules and 8,453 relative imports. Remaining failures include older research source checks, a missing Burn test mock export, timeouts and source-map errors. No timeouts or research checksums were changed.
