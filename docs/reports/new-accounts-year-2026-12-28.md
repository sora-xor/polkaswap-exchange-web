# New Accounts history for the 6M and 1Y charts

On December 28, 2026, the public [Statistics page](https://polkaswap.io/#/stats)
showed **145** for 6M and **413** for 1Y after the backfill. The 90-day
total remained **76**. All three rolling windows had zero unknown counts.

Polkaswap requests a rolling 180 days for **6M** and 365 days for **1Y**.
Both windows exclude the start second and include the end second. The two
partial days at the boundaries mean the windows usually cross 181 and 366
UTC dates. The prior [90-day backfill](new-accounts-history-2026-12-28.md)
began on September 21. The [automatic snapshots](new-accounts-refresh-2026-12-28.md)
continue to cover newly finalized SORA v2 blocks.

## What the browser was missing

On December 28, 2026, WebKit 27.2 showed “Statistics unavailable” for both
New Accounts cards. The 6M response had 164 DAY rows with 71 unknown creation
counts. The 1Y response had 211 DAY rows with 118 unknown counts. May 9–11
also used rolling aggregates that could not supply UTC daily counts.

The 1Y response omitted 132 dates from December 28, 2025 to May 8, 2026
and another 18 dates in June and July. The 6M response omitted 12 of those
summer dates. Both windows included the five October dates when the chain
halted. The API and browser keep using the two adjacent canonical blocks
and the empty hourly interval to verify that halt.

| Missing UTC dates | Inclusive heights replayed | Blocks | Creations |
| --- | --- | ---: | ---: |
| June 25 – July 9 | 26,673,679–26,861,324 | 187,646 | 2 |
| July 20–22 | 26,982,624–27,017,685 | 35,062 | 0 |

The summer intervals contained finalized blocks even though the calendar
inventory had no rows. The three-day zero follows from decoding every event.

## Evidence and counting

The earlier interval starts at 24,140,000. Its parent timestamp was
1766782662001 milliseconds and its final block, 27,720,477, is the
authenticated parent of the previous history. The retained archive was
queried only for the shared pre-recovery prefix. Each header was rehashed
and linked to the next one. The verifier walked the Timestamp.Now,
System.Events and runtime code paths from each state root. It reused
decoded trie nodes by content hash. It looked up each storage key under
the specific root for that block.

The executing parent's runtime selected the metadata for each block. Event
bytes had to round-trip through SCALE. The deployed counter and an independent
operator counted `System.NewAccount` across all phases, deduplicating each
AccountId32 within its block. A recreation in another block counts again.
The resulting API file contains sparse positive counts and coverage metadata.
It holds no account identifiers.

All 6,994 pages verified. Across 3,580,478 additional blocks, the two
decoders agreed on 334 creations in 312 blocks out of 8,248,399 events.
The replay used eight distinct runtime programs. The verifier also checked
48 selected block heights with the uncached implementation. The historical counts
from block 27,720,478 through 28,899,420 match the prior backfill exactly.

The independent [March source](burn-points-2026-11-09/earlier-burn-private-131072.json)
agreed on all 131,072 blocks from 25,135,163 through 25,266,234. The replay
matched the headers, ordered extrinsics roots, timestamps, runtime, raw events
and per-block creation counts. It found 23 creations across 204,071 events.
That comparison applies only to its overlap. It makes no claim about rewards
or personal entitlement history.

## Operations

The initial archive collection allowed four concurrent batches of 16 reads.
At 05:32:45 UTC the private gateway failed a periodic archive check and exited.
The live Stats worker disconnected and systemd stopped it at 05:32:55.
The gateway and worker restarted automatically. A local check confirmed
readiness and zero lag at 05:37:09, and the public endpoint confirmed zero
lag at 05:37:22. The logs did not establish the cause of the failed check.

The bulk reads were paused and resumed with two batches of at most eight
reads, leaving capacity for the shared service. The collector checks writer
readiness, lag, free space, available memory and host load. A detached audit
verified 377 uninterrupted automatic snapshots after the restart, including
the saved checkpoint from the earlier release. The same sequence began at
block 28,900,921. No cursor rewind or rewrite of stored DAY rows was needed.

## API behavior

The annual release changes only `dist/src/account-creation-coverage.js`
and `dist/src/graphql/resolvers.js`. It reads a complete, bounded DAY
inventory before pagination. The API checks the pinned historical source,
its terminal BLOCK, the worker seed and the current covered cursor.
It preserves a real calendar row with matching bounds and uses the audited
creation counts for its dates. Where the stored row is absent or rolling,
it can return a creation-only day from verified historical coverage.
Unsupported volume, fee, transaction, bridge and participation fields
stay null. Only bounded descending DAY queries requesting account creations
receive these additional rows. Their dates precede the recovery checkpoint's
UTC date.

The 64 MiB operation allowance, 4 MiB page limit and 500,000-block fallback
limit are unchanged. The existing writer, original Kasumi module, history
after September 21, recovery admission and personal entitlement restrictions
remain in place. No frontend, IPFS or Bunny update is required.

## Local verification

The indexer build passed. A clean export of
`ff45aeb518c5ce2abc57b1cdbc8f6b68d3a1feb8` plus the combined patch
reproduced all 135 runtime JavaScript files. Vitest reported 4,211 tests
passed in 171 suites. Three PostgreSQL suites skipped 92 tests because
`POSTGRES_TEST_DATABASE_URL` was unset. The private directory
`.pi-year-20261228` beside the indexer checkout retains the patch, archive
pages, replay and audit scripts, source receipts and WebKit observations.

The release checks passed 17 preparation tests, 22 synthetic cases, 22
handoff tests and nine offline browser tests. An independent snapshot
audit was exercised by 33 JavaScript and 17 Python tests.

## History and deployment files

The new Pi release is `pi-creation-year-20261228` under
`/srv/services/pi-stats-recovery-20261107`. Its inventory pins 307 files,
including the Kasumi module from [the indexer upgrade](kasumi-head-2026-12-28.md)
at `8eef9cd0db6f66895a22be7da7a390edb0e13abe`. The public site's
`env.json` selected [Pi GraphQL](https://pi.soramitsu.io/graphql).

| Artifact | SHA-256 |
| --- | --- |
| Combined indexer patch | `0067d29b41797529ac07f159f6930686435a367c93b2373e9c5637496d91d0ec` |
| Page ledger | `ba74d765fc03f6481adec39ed7b00e21f1f15b9dbecb79167aca58899da4775e` |
| Source receipt | `ef0acc98ac2b1b9fd9f0211d364954f70599feb052595490098ba72d405487e2` |
| Creation history | `58b55a5c7457bc6eee648ff6511c4fa92f019a910337f8b29d51acccde4c06b2` |
| Release inventory | `5bafd9b530d087f653ed86f6647f7b717b30ff918dc8faad295068ad950f3b6c` |
| Controller inventory | `51cd4d78ce4cd7660b2720b0f3ee366c1522213dba38beb2572436b6f96bb619` |
| `zz-125-creation-year.conf` | `f8fffd204333589e69819531864ba221f7f5dbb2b27e5b6dab1c462326664bc1` |

## Rehearsal and handoff

The private writer used generation 2,596,406 with nine copied runs, an
independent writable log and one read-only mount of 22,404,926,598 bytes.
The 101 GiB free-space check remained in effect. Both workers were ready at
block 28,902,679 with zero lag. The private writer passed the market API
checks and the fixed and rolling calendar comparisons.

The nginx configuration test passed with warnings about variable hash
sizing and the checking process's 1,024 open-file limit. The live master
and two sampled workers had a 65,536 limit for 4,096 configured connections.
No nginx tuning was changed.

At the switch, the public probe reached block 28,902,689 with zero lag.
Successful GraphQL POSTs on the isolated listener increased from 253 to
257. While the permanent writer restarted, WebKit 27.2 opened Statistics,
selected both ranges and matched both card totals to the history.
The permanent writer reached 28,902,729. After restoring the standard
route, the public probe verified 28,902,730 and the POST counter on port
4039 increased from 167 to 169. Both checks reported zero lag.

## Production checks

The fixed control ended at Unix second 1798424814. The independent rolling
API check ended at 1798445150. The totals matched at both cutoffs.

| Window | UTC dates touched | DAY rows | Pages | Unknown | New accounts |
| --- | ---: | ---: | ---: | ---: | ---: |
| 90 days | 91 | 86 | 1 | 0 | 76 |
| 6M | 181 | 176 | 2 | 0 | 145 |
| 1Y | 366 | 361 | 4 | 0 | 413 |

For each range, the five missing dates were October 26–30. The hourly query
returned no rows between adjacent blocks 28,191,817 and 28,191,818.
The checks also reconciled a positive day, a quiet day and the trailing
seven days with independent hourly counts. The seven-day total was three.

WebKit reopened the public page after the handoff. The 6M and 1Y requests
ended at 1798445260 and 1798445264 respectively. Both returned counts
through the latest indexed second 1798445244, with no unexplained dates,
legacy aggregates or GraphQL errors. A second visit allowed the separate
comparison requests to complete. The preceding 180 days had 262 creations.
The 6M card showed a 44.66% decrease. The preceding 365 days start outside
this history, so the 1Y card shows only its current total. Other network
metrics that lack evidence still show “Statistics unavailable.”

Each detached audit recalculated every marker after the historical cutoff,
the running totals and the snapshot checksums. Each sequence began at
block 28,900,921. The permanent writer reproduced the earlier saved
checkpoints and the rehearsal transcript through 28,902,678.

| Capture | Through block | Markers since historical cutoff | Automatic snapshots |
| --- | ---: | ---: | ---: |
| Before release | 28,901,297 | 1,877 | 377 |
| Isolated writer | 28,902,678 | 3,258 | 1,758 |
| Permanent writer | 28,902,736 | 3,316 | 1,816 |
| After cleanup | 28,902,748 | 3,328 | 1,828 |

Only the temporary service, mount and rehearsal copy were removed during
cleanup. At 08:08 UTC, the permanent writer held the original database
inode 69732827 and its writable log. The only API listeners checked that
remained were 4039 and the read-only hold on 4010. The campaign admission
timer was active and the controller retained the same proof. The public
status check matched block 28,902,748 with zero lag, Stats and history
ready, and personal entitlements unavailable.

## Operation and rollback

Keep the immutable history and source receipt pinned. The existing writer
extends the rolling windows as SORA v2 finalizes blocks. No scheduled
replay is required. For a regression, use the isolated handoff procedure
and the controller's verified predecessor. Restore
`zz-124-creation-refresh.conf` as the last application override on the
same Kasumi database. Keep the cursor intact. Verify the original database
lock, automatic snapshot continuity, admission timer, published endpoint
and 90-day card. This rollback restores the earlier history boundary
and removes the extended coverage for 6M and 1Y.
