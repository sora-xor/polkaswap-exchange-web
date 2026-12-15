# Burn activity and Points on 9 November 2026

The public Burn page displays the number and amount of finalized XOR burn events plus the TONSWAP-marked subset. The table shows the first and last covered blocks. The separate reward area continues to withhold uncertified allocations, rates, and personal claims. It keeps the existing payment and signing controls. [Burn](https://polkaswap.io/#/burn)

The Points page exposes its 13 activities, 11 in-app activity links, Soratopia link, and wallet connection flow. Visitors can browse activities before connecting. Personal progress still requires verified account and valuation history. The API denies access to the uncertified points, burn-claim, and TONSWAP allocation queries. [Points](https://polkaswap.io/#/points)

## Burn verification

Two scans of blocks 28,281,700–28,296,140 produced identical SHA-256 `c24f39301323b39d28d6d2875aea457f4d8df7ea8fd7597e990d8467ba7e93e4` for the aggregate. The input scan checked linked finalized headers, the extrinsics root, authenticated System.Events and Timestamp, runtime identity, and exact decimal quantities. The handoff scan extended that interval to original Kasumi writer block **28,296,429** with hash `0x880fc0b1e51e5c4e7899b68a9b9fcebaef0d950e8987b348b38df04080b0394e` and prefix SHA-256 `0a960420fd5804dcfb1cba24828cbdc5e92afd23246bc4a22a188a58c830561c`. The new worker commits subsequent event totals with its canonical indexing cursor and retains the prefix binding after restarts.

During public verification the interval began at **28,281,700** and ended at **28,296,532**. It contained **0 direct XOR burn events** totalling **0 XOR**. TONSWAP-marked burns accounted for **0 XOR**. These figures measure observed asset burn events. They do not certify reward allocations or include transaction-fee destruction that emits no matching event.

The release uses indexer revision `506b15c6c1dc131d233eea41738faae0f0ca9592` with the previously deployed Kasumi master module `e450e47e`. The production service is `pi-canonical-stats-live.service` on port 4039. The immutable application is `/srv/services/pi-stats-recovery-20261107/burn-activity-20261109/release` with the original Kasumi database and approved Stats admission. The 96-public-burn.conf systemd override selects the new runtime and sealed prefix. The previous 95-kasumi.conf selects the prior Kasumi release. To roll back this feature, verify the recorded override hash, remove only 96-public-burn.conf, reload systemd and restart the same service, then verify public Stats. Retain port 4010 as the independent read-only hold.

The private TONSWAP campaign archive capture is running independently of the public Burn counter. It retains authenticated block bodies, events and runtime code proofs from the campaign start. The first 8,192 decoded blocks contain 28 TONSWAP-marked burns totaling 10,263.4 XOR. [Private campaign progress and resume procedure](burn-points-2026-11-09/tonswap-proof-handoff.md)

## Points recovery

The original worker stopped at block 360,093 on 1 November. The isolated replay resumed from that stored checkpoint and reproduced its original journal format. MOF2 completed 24,576 more blocks and reopened at 384,669. A separate Pi writer reproduced the entire 4,096-block interval through 368,285, including each valuation-input commitment, and automatically began the next interval. Both jobs use separate private databases from the public Stats writer. [Recovery handoff and progress](burn-points-2026-11-09/points-replay-handoff.md)

A subsequent wire-level audit compared those journals with authenticated ordered block bodies. Blocks 1–2,131 matched byte for byte. Block 2,132 was the first discrepancy. In the later audited interval beginning at 458,398, 22 blocks contained 44 signed `ethBridge.approveRequest` calls that the SDK serialized three bytes short. At block 2,132, 58 nested incoming transfers also required the historical one-byte fee flag. Restoring each runtime-specific layout reproduced the original encoded calls. The older matching replica digests establish reproducibility of the previous serializer. Personal Points remain unavailable. [Native wire audit](burn-points-2026-11-09/points-wire-audit.json)

## Publication

| Network | Previous production or testnet root | New root |
| --- | --- | --- |
| Production | `bafybeiegogyngaakemiivph6q3q4jeqokddsgy4x6gq7ufc7bvpmqdjmny` | `bafybeihr2t2wjkgfvuuihit4u45tzckqccvo66nickrorrtnkivqgcxz3u` |
| Testnet | `bafybeiew3o3ped65xtfdmpf3i33upqkiyjfn7omaachtr3rex6hyalkp2a` | `bafybeicupfvkdssannmwczhyeg6qz7eqv7aprsfrl3ke5jk7fl5p7le4q4` |

The candidate was built from the exact previous deployment at `/private/tmp/ps-stats-range-refresh-20261108`. The combined release is retained at `/private/tmp/ps-burn-points-release-20261109`. A [compressed source patch](burn-points-2026-11-09/frontend.patch.gz) reapplied to that previous deployment reproduced all 44 changed files byte for byte, with 13,097 files unchanged. [Source hashes](burn-points-2026-11-09/frontend-source.json) Both DAGs passed full origin pin integrity. The complete bodies for 15 selected origin paths on each network matched their build manifests. Bunny was saved and purged before public verification. All nine required and affected routes mounted on the candidate and public site. The product checks compared all four public Burn figures and coverage against GraphQL and exercised navigation and wallet connection from Points. The initial simultaneous live checks on Swap, Buy XOR and Burn encountered transient HTTP 503s for static files. A direct check of an affected asset matched its SHA-256. The failed attempts are retained alongside the final checks. All 929 production files also matched their build hashes over public HTTPS. Final verification completed 2026-11-09 01:59 UTC.

Validation: 128 indexer/worker tests, 50 focused frontend tests and 13 translation checks passed. The full frontend run passed all 11,050 collected tests; one unrelated Bots test suite failed to load because its browser build rejects `node:crypto`. The same import failed when run on the previous deployed source. The browser checks did not sign or submit any transaction.

[Public API checkpoints](burn-points-2026-11-09/public-api-burn-points.json) · [Service handoff](burn-points-2026-11-09/backend-rollout.json) · [Public WebKit checks](burn-points-2026-11-09/live-browser.json) · [Publication checks](burn-points-2026-11-09/publication.json) · [Full local release evidence](../../output/playwright/burn-points-20261109)

## November 10: full pre-recovery campaign on the public page

The public API selected the complete audited interval from block 27,720,478 through 28,191,816. A WebKit tab opened on the previous 67-burn result updated without navigation to **77 direct burns totaling 14,312.9922415 XOR**, including 60 TONSWAP-marked burns totaling 13,934.4 XOR. The recent interval still began at block 28,194,044 in this specific reading, leaving 2,227 intervening blocks. Personal rewards were not certified. [Public API observation](data-integrity-2026-11-09/public-stats-full-campaign-observed.json) · [Same-tab WebKit observation](data-integrity-2026-11-09/burn-open-page-immediate-final.json)
