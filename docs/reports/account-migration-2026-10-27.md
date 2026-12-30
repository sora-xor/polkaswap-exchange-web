# Account migration implementation validation — 27 October 2026

Status: **deployed** at `https://polkaswap.io/#/migration`. The separate private
relay is live at `https://pi.soramitsu.io/api/migration` and delivers to the
operator's verified private Telegram destination through
`@PolkaswapCommunityStoreBot`. See the
[deployment report](deployment-2026-10-27.md) for source provenance,
production/testnet CIDs, service paths and delivery evidence.

The page collects fee-free signatures from both old and new SORA Nexus accounts.
The relay independently verifies the evidence, commits it and its Telegram
outbox atomically, retains conflicting claims, retries delivery and exports
review CSV/JSON. Signature validity proves key control. The feature does not
determine rightful ownership, approve a mapping or execute a transfer.
Recommended independent ownership checks are documented in
[account migration operations](../account-migration.md#recommended-ownership-review-policy).

## Completed checks

- Final feature, navigation, sidebar and wallet tests: **49 tests across 10 files**.
- Relay and browser-checker tests: **163 tests across two files**, including
  durable SQLite restart/retry tests and real cryptographic proofs.
- Fresh complete `test:unit`: **14,381 tests across 1,275 files** passed. The
  browser-unit project passed 11,049 tests in 1,103 files; the Node-script
  project passed 3,332 tests in 172 files. Both processes exited successfully.
- Translation suite: **13 tests across four files**. All 31 catalogs have matching
  migration keys; Akkadian cuneiform enforcement passes.
- Isolated release candidate: feature tests, relay tests, translations, production
  and paired testnet builds, source integrity and static feature parity passed.
- Focused ESLint, Prettier, JavaScript syntax and whitespace checks passed.
- All six official candidate and live WebKit routes retained their exact route,
  title and mounted UI, with **zero failed requests and zero raw console errors**.
- The actual built two-wallet flow passed on candidate and live CDN assets:
  explicit byte-message signing, identical messages for both wallets, independent
  relay verification, receipt display and JSON download. These checks used public
  development keys and an intercepted temporary registry; they did not write
  synthetic claims into the production registry or submit transactions.
- Desktop and 390px mobile layouts were visually inspected without overflow.
- The deployed Telegram adapter delivered two explicitly synthetic messages,
  including a real dual-signature verification result. The production registry
  remained empty and its SQLite integrity check passed.

## Broader checks and limits

The full `test:unit` command ran both projects sequentially against the working
checkout and exited successfully. Browser-unit duration was 913.42 seconds;
Node-script duration was 1,428.84 seconds, including the historical chain
simulations. The isolated release candidate was checked separately with the
focused feature/relay and translation suites. Full working-checkout output is
retained as `output/migration/final-all-unit.log`.

Repository-wide `tsc --noEmit` reports **1,868 existing diagnostics** outside the
new migration source and its tests. It is not a clean repository-wide type gate.
The focused source lint and production build pass. Unreviewed locale copy uses
English fallback; locale-specific script constraints pass.

Raw local evidence is retained under `output/migration/` and is not committed.
Pre-existing workspace edits were preserved; publication used an isolated
overlay on the exact retained October 25 deployed source assembly.
