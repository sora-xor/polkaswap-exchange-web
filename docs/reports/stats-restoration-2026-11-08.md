# Polkaswap production Stats recovery, 8 November 2026

Production live indexing is restored. The daily and monthly Volume and Fees
charts have complete coverage in the verified windows. The yearly charts show
163 verified days and 203 gaps. The [public Stats page](https://polkaswap.io/#/stats)
was verified in WebKit after the final cache purge.

The public Stats page uses `https://pi.soramitsu.io/graphql`. On 8 November at
11:16 UTC nginx on the approved OVH origin switched that endpoint to the
canonical live indexer on loopback port 4039. At 11:20 UTC the persistent nginx
egress allowlist was updated to permit the nginx service user to reach that port.

The indexer replayed the canonical suffix into a separate database and verified
it against finalized chain headers. The original read-only recovery database at
height 28,191,816 is retained separately on port 4010. The new live worker is
enabled on boot. New-account and entitlement history remain uncertified. The
API continues to report those capabilities as unavailable.

## Public verification

- A 148-second check observed 14 samples, nine reconciled core checkpoints and
  the indexed height advancing from 28,288,708 through 28,288,732. All eight
  Stats query shapes passed for the current and previous 24-hour windows.
- WebKit matched all four one-day charts against GraphQL responses. At the time
  of verification the page showed 23 transactions, eight active accounts,
  $79.35K in liquidity, $141.22 in trading volume and 11.64 XOR in fees.
  The new-account statistic showed its unavailable state.
- Under the November 7 frontend, historical Volume and Fees could remain in
  the loading state after 95 seconds. The previous-month boundary query hit a
  database scan limit, and the client requested individual blocks across the
  entire selected range when one calendar bucket was missing.
- All seven existing application routes mounted after the API switch. Buy XOR
  and Burn passed their complete WebKit checks. Five checks also recorded
  failed third-party Sorametrics requests.

The first cutover changed the API only. Production frontend CID at that point
was `bafybeifv4tgzpxnzenmhpjrfg3lmqk6afhiyffvlhiqbyrftevxfxi3ci4`.

## Operator evidence

On the approved host, the service and evidence are under
`/srv/services/pi-stats-recovery-20261107`. The public acceptance receipt is
`evidence/finish-live-1113/public-acceptance-final.json`, SHA-256
`f428d5528fef276c5d1c427552b4d1da075bdeb9720d142d8613d653335f15e7`.
Local cutover, firewall, range and availability evidence is under
`../.polkaswap-stats-restore-20261107/ops/finish-public`. The application
route results are under `output/playwright/stats-restoration-public-20261108-seven-routes-02`.

## Historical query correction

The corrected API bounds each historical search by its source timestamp.
A native read-only check against the production database returned 222
transactions and $5,605.33052427 of volume for the previously failing October
9 interval. The public endpoint returned the same result. A single page
sufficed for each current and previous 30-day daily flow query. The public
API returned 26 and 31 daily observations respectively.

The service now uses the verified `release-v3-calendar` runtime with its
original data and unit limits. The prior writer exited cleanly. The deployment
changed one compiled query module and added a systemd drop-in. The rollback
binary, original read-only hold, gateway, and nginx route are retained. The
source commit is `4c604157bd68d1f5175d88f4ebaaf1de4a4b3ebe`. The public
30-day query receipt SHA-256 is
`deeb2cb4676a2abe8c4ed4045deb13c6c57096f125cfe2bce8c9c91b7bd928b0`.

The successor caught up at block 28,288,964 with worker lag zero. The public
and loopback checks agreed on the core views and both passed all six entitlement
denial checks. The receipt SHA-256 is
`abf23778435920a53f299a75fde052209253395517e4454abd8fd9e811595568`.

## Chart changes

The frontend reads calendar coverage for Volume and Fees, fills gaps from
complete hourly observations or consecutive canonical blocks, and shows a gap
when a period cannot be reconstructed. A missing prior-period sum no longer
delays the current chart. The footer now reads the chain checkpoint. During
price reconciliation, wallet initialization retries the configured indexer on
the typed pending response and retains its normal subscription.

In WebKit against the built production candidate, all five statistics widgets
matched the public GraphQL results. The one-day view matched across 25
intersected UTC hours. The month had all 31 daily values, including the
five-day chain pause bounded by consecutive block heights. The annual view
showed 163 days with known flows and 203 gaps. It omitted annual volume and
fee totals. Four charts rendered in each view with zero browser errors.
The candidate proof is `output/playwright/stats-ranges-20261108/candidate-stats-1d-1m-1y.json`.

The release was built from the retained November 7 assembly at
`/private/tmp/ps-stats-range-release-20261108`. The 14 changed or new files,
including tests and chart documentation, are recorded in the source manifest.
The shared application checkout also passed all 114 focused tests with its
vendored SDK imports. The isolated release passed the 13 translation checks.

## Publication

| Network | Previous CIDv1 | New CIDv1 |
| --- | --- | --- |
| Production | `bafybeifv4tgzpxnzenmhpjrfg3lmqk6afhiyffvlhiqbyrftevxfxi3ci4` | `bafybeifvgzkeikyg6i5hljwkr4ziudsdyxrisnjdl6bk2lif3s5gxadhqe` |
| Testnet | `bafybeifwhrcv7vdpiv5nxo435zz42j7hsjadfeydwwyiyympjz4gkhzema` | `bafybeigey6am4bu2iomr7keew5ashm3hzucddzk34s7vhtvmy3cfrtrq4u` |

The standard publisher passed static feature parity. The production and testnet
DAGs were replicated separately to the approved origin. All 37 recursive pins
passed integrity checks. After a transient network failure, a complete origin
check verified 26 bodies with their expected contents and MIME types. All seven
candidate WebKit routes passed. Bunny saved and confirmed the new origin before
the cache purge. The public root returned HTTP 200 with the new production CID,
and the entry JavaScript and CSS matched the pinned build.

The 374 Swap assets were warmed in order. All 929 published files and two public
root responses matched the production build. After the calendar worker restart,
a second public API acceptance run from the host observed 14 samples over 141
seconds and ten reconciled checkpoints through block 28,289,076. Its receipt
SHA-256 is `ffa7c8a6f77bc09e80a840a64ac06632f107217edecc743337adb5bdd57f2590`.
A separate comparison run from the workstation timed out after 31 ready samples
and nine checkpoint changes between its two independent requests. Its incomplete
receipt is retained with the subsequent successful host run.

A direct WebKit run at 12:00:29 UTC found no finalized block for the new hour
yet. All completed hours rendered, and the totals remained unknown in that tab.
The original frontend fetched the selection only once. At 12:03 the missing
blocks were indexed. A fresh public run at the same CID passed all three ranges
with four charts in each. The second run showed $141.22 and 11.64 XOR for the
day, $84.33K and 694.58 XOR for the month, and 163 verified day values in the
annual view. Receipts for both attempts are kept under
`output/playwright/stats-ranges-20261108/range-ui-public-0{1,2}-receipt.json`.

All seven live official routes passed on the first production chart release.
The first Buy XOR check recorded cancelled HTTPS probes for both approved RPC
endpoints. The serial retry passed with both endpoints available and zero
failed requests or console errors.

## Hour-boundary refresh

The follow-up frontend waits for the next canonical checkpoint only when the
current selection's trailing interval is its sole unresolved interval and a
valid preceding block is already known. It keeps displaying the verified bars.
The lookup uses the original selection bounds and the existing request budget.
Changing the range or endpoint or leaving the page cancels the wait. The
follow-up source is retained in `/private/tmp/ps-stats-range-refresh-20261108`.
Five files changed relative to the first release. All 118 focused tests passed
in the shared checkout, including late, absent and cancelled checkpoint cases.

A deterministic WebKit replay used the recorded noon response and the five
canonical blocks between heights 28,289,050 and 28,289,056. Without user
interaction, the page retried the same bounds after 7.1 seconds and filled in
the missing bucket. All 24 previously known bars were preserved. The complete
live-data range check also passed on the candidate. Both receipts are under
`output/playwright/stats-hour-refresh-20261108`.

The final production CID is `bafybeiegogyngaakemiivph6q3q4jeqokddsgy4x6gq7ufc7bvpmqdjmny`.
The paired testnet CID is `bafybeiew3o3ped65xtfdmpf3i33upqkiyjfn7omaachtr3rex6hyalkp2a`.
Separate imports preserved all 39 recursive pins. All 26 candidate origin
bodies matched, and all seven candidate routes passed. Bunny saved and read
back the new production origin, then accepted the purge at 12:19:49 UTC. The
new public root was visible by 12:20:00 UTC.

The broader frontend unit run on the first release executed 11,041 passing
tests. One unchanged bot-trading test suite failed to load because it imports
`node:crypto` under the browser import policy. The November 7 baseline records
the same issue. That repository-wide run is recorded as failed.

At public verification the new frontend served all five Stats cards and all four
charts in each range at the final production CID. The height was 28,289,252 at
zero worker lag. WebKit recorded zero browser request failures, console errors
or page errors. Two historical Hour queries returned the documented insufficient
coverage result. One-day Volume and Fees showed $141.22 and 11.64 XOR. The month
showed $84.32K and 694.38 XOR. The year displayed 163 verified daily values and
203 gaps. New-account history remained unavailable. Screenshots and the receipt
are retained in `output/playwright/stats-hour-refresh-20261108/public-stats-*`.
The public Stats receipt SHA-256 is
`10472caf28bfa438f4a78b7e2ce1b52ed75d1cad9a19a7a05cbd2f08de13c712`.

At 12:25:52 UTC final verification completed. All seven public routes passed
on their first attempts with zero browser errors or failed requests. All 929
public files plus two reads of the root matched the build, totaling 42,300,807
bytes across 931 responses. The final body receipt is
`output/playwright/stats-hour-refresh-20261108/public-complete-body-verification.json`.
