# Polkaswap frontend performance and security

The largest measured improvement was in Explore Pools. Building the first ten
rows of a 1,000-pool fixture now takes one pass over the account positions.
The wallet also does less work between rate refreshes and validates both
the remote feed and saved reference rates. These changes cover the local
Vue frontend. Trading, signing and entitlement rules are unchanged.

## Work measured locally

| Scenario | Work counted | Before | After |
| --- | --- | ---: | ---: |
| 1,000 pools, 1,000 positions, first ten rows | Position address reads | 500,500 | 1,000 |
| Same pools with a common base token | Asset lookups | 2,000 | 1,001 |
| Same page | Decimal and suffix formatting calls | 6,000 | 60 |
| 256 tokens, initial list and one search | Transferable balance reads | 3,350 | 256 |
| Three synchronous wallet writes, 200 stored entries | Values read to check storage usage | 600 | 200 |
| 60 wallet polls before a scheduled refresh, unchanged valid rates | Cache parses and publications, each | 60 | 1 |

These counts describe work on synthetic inputs under Node 26.15.1. Browser
latency and live service throughput were not measured.

- [Explore Pools](../../src/features/explore/lib/poolsTable.ts#L58) indexes
  ordered pairs and preserves the first match for duplicate positions.
  It formats rows [after pagination](../../src/features/explore/pages/ExplorePoolsPage.vue#L236)
  using each asset's precision. All displayed fields on the first ten rows
  matched the earlier version. The helper benchmark used real FPNumber
  values, local formatters and a symbol comparator. The [mounted page test](../../tests/unit/features/explore/marketRefresh.spec.ts#L191)
  covers navigation, search and account filtering.
- The [token picker](../../src/components/shared/SelectAsset/SelectToken.vue#L287)
  groups funded tokens in one pass and reuses pin order during searches.
  The [fixture](../../tests/unit/components/shared/SelectAsset/SelectToken.spec.ts#L488)
  also checks changes to pins and balances.
- The [shell](../../src/app/shell/useAppShellBrowserEffects.ts#L31) checks final
  storage usage once in a microtask after a burst of writes. A counting proxy
  over 197 existing values and three fee keys measured enumeration by the real
  storage and shell code. [Tests](../../tests/unit/app/shell/useAppShellBrowserEffects.spec.ts#L59)
  cover dismissal and teardown.
- The [rate subscription](../../src/lib/soraneo-wallet/src/services/currency/index.ts#L67)
  still checks storage every 15 seconds. The [simulated clock test](../../tests/unit/lib/soraneo-wallet/services/currency.spec.ts#L75)
  verifies the first 60 ticks, the network refresh at minute 15 and a subsequent
  read of the persisted result. A changed value with an identical timestamp
  still reaches the wallet.

## Medium priority safeguards

### 1. Validate stored fiat reference rates

The old cache check accepted any finite rate field. The [cache reader](../../src/services/currency/rates.ts#L41)
now copies positive finite three-letter entries and requires a positive USD
rate and a valid fetch timestamp. DAI must equal one when present and is
required for dated provider snapshots. Legacy USD caches without a publication
date can still omit DAI. A replacement that fails across UTC midnight triggers
a fresh [age check](../../src/lib/soraneo-wallet/src/services/currency/index.ts#L49)
before any fallback. The existing three-day limits remain in force.
These checks validate format and age. They cannot establish the accuracy of
a plausible rate supplied by the provider or stored on the device.

### 2. Bound the rate download

The [fiat client](../../src/services/currency/rates.ts#L95) uses the
[stream reader](../../src/services/fetchBoundedJson.ts#L22) shared with
[Sorametrics](../../src/services/sorametrics.ts#L126). The reader checks
declared and actual body size, rejects malformed UTF-8, omits response
excerpts from JSON errors and releases the stream on cancellation.
The selected fiat limit is 256 KiB with ten seconds for the entire read.
A redirect, a larger payload or missing stream support follows the existing
failure and backoff path. Sorametrics retains its own limits. Requests omit
credentials and referrers and reject redirects. See the browser documentation
for [request options](https://developer.mozilla.org/en-US/docs/Web/API/RequestInit)
and [readable streams](https://developer.mozilla.org/en-US/docs/Web/API/Streams_API/Using_readable_streams).

## Lower priority safeguards

### 3. Retire superseded polling work

The [wallet store](../../src/stores/wallet/index.ts#L1357) replaces the
existing timer after the lazy service loads. Only one timer remains active
when two starts overlap. A detached subscription ignores both success and
failure of a pending read, so it cannot reset the current wallet to DAI.

### 4. Classify balances without numeric coercion

The picker gives funded priority only to a positive value accepted by the
[unsigned balance validator](../../src/lib/soraneo-wallet/src/util/assetAmount.ts#L6).
Invalid or missing balances remain visible with zero balances. Pins still
take precedence. This affects ordering only.

## Wallet types and table layout

The wallet now imports the runtime theme values used by the toggle and
converts between the app and wallet enums. The [network setter](../../src/stores/wallet/index.ts#L1098)
accepts the configured values `Dev`, `Test`, `Stage` and `Prod` exactly.
An unknown value clears the selected network. [Wallet tests](../../tests/unit/stores/wallet/index.spec.ts#L1430)
cover both theme directions and invalid network selection. The history
readers check record IDs before use. Wallet helpers accept the state fields
they read, so Vue's unwrapping of unrelated RxJS members no longer affects
their types. The tests use typed mocks and complete token balance fixtures.
The [wallet](../../src/stores/wallet/index.ts#L319) makes one mutable copy
of each read-only NFT blacklist for the SDK. This keeps the SDK source
identical to the version pinned by historical bot replays. A [regression
test](../../tests/unit/stores/wallet/index.spec.ts#L2152) verifies reuse
and replacement of that copy.

In WebKit, switching between Pools and Trade produced an observer error on
each of four transitions. The table initially measured 60 pixels tall.
When the first width reading arrived, the table switched from cards to rows
and inserted a 72-pixel header during the same observer delivery. Both pages
already set the card breakpoint to zero. [STable](../../src/lib/soramitsu-ui/components/Table/STable.vue#L231)
now keeps rows and headers mounted for non-positive breakpoints, including
before the first width reading. The [regression test](../../tests/unit/lib/soramitsu-ui/components/Table/STable.spec.ts#L23)
failed on the original code and checks that positive breakpoints still enable cards.

## Verification

Using the pinned Yarn 4.18.1 release, 186 wallet and service tests passed
across five files. A separate run passed 182 UI and integration tests across
27 files. All 13 translation tests passed. ESLint and Prettier passed on the
17 edited TypeScript and Vue files in the initial review.

The follow-up reproduced 125 TypeScript diagnostics, with 30 in the wallet
store, 81 in its tests and 14 in the token picker tests. The TypeScript
compiler now reports zero syntactic or semantic diagnostics across the
original 15 TypeScript files and six additional files, using the project's
compiler options and ambient declarations. This check excludes Vue
templates and other files outside that set.

The follow-up focused run passed 222 tests across 21 wallet, token picker
and table files. The wallet file passed all 106 tests after adding the
SDK list-copy test. ESLint, Prettier and whitespace checks passed.

The final production build completed in a separate output directory. The static
IPFS feature check found 45 route fragments and verified 8,452 relative
imports across 837 reachable modules. Rollup removed two misplaced annotations
from the Zod dependency.

Local WebKit loaded Swap under `/ipfs/polkaswap-e2e/`, opened the token
picker and accepted a filter. With an empty market response, Pools mounted
its table and pagination. A second run with a simulated indexer and currency
feed stored the expected DAI, USD and JPY rates of 1, 0.99 and 150. Remote
requests were intercepted. Populated lists and wallet balances were tested
with unit fixtures. No live service, wallet, signing or deployment was used.

The final build passed 16 WebKit page checks alternating Pools and Trade
at widths of 1,440, 390, 1,024 and 1,440 pixels. Both tables kept five
headers and a height of 132 pixels for 25 animation frames per check.
Direct browser listeners recorded zero page errors, console errors and
failed requests. The check captured raw events without the standard
browser checker's ResizeObserver exclusion.

### Full local Vitest run, 29–30 December

The [suite runner](../../scripts/testing/run-vitest-suite.mjs) stopped on a
failure in batch two. A temporary harness used the same runner to finish
the remaining batches, recording failures and keeping the configured
workers, isolation and timeouts. All 2,128 discovered files reported once
across 19 batches. The full run failed. All 211 tests in the nine edited
test files passed.

| Project | Files | Passed | Failed | Skipped |
| --- | ---: | ---: | ---: | ---: |
| Application | 1,248 | 18,427 | 124 | 87 |
| Scripts | 876 | 6,880 | 252 | 234 |
| Translation | 4 | 13 | 0 | 0 |
| **Total** | **2,128** | **25,320** | **376** | **321** |

The first retry covered all 151 affected files and the four translation
files. All 2,055 tests in the 36 application files passed. Across the
155 files, 3,249 tests passed, 23 failed and none were skipped. All
remaining failures were in 13 script files. Vitest reported test and
setup timeouts and a disk I/O error opening the migration relay's test
database. Free disk space dropped below 1 GiB during that batch.

After disk space recovered, `yarn test:unit --project unit-scripts` with
the 13 remaining file paths ran one worker. All 112 tests passed in
448 seconds with the original deadlines. Comparing each file's latest
result and test count against the original inventory confirms a pass
for every file and all **26,017 tests** across the runs. This includes
18,638 application tests, 7,366 script tests and 13 translation tests.
Those results required retries. They describe the original run before the
parallel suite changes below.

### Parallel suite follow-up, 30 December

The original 16-fork schedule used every available core before accounting
for Vite and the replay processes spawned inside test files. Some tests also
write and sync thousands of journal records. The [default runner](../../scripts/testing/run-vitest-suite.mjs)
now reserves half the available cores for other work. On this 16-core host
it runs one project at a time, with up to six file workers, separate queues
for journal writers and archive builders, and one file at a time for
deadline-sensitive subprocesses and tests that launch large pools.
The [test guide](../../tests/README.md) lists the limits.

- The animation test fixes the frame origin at an integer millisecond.
  The bid-delay test waits for lazy imports before resolving its controlled
  read. The capture fixtures advance their clocks on simulated source events,
  so syncing the local store cannot age a simulated receipt. Tests assert
  both a fresh 28 ms observation and expiry at 5.6 seconds.
- Three goal fixtures use one synthetic block per scheduled mark. All six
  episodes and 1,440 valuations per episode remain. The depth sweep shares
  launch reviews within each cohort and calculates a new ledger for every
  depth. Both policies at all 117 starts still contribute to each comparison
  with the ten archived CSV slices.
- The snapshot builders retain the real inputs and check their digests in
  private working trees. Across 42 sizing modes the filtered file inventories
  require 14,754 nested script copies, down from 31,584. The input filter
  tests avoid 3,330 unrelated spec copies while preserving the complete
  script and driver directories and their exclusion checks. A separate
  check built all 14 nested trees and verified 8,491 file digests.
- [Round-trip tests](../../tests/unit/features/bot-trading/quant-round-trip.spec.ts)
  use the single-recipe Practice API when checking named controls. Three
  balance checks now generate 20 preview rows instead of 350. They retain
  the same markets, costs, time ranges and exact balances. Full comparisons
  and exhaustive daily and hourly starts still run.
- The [forward comparison](../../scripts/bots/smart-grants.ts) calculates
  the seven sale scenarios it inspects. A regression test checks all seven
  against the full grant study. If a test loses its replay process, cleanup
  discards it and the next test starts with a healthy pool. A failed command
  is never resubmitted.
- Retry and Expiry repeated the same patch and module setup for every
  malformed control. Those cases timed out after 33 and 36 seconds in a
  later run. The [fixture](../../tests/unit/scripts/bots/fixtures/chronological-controls.ts)
  applies the original patches once per control matrix, verifies the
  resulting module digest and checks every comparator with fresh input.
  A remaining CLI call hit its own 12-second deadline while passing the
  ledger through a synchronous pipe. With a private file for stdin, the
  two focused cases finished in 1.35 and 0.96 seconds. The
  [archive check](../../tests/unit/scripts/bots/smart-retry-replay-evidence.spec.ts)
  verifies the original launchers and all other evidence in both studies.

Intermediate runs exposed capture-clock drift, snapshot and depth-sweep
timeouts, and eight 240-second timeouts across five replay files. During
the latter failures the one-minute host load average exceeded 350. A
subsequent run stopped on five timeouts in the round-trip file. A later
attempt exposed timeouts in Lifetime and Forward, followed by independent
cases failing because cleanup had left the grant worker pool empty.
Unrelated workloads can still exhaust CPU and disk capacity on a shared
machine. The runner leaves existing deadlines in force and reports failures.

#### Final single-pass result

On 30 December 2026, `node scripts/testing/run-vitest-suite.mjs` ran from
14:34:38 to 15:15:14 JST under Node 26.15.1, Yarn 4.18.1 and Vitest 4.1.12.
The default parallel schedule finished all 21 batches in **40 minutes
36 seconds** and exited with status 0. Each batch used isolated forks,
`--retry=0` and `--no-cache`. The 15-second test default, 30-second hook
default and existing case and subprocess deadlines were unchanged.

| Project | Files | Passed | Failed | Skipped |
| --- | ---: | ---: | ---: | ---: |
| Application | 1,248 | 18,693 | 0 | 0 |
| Scripts | 878 | 7,424 | 0 | 0 |
| Translation | 4 | 13 | 0 | 0 |
| **Total** | **2,130** | **26,130** | **0** | **0** |

The final log matched the independent Vitest inventory exactly once per
file and project. All 21 batch summaries agreed with the file totals. No
earlier results contributed to these counts. Checksums for the 32 tracked
runner, configuration, fixture and test inputs matched before and after
this invocation. ESLint, Prettier, TypeScript diagnostics for the edited
TypeScript files and the scoped whitespace check passed. This run covers
the three local Vitest projects and excludes the separate browser and live
network suites.
