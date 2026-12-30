# Bots mobile network startup release · 20 December 2026 JST

[Production Bots](https://polkaswap.io/#/bots) reached verified results in **6.67 seconds** on the median mobile WebKit visit, down 49.2% from the three fresh visits to the prior deployment. The previous release's separately recorded median was 12.18 seconds.

## Public measurements

| Median from navigation | Prior release | Current release |
| --- | ---: | ---: |
| WebKit animated board visible | 1.27 s | 0.70 s |
| WebKit first public history request | 7.47 s | 0.96 s |
| WebKit last history response finished | 10.95 s | 4.74 s |
| WebKit verified study visible | 13.14 s | 6.67 s |
| Throttled Chromium board visible | 6.47 s | 4.85 s |
| Throttled Chromium verified study visible | 21.51 s | 12.39 s |

Each set has three fresh touch contexts at 390 × 844 and device scale factor 2, with service workers blocked. Browser timing begins at navigation and ends when the completed-hour timestamp appears. Each sample checks the release HTML and CID, three successful public history requests and no browser errors. The automation query parameter suppresses the first-launch disclaimer. No sign-in, trading or synthetic results were used.

- WebKit with the available network took 13.41, 13.14, 12.69 seconds before and 7.58, 6.62, 6.67 seconds after.
- Chromium with cache disabled, a 3× CPU slowdown, 85 ms latency and 10/2 Mbps download/upload limits took 21.97, 20.72, 21.51 seconds before and 12.39, 12.90, 11.77 seconds after. These are browser emulations. Phone hardware, network, CDN and node response times vary.
- On the ordinary public URL, an extra WebKit trace started history at 0.86 seconds and sent the first socket request at 2.61 seconds. It subscribed to runtime updates at 2.95 seconds without either metadata RPC. Verified results appeared at 7.09 seconds. The two older socket traces spent 2.62 and 2.65 seconds from first socket request to that subscription.
- Separate uncut WebKit recording reached results in 7.74 seconds. The recording includes initial loading, playback and interaction. Both plots used WebGL. Its timing includes capture overhead. The board moved 0.281 CSS pixels between the first and ready frames.

## Network changes

The first successful probe of the two defaults can start the automatic connection. The slower probe continues for the node picker. Runtime imports overlap node selection. The dashboard can start the three bounded history queries when the intended public network and indexer are configured. It verifies finalized state, network identity, denomination, selected client and hour before accepting them. A source change invalidates that work.

Fee preparation starts alongside history. Selection still depends on verified history and eligible assets. The first network fee and reverse quote run concurrently against one pinned state. A delayed asset now wakes the study through a watcher. Stalled preparation counts the time already spent loading. Trading and signing rules are unchanged.

Both official SORA v2 nodes returned identical version 16 metadata at finalized block `0xebccc9fb5c37ec98ec189eae8d40f8e1ab53ba3138e95fe17903e141fe4fc5bd`. The application ships the gzip-encoded 697,086-byte SCALE payload as a 161,375-byte relative asset, SHA-256 `50a7bea5f13ca1f062d134a5fca3880391ca0895635eb73fe600af9482f1959c`. The SDK requires the live genesis and spec 142. Before offering this payload, the connection checks the file size and digest plus runtime code hash `0xd601b781566850086b9341552bcde75b43902665a01fc94897da2adf3cac9a26` on the selected official socket. Failure, changed runtime, unsupported decompression, late data or a different endpoint keeps the regular SDK path. One local preview completed a token-list request before the second consumer started and therefore issued two sequential requests. All three timed WebKit visits on each live release fetched it once. A preview with one deliberately corrupted metadata byte fell back to both metadata calls and still completed in 8.36 seconds. See [refresh guidance](../bots-quant-loop.md#refreshing-the-data).

## Release identity

| Network | Prior CID and CIDv1 | Published CID and CIDv1 |
| --- | --- | --- |
| Production | `QmYepbcjov9qPNVNGPXRJ3bB5nbVusCEtVVA8FeMvHAq4q` / `bafybeiezhsarz4oty3timp746lcgphr3ntmd5ybepplija5zokny6ztxuy` | `Qme4MYoxQXWHNbA2LN12Y69JgyDg2Q2eiCxqmHHMy6MTTq` / `bafybeihjrzfxbbyfq4smedzducgw2gak6vyvhon5zlqgsrdeoxdrt4ayfq` |
| Testnet | `QmZVHQp5jFY4v2R5tRj8nFxF75uywwHx32PJCiyFAp8qhi` / `bafybeiffu2zzrrdyt3kq5rtobnayzn2v522hbrwfx6taaggpx55zdu6oee` | `QmVK7L9BhaQSqP6oqgc18YUTnhJiRmQFzUDinhrZxBvbV7` / `bafybeidhts7wn2draxe3gepqj2is2xthzgicjin5d23i5urjlfxcwksp5y` |

Production uses `https://pi.soramitsu.io/ipfs/bafybeihjrzfxbbyfq4smedzducgw2gak6vyvhon5zlqgsrdeoxdrt4ayfq` with host header `pi.soramitsu.io`. The retained build directory is `/private/tmp/ps-bots-start-20261219-source`. The prior production tree `1359867f1bd73e53d704d46890de979a834e90ca` matched all 13,678 source files and public HTML and configuration. The isolated release updated 17 paths, verified 13,682 files and kept the 22 critical files unchanged, including the Store configuration, payment packages, capabilities, bridge code and publisher. Replaying the full binary patch on commit `572989e2239e482f878e28ac1314267d2273f538` in a separate Git index reproduced release tree `6907e1b7c96ed9a627923dc8ff5a488a10adef16`.

## Verification

- Node 26.15.1 and pinned Yarn 4.18.1 with immutable install. Scoped lint passed. All 1,132 focused application tests in 34 suites, 327 IPFS tests, 13 translation tests and 19 operator checks passed. Scoped TypeScript diagnostics fell from 14 to ten, all pre-existing in test code. This was a targeted run.
- The standard publisher used the Pi gateway override and checked combined feature parity. Production and testnet CARs were exported and imported separately. Both recursive roots and full pin integrity passed on the approved OVH origin. All 78 sampled bodies matched with zero redirects. Both metadata assets also matched byte for byte.
- The polkaswap zone 5860217 was saved, read back and purged. Host forwarding and error caching are off. Redirect following and origin TLS verification are on. Both required edge rules were verified. Entry files and Swap dependencies were warmed sequentially before browser checks. All 929 public checks matched the production root and SHA-256 manifest for 927 files. The verifier retried 0 requests.
- WebKit verified swap, bots, store, buy-xor, get-ts, wallet, burn, points, bridge, stats on the candidate preview and the public site. All ten mounted their own feature with zero failed requests and console errors. A final independent Swap check returned **Swap - Polkaswap**. The mobile checks covered widths of 320 and 390 pixels and resizing between them. Maximum movement in the separate automated layout checks was 0.125 CSS pixels. Both visual checks covered 672 outcomes, playback and selection. All 12 strategy options, 16 risk terms and disconnected wallet picker were exercised.
- Release verification finished at 2026-12-19T23:46:22.928764+00:00. Local artifacts are in `output/playwright/bots-start-release-20261219`, including `completed.json`, `source-comparison.json`, `overlay.patch`, `performance.json`, `cellular.json` and `bots-mobile-load.mp4`. Timings and runtime capture records are under `output/playwright/bots-start-perf`.

For rollback, validate the retained prior production root and its separate testnet pin, check the combined release routes, restore the prior production URL with the same host and edge settings, confirm, purge, warm and rerun the public release checks. This release made no indexer, node or signing-service changes.
