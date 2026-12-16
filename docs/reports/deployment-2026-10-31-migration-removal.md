# Public Migration page retirement — 31 October 2026

Status: **published; Migration removal verified on the live site**. The normal
zero-console-error application gate remains failed by the pre-existing recovery
RPC issue described below; this report does not mark that gate as passed.

The operator requested removal of the completed Migration page and its source.
This release removes the page, route, navigation entry, frontend helpers,
translations and `public/migration.json`. Old `/#/migration` bookmarks use the
existing catch-all redirect to Swap. No replacement intake UI is provided.

The private relay and existing signed requests, outbox records, Telegram
notifications and review data are retained. The protocol verifier and its tests
move from the removed feature directory into `scripts/ops/` and
`tests/unit/scripts/ops/` without a behavior change. The private relay is not
redeployed or restarted. Historical source archives and release evidence remain
retained for auditing; they are not part of the new frontend build.

## Source provenance

The public root and `env.json` were checked against the deployed deadline
release before preparing the candidate. Previous production root:
`bafybeigxwtbobqufsx7gal2zsmjou2s5jdhfilae24a6jjfxo53eqc25aq`.
Previous paired testnet root:
`bafybeic6qmakqglplllfa4fmqhl4ylca77wmpjjj5wgke3krrnsfum64om`.

The isolated candidate is
`/private/tmp/ps-migration-removal-release-20261031`. Its 13,146-file baseline
was reconstructed from the verified old-only source archive and the retained
Chrome-guidance and deadline overlays. Every baseline hash was verified.
Only the requested removal was applied to shared route/menu/generator/checker
files; unrelated working-tree changes were excluded.

The new manifest contains 13,127 files: 46 changed, three relocated private
verification/test files added, and 22 old paths removed. The deleted paths include
the full `src/features/migration/` and `tests/unit/features/migration/` trees and
the public config. All 31 locale catalogs lose only `migration`,
`mainMenu.Migration` and `pageTitle.Migration`.

Store configuration, payment dependencies, Bots, Buy XOR, Get TS and all other
shipped features are preserved. The 45-route feature-parity baseline and five
required page bindings remain intact. An additional parity check rejects the
retired Migration route if it is accidentally reintroduced. The user's explicit
retirement instruction supersedes historical release requirements to retain
that route.

## Validation

The isolated candidate passed 22 app/router/sidebar/component tests, 272
IPFS-helper/private-protocol/relay/country tests and 13 translation tests.
The main workspace also passed locale generation, lint and formatting checks.
Private protocol relocation preserves the original verification behavior and
legacy v1/v2 evidence. No test submissions or Telegram messages are sent for
this frontend removal.

Production root: `bafybeidl5t63m33xxxpaxeaovsidxvxykh74iuxh75bqyggenawqloso2q`
(`QmVbwvrQkdyN3dd5orTEANMp6J7zUYfBbk4ybsuZ4GZUn7`).
Paired testnet root: `bafybeifmdx2m3o33bjh4g24x62q6w63mtstd2zvdpg75t3clsl4izoibsi`
(`QmZvXKvN6HAmrBchZNcb3BrpmUVHZJwyDpAouckNTn26T3`).

Both CARs were separately imported on the approved origin. Recursive pins and
full pin integrity passed. Ten required production/testnet origin bodies matched
the pinned bytes. The first SSH stream stalled; transfer completed using
compressed files, independently verified by SHA-256 through a fresh connection.

Bunny's origin was saved, read back after a dashboard reload, and its full-zone
purge was confirmed. The transient success toast was not captured. The public
root served the new CID, and all 373 observed application files passed complete
body/hash checks after sequential warming.

Desktop and mobile live checks of `/#/migration` both reached `/#/swap`, title
`Swap - Polkaswap`, with no Migration navigation, form, or intake requests.
The same negative checks passed against the candidate. All five active route
checks mounted their requested UI with zero failed HTTP requests.

The official candidate and live route checks each retain two RPC-CORE 4003 errors:
`getRuntimeVersion` / `getHeader`, with `:code` hash not found. The previous live
deadline release reproduced the same errors before the origin switch. The failing
historical runtime read belongs to the recovery chain's stalled finalized head;
latest-block RPC reads succeeded. Following the operator's renewed instruction to
remove the visible page immediately, the retirement was published separately
from the indexer/network recovery. No console filters or checker-success overrides
were introduced. The normal application acceptance gate remains unsuccessful.

Evidence is retained under `output/migration-removal/` and
`output/playwright/migration-removal/`. The source manifest SHA-256 is
`a8c17d8dcc12905fd8f5e9569038d9b089f326802a45c7fa37d8b2fca71cd9f8`.
The retained baseline archive chain plus overlay and explicit deletion manifest
reconstruct all 13,127 frozen source files, with every file hash verified.

## Retained operations

The relay service remains `system/org.polkaswap.migration-relay` on the approved
MOF host. Its deployed bundle SHA-256 is
`b34238203e8963f8c96e24c40f6185a8fcd410303e6d7b925db10af8d76ed129`.
Before/after inspections verified that its bundle, environment, launcher and
nginx configuration are unchanged. Request count is unchanged, no delivery is
pending, and SQLite integrity is `ok`. Removing the public page does not disable the
separate relay or invalidate already downloaded receipts.

Retained older IPFS releases can still contain the historical page. This release
removes it from the current public site and active frontend source; it does not
rewrite immutable historical content.
