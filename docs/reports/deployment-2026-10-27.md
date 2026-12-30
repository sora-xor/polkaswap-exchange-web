# Polkaswap Migration deployment — 27 October 2026

Status: **deployed and publicly verified** at `https://polkaswap.io/#/migration`.
Both production and paired testnet DAGs are pinned separately on the approved
origin. Bunny's production origin was updated, its full-zone purge was submitted
and confirmed through the authenticated UI, and all six candidate/live WebKit
routes passed. No wallet transaction or real migration claim was submitted by
validation.

The feature collects two fee-free message signatures for review. The private
relay verifies both signatures and delivers to the operator's verified private
Telegram destination through `@PolkaswapCommunityStoreBot`. It preserves a
durable registry and pending delivery outbox. It has no mapping approval,
fund-transfer or runtime-release endpoint. Compromised-key ownership ambiguity
still requires independent review; see [operations](../account-migration.md).

## Release identity and provenance

| Artifact       | Previous CIDv1                                                | Published CIDv1                                               |
| -------------- | ------------------------------------------------------------- | ------------------------------------------------------------- |
| Production     | `bafybeictpwld4czgcwbzwxaegopxsgzeaax52mykee2scwa7wonhz7ja7u` | `bafybeiaxyb5r5qddy7vbgt3cnizz4ynmvpxip27xsdvmdmd3gda7t2tkwe` |
| Paired testnet | `bafybeielqxowawakjsw24xku3bivyj25wgqfra435zngplbqosqkqlrxma` | `bafybeif3gktu74srilnfn6b3l5mlb564wsuj27eyj4qbjpuzfjq6pj5sre` |

Production CIDv0: `QmPwNKP1SZYqdVyuBoyD23BiHP3potPiGA1CE9kauvxytU`.
Testnet CIDv0: `QmawPkJ8SARhGUTztrHSti8n26W6kQzwBosXzQwRAARKJx`.
Bunny zone `polkaswap` / `5860217` uses origin
`https://pi.soramitsu.io/ipfs/bafybeiaxyb5r5qddy7vbgt3cnizz4ynmvpxip27xsdvmdmd3gda7t2tkwe`
and Host header `pi.soramitsu.io`.

The isolated candidate `/private/tmp/ps-migration-release-20261027` starts from
the exact retained October 25 release: all **13,116 baseline files** were
verified. Its **13,138 source files** contain **41 modifications, 22 additions
and no removals**. The overlay is limited to Migration, route/menu assembly,
locale keys, tests, relay and related documentation, plus the release version
`1.46.0-migration-20261027`. Dependencies and lockfile are unchanged. Bots, Store,
payment configuration, Buy XOR, Get TS, temporary-wallet behavior, liquidity
layout, security fixes and the password policy remain in the deployed assembly.
Unrelated changes in the working checkout were excluded.

All source hashes remained unchanged after the build. The retained source
archive contains 13,138 files, **880,056,550 bytes**, SHA-256
`8f2853d38e864bb1b79bdfe8410ee8cc2000ad9b5c3f8af5e6ea907669cd66cd`.
The archived operations document predates the final service/deployment notes;
the current documentation records the actual deployed configuration. Runtime
configuration in the published build points to the active intake endpoint.

Evidence is retained locally under `output/migration/release/`: `source-evidence.json`,
`source-integrity-after-build.json`, `source-archive.json`, `publish.log` and
`release-cids.json`. The source archive, CARs and raw logs are not committed.

## Verification and delivery

The publisher used the explicit approved `IPFS_PUBLIC_GATEWAY_URL` override.
Production/testnet builds, static feature parity, targeted feature/relay tests
and translation consistency passed. Detailed implementation validation and the
full-suite status are recorded in [implementation validation](account-migration-2026-10-27.md).

Both complete DAGs were exported and imported separately into the approved
`207.254.29.218` host's private offline `pi-ipfs` repository. Both recursive root
pins and full retained-pin integrity passed.

| CAR        |      Bytes | SHA-256                                                            |
| ---------- | ---------: | ------------------------------------------------------------------ |
| Production | 42,524,006 | `c0ad6463374358a72c3fe930b99e2290e1da096f4761b235f3303b3604764e7c` |
| Testnet    | 42,522,169 | `fdaf7bfe4abf6623faa1972ac26065ffcb7f628e9f807d6366766eaa545d0c98` |

All **19 origin HTTPS checks** and **216 sequential public delivery checks**
returned complete expected bodies, matching frozen build hashes and sizes,
with HTTP 200, correct MIME types and no redirects. Entry assets and the Swap
dependency closure were warmed before the remaining route assets. See
`origin-replication.json`, `origin-pin-integrity.log`, `delivery-origin.json`
and `delivery-live.json`.

Authenticated Safari saved the new origin and confirmed it again after a fresh
dashboard reload. Host forwarding is off, redirects on, origin TLS verification
on, error caching off and Smart Cache on. Both required edge rules are present;
the public CSP exactly matches the runbook. The full purge selected `polkaswap`
with a blank search tag and confirmed **Yes, Purge It!**. The dialog completed
and returned to the purge page. Its transient success toast was not captured;
the evidence records this limitation rather than claiming a captured toast.
Fresh public responses and complete-body checks independently verified the new
production CID. See `bunny-evidence.json`.

Each route below passed the official checker on both candidate and public CDN
assets with the requested route, mounted feature UI, approved mainnet RPC,
HTTP 200, **zero failed requests and zero raw/cleanup console errors**. All
public document responses identified the new production CID. Swap was checked
last, reaching **Swap - Polkaswap**.

| Route          | Title                 |
| -------------- | --------------------- |
| `/#/migration` | Migration - Polkaswap |
| `/#/bots`      | Bots - Polkaswap      |
| `/#/store`     | Store - Polkaswap     |
| `/#/buy-xor`   | Buy XOR - Polkaswap   |
| `/#/get-ts`    | Get TS - Polkaswap    |
| `/#/swap`      | Swap - Polkaswap      |

See `candidate-routes/` and `live-routes/`. The synthetic two-wallet browser
flow also passed against the live CDN assets, signing the same bytes with both
connected wallets, independently verifying the proofs in a temporary registry,
and displaying/downloading the receipt. Transaction signing and RPC submission
were forbidden by the harness. Actual production intake was intercepted for
this check. Evidence is in `output/migration/wallet-browser-live/`.

## Private relay service

| Setting              | Deployed value                                                   |
| -------------------- | ---------------------------------------------------------------- |
| Approved host        | `207.254.29.218`, user `administrator`                           |
| Service              | `system/org.polkaswap.migration-relay`                           |
| LaunchDaemon         | `/Library/LaunchDaemons/org.polkaswap.migration-relay.plist`     |
| Private app          | `/Users/administrator/apps/polkaswap-migration`                  |
| Node                 | Dedicated `bin/node`, official Node 26.12.1 darwin-arm64         |
| Relay                | `release/migration-relay.mjs`                                    |
| Environment/database | `private/relay.env`, `private/requests.sqlite`, both mode `0600` |
| Listener             | `127.0.0.1:5193`                                                 |
| Public intake        | `https://pi.soramitsu.io/api/migration`                          |

The relay bundle SHA-256 is
`2cabf47bebd7667573563997d790a391c8312809e55ed1b12f317d35151a7779`.
The dedicated Node binary's upstream archive SHA-256 is
`18830bf448fe187c650dc28c98aa8c968ed1d40b6dd032c081e70a384a1bf660`.
The host's other Node installation, GraphQL/RPC databases and IPFS ports were
preserved. nginx changed only by adding the exact intake location and its
rate-limit zone; configuration validation passed before reload. The previous
configuration is retained privately under the relay's `ops/` directory.

HTTPS preflight returned 204 with the exact allowed origin; wrong origins
returned 403 and invalid evidence returned 400. A transport test and a synthetic
public-development-key dual-signature test were delivered to the verified
private Telegram destination, each explicitly labeled as a test. No real
wallet data, secrets or production request rows were involved. Final service
inspection confirmed it running, SQLite integrity `ok`, zero request rows and
zero pending notifications. See `output/migration/ops/service-final.json` and
`signed-telegram-delivery.json`. Telegram credentials remain only on the host;
there is no public registry read/export endpoint.
