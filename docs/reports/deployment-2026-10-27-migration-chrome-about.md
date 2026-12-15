# Migration Chrome update instructions — 27 October 2026

Status: **deployed and verified**. All six candidate and live routes passed with
zero failed requests or console errors. Final title: `Swap - Polkaswap`.

The default Migration reminder now explicitly tells users to open Chrome's
**Help → About Google Chrome** page to check for updates, then relaunch if
prompted and check the Fearless Wallet extension before unlocking. Expanded
instructions use the same wording. The signing flow, private relay and review
signals are unchanged.

## Release identity

| Build | CIDv1 |
| --- | --- |
| Previous production | `bafybeicmmk7m4i2e7nn4rxgs4dx6zwj6vlw6jqnp5pidc5azpu3ydnzpni` |
| Previous testnet | `bafybeic7sacvgutvn7dwog5xoe2joyp37ncxli4loulgwiqfg27o7hwijy` |
| Production | `bafybeiekp2dowy7vqr47hx66qvt3xfk5dhf6gvvz27szwxjgp2nngbmomm` |
| Testnet | `bafybeibqhdw6u4nlfptkchtsmvhuqcsmmvof6dcewajsomjyr653ebt5pe` |

Production CIDv0: `QmXfGsawYRnQGU2eVhWMNcvw6qdD3WEcevKysHqZhFP4tS`.
Testnet CIDv0: `QmRatdMeTsp1EWcbtURSYVwHEXmV8Fwzed6F8UizwmWCKJ`.
The production origin uses `https://pi.soramitsu.io/ipfs/<production-cidv1>`
with host header `pi.soramitsu.io`.

The isolated candidate is `/private/tmp/ps-migration-chrome-about-release-20261027`,
version `1.46.0-migration-chrome-about-20261027`. It preserves the exact deployed
old-account-only assembly: 13,142 source files, 35 changed, none added or removed.
Changes are limited to two copy keys across 31 locale catalogs, the authoritative
Migration messages, one existing page-test assertion, operations guidance and
the release version. Protected page logic, protocol, relay, signing, client,
review collector, configuration, dependencies and all shipped routes are unchanged.

Source retention uses the verified old-only full archive plus an exact changed-file
overlay, avoiding a duplicate full archive. Extract the baseline first, then the
overlay; the full candidate manifest is authoritative. Both archive contents were
verified, and reconstruction matched all 13,142 candidate file hashes:

- Baseline archive: 865,098,452 bytes, SHA-256
  `6cf5d9f815d81ae885f5cfe7ce294eceec500cf4397c05d4a2235a419ef07bc8`.
- Overlay archive: 3,112,728 bytes, SHA-256
  `cfc3eb0199d8d8511d92935aebde36e0efef05eeec86c2d099121bda9e0d8b07`.

See `output/migration-chrome-about/release/source-archive.json`,
`source-evidence.json` and `source-integrity-after-build.json`. The baseline archive
is retained under `output/migration-old-only/release/source-snapshot.tar.gz`; the
overlay is `output/migration-chrome-about/release/source-overlay.tar.gz`.

## Validation

Four existing Migration page tests, 13 translation tests and targeted formatting
checks passed. All catalogs retain matching keys, including special-script
constraints. Both builds passed the standard publisher's combined-feature parity
gate, and source hashes were checked again after building.

All six candidate WebKit routes passed with correct titles and mounted UI, zero
failed requests and zero console errors. Desktop and mobile checks verified the
About Chrome instruction in the default visible reminder, with help details
closed. Expanded help also worked without overflow or overlap. These read-only
checks triggered no signatures, browser observations, probes or submissions.

Production and testnet DAGs were separately replicated to the approved
`207.254.29.218` origin's private offline `pi-ipfs` repository. Both recursive
pins and full retained-pin integrity passed. Fourteen required complete origin
bodies matched local build bytes with HTTP 200, no redirects and correct JS/CSS
types. Bunny's origin/host header, required switches and edge rules were checked.
The new origin was saved and confirmed after a fresh dashboard reload. The
authorized full-zone purge was confirmed once and its dialog closed; transient
save/purge toasts were not captured. The subsequent public root matched the new
CID and complete built HTML bytes.

See `release/candidate-completion.json`, `details-browser/evidence.json`,
`release/origin-replication.json`, `release/origin-required-checks.json` and
`ops/bunny-change.json` under `output/migration-chrome-about/`.

All 373 sequential public body checks passed after purge, matching complete sizes,
SHA-256 and MIME types. All six live WebKit routes then passed the exact new CID,
mounted UI and expected title checks with zero failed requests or console errors.
The final title was `Swap - Polkaswap`. The live Migration text and screenshot
confirmed the About Chrome update-check instruction in the main reminder with
details closed; old-account-only signing guidance remains intact.

See `ops/public-warm/summary.json`, `ops/live-routes/summary.json`,
`ops/live-routes/migration-main-copy.json` and `ops/live-completion.json`.
The operator SSH connection was closed after replication. This wording release
did not restart or alter the private relay, submit recovery requests or send
Telegram messages.
