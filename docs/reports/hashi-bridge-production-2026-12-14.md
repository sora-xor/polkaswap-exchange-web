# Polkaswap bridge and Stats release, 14 December 2026

The [Hashi follow-up](hashi-followup-2026-12-13.md) is live on [Polkaswap](https://polkaswap.io/#/bridge). This release covers recovery after a lost SORA v2 submission reply, terminal approval statuses, reverted Ethereum claims, decimal separators, destination precision, changing transfer limits, unavailable gas estimates, Wallet token selection and Stats loading.

## Release identifiers

| Network | CIDv0 | CIDv1 |
| --- | --- | --- |
| Production | `QmSgztidpAijocfjdYVmpLZgUDKq6nj4Wu6DnSbj1Fx8aa` | `bafybeicauuxvdhkes6hxjh36a3vg3gvm6qv777nsh2r722ig53r4qvshr4` |
| Paired testnet | `QmPrx2EV5py8HZwcRd4u8N2oPP7p176iSYnKyjpfYJkzzH` | `bafybeiawt2x4bzso7j67i6qrhq57t4l5fhiuz3vn7nr66qk7sexdrapqey` |

## Source and publication

The [previous release](hashi-bridge-release-2026-12-13.md) matched the live HTML, CID, production configuration and Bunny origin before the rebuild. The isolated source at `/private/tmp/ps-hashi-fixes-20261213-source` retains Bots, Store and its vendored payment package, Buy XOR, Get TS, the other shipped routes and the entitlement guards. The [reconstruction record](../../output/playwright/hashi-production-20261213/source-reconstruction.json) accounts for all 13,189 files, including 32 changes, five additions and a regenerated Yarn install cache. The shared checkout contains separate work outside this release.

The pinned Yarn publisher used `IPFS_PUBLIC_GATEWAY_URL=https://pi.soramitsu.io`. Static route checks passed for both builds. All 933 production files matched the browser-tested build by SHA-256. The paired testnet differs only in `env.json`. Independent recursive hashes matched the [published CIDs](../../output/playwright/hashi-production-20261213/release-cids.json).

The operator exported, transferred and imported the CARs separately under `/srv/services/pi-ipfs/releases/20261213-hashi-followup` on the approved OVH Pi origin. Both recursive roots and [all 67 retained pins](../../output/playwright/hashi-production-20261213/origin-full-pin-verification.json) passed full integrity checks. [52 origin responses](../../output/playwright/hashi-production-20261213/origin-complete-body-verification.json) matched their expected bytes without redirects. The HTML, entry JavaScript and bridge transaction module returned the correct content types.

## Bunny

At 00:01:06 JST Bunny confirmed the saved production origin `https://pi.soramitsu.io/ipfs/bafybeicauuxvdhkes6hxjh36a3vg3gvm6qv777nsh2r722ig53r4qvshr4` with host header `pi.soramitsu.io`. Zone 5860217 retained forwarding off, redirects on, origin TLS verification on and error caching off. Both required edge rules matched the existing definitions before and after the switch. The API accepted the [purge](../../output/playwright/hashi-production-20261213/bunny-release-purged.json) at 00:01:07 JST. The first public response still carried the old root. At 00:01:12 JST the new CID and expected HTML matched. The entry assets and Swap dependencies were warmed sequentially before live browser verification.

## Rollback reference

The previous production root `bafybeidluodsaqqm342tjcp2koup3obpvi5eeqntfnn34verdatkptarlq` and paired testnet root `bafybeib7vitixpembaik4sgajdbycqnqmsxpa2imlvafqrbjqu7yvwtqze` remain pinned. A rollback would restore the previous production Pi origin, verify the host header, flags and rules, purge the zone and repeat the live checks. It would also restore the prior bridge and Stats defects.

## Bridge checks

Both production SORA v2 nodes agreed at [finalized block 28,713,349](../../output/playwright/hashi-production-20261213/probes/finalized-28713349.json). They returned Hashi status `Initialized` on network 0, 197 registered assets and the same VAL registration, with 18 decimals on each side. The VAL master contract matched the Ethereum mainnet address from the live configuration.

The [live token selector](../../output/playwright/hashi-production-20261213/probes/selector-1797174226076/result.json) showed VAL on both sides of SORA v2 → Ethereum in desktop Chromium and narrow WebKit. The [66,800 VAL replay](../../output/playwright/hashi-production-20261213/live/val-flow.json) used 367 verified public assets per engine and a disposable wallet with a recording transfer stub. A stale tab and a cancelled confirmation made no transfer calls. A confirmed action made exactly one call for the correct amount and left the wallet locked. No real wallet signed, no funds moved and the check did not establish settlement of the reported user's transfer.

The offline [German amount replay](../../output/playwright/hashi-production-20261213/locale/results.json) used synthetic prices and a six-decimal destination on the same compiled build. WebKit and Chromium, with both keyboard and whole-field entry, accepted `12,34` as `12.34` in both editors. One fiat unit at three per token produced `0.333333`. Direct token input `1,123456789` stopped at `1.123456`.

## Live browser checks

The [candidate](../../output/playwright/hashi-production-20261213/candidate/release-routes.json) and [live](../../output/playwright/hashi-production-20261213/live/release-routes.json) WebKit checks opened Bridge, Swap, Bots, Store, Buy XOR, Get TS, Stats, Wallet, Burn and Points on the requested routes with the expected interfaces mounted. All ten passed on the first attempt in both runs with zero failed requests and zero console errors. Each live response carried the new production CID. The [live Wallet shortcut](../../output/playwright/hashi-production-20261213/replays/live-wallet-2026-12-13T15-03-40-499Z/result.json) retained VAL and blank amounts on navigation and reload in desktop Chromium and mobile WebKit.

All five [live Stats requests](../../output/playwright/hashi-production-20261213/live/stats-1-timing.json) returned HTTP 200. The capability checks completed in 554, 6,304 and 678 ms against the existing 15-second deadline. The two chart requests still took about nine and ten seconds, respectively.

The [complete public check](../../output/playwright/hashi-production-20261213/warm/live/public-complete-body-summary.json) matched all 933 built files and two root responses with no redirects, retries or failed responses. At 00:08:13 JST the [independent final WebKit run](../../output/playwright/hashi-production-20261213/final-title-verification.json) observed the production CID, `Swap - Polkaswap`, a mounted Swap interface, a verified mainnet RPC and zero failed requests or console errors.

The [VAL fee replay](../../output/playwright/hashi-production-20261213/replays/live-fees-val-2026-12-13T15-08-10-143Z/result.json) used the verified public build, the finalized registration and simulated provider responses on desktop and mobile Chromium and WebKit. The [first fixture check](../../output/playwright/hashi-production-20261213/replays/README.md) incorrectly compared the token and bridge master addresses. The corrected check validated each independently. Missing gas disabled Next, Retry restored an estimate, and clearing the amount removed it. This replay ran offline and did not spend funds.

The [deployment receipt](../../output/playwright/hashi-production-20261213/deployment-completed.json) records the verified production release.
