# Network statistics on 9 November 2026

The Stats cards add transaction, new-account and bridge counts only over a covered period. The reader first uses disjoint calendar intervals and can reconstruct missing time from hourly observations and contiguous, anchored finalized block records. A genuine zero displays as zero. A missing metric or period displays “Statistics unavailable”. A percentage change requires values for both periods.

The distinct-active-account API counts retained transaction participants. The page requires transaction coverage for the exact interval before presenting that result as a period total. The previous frontend could present a partial sum for a year or zero following an API failure. The initial annual API sample returned 162 daily observations including three legacy rolling rows and multiple gaps. [Readback of the public site](stats-data-integrity-2026-11-09/live-browser.json)

On the public site the verified one-day window showed 53 transactions and 14 active accounts, with 0 incoming and 0 outgoing bridge transactions. New-account history was unavailable. All five annual totals displayed as unavailable. The API returned 438 distinct accounts observed in retained records during the year, while the transaction data covered only part of that interval. The browser check captured the GraphQL requests and compared the displayed cells with the actual responses for each selected interval. [Candidate check](stats-data-integrity-2026-11-09/candidate-browser.json) · [Public check](stats-data-integrity-2026-11-09/live-browser.json)

Burn and Points also passed their product checks. Burn displayed 1 direct XOR burn event totalling 10 XOR from block 28,194,044 through 28,297,918. The Points directory showed 13 activities and its Wallet link and connection dialog worked. The browser used a disconnected wallet session.

The source includes a publisher fix for the dedicated offline Pi gateway. An initial production pin succeeded, but recursive public DHT announcement stalled after the desktop network changed. Only that release’s announcement was cancelled. With the explicit Pi origin selected, the final publisher verified recursive local pins, printed the two roots, and handed both DAGs to the approved origin for separate CAR import. Other gateways retain their DHT announcement. The 70 publisher tests include both paths.

| Network | Previous CIDv1 | New CIDv1 |
| --- | --- | --- |
| Production | `bafybeihr2t2wjkgfvuuihit4u45tzckqccvo66nickrorrtnkivqgcxz3u` | `bafybeibkodbx4s6xw4gycg2lrbwuyprz2tabjocdlun3tyxfzwtjqlz5wa` |
| Testnet | `bafybeicupfvkdssannmwczhyeg6qz7eqv7aprsfrl3ke5jk7fl5p7le4q4` | `bafybeiaftve34ibfujzia4coyyo42hzmxjxto4zfiyimkzr45crwjh3gym` |

All 43 origin pins passed full integrity verification. Each of the 15 selected origin bodies per network matched its expected bytes. Bunny was saved, read back and purged. The public root, entry assets, 374 sequential Swap asset requests, and all 929 production files matched. All nine final public WebKit route checks mounted their proper UI with zero failed requests and console errors. Earlier attempts and any transient RPC cancellations are preserved in the full release evidence. Public file verification completed at 2026-11-09T04:45:11.080773+00:00. [Publication receipts](stats-data-integrity-2026-11-09/publication.json)

For a frontend rollback, restore the previous production CID in Bunny with the same Host header, confirm the readback, purge, then verify the root, static assets and nine routes. That frontend can show partial historical network counts. The independent Kasumi API and its database do not need to move for an IPFS rollback.

The final source is `/private/tmp/ps-data-integrity-20261109` reconstructed from `/private/tmp/ps-burn-points-release-20261109`. The shared integration preserves the vendored SDK imports. Applying the [source patch](stats-data-integrity-2026-11-09/frontend.patch.gz) to the previous release reproduces every changed file. [Source inventory](stats-data-integrity-2026-11-09/source.json)

The focused frontend and publisher checks passed 124 tests, with 13 translation checks passing separately. The full frontend run passed 11,053 collected tests. Its one failed suite, the Bots receipt test, reproduced the same browser-crypto import failure on the previous release. [Test results](stats-data-integrity-2026-11-09/regressions.json) · [Detailed release evidence](../../output/playwright/data-integrity-20261109)

The later test-only check used the browser-compatible SHA-256 fixture already in the shared checkout. Both targeted runs passed 31 tests. All 1,099 suites and 11,084 tests then passed in a matching source copy, and the 929 static files remained byte-identical. [Follow-up test results](stats-data-integrity-2026-11-09/bots-test-only.json)
