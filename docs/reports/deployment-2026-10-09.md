# Polkaswap deployment — 9 October 2026

Status: **deployed and verified**. The validated production origin was saved, the full Bunny pull-zone cache was purged, and all five public WebKit route checks passed with zero failed requests and zero console errors. The final Swap title was `Swap - Polkaswap`.

The release was built from branch `ui-updates`, HEAD `0fbddf49939e2936b48daece66aaa53fb513ca5d`, including the existing uncommitted working-tree source and the focused corrections below. The [final source receipt](../../output/playwright/redeploy-20261009/final/source-evidence.json) records 8,200 source hashes; the [release evidence](../../output/playwright/redeploy-20261009/final/release-evidence.json) records the artifacts and validation. All 8,200 recorded source hashes still matched after deployment.

## Release identity and feature preservation

| Artifact | Previous CIDv1 | New CIDv1 |
| --- | --- | --- |
| Production | `bafybeidevp4ms5lsmoxqzcqkkgjtzxqmqgkqootc5zh574lfn6xqkrbr5e` | `bafybeib5oztka2usnzaupedcsywwgrlo7onjrib5hsm62uur5b2gifbuiy` |
| Paired testnet | `bafybeia2spxspa3cjf7h4fyagdkn7lmbjbtel4zbfr522nqf4dmzdkqcmq` | `bafybeibabo7o2wqp7t7t3hcpywui75ynhurqyqobx3n2x4mbh6pg7vacbm` |

Production CIDv0: `QmSUaHyQAxyTdqGJWHenfWK1WPQFcr2yuuTUXxGbtdrFLy`. Testnet CIDv0: `QmQVk9JQ3iW1fNhiUGVjL4xS5e4dK6TAL7qekr8DXwqxUJ`. Production alone is selected for `polkaswap.io`.

The candidate was compared with the deployed baseline, commit `b279a05f7435f879b0beda4174e2e5964c1c16a6`. It preserves Swap, Bots, Store, Buy XOR, and Get TS together, the shipped Store configuration, and `@sora/sora-pay` 0.2.2. The package archive SHA-256 is `096edc1cddd706902bde50ed83feb6b80c374caf9b692ead30899665d7842a4a`. Production configuration equals the prior live configuration. Both production and testnet builds passed the publisher's combined feature-parity gate. See the earlier [feature-preservation record](production-feature-preservation-2026-09-28.md) for the combined application baseline.

Three minimal corrections were included before the final build:

1. Clear temporary-wallet automatic-signing permission and bind it to the active purchase context.
2. Reject stale wallet opening and bridge preparation after asynchronous account or purchase-context changes.
3. Preserve the encrypted wallet's creation timestamp in its initial in-memory backup.

The behavior is documented in [Buy XOR temporary wallets](../buy-xor-temporary-wallet.md); the affected implementation is [purchase orchestration](../../src/features/misc/composables/useBuyXorCardRun.ts) and [temporary-wallet lifecycle](../../src/utils/connection/evm/temporaryWallet.ts).

## Replication and complete-body checks

The publisher used the explicit `IPFS_PUBLIC_GATEWAY_URL=https://pi.soramitsu.io` override. Production and testnet DAGs were exported and imported separately into the approved origin at `207.254.29.218`, using the isolated offline Kubo service described in [the origin runbook](../ipfs-origin.md).

| CAR | Bytes | SHA-256 |
| --- | ---: | --- |
| Production | 42,828,673 | `6fc8c938d4bc9328bcb62530ea151a4f5c4b69e6710afa83140195c119dad2b3` |
| Testnet | 42,826,836 | `211de7c979f9dcf755a7592c24fb50e8d5aecb0ea5ecf6199792dd5cc7ad4c4a` |

The verified [production CAR](../../output/playwright/redeploy-20261009/final/production.car) and [testnet CAR](../../output/playwright/redeploy-20261009/final/testnet.car) are retained separately, with paths and hashes in the [CAR receipt](../../output/playwright/redeploy-20261009/final/car-evidence.json).

Both [production](../../output/playwright/redeploy-20261009/final/import-production.log) and [testnet](../../output/playwright/redeploy-20261009/final/import-testnet.log) imports reported successful root pins. The [integrity check](../../output/playwright/redeploy-20261009/final/origin-pin-integrity.log) confirmed both recursive pins and reported every retained pin `ok`.

Complete HTTPS responses matched the expected byte lengths and SHA-256 hashes: production `index.html`, `env.json`, Store configuration, entry JS/CSS, loader image, and all five route chunks; paired testnet `index.html` and `env.json`. Every checked response was HTTP 200. The [full body manifest](../../output/playwright/redeploy-20261009/final/origin-bytes.json) retains all checks, including the lazy assets; representative hashes are:

| Body | Bytes | SHA-256 |
| --- | ---: | --- |
| Production/testnet `index.html` | 4,529 | `845fc42e3360a677970aedef7d835410048ae945c9791bd800a2df7ae4804c8e` |
| Production `env.json` | 1,790 | `e2221c7643ea0d3db1d2544ca0c6f1835cf8c6cfd6719f0a81d5c646493fe7c2` |
| Production `community-store.json` | 179 | `832ded26f4067db578eea2bdbfe5fbd337fcf7f3934331a0516bfa6a9220a231` |
| Production `assets/index-DVFyOd_l.js` | 144,646 | `4058967a5466795e3aba42eb2315a5382e57d607a280bdd7c77cacf118998068` |
| Production `assets/style-Bw_iGgNq.css` | 1,114,400 | `3b797c4317624115fb95793ff542676c6cfafae5000ae4acb1d3e311a69683d2` |
| Testnet `env.json` | 2,708 | `f3146e8fdc21eaff6c58a6563ac97cae6636504083b5f607adcc6982d69fae7d` |

## Validation

Tests used Node 26.11.0 and repository-pinned Yarn 4.10.3. The complete `test:unit` run **started before the final wallet corrections**; it passed without restart. Focused tests separately cover those corrections.

| Gate | Result | Duration |
| --- | --- | ---: |
| App unit project | 1,092 files, 10,865 tests passed | 1,124.07 s |
| Script unit project | 160 files, 3,229 tests passed | 1,289.29 s |
| Complete unit command | 1,252 files, 14,094 tests; exit 0 | 2,413.36 s across projects |
| Translation | 4 files, 13 tests; exit 0 | 6.99 s |
| Final wallet regressions | 2 files, 56 tests passed | 2.79 s |
| Adjacent wallet/bridge coverage | 128 tests passed | Recorded separately |

The [test summary](../../output/playwright/redeploy-20261009/final/tests-summary.json), [unit log](../../output/playwright/redeploy-20261009/final/unit.log), [translation log](../../output/playwright/redeploy-20261009/final/translation.log), and [final regression log](../../output/playwright/redeploy-20261009/wallet-release-regressions-final.log) retain the results. The 128 adjacent passes are recorded in the release evidence. Existing metadata, duplicate-package, and Browserslist warnings did not fail the gates.

All five **candidate** WebKit checks passed against the final production static preview: `/swap`, `/bots`, `/store`, `/buy-xor`, and `/get-ts`. Each stayed on its requested route, displayed its mounted feature UI with the correct title, removed the bootstrap loader, verified the official mainnet RPC, and reported zero failed requests and zero console errors. See the [candidate summary](../../output/playwright/redeploy-20261009/final/candidate-summary.json).

## Bunny promotion and live verification

The `polkaswap` pull zone (ID `5860217`, hostname `polkaswap.io`) has the final origin `https://pi.soramitsu.io/ipfs/bafybeib5oztka2usnzaupedcsywwgrlo7onjrib5hsm62uur5b2gifbuiy` and Host header `pi.soramitsu.io`. The saved settings are: forward host header off, follow redirects on, origin SSL verification on, cache error responses off, and Smart Cache on.

`RawDwebOriginHeaders` adds `Sec-Fetch-Dest: empty` to origin requests matching `*://polkaswap.io/*`. `SetPolkaswapCSP` uses Cache Origin Set Response Header for the same host condition, with the full CSP matching the [deployment runbook](../../AGENTS.md). Bunny displayed the origin-save success toast before the authorized full-zone purge was submitted.

The public root reports the new production CIDv1 in `x-ipfs-roots`. Sequential warming verified 186 responses with HTTP 200 and exact expected bytes. The [final delivery check](../../output/playwright/redeploy-20261009/final/final-delivery.json) independently confirmed the public root and its current entry JS/CSS returned HTTP 200, no redirect, the expected content types, and complete matching bodies after browser verification.

| Live route | Final title | Failed requests | Console errors |
| --- | --- | ---: | ---: |
| `/bots` | Bots - Polkaswap | 0 | 0 |
| `/store` | Store - Polkaswap | 0 | 0 |
| `/buy-xor` | Buy XOR - Polkaswap | 0 | 0 |
| `/get-ts` | Get TS - Polkaswap | 0 | 0 |
| `/swap` | Swap - Polkaswap | 0 | 0 |

All five public checks used the official WebKit checker with a 30-second settling interval and no local preview. Each verified the final production CID, retained its route, mounted the expected UI without the bootstrap loader, and verified the official mainnet RPC. The [live summary](../../output/playwright/redeploy-20261009/final/live-summary.json) links the individual JSON reports and screenshots. Deployment authentication helpers were removed and the dedicated SSH control connection was closed.
