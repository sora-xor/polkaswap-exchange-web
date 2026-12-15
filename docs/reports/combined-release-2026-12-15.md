# Polkaswap web release of 15 December 2026

The previous release had the fixed-width Swap history table and an earlier Bots icon.
The desktop widget now keeps each token next to its amounts, with the account
and explorer menu visible. On narrow cards, the date, account and menu move
below the two amounts. The sidebar uses the rounded Bots icon from `329c6c4ce`.

## Release identity

Build `1.46.0-af7cf73bfdbf` comes from commit
`af7cf73bfdbfe07bd7a37b59fd6d8d12938143c5` on `codex/combined-release-20261215`.

| Network | Previous CIDv1 | Released CIDv1 |
| --- | --- | --- |
| Production | `bafybeigtsrij7qh5wcle7g2fon3umzi55djarbpkjrpr4n4h7nxpu4rgpq` | `bafybeiaqfxe4hz7nhwm2okzmowxbpn67d4cofucesj3wlfwfbfvjpxo66a` |
| Testnet | `bafybeiexj4crca4fp5rm7jo5fpfyizttshi27umckhpghc6vtcfidclisi` | `bafybeig6bbxrmjvytwk2ap4f5co377dqjs4hj3cyir33y7264xsuiksjxa` |

The production CIDv0 is `QmPRojB9LZGhk9ij4JXZHghg5CRQ17dhUetZ6E79LserFR`.
The Bunny origin is `https://pi.soramitsu.io/ipfs/bafybeiaqfxe4hz7nhwm2okzmowxbpn67d4cofucesj3wlfwfbfvjpxo66a`
with host header `pi.soramitsu.io`.

## Source and build

The previous public HTML, configuration and Bunny origin matched the retained
Ethereum history release. All 13,293 retained source files matched its manifest.
The starting checkout was based on `1ac1cffd1`. The release uses the newer
local master at `678e79e7a` and restores the deployed trading charts, Studio
handoff, Telegram support and Ethereum history in `528d68806`. The local Swap,
Bots, wallet and market changes were integrated in `cfbdba53a`. Documentation
followed in `90780f030`. The build from that revision stayed local after a
test caught missing wrapping for long labels in Strategy Studio. The fix is
in `af7cf73bf`.

The final build used a separate source directory. All 13,519 files were compared
with the Git blobs. Twenty critical files were identical to production, including
the Store configuration and SORA Pay packages, network configuration, signing
context, bridge history, entitlement checks, TONSWAP and publisher checks.
Compared with the previous release, 541 files changed, 240 were added and 14 removed.
Later edits to the Super Smart Orbit strategy in the shared checkout were
outside this build. The release retains Curve for new Dynamic reviews. Raw audit downloads,
private service records and local review material were kept outside Git.

The pinned Yarn publisher ran with `IPFS_PUBLIC_GATEWAY_URL=https://pi.soramitsu.io`.
Feature parity passed for both networks. Each build has 924 files. Only
`env.json` differs. The production and testnet DAGs were exported and imported
separately at the approved OVH origin. Both recursive pins and all 99 retained
pins verified. The HTML, entry JavaScript and lazy JavaScript returned HTTP 200
with the expected types. All 78 sampled origin responses matched the builds
without redirects.

## Checks before the switch

The application tests covered 13,593 cases in 1,171 suites during integration.
One layout assertion required the fix above. Four simulations reached the time
limit. All 80 tests in those three suites passed on rerun at the original
limits. The release snapshot also passed 341 focused application tests, 437
tooling checks, 78 tests in the changed script suites and 13 translation checks.
All 16 deployment operator checks passed. These runs overlap.

The wider script run in the shared checkout passed 3,675 of 3,692 tests.
All 17 failures were in the comparison, forward study and opportunity tests
for Super Smart. They saw an opening amount of 2 where the fixtures required
3. The shared trading code was changing at the time. The same three suites
passed all 24 cases in the release directory with the original timeouts.

## Production

All ten candidate pages passed the official WebKit check using the built
files on the public hostname with a 30-second settling time. These checks
covered Swap, Bots, Store, Buy XOR, Get TS, Wallet, Burn, Points, Bridge and
Stats. The production origin was saved on Bunny zone 5860217. An authenticated
read confirmed the new origin, host header, TLS verification, redirect handling
and both existing edge rules before the purge. Host forwarding and error caching
remained disabled. The purge was accepted on 15 December at 14:22 UTC.

The initial public read still showed the prior CID. Four seconds later the root
header and HTML matched the new release. The entry JavaScript and CSS matched
before the sequential checks of the Swap dependencies and remaining files.

Each of the same ten routes mounted on the public hostname with the expected
CID and mainnet RPC, with no failed requests or console errors. All passed on
the first attempt. The live Stats capability checks took 567, 5,128 and 1,282 ms.

In a separate guest session, WebKit opened Swap, enabled Transactions through
Customize and read real public history. All five visible rows fit the 617 px
and 358 px cards, with zero horizontal overflow. Account and explorer controls
were visible on each row. The public screenshots of both widths and the Bots
icon matched the candidate images byte for byte. The served icon also matched
the committed SVG. The checks used no wallet and signed no transactions.

All 924 files, totaling 43,417,859 bytes, matched the release manifest by
size and SHA-256. The initial and final root reads also matched, bringing the
total to 926 verified responses, with no retries, redirects or failures.

The independent final WebKit check at 14:29 UTC reached `Swap - Polkaswap`
on the production CID with the Swap interface mounted, mainnet RPC verified,
zero failed requests and zero console errors. A final direct request returned
HTTP 200 with the same root and exact HTML.

During public verification, the entire script test project ran again against
the frozen release directory. All 3,692 tests in 188 suites passed across
five shards. The suite inventory and log hashes are in
`release-unit-scripts/shards.json`.

## Evidence and rollback

The release files are in `/private/tmp/ps-combined-20261215-source`. The local
evidence directory is `output/playwright/combined-20261215/`. It contains
`source-comparison.json`, `source-evidence.json`, both CAR files, the publication
and replication receipts, pin checks, the Bunny save and purge receipts,
`warm/live/public-complete-body-verification.json`, both route reports,
`ui-live.json`, the three screenshot pairs and the final WebKit receipt.
`completed.json` records checksums of the main receipts and screenshots.

For rollback, verify the previous production and testnet pins separately on
the [approved origin](../ipfs-origin-ovh.md). Recheck the previous production
files and candidate routes. Restore its production CIDv1 at the same Pi origin
with the same host header and edge rules, confirm the saved settings, purge
the zone, then repeat the public root, warm-up and WebKit checks. This web
release did not alter the indexer or RPC services.
