# Statistics TVL repair — 17 October 2026

The production Statistics page had a real TVL history gap. Restoring the RPC
endpoint did not restore these indexer values. The initial audit checked that
BLOCK records and aggregate bucket IDs existed; it missed null stock fields
inside existing aggregates. This report supplements the
[RPC recovery report](mof-rpc-recovery-2026-10-17.md).

All times below are UTC unless labeled Bangkok (UTC+7). The repair completed on
**2026-10-16 at 17:43:25.358 UTC**, which was **17 October at 00:43:25 Bangkok**.

## Diagnosis and scope

The browser uses `https://pi.soramitsu.io/graphql` on the approved Pi host,
`207.254.29.218`. Its `NetworkTvlQuery` filters for `liquidityUSD > "0"`, so rows
with missing liquidity disappear from the chart even when their bucket IDs and
flow values are present.

There were **439 affected aggregates at 404 distinct source blocks**:

| Type | Repaired rows | First source timestamp | Last source timestamp |
| --- | ---: | --- | --- |
| `DEFAULT` (five minutes) | 404 | 14 October 21:04:54 | 16 October 06:39:54 |
| `HOUR` | 33 | 14 October 21:59:54 | 16 October 05:59:54 |
| `DAY` | 2 | 14 October 23:59:54 | 15 October 23:59:54 |

The hourly chart gap corresponds to **15 October 04:59:54 through 16 October
12:59:54 Bangkok**. The complete repaired source range is **15 October 04:04:54
through 16 October 13:39:54 Bangkok**. The two daily rows represent the UTC
14 and 15 October buckets.

The missing fields were `liquidityUSD`, `poolLiquidityUSD`,
`orderBookLiquidityUSD`, `activePools`, `activeOrderBooks`, and `listedAssets`.
Catch-up processing can create flow-only network aggregates without historical
stock values. Its aggregate backfill skips existing IDs; this finding does not
mean it overwrote previously valid stock values. Transaction, volume, and fee
flows were already present.

Evidence: [inventory](../../output/repairs/network-stocks-20261017/statistics-api/missing-stock-summary.json)
and [reconstruction summary](../../output/repairs/network-stocks-20261017/statistics-api/final-summary.json).

## Historical reconstruction and guarded application

The collector reconstructed each observation from the **exact post-block state
at its original aggregate block**, using the SORA Nexus archive at
`https://mof2.sora.org/`. It qualified chain genesis, the reviewed history anchor,
finalized bounds, and source block hashes, heights, and timestamps. Complete
asset metadata, XYK pool reserves, and order-book state were retained. Each
queried order map was verified empty rather than assumed empty.

The pricing module matched the deployed pricing module in full, and the relevant
deployed liquidity aggregation functions matched. Independent recalculation of
all prices and six stock fields passed. All **406 source-file hashes** were
verified over exact retained file bytes: 404 affected sources and two intact
neighbor controls. Both controls matched all six stored stock values exactly.

The applied artifact SHA-256 is
`bd80b04b5c1e39cf27161ab66ed885187849edeaac27713161e5fadd55d8f203`.
See [artifact qualification](../../output/repairs/network-stocks-20261017/host/artifact-validation.json),
[deployed algorithm comparison](../../output/repairs/network-stocks-20261017/host/deployed-valuation/comparison.json),
and [retained source inputs](../../output/repairs/network-stocks-20261017/host/archive-stock-inputs.tar.gz).

The exact existing combined service, `system/org.sora.pi-indexer`, was verified
before stopping. It exited gracefully with status zero and released its database
lock at **17:43:24.305 UTC**. The existing service was bootstrapped again at
**17:43:25.427 UTC**. Its release, runner, configuration, and persistent database
were preserved; no frontend/IPFS publication or worker deployment occurred.

Before production writes, a native checkpoint and separate rehearsal checkpoint
were created on the approved host:

```text
/Users/administrator/apps/pi-indexer-recovery-20261009/repairs/network-stocks-20261017/checkpoint-before
/Users/administrator/apps/pi-indexer-recovery-20261009/repairs/network-stocks-20261017/checkpoint-rehearsal
```

The guarded module filled only absent/null values in the six stock fields. It
validated every target against its canonical `BLOCK` source, rejected conflicts,
and committed one atomic RocksDB batch. **Both rehearsal and production verified
all 439 complete target rows**, unchanged canonical sources, fresh-plan
idempotence, and unchanged `chainState`, `chainIdentity`, and intact controls.
It did not replay flows or rewind checkpoints. See the
[module and procedure documentation](../../../polkaswap-indexer/docs/network-stock-repair.md),
[production receipt](../../output/repairs/network-stocks-20261017/host/native-evidence/production-applied.json),
[rehearsal receipt](../../output/repairs/network-stocks-20261017/host/native-evidence/rehearsal-applied.json),
and [operation journal](../../output/repairs/network-stocks-20261017/host/native-evidence/operations.jsonl).

## Public and browser verification

The public service reported healthy, worker-ready, and startup-complete at
**17:45:10 UTC**, with one block of lag. Public queries then confirmed every
repaired stock matched the artifact and every non-stock target field was
unchanged. A separate active daily projection and live `flowThroughBlock`
metadata advanced naturally after restart; they were outside the repair targets.
Canonical `BLOCK` totals advanced from 2,013,186 to 2,013,230 while verification
ran, and the latest indexed height advanced to 28,071,705.

For the same fixed 36-hour query window, positive-TVL chart rows changed as
follows:

| Type | Before | After | Result |
| --- | ---: | ---: | --- |
| `HOUR` | 3 | 36 | No missing hourly buckets in the checked interval |
| `DAY` | 0 | 2 | Both affected daily observations restored |
| `DEFAULT` | 25 | 429 | 404 existing observations restored; three absent keys remain below |

The mounted Statistics page's 1D chart showed the full daily range after repair,
instead of approximately ten hours. The 1W chart showed the restored historical
detail where it previously joined distant observations with a straight line.
The browser's actual recorded TVL responses contained 24 hourly points for 1D
and 169 for 1W (including the current partial hour), with no missing hourly
buckets in either response series.
The official WebKit checks reached **Statistics - Polkaswap** at `/stats` and
**Swap - Polkaswap** at `/swap`, with mounted feature UI, the exact production
RPC endpoint verified, **zero failed requests**, and **zero console errors**.

Evidence: [public comparison](../../output/repairs/network-stocks-20261017/public-verification/comparison.json),
[readiness](../../output/repairs/network-stocks-20261017/host/readiness.json),
[browser summary](../../output/repairs/network-stocks-20261017/host/browser-summary.json),
[actual browser TVL responses](../../output/repairs/network-stocks-20261017/host/browser-tvl-summary.json),
[1D before](../../output/playwright/statistics-gap-20261017/stats-1d.png),
[1D after](../../output/playwright/statistics-gap-20261017/stats-1d-after.png),
[1W before](../../output/playwright/statistics-gap-20261017/stats-1w-before.png),
and [1W after](../../output/playwright/statistics-gap-20261017/stats-1w-after.png).

## Validation and remaining limits

The repair module's **33 focused tests** and TypeScript build passed. The first
full test run recorded 2,101 passed, 25 skipped, and six timeout failures in native
RocksDB/process suites. All six affected suites subsequently passed without code
changes: **64 tests**, with 120-second test/hook timeouts and two workers. This
was a targeted rerun, not a second complete suite run. Retained logs:
[initial full run](../../output/repairs/network-stocks-20261017/module-tests/full-yarn-test.log)
and [targeted rerun](../../output/repairs/network-stocks-20261017/module-tests/native-retry.log).

Three separate `DEFAULT` keys are absent at **16 October 06:45, 06:50, and
06:55 UTC** (**13:45, 13:50, and 13:55 Bangkok**). This missing-value repair
requires existing target documents and did not create those keys. The current
Statistics filters use hourly observations for 1D/1W and daily observations for
1M/3M/6M/1Y, so those separate five-minute gaps do not affect these chart filters.

No automatic historical stock reconstruction was deployed for future catch-up
processing. The repaired Statistics interval is verified; this report does not
claim that every possible indexer/API gap has been eliminated.
