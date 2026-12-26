# Polkaswap deployment — 10 October 2026

Status: **deployed and publicly verified; full tooling validation incomplete**. Bunny confirmed the origin save before the full-zone purge was submitted. All five public WebKit routes passed with zero failed requests and zero console errors. The final title was `Swap - Polkaswap`; public HTML and entry assets returned complete matching HTTP 200 bodies with the new production CID. App unit, focused feature, and translation tests passed. The full script unit project was interrupted under extreme local host contention and must not be reported as passed.

The release was built from branch `ui-updates`, HEAD `0fbddf49939e2936b48daece66aaa53fb513ca5d`, including the existing uncommitted working-tree source. The [source receipt](../../output/playwright/redeploy-20261010/source-evidence.json) records the Git status and hashes for 13,084 files. The [publisher log](../../output/playwright/redeploy-20261010/publish.log) records the build and both published roots.

## Release identity and feature preservation

| Artifact | Previous deployed CIDv1 | Candidate CIDv1 |
| --- | --- | --- |
| Production | `bafybeib5oztka2usnzaupedcsywwgrlo7onjrib5hsm62uur5b2gifbuiy` | `bafybeiadarzvjgpyrs2dl5irgaevsogf5gszbaiwvaz7mgriap3bhx4l3i` |
| Paired testnet | `bafybeibabo7o2wqp7t7t3hcpywui75ynhurqyqobx3n2x4mbh6pg7vacbm` | `bafybeihrbwmcavfmrqwi2q3ceidypfzhkjl4b3qvliflrwgr46i45i7nxe` |

Production CIDv0: `QmNYRsLWQJSonQkWrup4THUDQGroimroRyFzTFzZk3hzch`. Testnet CIDv0: `QmeZczEFsR5rd3SEpEXiLUimUsjnDK29mLykGMKUGQVZ2G`. Production alone is selected for `polkaswap.io`. The [CID receipt](../../output/playwright/redeploy-20261010/release-cids.json) retains both representations.

The pre-build comparison used the [9 October deployed release](deployment-2026-10-09.md) and its 8,200 recorded source paths. None were missing; 8,133 hashes still matched and 67 changed. Changes principally affect Buy XOR/Get TS card and bridge flows, translations, wallet presentation, and the substrate connection cache. The new Buy XOR card route bridges MoonPay's ETH directly to SORA Nexus before swapping it for XOR; Get TS retains its DAI route. Buy XOR's swap impact limit is 15%, while Get TS retains 5%.

Swap, Bots, Store, Buy XOR, and Get TS remain assembled together. The shipped production configuration, Store configuration, route assembly, `package.json`, `yarn.lock`, and `@sora/sora-pay` 0.2.2 archive are preserved. The payment archive SHA-256 is `096edc1cddd706902bde50ed83feb6b80c374caf9b692ead30899665d7842a4a`. Live production `env.json` and `community-store.json` matched the candidate before building. The [feature-provenance receipt](../../output/playwright/redeploy-20261010/feature-provenance.json) retains the previous/current hashes and required combined routes.

Both publications passed the publisher's combined feature-parity gate before IPFS add/pin. The separately retained [static parity result](../../output/playwright/redeploy-20261010/static-feature-parity.json) covers the frozen production build: 839 reachable modules, 8,576 checked relative imports, all 45 required route fragments, and reachable Swap, Bots, Store, Buy XOR, and Get TS page chunks.

## Separate replication and complete-body checks

The publisher used the explicit `IPFS_PUBLIC_GATEWAY_URL=https://pi.soramitsu.io` override. Production and testnet DAGs were exported and imported separately into the approved origin at `207.254.29.218`, using the isolated offline Kubo service described in [the origin runbook](../ipfs-origin.md).

| CAR | Bytes | SHA-256 |
| --- | ---: | --- |
| Production | 42,847,746 | `c609c282f39f3f41038deefa1454e67b7217f74b0b21109d6ded10303e05ba5a` |
| Testnet | 42,845,909 | `03060bae2b4a18495645a0c7848025143aa39991ff6d7ef7a7317f3824028b30` |

The separate [production CAR](../../output/playwright/redeploy-20261010/production.car) and [testnet CAR](../../output/playwright/redeploy-20261010/testnet.car) are retained with the [CAR receipt](../../output/playwright/redeploy-20261010/car-evidence.json). Both [production](../../output/playwright/redeploy-20261010/import-production.log) and [testnet](../../output/playwright/redeploy-20261010/import-testnet.log) imports reported successful root pins. The [pin-integrity check](../../output/playwright/redeploy-20261010/origin-pin-integrity.log) confirmed both recursive roots and reported every retained pin `ok`.

Before promotion, complete HTTPS bodies matched the expected sizes and SHA-256 hashes for production `index.html`, `env.json`, Store configuration, entry JS/CSS, loader image, and all five route chunks, plus paired testnet `index.html` and `env.json`. All 13 checks returned HTTP 200. The [complete-body manifest](../../output/playwright/redeploy-20261010/origin-bytes.json) records each response; representative results are:

| Body | Bytes | SHA-256 |
| --- | ---: | --- |
| Production/testnet `index.html` | 4,529 | `15dd0be920d34df7a121632c8d57f126114c4bd927d3207a5cef59005afad8ae` |
| Production `env.json` | 1,790 | `e2221c7643ea0d3db1d2544ca0c6f1835cf8c6cfd6719f0a81d5c646493fe7c2` |
| Production `community-store.json` | 179 | `832ded26f4067db578eea2bdbfe5fbd337fcf7f3934331a0516bfa6a9220a231` |
| Production `assets/index-BIF0TPNs.js` | 144,646 | `668bd8c6cdb8e5d0198631112f50e4d1b0c1249ae5de3e3761271572f3a3a4e8` |
| Production `assets/style-DL7aYyio.css` | 1,114,448 | `9c33d526b020eb7325c08734d7345337453e93f6e0ebface00481a5b65b458c3` |
| Testnet `env.json` | 2,708 | `f3146e8fdc21eaff6c58a6563ac97cae6636504083b5f607adcc6982d69fae7d` |

## Validation and limitations

Tests use Node 26.11.1 and repository-pinned Yarn 4.10.3. The focused run selected all 45 dirty tracked/untracked app unit suites, including Buy XOR, Get TS, temporary-wallet, bridge, wallet UI, shell, Bots, and provider coverage. This is a conservative coverage set: the previous deployed source receipt did not hash test files, so the selection is not a literal test-hash delta. Wallet/provider tests use mocks and do not sign live transactions.

| Gate | Result | Duration |
| --- | --- | ---: |
| Focused changed-feature unit suites | 45 files, 848 tests passed; exit 0 | 60.25 s |
| Translation consistency | 4 files, 13 tests passed | 1.35 s |
| App unit project | 1,092 files, 10,906 tests passed | 1,016.68 s |
| Complete `test:unit` command | Incomplete; interrupted with exit 130 during script project | — |
| Focused script diagnostic | Fixture hook exceeded 60 seconds; 21 tests skipped before assertions | 77.43 s |

The [focused unit log](../../output/playwright/redeploy-20261010/changed-features.log), [translation log](../../output/playwright/redeploy-20261010/translation.log), and [full original unit log](../../output/playwright/redeploy-20261010/unit.log) retain the results. Existing Browserslist metadata and jsdom canvas warnings did not fail the focused gates.

The script project ran for over an hour and emitted provisional failure and skip markers. A separate [diagnostic run](../../output/playwright/redeploy-20261010/goal-bundle-study-focused.log) failed in `goal-bundle-study.spec.ts:23` while constructing its fixture: the explicit `beforeAll` hook exceeded 60 seconds, so none of its 21 assertions ran. This does not establish the cause of every original failure marker. The original dot reporter emitted no final failure names, assertion stacks, or script totals after interruption; those remain unknown.

Read-only host diagnostics recorded load averages of 99.05 / 129.95 / 157.07 on 16 cores. These conditions make the tests' real monotonic capture and freshness deadlines sensitive to scheduling delays. Only the verified test process received SIGINT; its wrapper and worker processes exited with code 130. No unrelated processes, source, test timing policies, or production guards were changed. No additional retries were started under that contention. The [test summary and host snapshot](../../output/playwright/redeploy-20261010/tests-summary.json) and [partial script log](../../output/playwright/redeploy-20261010/script-partial.log) preserve the limitation. The full unit command did **not** pass.

All five candidate WebKit checks passed against the frozen production static preview. Each remained on its requested route, displayed the mounted feature UI with the correct title, removed the bootstrap loader, verified the official mainnet RPC, and reported zero failed requests and zero console errors. The [candidate summary](../../output/playwright/redeploy-20261010/candidate-summary.json) links the individual reports and screenshots.

| Candidate route | Title | Failed requests | Console errors |
| --- | --- | ---: | ---: |
| `/swap` | Swap - Polkaswap | 0 | 0 |
| `/bots` | Bots - Polkaswap | 0 | 0 |
| `/store` | Store - Polkaswap | 0 | 0 |
| `/buy-xor` | Buy XOR - Polkaswap | 0 | 0 |
| `/get-ts` | Get TS - Polkaswap | 0 | 0 |

## Bunny promotion and live verification

The `polkaswap` pull zone (ID `5860217`, hostname `polkaswap.io`) now has origin `https://pi.soramitsu.io/ipfs/bafybeiadarzvjgpyrs2dl5irgaevsogf5gszbaiwvaz7mgriap3bhx4l3i` and Host header `pi.soramitsu.io`. Authenticated Safari inspection verified forward host header off, follow redirects on, origin SSL verification on, cache error responses off, and Smart Cache on.

`RawDwebOriginHeaders` adds `Sec-Fetch-Dest: empty` on origin requests matching `*://polkaswap.io/*`. `SetPolkaswapCSP` uses Cache Origin Set Response Header for that host condition; its complete value was checked against [the deployment runbook](../../AGENTS.md). The [Bunny receipt](../../output/playwright/redeploy-20261010/bunny-evidence.json) records the settings, origin-save success toast, and authorized full-zone purge. The optional purge tag was left blank; Purge was submitted and its dialog closed after the origin-save confirmation.

The immediate public root at 19:44 JST returned HTTP 200 with `x-ipfs-roots: bafybeiadarzvjgpyrs2dl5irgaevsogf5gszbaiwvaz7mgriap3bhx4l3i`. Its complete 4,529-byte document matched candidate SHA-256 `15dd0be920d34df7a121632c8d57f126114c4bd927d3207a5cef59005afad8ae`. The [response headers](../../output/playwright/redeploy-20261010/immediate-live-root.headers) and [body](../../output/playwright/redeploy-20261010/immediate-live-root.html) retain this evidence.

Sequential warming verified 186 responses against complete expected build bytes. The [warming manifest](../../output/playwright/redeploy-20261010/live-warm-bytes.json) and [final delivery check](../../output/playwright/redeploy-20261010/final-delivery.json) record HTTP 200 and exact bodies for the current public root, index, configuration, and entry assets. Both public HTML paths report the new production CID.

| Live route | Final title | Failed requests | Console errors |
| --- | --- | ---: | ---: |
| `/bots` | Bots - Polkaswap | 0 | 0 |
| `/store` | Store - Polkaswap | 0 | 0 |
| `/buy-xor` | Buy XOR - Polkaswap | 0 | 0 |
| `/get-ts` | Get TS - Polkaswap | 0 | 0 |
| `/swap` | Swap - Polkaswap | 0 | 0 |

All five public checks used the official WebKit checker with a 30-second settling interval and no local preview. Each independently verified the final production CID, retained its requested route, mounted the expected UI without the bootstrap loader, and verified the official mainnet RPC. The final check was Swap. The [live summary](../../output/playwright/redeploy-20261010/live-summary.json) links the individual reports and screenshots.

All 13,084 recorded file hashes matched after promotion. The final [source verification](../../output/playwright/redeploy-20261010/source-verification.json) confirms unchanged build inputs and only the expected release report and origin-runbook documentation changes. Deployment authentication helpers were removed and the dedicated SSH connection was closed. A fresh [public root check](../../output/playwright/redeploy-20261010/final-root.headers) after testing again confirmed HTTP 200, the new production CID, and exact built HTML bytes.
