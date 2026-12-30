# Faster mobile Bots results on 20 December 2026 (Japan)

## Public mobile timing

Three fresh WebKit touch sessions at 390 × 844 measured navigation to the first visible results on [Bots](https://polkaswap.io/#/bots) using the same passive test before and after release. The median fell from 19.90 to 12.18 seconds, a 38.8% reduction. The board appears before the data is ready. The simulation still needs a live SORA v2 connection, verified hourly history and current fees. These measurements used desktop WebKit with touch emulation, a fresh browser context per visit, no wallet, no service worker and no artificial bandwidth limit. They do not predict every phone or connection.

| Run | All result times (seconds) | Median board (s) | Median to first history request (s) | Median history download (s) | Median results (s) |
| --- | --- | ---: | ---: | ---: | ---: |
| Previous production | 19.90, 16.21, 22.60 | 0.71 | 7.28 | 9.64 | 19.90 |
| Previous frontend with gzip | 14.21, 14.72 | 1.26 | 8.59 | 3.91 | 14.47 |
| Candidate static preview | 21.84, 12.35, 11.86, 11.19 | 0.36 | 6.44 | 3.29 | 12.10 |
| New production | 12.18, 12.54, 11.58 | 0.70 | 6.93 | 2.86 | 12.18 |

The candidate used the real public data services with local assets. The first candidate visit ran during the release transfers and waited 16.56 seconds before its first history request. The two additional instrumented visits logged RPC method timing and took 11.86 and 11.19 seconds. The public comparisons use the uninstrumented script on both sides. The completed hour advanced between the old and new measurements. The separate data comparison below used one identical interval. The columns show independent medians.

A repeat of the previous recorded mobile visit took 20.37 seconds to reach the historical results, compared with 26.82 seconds previously. Those single recordings include screenshot overhead. The new capture includes the complete wait at original speed in `bots-mobile-load.mp4`.

## Data and loading changes

The previous eleven requests now share three GraphQL POSTs. Each includes seven assets per interval with at most four 100-hour intervals. Each group retains independent timestamps, completeness checks and exact finalized block evidence. The RPC checks still run before requesting history. Time and denomination are read concurrently at the same finalized block. The token list downloads while the node connects. The wallet and Bots share just the in-flight versioned text, parse it separately and discard the promise on either outcome. On the live samples the token list request counts were 1, 1, 1 compared with two per visit before. No stored history, estimated fees, or shortened backtest was introduced.

For the 1,008 hours ending at 2026-12-19T23:00:00+00:00, all 7,056 records and page indicators matched the prior requests exactly. The total HTTP response body transfer fell from 8,822,488 bytes to 983,566 bytes (88.85% smaller) in the controlled comparison.

The approved Pi proxy now negotiates gzip for large JSON at `/graphql` with a 32 KiB threshold and level 4. Other clients of that public endpoint can also benefit. The upstream, database, worker, IPFS path and cache policy are unchanged. The original and revised configurations passed nginx validation. A graceful reload preserved service. The 875,272-byte comparison page transferred in 95,609 bytes, with identical decoded bytes. CORS preflight returned HTTP 204, a small query stayed uncompressed and the prior IPFS HTML matched.

## Build and publication

The previous release's CID, HTML and environment matched the [retained mobile release](bots-mobile-release-2026-12-20.md). Source reconstruction on `572989e2239e482f878e28ac1314267d2273f538` reproduced `8ae730e41805bf2b3d13812e5fea965c83904b5c` and all 13,677 tracked file hashes. The reviewed overlay in `bots.patch` contains just the loader changes, shared whitelist helper, wallet call site, tests and guide. Tree `1359867f1bd73e53d704d46890de979a834e90ca` passed verification of 13,678 files, preserving 22 critical hashes including Store, SORA Pay, Bridge and entitlement guards. Unrelated working tree changes stayed out. The isolated checkout is `/private/tmp/ps-bots-fast-20261219-source`.

The release used Node 26.15.1, Yarn 4.18.1, an immutable install and `IPFS_PUBLIC_GATEWAY_URL=https://pi.soramitsu.io yarn ipfs:publish` with version `1.46.0-572989e2239e-1359867f1bd7`. Feature parity passed. The production and testnet builds differ only in their environment. Their CARs were exported and replicated separately to the [approved Pi origin](../ipfs-origin-ovh.md). Full integrity checks passed for all 117 recursive pins. All 78 sampled origin responses matched, including the production HTML, JavaScript entry and lazy bundle, without redirects.

| Network | Previous CIDv1 | Published CIDv1 |
| --- | --- | --- |
| Production | `bafybeihdm56ulixtz5kbeo6vz4pvbguiluhj5vxkcp2pu2df7jg4ji5fgm` | `bafybeiezhsarz4oty3timp746lcgphr3ntmd5ybepplija5zokny6ztxuy` |
| Testnet | `bafybeih4athid3zv7dzfb3dosor7w5b52f4txnkdwb4hfimwjnqcqprbri` | `bafybeiffu2zzrrdyt3kq5rtobnayzn2v522hbrwfx6taaggpx55zdu6oee` |

Production CIDv0 is `QmYepbcjov9qPNVNGPXRJ3bB5nbVusCEtVVA8FeMvHAq4q`. Testnet CIDv0 is `QmZVHQp5jFY4v2R5tRj8nFxF75uywwHx32PJCiyFAp8qhi`. Bunny serves `https://pi.soramitsu.io/ipfs/bafybeiezhsarz4oty3timp746lcgphr3ntmd5ybepplija5zokny6ztxuy` with host header `pi.soramitsu.io`.

## Verification

The isolated source passed scoped ESLint, 1,047 application tests across 29 suites, 327 IPFS tests, 13 translation checks and 19 operator tests. Four existing hash-checked test-only dependencies were restored after publication. The full monorepo suite was outside this focused run.

Bunny saved the new origin at 23:11:42 UTC. The settings and both edge rules were verified and zone 5860217 accepted the purge. The first confirmed new root was observed at 23:11:43 UTC. The entry, Swap dependencies and remaining files were warmed in order. All 925 production files plus both root reads matched their expected hashes and CID. There were 0 retries and 0 redirects.

The candidate and public WebKit checks covered Swap, Bots, Store, Buy XOR, Get TS, Wallet, Burn, Points, Bridge and Statistics. All ten mounted on the correct route with zero console errors and zero failed requests. At 23:19:23 UTC a separate WebKit visit verified `Swap - Polkaswap`, the mainnet RPC and the expected root. The final public HTML and CID matched.

The mobile checks confirmed both WebGL renderers, the 672 outcomes, all 504 hourly readings and setup after the visualizations. The largest movement of the strategy selector or Start control while loading was 0.125 CSS pixels across 320 × 720, 390 × 844 and resizing from 320 to 390. The setup checks stopped at the disconnected wallet picker.

The first public HTML request after purge returned the new CID. During the first warmup the unchanged stylesheet returned HTTP 200 with the correct size and hash but the preceding root in its header. The verifier rejected that header. A direct recheck showed the new root and matching body. The complete sequential verification was then restarted. The failed check is retained in `warm/initial/`. There was no second switch or purge.

An additional scoped TypeScript comparison found four new diagnostics, all from the inferred type of the batch range array. The shared checkout now has an explicit range type. The correction passed ESLint and all 20 history loader tests. The release and corrected TypeScript produce byte-identical JavaScript in esbuild. The immutable publication tree is retained as built, and `type-only.patch` captures the source annotation separately for later builds. The scoped check still reports the same 114 pre-existing diagnostics on both the previous source and the corrected source.

## Retained evidence and rollback

`output/playwright/bots-fast-release-20261219/` contains the exact source delta, full overlay against the detached commit, build and server receipts, tests, route results, `performance.json`, `completed.json` and untrimmed MP4. `output/playwright/bots-fast-perf/` contains the before and after browser timings, paired query comparison in `parity.json`, gzip checks and scoped nginx change. No release commit was pushed.

To revert the frontend, verify the retained prior pins and files and run the prior candidate route checks. Restore the prior production origin, verify the saved settings, purge, warm and repeat every public gate. The response compression is independent of either build. Its change is in `/etc/nginx/migration-generations/final-six-20261104/snippets/pi-locations.conf`. The original file is retained at `/root/ps-bots-fast-20261219/original.conf` on the approved host. The guarded restore action in `run-pi.py` verifies the original hash `d47c306d73a0f6460e03492e4e2ebf75fd5f54cf22fd48d309202a04966c722f` and installed hash `98d7c54d66b19db7fe14b4d704d24abb0246975370d0c4385ac908bac08e0537`, tests the restored configuration and reloads nginx. Reconcile any intervening edits first. Recheck public GraphQL reads, CORS and the current IPFS origin after a rollback.
