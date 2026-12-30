# Pi daily New Accounts query fix

## Failure and scope

On December 28, 2026, the published Polkaswap configuration selected
`https://pi.soramitsu.io/graphql`. The release changed the GraphQL code in
`pi-canonical-stats-live.service`. It retained the [Kasumi 8eef9cd0 installation](kasumi-head-2026-12-28.md),
existing live database, canonical recovery policy, account creation evidence,
entitlement checks and all other application modules. No frontend deployment was needed.

The client requests `accounts: accountCreations` on `networkSnapshots` using
`NetworkChartCreationFlows`. Before this change a rolling seven-day request ending
at Unix second 1798423810 returned `GRAPHQL_EXECUTION_MEMORY_LIMIT_EXCEEDED`.
An independent check of seven complete UTC days failed on the same operation.
The operation budget accumulated all finalized BLOCK pages even though each page
was discarded after validation.

## Correction

The resolver now folds ordered blocks inside the existing serialized repository
read slot. A page has at most 512 rows and 4 MiB including metadata. Both the page
and its reduction have to fit the remaining operation budget. Only the reduction
stays charged after the page is released. This applies to the creation ledger and
to flow corrections when a requested interval starts or ends within a day.

The operation limit stays at 64 MiB. The projector keeps the 500,000-block scan
ceiling and checks admission, continuity, timestamps, parent links and the cursor.
Between requests up to 4,096 heights apart, it checks the intervening links
before reusing previously proven sparse counts. The service returns a zero only
for a verified quiet interval. Missing evidence remains unknown.

## Release identity

| Item | Value |
| --- | --- |
| Indexer source base | `ff45aeb518c5ce2abc57b1cdbc8f6b68d3a1feb8` |
| Source patch SHA-256 | `e077f0808a873f7e403ad3c195714ef68a4181355371c7f97e48f0197312b8d3` |
| Native Kasumi SHA-256 | `c40f045a202e5ea586d6a37e1e834602066a8e0bcbc804825c164f504220aace` |
| Release inventory SHA-256 | `3420e193c3f3146491cba0d22aa60db08885e88eda3299da2eef7a22afd71017` |
| Controller inventory SHA-256 | `effb380b36effa9cb5098c21eb83250281a3d9831d29f1ebe48b9212445396e2` |
| Override | `zz-122-accounts.conf` |
| Override SHA-256 | `e7829eba0e8f97999c0f761f233845c671504d7d830e7f9fc783e16a33d2221e` |

The operator retained `accounts.patch` and the build inputs in the private
`.pi-accounts-20261228` directory beside the indexer checkout. The overlay
changes only `dist/src/account-creation-coverage.js`, `dist/src/graphql/materialization-budget.js`
and `dist/src/graphql/network-flow.js` in the 307-file release.

## Checks before the switch

- The TypeScript build passed. Applying the saved patch to a second clean export of
  the same commit reproduced the hashes of all 135 runtime JavaScript files.
- All 535 local tests in 22 targeted suites passed, including the cold seven-day
  regression with 100,800 generated blocks. Tests also cover oversized pages, shared
  alias budgets, missing markers, broken links across pages and verified quiet days.
- Nine packaging checks, 12 handoff and rollback checks and eight synthetic query
  checks passed. The admission controller retains the predecessor inventory for rollback.
- The private writer used a separate copy of generation 2,575,659. Both listeners
  matched the archive at SORA v2 block 28,899,374 with zero lag before promotion.
- A first rolling seven-day query on the private copy took 7.8 seconds. Extending
  coverage to 30 days took 54.952 seconds and repeating that 30-day request took
  0.212 seconds. These are individual observations. A cold scan still costs time,
  so the operator checked the longer queries on loopback before returning traffic
  to the permanent service.
- During the handoff, a clean WebKit context loaded the published Polkaswap
  configuration and made the production GraphQL requests from that origin.
  Both requests returned HTTP 200 and every calendar boundary matched the request.

## Production verification

The temporary service on port 4040 handled public requests while the permanent
writer restarted on the original database. On December 28 at 02:27 UTC, the
permanent writer reached finalized block 28,899,420. Public requests returned
to port 4039 at 28,899,421 with zero lag. The successful POST counter on that
listener rose from 138 to 140 during the public probe.

The external checks below used the same end time of December 28 at 02:10:10 UTC.
Rolling windows include a partial date at each end. Elapsed times come from
individual requests on the warmed service.

| Window | Calendar buckets | Creation count | Seconds |
| --- | ---: | ---: | ---: |
| 7 days | 8 | 3 | 0.936 |
| 30 days | 31 | 20 | 1.086 |
| 90 days | 91 expected | Unavailable | 1.189 |

The 90-day query completed without a GraphQL error. It returned 38 creations
across the covered dates. Of the 91 dates, 42 lacked a verified count, including
five without a row. The partial sum cannot establish the total for all 90 days.

WebKit 27.2 repeated the seven- and 30-day requests from `https://polkaswap.io`
after the switch. Both responses returned HTTP 200 and exactly matched the
expected boundaries and counts. This was a browser API check. It did not
exercise the chart rendering. December 26 returned two creations and December 27
returned a verified zero. Both daily values matched their respective 24 hourly
buckets.

The external Stats check passed at 28,899,427 with 2,840,952 retained blocks,
seven daily creation buckets, 24 hourly creation buckets and unchanged July 22
counters. The market check returned 50 markets. The operator then retired only
the temporary service and copy, confirmed the live database inode `69732827`
and checked the read-only hold and admission timer. Neither temporary port
remained open. The permanent process had zero automatic restarts. At 02:28:22 UTC
the published endpoint reported block 28,899,432, zero lag, ready Stats and
history, and unchanged Burn intervals. Personal entitlements remained uncertified.

## Rollback and evidence

The approved Pi host stores these paths under `/srv/services/pi-stats-recovery-20261107`.

- `pi-accounts-20261228/ops/` contains the runtime inventory, checksum list and
  systemd override. The sibling `full-rehearsal/` contains the snapshot, handoff,
  activation and cleanup records.
- `pi-accounts-kit-20261228/full/` holds the verification scripts. The activation
  operator `activate_warm.py` has SHA-256
  `58638458cb944319994224c500a62ee94a124a6901b4f113762d987860c944e2`.
- `pi-kasumi-20261227-8eef9cd0/release` retains the preceding application.
  Both releases use the same Kasumi module and `kasumi-20261109/data/live`.

For a rollback while this layer is active, verify the previous inventory, the
database identity, the absence of a fence or pending campaign, and a separate
private copy with a healthy writer. Pause campaign admission and take the
controller lock. Use the verified private writer for temporary traffic.
Verify the override digest above and remove only `zz-122-accounts.conf`. Reload
systemd, validate the complete preceding runtime and restart the permanent service
on the current database. Verify the mapped module, the database handles and advancing
canonical checkpoints. Restore normal routing, verify the public endpoint and remove
the temporary rule. Resume the timer before retiring the temporary service and copy.
Rolling back restores the earlier daily query problem. Never rewind the database.
