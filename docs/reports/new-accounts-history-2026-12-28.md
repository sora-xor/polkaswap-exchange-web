# Pi New Accounts history for the 90-day Stats view

On December 28, 2026, the live Polkaswap Stats page displayed “Statistics unavailable”
for New accounts after selecting 3M. WebKit recorded 86 DAY rows, including 37 with
an unknown creation count. The 49 quantified rows accounted for 38 creations.
The rolling window crossed 91 UTC dates because it clipped both boundary days.
The five dates without DAY rows were October 26–30 UTC, during the SORA v2 halt.

## Reconstruction

The backfill counts finalized `System.NewAccount` events from every event phase.
Duplicate AccountId32 values within one block count once. A later recreation
counts again. No account identifiers are present in the API history manifest.
Participation and rewards data do not supply account creation counts.

| Inclusive block range | Blocks | Creations | Basis |
| --- | ---: | ---: | --- |
| 27,720,478–28,191,816 | 471,339 | 37 | Retained campaign proofs and a new decode of 723,798 events |
| 28,191,817–28,305,999 | 114,183 | 6 | New native state proofs and 139,099 events |
| 28,306,000–28,321,970 | 15,971 | 1 | Original creation seed and all 32 page receipts |
| 28,321,971–28,899,420 | 577,450 | 37 | Two independent read-only Kasumi snapshots |
| Total | 1,178,943 | 81 | 76 inside the tested 90-day window |

The first interval reproduced the November cold-verification commitments across
29,459 pages and verified the header chain and the runtime-specific event round trips.
The original native proof verification for that interval was retained. The second
interval used Pi's loopback archive and a fresh native replay of the Timestamp,
Events and runtime code proofs. It honored the recovery runtime substitution.
All 89,883 overlapping block hashes and millisecond timestamps matched the two-host
recovery records, as did all 2,640 event vectors retained there.

The [halt evidence](data-integrity-2026-11-09/finalized-halt-days.json) and the new
replay agree on consecutive blocks 28,191,817 and 28,191,818. Their timestamps
are 1792939560002 and 1793448666029 milliseconds. The browser can establish the
five zero days using the empty hourly interval and adjacent block anchors.
The API does not insert synthetic snapshots. Unknown ranges remain unavailable.

The two snapshots checked every newer atomic marker, its admission, timestamp
and parent link, and the original cursor coverage. Both matched the previous
handoff at block 28,899,420 and its immediate successor. The read-only projection
checks the original seed, cursor and terminal marker before using the sorted
sparse counts. Newer blocks continue through the live writer. The worker
seed, recovery admission, chain checkpoint, personal entitlement restrictions,
64 MiB operation budget and 500,000-block cold scan limit are unchanged.

## Release

The two changed runtime files are `dist/src/account-creation-coverage.js` and
`dist/src/graphql/resolvers.js`. The other 305 inventory files are inherited
from the [daily query fix](daily-new-accounts-2026-12-28.md), including the
[Kasumi upgrade](kasumi-head-2026-12-28.md). The frontend, IPFS origin and CDN
configuration are unchanged.

| Artifact | SHA-256 |
| --- | --- |
| Combined indexer patch against `ff45aeb518c5ce2abc57b1cdbc8f6b68d3a1feb8` | `17e0a78f80448fa634f742a76e71ffd45c853de5b7ddc714879784bf52dd0b15` |
| Original creation seed | `4ac3db4a95f428dd02340e920ef076f86094774d099c39558d2318e296090f8c` |
| Historical projection | `00f27074edd692a661e21a1ed0ae575e8039a9c0ca98e3c5eb13c97fc7bcaa24` |
| Source receipt | `210f1b7109c0240bf084e02332cf63a5c7885ee230468c17cd50bc93c0411ea1` |
| Release inventory | `6e238b4d1029d1cf8dd5000794db919f4cf994796cce40c6c334978885b97c19` |
| Controller inventory | `e44cb95bf4a80c200ebe97ad18be2ad0943e42f7cec131b2619b89d2e71f88f7` |
| `zz-123-creation-history.conf` | `36ee89b760191a19e2da14a9d377b35740026207f202c3e264749fad3ac82cba` |

The private operator directory `.pi-history-20261228` beside the indexer checkout
retains the patch, archive inputs, receipts and release scripts. A clean source
export plus the patch reproduced all 135 runtime JavaScript files. The TypeScript
build and 543 tests across 22 indexer suites passed. Additional offline checks
covered both replay intervals, their boundaries, installation, rollback, malformed
evidence, missing source markers, browser requests and the historical calendar.

## Rehearsal and verification

The rehearsal pinned generation 2,581,312 with nine copied runs, an independent
manifest and a separate writable log. One 22,404,926,598-byte immutable run was
mounted read-only. The service retained its 101 GiB startup reserve. No existing
backups or additional build outputs were removed for the backfill.

Both listeners matched finalized block 28,900,244 with zero lag before the
switch. The public probe through port 4040 matched block 28,900,248 and the
listener's successful GraphQL POST counter advanced from 204 to 206. WebKit 27.2
loaded the published site with a fresh profile and selected **3M** on
[Statistics](https://polkaswap.io/#/stats). During the handoff the card changed
from “Statistics unavailable” to **76**. The query returned 86 known DAY rows
and the five independently verified halt dates accounted for the rest.

The fixed control window ends at Unix second 1798424814. Its left boundary
is exclusive. The following totals were independently checked using the
browser's GraphQL documents from the Polkaswap origin.

| Window | Total | Calendar checks |
| --- | ---: | --- |
| 7 days | 3 | Eight dates agree with 169 hourly rows over two pages |
| 30 days | 20 | All 31 dates covered |
| 90 days | 76 | All 91 dates covered, including 34 with creations |

All 24 hourly rows for October 4 sum to three creations. All 24 for
September 30 sum to zero. Either a missing count or a missing halt anchor
fails the release check.

The permanent service reopened the original database on port 4039. It matched
the archive at block 28,900,288 with zero lag. The restored public route matched
block 28,900,289 and the successful GraphQL POST counter on port 4039 advanced
from 160 to 162. A fresh WebKit visit then showed **76** for the current 3M
window, with no unknown creation counts and no GraphQL errors on that query.
The separate rolling check ending at 1798430252 included the current date's
live markers and also returned 76.

At 03:59 UTC, the temporary unit, read-only bind and private copy were gone.
The production service held the original database and its own writable log.
The controller selected the same campaign proof and the admission timer and
read-only hold were active. The public Stats check reported block 28,900,294,
zero lag, Stats and history ready, and personal entitlements unavailable.

## Retention and rollback

The later [automatic snapshot release](new-accounts-refresh-2026-12-28.md)
supersedes this release's manual refresh requirement. The pinned projection
still ends at block 28,899,420. The current writer maintains cumulative counts
from 28,900,921, leaving a fixed 1,500-block interval to verify from markers.

If running the older backfill release without automatic snapshots, the API
must validate newer markers on cold requests. Refresh its audited projection
before 500,000 additional blocks accumulate (block 29,399,420), allowing extra
margin for boundary checks and cache validation. A refresh needs contiguous
authenticated marker evidence, a matching cursor, source receipts and the original
seed overlap. Keep the read limit in place.

For a rollback, retain the same database and Kasumi native module. Use the
controller's verified predecessor and private handoff procedure to restore
`zz-122-accounts.conf` as the final application override. This restores the
daily memory fix with its earlier history limit. Verify the active process,
database, archive, public endpoint and admission timer after any change.
