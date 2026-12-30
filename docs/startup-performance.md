# Startup performance

## Telegram Mini App wallet startup

Open the Polkaswap Mini App, then choose **Wallet → SORA Wallet → Import account** to recover a SORA v2 account from its 12-word phrase or encrypted JSON backup. Opening the website in an ordinary browser uses the browser wallet list.

Telegram places launch parameters in the same URL fragment that Vue Router uses for navigation. On a Telegram launch, bootstrap gives the [Telegram SDK](https://core.telegram.org/bots/webapps#initializing-mini-apps) up to eight seconds to read the fragment before importing the router or shell. It then removes Telegram parameters while keeping the IPFS path, app route and unrelated parameters. On a native webview reload, the Telegram bridge allows the SDK to resume its own session.

Only nonempty SDK initialization data selects the Mini App wallet UI. This does not authenticate an account or authorize signing. If the SDK is unavailable, browser wallets remain available. The desktop app continues to use SORA Wallet. Optional Telegram UI features and WalletConnect network setup run independently of local recovery.

Run `yarn playwright test tests/e2e/ui/telegram-wallet.spec.ts` for the mobile Mini App and ordinary browser checks. The tests stub Telegram and network access and leave the recovery form empty.

## Swap startup on slow mobile, 13 December 2026

The median time to both amount fields fell from **9.79 s to 6.91 s** in a fresh comparison against the first round. All six optimized cold loads finished between 6.88 s and 6.93 s. Mobile layout shift stayed at zero.

| Cold load of Swap                                              | Previous build | Optimized build |
| -------------------------------------------------------------- | -------------: | --------------: |
| 390 px, 150 ms latency, 1.6 Mbps, 4× CPU slowdown              |         9.79 s |          6.91 s |
| 390 px, 100 ms latency, 10 Mbps                                |         1.89 s |          1.47 s |
| 1400 px, 100 ms latency, 10 Mbps                               |         1.91 s |          1.47 s |
| JavaScript delivered before the fields appeared on slow mobile |       1,226 KB |          738 KB |
| First request to a simulated node on slow mobile               |         9.79 s |          9.26 s |

Each row shows medians from interleaved local production builds. The runs used the Chromium setup described below, with six cold loads per build on slow mobile and four at each faster width. The separate node check used three cold loads per build with a single simulated WebSocket endpoint. It measured the first `state_getRuntimeVersion` request. Live responses, quotes and signing are outside these timings.

The app now loads the RPC client, keyring and WebAssembly during connection and wallet setup. The icon module fell from 65.6 KB to 1.4 KB by leaving out hidden SVGs. The Sora font uses WOFF2 with a TrueType fallback. Sizes use decimal units and Brotli compression.

Some downloads moved later. At 10 Mbps on mobile, JavaScript requests through 1.5 seconds after the fields appeared went from 226 to 238. Total encoded subresource bodies over that window fell from 2.18 MB to 2.03 MB. Combining small chunks globally pulled the date picker into the first render and gave no consistent improvement, so the build keeps Rollup's default chunking.

## First round of Swap cold loads on 13 December 2026

The two amount fields appeared about 19% sooner at both widths. The narrow layout also avoided downloading the chart library until the user opened the chart.

| Median per cold load                                | 390 px before | 390 px after | 1400 px before | 1400 px after |
| --------------------------------------------------- | ------------: | -----------: | -------------: | ------------: |
| Both amount inputs in the DOM                       |       2.334 s |      1.894 s |        2.347 s |       1.894 s |
| JavaScript requests completed by that point         |           332 |          189 |            333 |           189 |
| JavaScript requests including the next 1.5 s        |           355 |          226 |            359 |           240 |
| Encoded subresource bodies including the next 1.5 s |      2.673 MB |     2.179 MB |       2.676 MB |      2.585 MB |
| Cumulative layout shift during observation          |         0.282 |        0.000 |          0.057 |         0.004 |

Each column represents eight fresh Chromium contexts, alternating two local production builds from the same source snapshot with and without the optimizations. Both used an IPFS path on a loopback HTTP/2 server, Brotli quality 4, 100 ms simulated latency, 10 Mbps download and no CPU throttling. The viewport height was 850 px. The app used English, an accepted disclaimer and the offline service stubs from `tests/e2e/ui/support/ipfs.ts`.

At 390 px with 150 ms latency, 1.6 Mbps download and 4× CPU slowdown, the median time to both amount fields fell from 11.44 s to 9.82 s across three cold loads per build. The slower profile still spent most of its time waiting for the shell.

The timer starts at navigation and stops when a mutation observer finds both `.swap-form .token-input input` elements. The remaining metrics use Resource Timing and layout-shift entries through 1.5 seconds after the form appears. This measures rendering and asset delivery. Wallet connection, live quote latency and production CDN performance are outside the measurement.

## Earlier measurements from October 2026

These measurements used cold loads of `/#/swap` from a production build served over HTTP/2 with Brotli. The network profiles and timing markers differ from the December checks.

| Cold load of `/#/swap` (median of interleaved runs)              | Before (2026-10-03) |     After |
| ---------------------------------------------------------------- | ------------------: | --------: |
| Swap form visible, mobile profile (150 ms RTT, 1.6 Mbps, 4× CPU) |              11.8 s |     9.5 s |
| Swap form visible, high latency (300 ms RTT, 5 Mbps, 2× CPU)     |               6.0 s |     4.1 s |
| Swap form visible, desktop profile (40 ms RTT, 10 Mbps)          |              2.10 s |    1.66 s |
| Cumulative layout shift (CLS)                                    |             0.9–1.1 | 0.04–0.05 |
| Transfer before the shell mounts (mobile profile)                |             1.85 MB |   1.41 MB |
| SORA SDK chunk (raw)                                             |             1.89 MB |   1.37 MB |

## How the first render loads

1. `index.html` loads the entry script and the single stylesheet.
2. `src/app/bootstrap` starts the fonts, app shell, header, menu and footer alongside Pinia, the router and i18n. The router starts loading the selected route as soon as the providers are installed.
3. Runtime plugins, the selected locale and the optional agent API load in parallel. The embedded wallet uses `plugins/runtime.ts` to share masking, scrolling and date support with the standalone wallet. The browser agent installs before mount. Only browsers with a WebMCP registrar load the catalogue, and history requests resolve the current indexer when needed.
4. The widget grid measures its width and applies saved visibility before mounting widget contents. Swap bundles its amount fields, status and fee details with the route. Desktop loads the visible chart immediately. Narrow screens load it when the user expands it.
5. The shared connection loads the RPC client and chain options on its first open. Closing or switching nodes cancels the attempt even while the modules download. The timeout covers both download and handshake. Adapters can still inject their own constructors.
6. Wallet and node startup share one keyring restore. The account store and Polkadot crypto backend load concurrently. The browser shim defers the upstream WASM module and leaves readiness to Polkadot. Use `loadAsyncImportWithRetry` from `@/shared/asyncImport` for the imports only. Keep provider construction, account restoration and crypto initialization outside the retry callback.

`build.modulePreload` is enabled. Each dynamic import fetches its static dependencies in parallel, so the browser does not discover them one level at a time.

## Rules

- **Keep heavy libraries off the startup path.** ECharts, ethers, the bridge store and APIs, and the zxing QR encoder must stay behind dynamic imports on pages that render at startup. `tests/unit/app/startupBundle.source.spec.ts` checks the known cases.
- **Avoid barrel imports that re-export heavy components.** `@/shared/ui/widgets` re-exports the chart widgets. Importing anything from it makes ECharts a static dependency, so import single widgets from their own files.
- **Resolve controls needed for first paint.** A `defineAsyncComponent` wrapper can leave a gap until its module resolves. `firstPaintComponents` in `src/plugins/soramitsuUI.ts` limits preloading to common controls. Tables, pagination and date pickers remain registered and load on demand. Check the download trace and layout shift before adding a control to this list.
- **Keep the icon font and app registry in sync.** The web build uses `glyphRegistry.ts` because `legacy-icon-font.css` hides inline SVGs. The recommended wallet extension star still uses an SVG. Add any new inline exceptions to the registry and its test. Standalone UI consumers retain the complete SVG set.
- **Give each subscription one owner.** Swap widgets read token getters directly. Each address setter binds its live balance, and the form's pair watcher replaces the quote stream. Calling those subscriptions again after a reversal duplicates balance reads and route discovery.
- **Node built-ins.** `vite-plugin-node-polyfills` maps `crypto` to `crypto-browserify`, which is large. `scripts/build/browserCryptoFallbackPlugin.mjs` resolves `crypto` to an empty module for `crypto-js`, `tweetnacl` and `brorand`, which only use it as a Node.js fallback when Web Crypto is missing. Before adding a package to that list, check that its browser code path never needs Node crypto.

## Checking a change

1. Build into a scratch directory with `yarn build --outDir <tmp>/dist`.
2. Run `yarn playwright test tests/e2e/ui/swap-startup.spec.ts` with the repository's preview configuration. It holds the WASM response until a user can enter an amount, then checks the real crypto exports and the first request to a simulated node. It also opens the chart and visits Explore to verify the table renders. The Chromium check measures decoded JavaScript through the first render with a 2.5 MB limit. This is independent of compression. The optimized build used about 2.05 MB, down from 3.62 MB.
3. Run the browser checks for the release routes against the build:

   ```bash
   IPFS_CHECK_SETTLE_MS=30000 node scripts/ipfs/check-browser.js --url 'https://polkaswap.io/#/swap' --preview-dist <abs path to dist> --no-spawn-gateway --browser=webkit
   ```

   Repeat for `/#/bots`, `/#/store`, `/#/buy-xor` and `/#/get-ts`.
