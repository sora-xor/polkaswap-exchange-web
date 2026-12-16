# Ethereum Bridge History, 15 December 2026

[Bridge History](https://polkaswap.io/#/bridge/history) now displays matching transfers as pages arrive. Connect the SORA v2 account that sent or received the transfer and select Ethereum. The refresh icon indicates that older pages are still loading. Search by request or transaction hash. **Retry** repeats a failed read. **Restore history** reads all pages while preserving pending transfers and local drafts. See [Hashi history behavior](../hashi-transfers.md#ethereum-bridge-history).

## Reproduction and fix

On the [trading charts release](trading-charts-2026-12-15.md), a [normal read](../../output/playwright/eth-history-20261215/baseline-normal.json) left the list empty for about 27 seconds after loading began. The incoming query covered 3,357 multisig records across 34 pages. With [Etherscan returning an error](../../output/playwright/eth-history-20261215/baseline-offline.json), the old app finished all 35 reads and displayed an empty list for a known settlement.

The app now waits for the selected node to finish initializing, restores the account independently of WalletConnect startup and reads incoming and outgoing history concurrently. Each page can publish matching rows without blocking the transfer form. A partial read, cursor loop or wallet change cannot advance the completion marker. Incoming records without an explorer result require a successful indexed settlement, valid Ethereum evidence and a completed mapped request on SORA v2. Missing explorer fees stay unknown. No signing or settlement rules changed.

Two builds were held back despite passing all ten general route checks.

- [First build](../../output/playwright/eth-history-20261215/release-cids.json) missed the known outgoing transfer on a [cold start](../../output/playwright/eth-history-20261215/candidate-webkit-outgoing.log). The same transfer [appeared after node initialization](../../output/playwright/eth-history-20261215/ready.log). The fix bounds the wait for the chain API and cancels it on an account change.
- [Second build](../../output/playwright/eth-history-final-20261215/release-cids.json) displayed the outgoing transfer but [timed out on a valid page](../../output/playwright/eth-history-final-20261215/candidate-webkit-outgoing.log). Another [parallel read](../../output/playwright/eth-history-final-20261215/candidate-chromium-retry.log) returned after 20.5 seconds. The [unavailable explorer test](../../output/playwright/eth-history-final-20261215/candidate-chromium-offline.log) also recorded a page error. Indexer pages now allow 30 seconds. Individual chain and explorer lookups keep their shorter bounds.

## Release provenance

| Network | Previous CIDv1 | New CIDv1 |
| --- | --- | --- |
| Production | `bafybeidder7bkltg4gsfcb5wznjs55pcd4xh2fw4ojebm6q4bujalsuyua` | `bafybeigtsrij7qh5wcle7g2fon3umzi55djarbpkjrpr4n4h7nxpu4rgpq` |
| Testnet | `bafybeicsj4etdqchv754dgsmojkcq3c2iogcyibn6gngactldqxpzovo4m` | `bafybeiexj4crca4fp5rm7jo5fpfyizttshi27umckhpghc6vtcfidclisi` |

The [publisher](../../output/playwright/eth-history-ready-20261215/publisher-receipt.json) produced CIDv0 `QmcaZuQ9KNQ9fEXoNAdLrKJQAmdDEfCURGoWqHigt2fDMd` for production and `QmYXJA5kwQ3HMGvfTLJXG7inB6pFPLd1PteEgWMTpjWvh7` for testnet. The production origin is `https://pi.soramitsu.io/ipfs/bafybeigtsrij7qh5wcle7g2fon3umzi55djarbpkjrpr4n4h7nxpu4rgpq` with Host header `pi.soramitsu.io`.

The [source comparison](../../output/playwright/eth-history-ready-20261215/source-comparison.json) verified the predecessor's HTML, environment and 13,292 source files. Build source is `/private/tmp/ps-eth-history-ready-20261215-source`. Apply the [12-file overlay](../../output/playwright/eth-history-ready-20261215/source-delta.tar.gz) to the exact trading charts source and compare all 13,293 hashes with the [manifest](../../output/playwright/eth-history-ready-20261215/source-evidence.json). The [patch](../../output/playwright/eth-history-ready-20261215/history.patch) preserves deployed signing checks, SORA Pay 0.2.2 and Store configuration, Bots, charts, default nodes and entitlement guards. Other shared checkout changes were excluded.

The publisher passed feature parity. Production and testnet each contained 935 files and differed only in the environment. The two CARs were [replicated separately](../../output/playwright/eth-history-ready-20261215/replication-completed.json) to the approved Pi origin. All 97 recursive pins passed verification. All 80 [origin responses](../../output/playwright/eth-history-ready-20261215/origin-complete-body-verification.json) matched the expected bytes.

## Verification

The [release test results](../../output/playwright/eth-history-ready-20261215/candidate-approved.json) include 11,993 app tests across 1,133 suites. The focused run covered 523 of those tests. All 13 translation tests, 413 build, testing and IPFS script tests, 16 operator tests and scoped ESLint checks passed. The [TypeScript comparison](../../output/playwright/eth-history-ready-20261215/type-comparison.json) found 128 existing diagnostics in the selected files, down from 147, and no new diagnostics. This was a targeted diagnostic comparison. The shared checkout passed its [485 focused tests](../../output/playwright/eth-history-ready-20261215/shared-focused.log). The full set of [3,651 script tests](../../output/playwright/eth-history-ready-20261215/earlier-scripts.json) passed on the first build. Only the history implementation and two app test files changed between that build and the release.

The browser fixtures used public records at blocks 28,726,504 (incoming) and 28,451,195 (0.1 ETH outgoing). Disposable sessions exposed a read-only account and denied signing. Checks compared the account, request hash, transaction ID, amount, asset and Ethereum mainnet selection. No private wallets, signatures, broadcasts or claims were involved.

The [candidate WebKit checks](../../output/playwright/eth-history-ready-20261215/candidate/release-routes.json) passed Swap, Bots, Store, Buy XOR, Get TS, Wallet, Burn, Points, Bridge and Stats. The [incoming](../../output/playwright/eth-history-ready-20261215/candidate-active-search-chromium-normal.json) and [outgoing](../../output/playwright/eth-history-ready-20261215/candidate-active-search-webkit-outgoing.json) checks also searched during the active scan. With [Etherscan unavailable](../../output/playwright/eth-history-ready-20261215/candidate-chromium-offline.json), the first matching transfer was visible 3.3 seconds after the first history request. The second page took 22 seconds including an intentional 21-second delay. All 35 reads completed.

Bunny [confirmed the save](../../output/playwright/eth-history-ready-20261215/bunny-release-saved.json) and [accepted the purge](../../output/playwright/eth-history-ready-20261215/bunny-release-purged.json) for pull zone 5860217. The [first public read](../../output/playwright/eth-history-ready-20261215/public-root-reads.jsonl) returned the new IPFS root and HTML hash. The [settings readback](../../output/playwright/eth-history-ready-20261215/bunny-confirmation.json) verified the origin host, TLS and both edge rules.

## Live results

Times start at the first history request. They are individual observations with the production site and indexer. Initial app and wallet setup add time.

| Check | Time to matching transfer | Result |
| --- | ---: | --- |
| [Incoming, Chromium](../../output/playwright/eth-history-ready-20261215/public-chromium-normal.json) | 4.7 s | Searched by hash and opened the settled transfer |
| [Outgoing, WebKit](../../output/playwright/eth-history-ready-20261215/public-webkit-outgoing.json) | 2.8 s | Matched 0.1 ETH, with all three account records available after about 57 seconds |
| [Simulated explorer failure, Chromium](../../output/playwright/eth-history-ready-20261215/public-chromium-offline.json) | 2.4 s | Matched the verified incoming settlement and opened details |
| [Simulated Pi read failure, Chromium](../../output/playwright/eth-history-ready-20261215/public-chromium-retry.json) | 4.9 s | Retry recovered the record. Reload retained it and used two more history requests |

All four runs finished with no other account's rows, no signature requests, no failed browser requests and no console errors. The failure simulations intercepted responses only inside the test browser. A first scan may still take a minute or longer, particularly for older transfers. The indexer still needs to return the page containing a transfer before it can appear.

At 390 × 844 in [WebKit with touch enabled](../../output/playwright/eth-history-ready-20261215/public-mobile-restore-webkit-outgoing.json), the 0.1 ETH row remained visible while Restore history made 35 additional requests. Search also filtered to that transfer during the initial read. The [initial test](../../output/playwright/eth-history-ready-20261215/public-compact-restore-webkit-outgoing.log) saw all three rows but relied on a desktop footer label hidden at that width. The corrected probe checked the same connection state directly in the settings store. This was browser emulation.

[All ten public routes](../../output/playwright/eth-history-ready-20261215/live/release-routes.json) mounted and passed on their first attempts. The [public comparison](../../output/playwright/eth-history-ready-20261215/warm/live/public-complete-body-summary.json) matched all 935 files plus the initial and final root requests, with no redirects, retries or failures. The [final WebKit check](../../output/playwright/eth-history-ready-20261215/final-title-verification.json) reached `Swap - Polkaswap` with the expected root, a verified mainnet RPC, zero failed requests and zero console errors. [Combined verification](../../output/playwright/eth-history-ready-20261215/release-verified.json)

## Rollback

Verify the retained predecessor pins and the previous production HTML, JavaScript and configuration at the Pi origin. Recheck the candidate routes. Restore the previous production origin from the [previous roots](../../output/playwright/eth-history-ready-20261215/previous-cids.json), keeping the host and edge rules. Confirm the save, purge the Polkaswap pull zone and repeat the public root, byte and browser checks. Rolling back restores the previous history behavior. This release changed no indexer service, RPC configuration or contract.
