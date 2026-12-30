# Automatic New Accounts refresh on Pi

The Stats writer now records a cumulative New Accounts count with each finalized
SORA v2 block, including blocks with zero creations. A restart resumes from the
last committed block. There is no scheduled task, second writer or recurring
history export. The [backfill](new-accounts-history-2026-12-28.md) and the
[daily query memory fix](daily-new-accounts-2026-12-28.md) remain in use.

The subsequent [6M and 1Y backfill](new-accounts-year-2026-12-28.md)
extends the historical coverage and preserves this same snapshot sequence.

## What is counted

The existing finalized event decoder counts each account once per block for
`System.NewAccount`. The new code stores a sequence start, inclusive total and
versioned checksum in both the BLOCK and Stats cursor. They commit with the
same chain state and event marker in one Kasumi batch. The checksum binds the
values to the admission, seed, height, timestamp, block hashes and event count.
It detects mismatched fields. Finalized event coverage still supplies the
underlying evidence.

For a calendar range the API checks the coverage cursor, block at the head,
time boundaries and adjacent hashes. It subtracts cumulative totals only
within a verified sequence. The archive through 28,899,420 remains immutable.
The API reads intervening pre-upgrade markers with the existing bounded reader.
That interval stops growing once the first snapshot commits.

A missing or inconsistent prior checkpoint starts a new sequence at the
next covered block. The API can verify older intervals from the underlying
markers subject to the same 500,000-block limit. Intervals without enough
evidence remain unavailable. A loss of finalized event coverage still requires
investigation. Personal rewards and entitlements have separate requirements.

## Release

On December 28, 2026, the published configuration pointed to
[Pi GraphQL](https://pi.soramitsu.io/graphql) on the approved OVH host.
Release `pi-creation-refresh-20261228` lives under
`/srv/services/pi-stats-recovery-20261107`. It changes only
`dist/src/stats-recovery.js` and `dist/src/account-creation-coverage.js` from
the backfill release. The Kasumi module remains at
`8eef9cd0db6f66895a22be7da7a390edb0e13abe`. The original worker seed,
history file and source receipts are unchanged. No frontend, IPFS or Bunny
update was needed.

| Artifact | SHA-256 |
| --- | --- |
| Combined indexer patch against `ff45aeb518c5ce2abc57b1cdbc8f6b68d3a1feb8` | `87a56203f8dd09080a11609f74d8a1b008a0ad5b1049bd817bc00c472b0c2ab3` |
| Release inventory | `6780237e9f6c4ff833fdd2f716014dc3506432dd13d43753d7d56b689a76d060` |
| Controller inventory | `c1be00fbe17c65dc22678cad2c1a86515528a014af478eb6ce7bc16e42ef5513` |
| `zz-124-creation-refresh.conf` | `84f56dee9463625afefc663acae4b33bd32599058a597d32294858789dbc1642` |

The private operator directory `.pi-refresh-20261228` beside the indexer
checkout retains the patch, deployment scripts and check results. A clean
source export plus the patch reproduced all 135 runtime JavaScript files.
The Yarn build passed. The cold-window test exercised 1,296,000 blocks across
90 fully snapshotted days with no marker page scans. The native restart test
closed and reopened storage, retained the count across a quiet block and
advanced it on the next positive block. Further tests covered failed commits,
invalid checksums, coverage gaps and calendar cutoffs. Offline checks also
covered release preparation, rollback and independent snapshot validation.

The final Vitest runs split the 174 files into 23 focused suites, 24 storage
and integration suites run serially, and 127 other suites. They passed 587,
513 and 3,108 tests respectively. Three PostgreSQL suites skipped 92 tests
because `POSTGRES_TEST_DATABASE_URL` was unset. The initial shell umask
prevented a permission test from creating its deliberately non-private file.
The rerun used the standard 022 umask. All 14 preparation, 19 handoff and
43 offline audit checks passed.

## Rehearsal and handoff

The isolated writer used generation 2,585,427 with nine copied runs, separate
writable storage, and a read-only mount for the 22,404,926,598-byte immutable
run. Pi retained its 101 GiB free-space requirement. The controller verified
the original writer, database, startup settings and independent writable logs.

A detached read-only audit independently recalculated the totals and checksums
from the underlying markers. Two captures of the rehearsal database showed
the same sequence starting at 28,900,867. It advanced from 9 to 46 checkpoints
through 28,900,912. All 1,492 marker rows after the archive matched the
finalized links and the last checkpoint matched the cursor.

The candidate reached zero lag and passed fixed and rolling calendar checks.
The public probe matched block 28,900,919 and successful GraphQL POSTs on port
4040 increased from 226 to 229. During the permanent writer restart, WebKit
27.2 loaded [Statistics](https://polkaswap.io/#/stats) and selected **3M**.
The card displayed **76** for the window ending at Unix second 1798434353.
All 86 DAY rows had known counts. The separately verified five October halt
dates covered the remaining dates of the rolling interval.

The nginx configuration check warned about the checking process's 1,024
open-file limit. The live nginx master and worker both had a 65,536 limit,
above the configured 4,096 connections. No nginx limit was changed.

## Production verification

The permanent writer passed its checks on port 4039 at finalized block
28,900,960. The restored public route matched block 28,900,961 and the
listener's successful POST counter increased from 166 to 168. Both checks
reported zero lag. The same WebKit controls ending at 1798424814 returned
3, 20 and 76 for 7, 30 and 90 days. A fresh visit to the published 3M card
showed **76** through 1798434621 with no unknown creation counts or GraphQL
errors on the chart query. The rolling time window crosses 91 UTC dates.

Three detached captures independently verified the live sequence. The last
one followed removal of the rehearsal service and copy.

| Last finalized block | Consecutive automatic snapshots | Verified markers since the archive |
| ---: | ---: | ---: |
| 28,900,925 | 5 | 1,505 |
| 28,900,964 | 44 | 1,544 |
| 28,900,974 | 54 | 1,554 |

All three began at 28,900,921. The 1,500 earlier markers after the archive
remain readable without extending the archive. Each capture matched every
marker, its parent link and running total, the latest BLOCK and the cursor.
All post-archive blocks in the sample were quiet. Positive increments and
a restart with a nonzero total were exercised locally.

At 05:10 UTC the permanent worker held the original database inode 69732827
and its own writable log. Only ports 4039 and 4010 were listening among
the production and rehearsal API ports. The read-only hold and campaign
admission timer were active. The controller selected the original campaign
proof. The public Stats check at block 28,900,973 reported zero lag with
Stats and history ready. Personal entitlements remained unavailable.

## Operation and rollback

Keep the original creation seed and historical projection pinned. No
periodic replacement is required while this writer maintains finalized
coverage. Check the latest two BLOCKs and the cursor on a detached copy
if a refresh appears stalled. The sequence start should remain stable,
the checksum should change with height and the difference in totals should
equal the later block's creation count. A zero increment is valid. A
checksum mismatch or a new sequence warrants checking the underlying
markers and the writer logs before drawing conclusions about a missing day.

For rollback, use the controller's verified predecessor and isolated handoff
procedure. Restore `zz-123-creation-history.conf` as the last application
override on the same database and Kasumi module. Do not rewind the cursor
or copy the rehearsal database over production. Verify the writer, database,
admission timer, public API and the 3M card again. The predecessor ignores
the automatic snapshots and reinstates the earlier bounded scan for newer
blocks. Its manual refresh limit applies again.
