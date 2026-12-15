# Migration page wording release — 27 October 2026

Status: **deployed and verified**. All six candidate and live WebKit routes passed
with zero failed requests or console errors. Final title: `Swap - Polkaswap`.

The Migration page uses shorter instructions and puts detailed update steps and
privacy information in optional, accessible disclosure sections. The default
English explanation is approximately 47% shorter. The warning before the account
form tells Fearless Wallet users to update Chrome, relaunch it, and check that the
extension is current before unlocking. It retains the warning that updates do not
protect already-exposed keys and that the new account needs a fresh recovery phrase.

Chrome and extensions normally update automatically, but browser relaunch and
extension lifecycle conditions can delay applying an update. The help text follows
[Chrome update help](https://www.google.com/chrome/update/) and the official
[extension update lifecycle](https://developer.chrome.com/docs/extensions/develop/concepts/extensions-update-lifecycle).
The update instructions are available on the page without connecting a wallet.

## Release identity and scope

| Build | CIDv1 |
| --- | --- |
| Previous production | `bafybeibgcbjgo3fpglk33g5pt6u7d2t253l4ygc6qqtv6owe5tet7ijdum` |
| Previous testnet | `bafybeifjkiqq2dhh7gjxd67pn7oj46hp52xsm64megx5h3jwsi43gpxduy` |
| Production | `bafybeibk6f4426cbgv3gvc7vpzd5rdjfxh75hd7udlir5kbvlvztidwbwe` |
| Testnet | `bafybeifmove7norx3bribwy4xicrsbt3fzlfj6ddqe3uebmiatqnn6yotm` |

Production CIDv0: `QmREHPsuD4cMuxEVxC5TxB3BoRTJsBdg4DREN1YDtLGE5E`.
Testnet CIDv0: `QmZwrZh8Lh5URwUDR2GfrXNG2JerTtM5PxWGFV6XSQA25Q`.
Bunny zone `polkaswap` / `5860217` uses the production CID at
`https://pi.soramitsu.io/ipfs/<production-cidv1>`, host header `pi.soramitsu.io`.

The isolated source is `/private/tmp/ps-migration-copy-release-20261027`, version
`1.46.0-migration-copy-20261027`. It starts from the exact deployed review-signals
assembly, preserving Store, Bots, Buy XOR, Get TS and Swap. The final manifest has
**13,142 files: 36 changed, none added or removed**. Changes are limited to the
Migration page template/styles, copy, page tests, migration locale content in all
31 catalogs, operations guidance and the release version. The signed protocol,
wallet signing, request client, review signals, relay, public configuration and
dependency declarations remain unchanged from the deployed baseline.

The retained source archive is 865,095,577 bytes, SHA-256
`92437735e7d94f46e3d6893e2648e79507b532dfbe7421690be8d541f3e3760a`.
Evidence is under `output/migration-copy/release/`: `source-evidence.json`,
`source-archive.json`, `source-integrity-after-build.json`, `release-cids.json`
and `candidate-completion.json`.

Consent still discloses browser/network checks and sharing signed evidence and
check results with the private Telegram review chat. The page explains that a
person reviews each request, that signatures establish key access, and that a
submission does not move funds, freeze an account or guarantee recovery. Privacy
text distinguishes the seven-day comparison window from retained review records.
The relay, signature protocol, Telegram destination and review behavior are unchanged.
This copy release did not restart the backend or send another Telegram preview.

## Validation and publication

- **Four Migration page unit tests** and **13 translation tests** passed. Targeted
  ESLint and formatting checks passed. No signing or review-signal logic changed.
- Both builds passed the publisher's combined-feature parity gate. All six
  candidate WebKit routes passed with mounted route UI, correct titles, zero
  failed requests and zero console errors.
- Desktop (1440 × 1100) and mobile (390 × 844) checks passed: help sections start
  closed, expand with keyboard/touch, retain consent, and have no horizontal
  overflow. Opening help triggered no wallet signatures, observation collection,
  latency probes or intake requests. See `output/migration-copy/details-browser/`.
- Production and testnet DAGs were separately imported to the approved
  `207.254.29.218` origin's private offline `pi-ipfs` repository. Both recursive
  pins and full retained-pin integrity passed.
- **14 complete origin bodies** matched local build bytes: root, entry JS/CSS,
  environment/migration configuration, Migration and Swap chunks for both
  networks. All returned HTTP 200 without redirects and appropriate MIME types.
- Safari saved the new Bunny origin. A fresh dashboard reload confirmed its
  exact URL and host header. Required origin switches and edge rules were checked.
  The authorized full-zone purge was confirmed once for `polkaswap`, and its
  dialog closed without error. Transient save/purge toasts were not captured.
  The public root independently matched the new CID and exact built HTML bytes
  immediately after purge. See `output/migration-copy/ops/bunny-change.json`.

- **373 sequential public body checks** passed after purge, checking size,
  SHA-256 and MIME type and warming the root/entry assets before the observed Swap
  assets. All six live routes then passed exact-CID, mounted UI and title checks,
  with zero failed requests and zero console errors. The final title was
  `Swap - Polkaswap`. The live Migration screenshot also confirmed the shorter
  wording and collapsed update help. See `output/migration-copy/ops/live-completion.json`,
  `ops/public-warm/summary.json` and `ops/live-routes/summary.json`.

The operator SSH connection was closed after replication and verification. The
copy-only release leaves the existing private relay and production request data
unchanged.
