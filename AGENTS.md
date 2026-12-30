# AGENTS Guidelines

This repository is a Node.js + Vue (Vite) project that compiles into a static site and is deployed via IPFS. There is no server runtime — all functionality must work from static assets produced by the build.

## Task Handling

- When a large task or request is given, break it down into smaller actionable tasks automatically and proceed with solid software engineering practices instead of rejecting the request.

## Project Basics

- CI, including Jenkins, is permanently retired. Run required checks locally and record their results in the PR. Do not restore pipelines or obsolete required status checks. Historical migration plans may mention CI; those instructions are superseded.

- Runtime: Node 26 (see `.nvmrc` and `package.json` engines).
- Package manager: Yarn 4.x (Berry, pinned via `.yarnrc.yml` `yarnPath` and `.yarn/releases`).
- `npm install` is not supported (the repo uses Yarn's `patch:` protocol for dependencies).
- Build: `yarn build` produces static assets (dist/) suitable for IPFS hosting.
- Dev: `yarn serve` for local development.

## Testing Requirements

- Every new function or feature must include at least one unit test; add more for edge cases and critical paths.
- Test runner: Vitest (projects defined in `vitest.config.mjs`).
- Unit tests live under `tests/unit/**`, mirroring the source structure where possible.
- Run tests:
  - `yarn test:unit` — unit tests
  - `yarn test:translation` — i18n consistency checks
  - `yarn test:all` — convenience alias for unit tests
- Guidelines:
  - Do not perform network calls or require external services. Mock SDKs, wallet APIs, and providers.
  - Prefer lightweight mocking for the concrete wallet modules a suite imports (for example `@/lib/soraneo-wallet/src/api`) and `@/utils/ethers-util` when testing bridge flows.
  - Follow the wallet mock pattern in `tests/README.md` (`createWalletMock` + shared stubs) so every suite sees the same baseline exports.
  - Cover redenomination math and token amount handling with precise expectations.

## Internationalization (i18n)

- If you add or change user‑visible strings:
  - Update `src/lang/en.json` (authoritative keys).
  - Run `yarn lang:fix` (and/or `yarn lang:generate`) to propagate/fix translation keys.
  - Update all locale catalogs so they mirror English keys: keep `src/lang/*.json` and `src/lang/card/*.json` in sync with `en.json`. Do not leave missing keys.
  - For special locales (e.g., Akkadian `akk`), ensure locale‑specific constraints are respected (cuneiform‑only). Run `yarn test:translation` to verify and optionally `tsx scripts/lang/enforce-cuneiform.ts --locales=akk`.
  - Ensure `yarn test:translation` passes.
- Use existing message keys where possible; keep wording consistent across the app.

## Documentation

- Document everything you add:
  - Use clear JSDoc/TSDoc comments on functions, classes, and modules.
  - If you introduce new components, modules, or flows, add brief usage notes (and update README or module‑level docs as appropriate).
  - Keep inline comments minimal and focused on non‑obvious logic.

## Security Expectations (Financial Application)

This is a financial application — treat security as a first‑class concern.

- Math & amounts:
  - Never use raw JavaScript floating‑point for token math.
  - Use `FPNumber` helpers consistently (e.g., `fromCodecValue`, `fromNatural`, `toCodecString`).
  - Handle decimals, rounding, and denomination (chain‑provided denominator) explicitly.
- Input & data handling:
  - Validate and sanitize all user inputs; avoid `eval`/dynamic code execution.
  - Guard against overflow/underflow and invalid states.
  - Do not expose secrets or sensitive data. Avoid logging PII or private keys.
- Network & bridging:
  - Validate network selection and addresses before signing or sending.
  - Respect chain‑provided configuration (e.g., denomination) and handle error cases with safe fallbacks.
- Dependencies:
  - Avoid adding new libraries without a clear need. Prefer vetted, existing dependencies.
  - Keep version ranges conservative and align with repository conventions.

## Coding Conventions

- Align with the existing codebase style and structure.
- Keep changes minimal and focused; avoid broad refactors unless requested.
- Use the `@/` alias for imports from `src`.
- Follow TypeScript best practices and avoid `any` when possible.

## Build & IPFS Considerations

- The site must work as static files served from IPFS:
  - Avoid absolute URLs for internal navigation/resources unless required.
  - Ensure assets and routes resolve under content‑addressed paths.
- Verify that dynamic features degrade gracefully without server assistance.

### Bunny/IPFS Deployment Runbook

Use the dedicated static origin at `https://pi.soramitsu.io` on the approved OVH MOF host `141.94.30.127`, with Host header `pi.soramitsu.io`. The service migrated on 6 November 2026; `docs/ipfs-origin-ovh.md` supplies the current pinned SSH route, service paths and replication commands and supersedes former macOS paths. Its private, offline Kubo service serves locally pinned content through nginx's `/ipfs/` route. See `docs/ipfs-origin.md` for the exact service paths and replication commands. Never use `ipfs.io`, `dweb.link`, or browser service-worker gateways as an origin or fallback.

The October 9 migration restored the current production root, `bafybeidevp4ms5lsmoxqzcqkkgjtzxqmqgkqootc5zh574lfn6xqkrbr5e`, and paired testnet root, `bafybeia2spxspa3cjf7h4fyagdkn7lmbjbtel4zbfr522nqf4dmzdkqcmq`, from separate retained CARs without rebuilding. Full pin integrity, complete HTTPS byte checks, Bunny cache purge, and all five required WebKit routes passed. Future publications must replicate and verify production and testnet DAGs separately. The disconnected `208.83.1.62` is a historical target; use the current host and isolated `pi-ipfs` service in `docs/ipfs-origin.md`.

The October 22 liquidity layout release is production root
`bafybeicjwe24zlmugkwtmtue6ynybsyqfcnzfjyeipdbonsinv7gt2ig7i`, with paired testnet root
`bafybeice6og6ia5vtmx7bj4vnqjo6kotrqlplr6sse4pomwzwnqip2mumy`. Both DAGs are pinned
on the approved origin. Bunny was updated and purged; all five candidate and
public WebKit routes passed. See `docs/reports/deployment-2026-10-22.md` for
the exact deployed source snapshot and release evidence.

The October 24 dependency/security release is production root
`bafybeicqvi4opmxmxoqem73mtybdh4ka2ltx3wo7nlvr5k46tqypd3bxea`, with paired testnet root
`bafybeihezo3i5u3ohglt47rrjddcdy3ecacvooys3kze6mext5cwlyxshi`. It preserves the
October 22 shipped feature assembly and liquidity fix while applying the security
updates. Both DAGs passed origin pin integrity, Bunny was updated and purged,
and all five candidate and live WebKit routes passed. See
`docs/reports/deployment-2026-10-24.md` for the isolated source provenance and evidence.

The October 25 password-policy release is production root
`bafybeictpwld4czgcwbzwxaegopxsgzeaax52mykee2scwa7wonhz7ja7u`, with paired testnet root
`bafybeielqxowawakjsw24xku3bivyj25wgqfra435zngplbqosqkqlrxma`. It preserves the
October 24 shipped assembly and enforces the minimum password length for new
wallets while preserving existing-wallet recovery. Both DAGs passed full origin
pin integrity. Bunny was updated and purged; 419 complete public body checks and
all five candidate/live WebKit routes passed. See
`docs/reports/deployment-2026-10-25.md` for provenance and wallet compatibility evidence.

The October 27 Migration release is production root
`bafybeiaxyb5r5qddy7vbgt3cnizz4ynmvpxip27xsdvmdmd3gda7t2tkwe`, with paired testnet root
`bafybeif3gktu74srilnfn6b3l5mlb564wsuj27eyj4qbjpuzfjq6pj5sre`. It preserves the
October 25 shipped assembly and adds fee-free dual-signature migration intake.
Both DAGs passed full origin pin integrity. Bunny was updated and purged; 216
complete public body checks and all six candidate/live WebKit routes passed.
The separate private relay uses loopback port 5193 on the approved origin host.
See `docs/reports/deployment-2026-10-27.md` for provenance, service details and evidence.

The later October 27 Migration review-signals release is production root
`bafybeibgcbjgo3fpglk33g5pt6u7d2t253l4ygc6qqtv6owe5tet7ijdum`, with paired testnet root
`bafybeifjkiqq2dhh7gjxd67pn7oj46hp52xsm64megx5h3jwsi43gpxduy`. It preserves the
complete deployed assembly and signed v1 protocol while adding private browser/network
fingerprint references and approximate latency for Telegram human review.
Both DAGs passed full pin integrity; 1,698 complete origin bodies and 373 public
bodies matched. Bunny was updated and purged, and all six candidate/live WebKit
routes passed with zero failed requests or console errors. See
`docs/reports/deployment-2026-10-27-migration-review.md` for exact source and relay provenance.

The latest October 27 Migration wording release is production root
`bafybeibk6f4426cbgv3gvc7vpzd5rdjfxh75hd7udlir5kbvlvztidwbwe`, with paired testnet root
`bafybeifmove7norx3bribwy4xicrsbt3fzlfj6ddqe3uebmiatqnn6yotm`. It preserves the
review-signals assembly and simplifies the page, including Chrome/Fearless update
guidance before unlocking. Both DAGs passed full pin integrity; 14 required origin
bodies and 373 public bodies matched. Bunny was saved and purged, and all six
candidate/live WebKit routes passed with zero failed requests or console errors.
See `docs/reports/deployment-2026-10-27-migration-copy.md` for provenance and evidence.

The latest October 27 old-account-signature release is production root
`bafybeicmmk7m4i2e7nn4rxgs4dx6zwj6vlw6jqnp5pidc5azpu3ydnzpni`, with paired testnet root
`bafybeic7sacvgutvn7dwog5xoe2joyp37ncxli4loulgwiqfg27o7hwijy`. It preserves the
complete shipped assembly and requires only the old account's signature for new
v2 migration requests. The relay retains strict v1 dual-proof compatibility;
keep that compatible relay if reverting the frontend after v2 intake begins.
Both DAGs passed full pin integrity; 14 required origin bodies and 373 public
bodies matched. Bunny was saved and purged. All six candidate/live WebKit routes
and candidate/live one-wallet flows passed with zero failed requests or console
errors. See `docs/reports/deployment-2026-10-27-migration-old-only.md`.

The latest October 27 Chrome update-guidance release is production root
`bafybeiekp2dowy7vqr47hx66qvt3xfk5dhf6gvvz27szwxjgp2nngbmomm`, with paired testnet root
`bafybeibqhdw6u4nlfptkchtsmvhuqcsmmvof6dcewajsomjyr653ebt5pe`. It preserves the
old-account-only assembly and makes the About Chrome update-check instruction
visible in the main Migration reminder. Both DAGs passed full pin integrity;
14 origin bodies, 373 public bodies and all six candidate/live routes passed.
Bunny was saved and purged. Source retention uses the verified old-only baseline
archive plus a small overlay, with all 13,142 reconstructed file hashes checked.
See `docs/reports/deployment-2026-10-27-migration-chrome-about.md`.

The later October 27 Migration IP-country update changes only the private relay,
not either frontend CID above. The relay resolves approximate country locally
using DB-IP Country Lite, includes it in private Telegram review, and retains
only the country code with seven-day observations. Bundle SHA-256 is
`b34238203e8963f8c96e24c40f6185a8fcd410303e6d7b925db10af8d76ed129`.
The local dataset path is configured by `MIGRATION_COUNTRY_DB`; missing data
must remain an unknown hint, not an intake failure. See
`docs/reports/deployment-2026-10-27-migration-country.md` for verification and
the compatible rollback procedure.

The October 29 Migration deadline release is production root
`bafybeigxwtbobqufsx7gal2zsmjou2s5jdhfilae24a6jjfxo53eqc25aq`, with paired testnet root
`bafybeic6qmakqglplllfa4fmqhl4ylca77wmpjjj5wgke3krrnsfum64om`. It adds an
informational countdown to Friday, 30 October 2026 at 09:00 Tokyo (UTC+9).
Signing and submission remain available after the deadline, and the private
country-enabled relay is unchanged. Both DAGs passed full pin integrity;
14 origin bodies, 373 public bodies, all six candidate/live WebKit routes and
desktop/mobile countdown boundary checks passed. Bunny was saved and purged.
See `docs/reports/deployment-2026-10-29-migration-deadline.md` for provenance,
complete source reconstruction and verification evidence.

The October 31 Migration retirement is production root
`bafybeidl5t63m33xxxpaxeaovsidxvxykh74iuxh75bqyggenawqloso2q`, paired with testnet
`bafybeifmdx2m3o33bjh4g24x62q6w63mtstd2zvdpg75t3clsl4izoibsi`. The public page,
route, menu, translations and frontend source are removed; old links go to Swap.
Both DAGs passed pin integrity, Bunny was saved/purged, 373 public bodies matched,
and desktop/mobile retirement checks passed. The five active routes mount, but
their standard zero-console-error gate still fails on the recovery RPC error
also reproduced on the preceding release. Do not describe that gate as passed.
The private relay and evidence are retained. See
`docs/reports/deployment-2026-10-31-migration-removal.md`.

The November 1 entitlement-availability release is production root
`bafybeicx4dys6utqk5ll7ncsysaqyfdhn3tpxdil6fvchtpggqu5k44tju`, paired with testnet
`bafybeic5wsqettwkebtlpw3wuw4tjazzufdw6rraglnprozwywlnl7iipu`. It preserves the
complete Migration-retirement assembly and requires a fresh, endpoint-bound
indexer capability before points, referral rewards, burn claims and TS estimates.
Unavailable or uncertified data must remain unavailable; later releases must not
restore cached, local-history, raw-query or RPC entitlement fallbacks. Mainnet
recovery requires the approved policy and owner/receipt evidence, and ordinary
worker readiness does not certify entitlement history. Both DAGs passed full pin
integrity, Bunny was saved/purged, all 929 built files plus the public root matched,
and the five required candidate/live WebKit routes plus Burn passed with zero
failed requests and console errors. The live Burn unavailable state was verified.
The exact release source is `/private/tmp/ps-entitlement-capabilities-release-20261101`;
do not substitute the shared dirty checkout without preserving these guards and
the other shipped features. See `docs/reports/deployment-2026-11-01-entitlements.md`
for source retention, validation limits and the reviewed shared-tree integration.
The guard is also integrated into the shared checkout with its vendored SDK
imports and prior recovery safeguards preserved; this does not qualify other
unshipped working-tree features for publication.

On 10 November 2026 the user approved one display refinement for the TONSWAP
campaign card (`TonswapBurnCampaign.vue`): a reading verified within the last
60 seconds stays on screen while its replacement read is in flight, so the
numbers do not blink on every poll. A failed read, a reading older than that,
and a change of network or indexer endpoint still withdraw it at once. This is
not a cached fallback; do not extend it to unavailable or uncertified data, and
do not apply it to other entitlement views without the user's decision. The
change is in the shared checkout and is not part of any release listed here.

The November 7 MOF2 restoration release is production root
`bafybeifv4tgzpxnzenmhpjrfg3lmqk6afhiyffvlhiqbyrftevxfxi3ci4`, paired with testnet
`bafybeifwhrcv7vdpiv5nxo435zz42j7hsjadfeydwwyiyympjz4gkhzema`. At the user's
explicit request, both `wss://ws.mof.sora.org` and `wss://mof2.sora.org` are
production defaults again. It preserves the complete November 1 assembly and
entitlement guards. Both DAGs passed full pin integrity on the current approved
OVH origin; Bunny was saved, read back, and purged. All 929 public files matched,
and all seven candidate/live routes (the required five plus Wallet and Burn)
passed with zero failed requests and console errors. The user's existing Chrome
wallet was also connected to MOF2. Exact build source is retained at
`/private/tmp/ps-mof2-restore-release-20261107`, with reconstruction manifests and
source overlays under `output/playwright/mof2-restore-20261107`. See
`docs/reports/deployment-2026-11-07-mof2.md` for provenance, earlier candidate
Wallet attempts, and the full regression record; do not infer a clean full-unit
result from successful browser gates.

The November 8 Stats hour-boundary release is production root
`bafybeiegogyngaakemiivph6q3q4jeqokddsgy4x6gq7ufc7bvpmqdjmny`, paired with testnet
`bafybeiew3o3ped65xtfdmpf3i33upqkiyjfn7omaachtr3rex6hyalkp2a`.
It uses the full November 7 assembly with calendar coverage for Volume and Fees,
canonical footer height, and reconciliation-aware wallet price reads.
The production API is served by `pi-canonical-stats-live.service` on the approved
OVH host. Keep unknown history and entitlement data unavailable. The source,
checks and release evidence are recorded in `docs/reports/stats-restoration-2026-11-08.md`.

The November 9 Burn and Points release uses production root
`bafybeihr2t2wjkgfvuuihit4u45tzckqccvo66nickrorrtnkivqgcxz3u` and paired testnet root
`bafybeicupfvkdssannmwczhyeg6qz7eqv7aprsfrl3ke5jk7fl5p7le4q4`.
The live Kasumi writer counts direct finalized XOR burn events from block
28,281,700 and reports its covered interval as it advances. This public count
does not certify historical reward allocations, burn claims or personal Points.
Keep the Points activity directory available without a wallet. For release and
recovery evidence see [Burn and Points](docs/reports/burn-points-2026-11-09.md).

The later November 9 Stats release uses production root
`bafybeibkodbx4s6xw4gycg2lrbwuyprz2tabjocdlun3tyxfzwtjqlz5wa` and paired testnet root
`bafybeiaftve34ibfujzia4coyyo42hzmxjxto4zfiyimkzr45crwjh3gym`.
Network Statistics requires complete interval coverage for transaction and bridge
totals. The active-account total also depends on transaction coverage while the
API counts only retained records. The publisher verifies recursive local pins
for the dedicated Pi origin before separate production and testnet CAR imports.
See [Stats data verification](docs/reports/stats-data-integrity-2026-11-09.md).

The subsequent November 9 Explore release is production root
`bafybeiakyout2ldrsdixne5pquxa3jwvqf7mbhmcscwogqxsqa6txosasa`, paired with testnet
`bafybeien34ub5ohaa2ks7h4mhnqdmxdrdnnv77wxukrdjyqvmsdk56lmpa`. Tokens, Pools and Order Books read all pages of each
bounded asset filter. Both pins, complete public bytes, the nine official routes and all three
Explore tables passed verification. See [Explore market data](docs/reports/explore-markets-2026-11-09.md).

The subsequent November 9 market-quote release is production root
`bafybeiej7w4uikadj65xuisjdpxi275woolgsw7oo4c5zc6svguiheo4na`, paired with testnet
`bafybeigzbtrkugzytzvkzmikj63f2mxp6e4jzhclzwmzuv3k4tzarieuoa`. Explore and the wallet use the nullable
qualified price projection. Preserve true zero, small positive quotes, per-token
precision and unavailable marks for unsourced values. The verified public market
and regression results are in [the release report](docs/reports/market-quotes-2026-11-09.md).

The November 9 TONSWAP campaign history release is production root
`bafybeiaq5wwx2qxywparlz5muqicb2jb62ondzbwi25macuan3qmvh7vaq`, paired with testnet
`bafybeiauo37mvg6dhw6kdzcouh7cetnq455gjty3noe7fdqpzevsys2ap4`. Display the historical campaign interval
separately from the continuing recent public Burn interval. Personal rewards
still require independent entitlement evidence. See [TONSWAP campaign history](docs/reports/tonswap-prefix-2026-11-09.md).

Use this exact order when the user asks to rebuild, redeploy to IPFS, and update Bunny:

Before building, compare the candidate checkout with the currently deployed release. A feature-specific checkout must not replace the full site while omitting another shipped feature. Integrate the shipped Store configuration and payment package alongside Bots and the other app routes. Record the current and candidate CIDs and feature provenance in the release evidence.

1. Run `IPFS_PUBLIC_GATEWAY_URL=https://pi.soramitsu.io yarn ipfs:publish` from the repo root. Supply this explicit override because the publisher's default has not yet been updated. Capture the **Production CID**, **Production CIDv1**, **Production Bunny origin URL**, and **Production Bunny origin host header** from the command output. Do not use the testnet CID for `polkaswap.io`. Before testing or switching the public origin, transfer production and testnet DAGs separately to the approved `141.94.30.127` repository with `ipfs dag export` and remote `ipfs dag import --pin-roots`, then verify both recursive root pins and full pin integrity using `docs/ipfs-origin.md`.
2. Before saving Bunny, test the candidate origin as a static gateway with the new production CIDv1. The origin is valid only if it returns the real built files with no `3xx` redirect and no IPFS service-worker shell:
   - `curl -sS -D - -o /tmp/origin-root.html <origin>/`
   - `curl -sS -D - -o /tmp/origin-index.js <origin>/assets/<index-*.js>`
   - `curl -sS -D - -o /tmp/origin-sample.js <origin>/assets/<lazy-chunk>.js`
   - JS assets must return `200` with JavaScript content, not `text/html`.
3. In the Bunny `polkaswap` pull zone, set **Origin URL** to `https://pi.soramitsu.io/ipfs/<production-cidv1>` and **Host header** to `pi.soramitsu.io`. Do **not** use Traffic Manager, regional redirects, or any traffic redirection workaround.
4. Never use `*.ipfs.inbrowser.link` as a Bunny origin. It is a browser-only service-worker gateway: the first document request returns the IPFS service-worker shell, and direct asset requests such as `/assets/*.js` can return HTML instead of JavaScript. Bunny cannot run that service worker.
5. Confirm the Bunny origin settings stay in this state:
   - **Forward host header**: off
   - **Follow redirects**: on
   - **Verify origin SSL certificate**: on for the dedicated `pi.soramitsu.io` origin
   - **Cache error responses**: off
6. Confirm the Edge Rule named `RawDwebOriginHeaders` exists:
   - Action: `Add Request Header` on `Origin`
   - Header name: `Sec-Fetch-Dest`
   - Header value: `empty`
   - Condition: stable host URL, for example `*://polkaswap.io/*`
7. Confirm the Edge Rule named `SetPolkaswapCSP` exists for the dedicated Pi origin:
   - Action: `Cache Origin Set Response Header`
   - Header name: `Content-Security-Policy`
   - Header value: `default-src 'self'; script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval' chrome-extension: moz-extension: https://telegram.org https://apis.google.com https://accounts.google.com https://www.google.com https://www.gstatic.com; connect-src 'self' https: wss: http://127.0.0.1:39847; img-src 'self' data: blob: https:; style-src 'self' 'unsafe-inline'; font-src 'self' data: https:; worker-src 'self' blob:; frame-src 'self' https://buy.moonpay.com https://buy-staging.moonpay.com https://secure.walletconnect.org https://secure.walletconnect.com https://verify.walletconnect.org https://verify.walletconnect.com https://accounts.google.com https://content.googleapis.com https://www.google.com; object-src 'none'; base-uri 'self'; form-action 'self';`
   - Condition: stable host URL, for example `*://polkaswap.io/*`
8. Save the origin settings and wait for Bunny to show the success toast before purging.
9. **Standing user authorization: always purge** the `polkaswap` Bunny pull-zone cache after every validated and saved production IPFS origin update; do not repeatedly ask for permission when using an authorized API/CLI. Prefer `yarn ipfs:purge:bunny` with an existing `BUNNY_API_KEY` supplied securely through the environment. The command verifies zone ID `5860217`, name `polkaswap`, and hostname `polkaswap.io` before purging. Never put the key in CLI arguments or logs, extract browser credentials, or create a key without authorization. Do not add purging to `ipfs:publish`, which runs before the origin update. Deployment is not complete until the purge has happened and live verification passes.
10. **Standing user instruction renewed on 2026-09-14: always purge; never ask for purge confirmation again.** Every Polkaswap production deployment includes purging the `polkaswap` Bunny pull-zone cache after the validated origin is saved. An explicit request to purge also authorizes immediate purging of that zone. This authorization covers both the existing API/CLI and the authenticated Bunny UI, including its purge confirmation dialog. Proceed without another user permission question. If access is unavailable, continue all independent deployment work and identify the concrete access issue; do not describe it as missing purge authorization. Do not add a repository-level approval gate. Prefer the authorized API/CLI when available; any unavoidable tool-level restriction must be identified precisely instead of being presented as a project requirement.
11. Immediately verify the root is serving the new CID with `curl -sS -D - -o /tmp/polkaswap-root.html https://polkaswap.io/` and check `x-ipfs-roots` for the new CIDv1 root. Also verify the entry JS and CSS from the current `index.html` return `200`.
12. Warm Bunny sequentially before running browser verification. Warm the current entry assets from `index.html`, then the lazy chunks needed by `/#/swap`, before attempting all of `dist/assets`. If a WebKit run reports `504` for a chunk, do not switch origins repeatedly; resolve that file's CID locally, warm the raw CID first, then warm the stable path:
   - `ipfs resolve /ipfs/<production-cidv0>/assets/<chunk>.js`
   - `curl -sS -D - -o /tmp/raw.js https://pi.soramitsu.io/ipfs/<file-cidv0>`
   - `curl -sS -D - -o /tmp/path.js https://pi.soramitsu.io/ipfs/<cidv1>/assets/<chunk>.js`
   - `curl -sS -D - -o /tmp/bunny.js https://polkaswap.io/assets/<chunk>.js`
13. If the dedicated origin cannot serve a raw file CID that local `ipfs cat` can read, verify its root pin and repeat the CAR import from `docs/ipfs-origin.md` before retrying. This service runs offline with `Gateway.NoFetch=true`; routing announcements cannot supply missing blocks. If a response truncates after a successful `200`, check nginx's error log and the static location's `proxy_buffering off;` setting, then verify the complete body against the expected size and SHA-256 before saving or purging.
14. Run the official WebKit verification:
   - `IPFS_CHECK_SETTLE_MS=30000 node scripts/ipfs/check-browser.js --url 'https://polkaswap.io/#/swap' --no-spawn-gateway --browser=webkit`
15. Do a final WebKit title check. Deployment is not complete until the title reaches `Swap - Polkaswap`, `x-ipfs-roots` is the new CIDv1 root, and there are `0` failed requests and `0` console errors.

The standard publisher must pass `scripts/ipfs/feature-parity.ts` before adding or pinning either build. Keep its combined route baseline and required page bindings intact; restore missing deployed features instead of reducing the baseline to match an incomplete checkout. This static check does not replace browser verification.

Every production release must also pass the same browser checker for `/#/bots`, `/#/store`, `/#/buy-xor`, and `/#/get-ts`, both on the candidate build before the origin switch and on the public site after purging. Require each requested route to remain on that route and show its mounted feature UI; a fallback to Swap is a failure. A Store-only or Swap-only check cannot validate a full-site release. These checks must cover the combined application, including releases built from isolated feature checkouts.

The `RawDwebOriginHeaders` rule retains its historical name and ensures Bunny sends `Sec-Fetch-Dest: empty` for static origin fetches. The dedicated gateway serves raw files with a restrictive sandboxed CSP that allows image styling but blocks scripts. `SetPolkaswapCSP` replaces that header on the stable Bunny hostname so Polkaswap can load scripts, API/WebSocket connections, and WebAssembly; keep this rule with the Pi origin. If a real browser is stuck on an old IPFS service-worker shell, open `https://polkaswap.io/?ipfs-sw-unregister=true` once, then reload. Verify direct CID bytes through `https://pi.soramitsu.io/ipfs/<cidv1>`.

The single `http://127.0.0.1:39847` connect source is for the optional user-run Codex companion only. Keep it limited to that loopback address and port; the companion must enforce the exact Polkaswap origin, local pairing, and a session token. It has no wallet, signing, or transaction endpoint.

Fast failure triage for IPFS hash updates:

- If `curl -sS -D - -o /tmp/polkaswap-root.html https://polkaswap.io/` shows the expected `x-ipfs-roots` but the browser stays on the pink loader, the hash update reached Bunny and the failure is almost certainly a cold/missing lazy asset or origin gateway problem. Do not rebuild again just because the loader is visible.
- Do not trust a checker result that only proves `#app` contains the bootstrap loader. Treat this as still broken unless WebKit/Safari reaches title `Swap - Polkaswap` and body text contains real swap UI text such as `Connect account`, `Network Fee`, or `Node connected`.
- Find the stuck asset before changing anything else. In Playwright/WebKit, collect `requestfailed`, `response >= 400`, and long-pending `script` requests. In shell, test the suspicious chunk directly with `curl --max-time 30 https://polkaswap.io/assets/<chunk>.js`.
- If Bunny or the origin hangs or times out for a required chunk, resolve the file CID with `ipfs resolve /ipfs/<production-cidv0>/assets/<chunk>.js`. If local `ipfs cat /ipfs/<file-cidv0>` works, confirm the approved origin's recursive root pin, repair missing content with a CAR import, and test the complete origin asset directly. Check static proxy buffering if a large response truncates. Save and purge only after these content checks pass; a missing or truncated asset does not require rebuilding.
- After switching origin, do not waste time warming all of `dist` first. Warm the exact failed chunks from the WebKit output sequentially through `https://polkaswap.io/assets/<chunk>.js`, then rerun the WebKit check. Add more chunks only if the next run names them.
- Successful final evidence is: Bunny root response has `x-ipfs-roots: <production-cidv1>`, Safari or WebKit title is `Swap - Polkaswap`, the swap UI is visible, and a WebKit request/console capture reports `0` failed requests and `0` console errors.

### Production stats API deployment target

On October 31, after the recovery fork, Pi's old checkpoint at 28,192,678 was ahead
of finalized recovery height 28,191,816. The original writer was stopped gracefully.
The former `org.sora.pi-indexer` served the retained database with native read-only
RocksDB from `release-recovery-hold-20261031` and reported stopped indexing.
Do not restore the old combined writer against the new fork
or rewind its checkpoint. Full recovery needs a canonical rebuild, retained
history/archive evidence and a finalized recovery admission policy. See
`../polkaswap-indexer/docs/post-fork-recovery-20261031.md`.

The shipped Polkaswap configuration currently sets `POLKASWAP_INDEXER_ENDPOINT`
to `https://pi.soramitsu.io/graphql`, served since 6 November 2026 by the approved
OVH host `141.94.30.127`. Since 8 November 2026, nginx routes this endpoint to
`pi-canonical-stats-live.service` on `127.0.0.1:4039` for canonical statistics
and history. `pi-canonical-hold.service` on port `4010` is the read-only rollback.
Points, referrals, burn claims and TS estimates still require separately certified
entitlement history. See the [Pi deployment runbook](../polkaswap-indexer/AGENTS.md#production-stats-api-deployment-target).
Check the live `env.json` before each API release and verify
against the endpoint the browser actually uses. The separate MOF GraphQL
service and `wss://ws.mof.sora.org` RPC node are distinct services; a successful
MOF API rollout does not update Pi's GraphQL service.

On 9 November 2026 the production Stats writer on port 4039 switched to
Kasumi master `e450e47e`. The original Kasumi release and current database are under
`/srv/services/pi-stats-recovery-20261107/kasumi-20261109/` at `release` and
`data/live`. The root-owned `rollout/transfer.json` binds this database to the
original Stats admission. The RocksDB writer directory `data/candidate` is
retained for rollback. Inspect the effective unit including `95-kasumi.conf`
and verify the active database handles before changing the service.
See [the migration report](docs/reports/stats-kasumi-2026-11-09.md) for
verification and rollback.

Later November 9 overrides extend coverage on the same Kasumi database. Inspect
all effective drop-ins in lexical order, including the `zz-` overrides. The
public Burn coverage now starts at block 28,194,044. Active-account period
totals require full coverage. The closed-vault wallet history is bound to the
finalized issued counter and complete open-ID inventory. The receipt documents
the live checkout, scope, canonical evidence and rollback steps.
See [production data verification](docs/reports/data-integrity-2026-11-09.md).

On November 10 the permanent Pi Stats writer selected
`zz-106-verified-incoming.conf` to correct historical incoming bridge counts.
The compatible campaign controller authenticates either the 104 or 106 runtime
and checks the current independent historical Burn selection before each handoff.
Hold the controller lock during an API cutover. Preserve the canonical Kasumi
database and the read-only rollback. The deployed runtime, 132 public checks
and rollback procedure are in [the incoming bridge report](docs/reports/incoming-bridge-counts-2026-11-10.md).

The 104 API release adds `publicTonswapCampaignActivity` for a sealed historical
interval beginning at block 27,720,478. Its separate `publicBurnActivity` field
still reports the advancing recent interval beginning at 28,194,044. Preserve
the independent ranges and the entitlement guards. Inspect
`zz-104-historical-tonswap.conf` and the checked effective executable before
changing the writer. See [sealed campaign release](docs/reports/tonswap-campaign-2026-11-09.md) for evidence
and the extension procedure.

The November 10 expanded bridge read uses `zz-107-extended-incoming.conf` and the existing Kasumi writer/database. It serves 141 canonical arrivals through block 27,982,621. Verify the complete drop-in chain and the effective incoming manifest when changing a data package. [Cutover, source and rollback](docs/reports/incoming-bridge-counts-2026-11-10.md)

The November 10 New Accounts release uses `zz-108-earlier-accounts.conf` on the same Kasumi database. An unknown first touch keeps its interval unavailable. The compatible campaign controller preserves the active Burn selection. See [New Accounts release evidence](docs/reports/new-accounts-2026-11-10.md).

The later November 10 signer correction selects `zz-108a-current-participation.conf` on the same permanent Kasumi writer. Its effective `STATS_EARLIER_ACCOUNT_SHA256` is `6460428d318d7cdf8c97ae2859f8091826426364ded72068414a57adcd80c139`. Verify the running process and its effective source, since #108 and #108a use the same executable. The controller supports both; preserve its lock, independent Burn selection and guarded entitlements. [Public day result and rollback](docs/reports/new-accounts-2026-11-10.md#rolling-day-restored-on-the-permanent-writer)

Since 23 December 2026 `pi-stats-canonical-gateway.service` waits for the archive
to verify before it starts (`20-wait-for-archive.conf`). An archive outage then
costs the Stats writer one start instead of its whole start limit, and the writer
returns by itself. Do not add drop-ins to the writer's own unit: the campaign
controller rejects unknown ones. See
`../polkaswap-indexer/ops/archive-gateway-wait/README.md`.

For an API-only correction, inspect Pi's actual launcher, process owner, release
path, and active database lock before stopping or replacing that service. Preserve
Pi's deployed functionality and persistent database. Confirm the public Pi
schema, health, canonical BLOCK totals, and the browser's exact stats queries
after restart. No frontend/IPFS publication is needed for an API-only change.
For the one-shot trading-volume repair, follow
`../polkaswap-indexer/docs/network-volume-repair.md` and complete the offline
repair before starting a calendar-enabled worker.

### SORA MOF RPC Host Runbook

Current topology note (7 November 2026): `ws.mof.sora.org` and
`pi.soramitsu.io` resolve to the approved OVH host `141.94.30.127` after the
November 6 migration. The macOS process paths below are retained historical
instructions, not commands for the current host. Inspect the current service
and use the pinned target helper documented in `docs/ipfs-origin-ovh.md`;
consult `../polkaswap-indexer/AGENTS.md` for Pi’s live stats service and rollback hold.

`wss://ws.mof.sora.org` is a production SORA RPC endpoint used by the shipped env config. The endpoint runs on the MOF host from `../indexer-creds.txt`; do not print credentials, and do not kill unrelated processes. In particular, never kill Codex, agent, terminal, shell, or other user processes while repairing this service. Verify the exact process command and owner before stopping anything.

The public hostname is served by Homebrew nginx on the remote macOS host. The active nginx server block is `/opt/homebrew/etc/nginx/servers/mof.sora.org.conf`, and `ws.mof.sora.org` proxies to `http://127.0.0.1:9944`. A `502 Bad Gateway` from `https://ws.mof.sora.org/` requires inspecting its actual current upstream before repairing it. On 7 November 2026 the user explicitly restored `wss://mof2.sora.org` as a selectable production default alongside `wss://ws.mof.sora.org`, superseding the former single-node restriction. Preserve both configured nodes, validate their mainnet identity, and verify the selected endpoint against its active browser WebSocket. Repair an unhealthy endpoint without hiding its failure or changing unrelated services.

The durable SORA node service is launchd label `org.sora.mof-framenode`:

- LaunchDaemon: `/Library/LaunchDaemons/org.sora.mof-framenode.plist`
- Runner: `/Users/administrator/apps/polkaswap-indexer/run-sora-node.sh`
- Binary: `/Users/administrator/dev/sora2-network-4.8.6/target/release/framenode`
- Database: `/Users/administrator/dev/sora2-network-4.8.6/db`
- Logs: `/Users/administrator/apps/polkaswap-indexer/logs/sora-node.err.log`

The runner must use the existing DB's current mode and the current binary's accepted flags: `--max-runtime-instances 32`, `--chain main`, `-d db`, `--rpc-port 9944`, `--rpc-max-connections 200000`, `--rpc-cors all`, `--unsafe-rpc-external`, `--pruning 256`, and `--wasm-execution compiled`. Do not restore obsolete flags such as `--unsafe-ws-external`; this binary rejects them. Do not use archive pruning against the existing DB; it was opened with constrained pruning and will fail with an incompatible pruning-mode error.

After any repair, verify the endpoint without fallbacks:

- `yarn ops:mof:check`
- `curl -sS -D - -o /tmp/ws-mof-options.txt -X OPTIONS https://ws.mof.sora.org/ -H 'Origin: https://polkaswap.io' -H 'Access-Control-Request-Method: POST' -H 'Access-Control-Request-Headers: content-type'`
- `curl -sS -D - -o /tmp/ws-mof-health.json https://ws.mof.sora.org/ -H 'Origin: https://polkaswap.io' -H 'Content-Type: application/json' --data '{"jsonrpc":"2.0","id":1,"method":"system_health","params":[]}'`
- `IPFS_CHECK_SETTLE_MS=30000 node scripts/ipfs/check-browser.js --url 'https://polkaswap.io/#/swap' --no-spawn-gateway --browser=webkit`

Passing evidence is: CORS preflight `200`, JSON-RPC `system_health` `200` with peers and `isSyncing:false`, WebSocket upgrade `101 Switching Protocols`, no `429`, no `502`, no redirects, and the WebKit production check reports `0` failed requests and `0` console errors.

## November 10 Burn release safeguards

The Burn redesign retains a verified TONSWAP reading during a replacement read
for at most 60 seconds, as approved by the user on November 10. Failure, expiry,
network change or indexer change withdraws it immediately. An independent expiry
timer also applies while a read is pending. A banner's TS reservation must come
from the matching transaction in the current admitted allocation; a local receipt
or wallet history is never an entitlement fallback. Preserve proved transaction
finality when reservation evidence is unavailable. This retention approval is
limited to the TONSWAP card.

The integrated deployed assembly requires a fresh endpoint-bound indexer
capability for Points, referrals, burn claims and TS estimates. Preserve the
canonical recovery policy and owner/receipt evidence. Public finalized Burn
counts and historical activity intervals do not certify personal entitlements.
Never restore cached, raw-query, local-history or RPC entitlement fallbacks.
Preserve unknown quotes as unavailable, true zero, token precision, complete
interval coverage for network totals, and the separate verified-day Stats view.

Use the approved OVH origin and pinned SSH helper in
[the current origin runbook](docs/ipfs-origin-ovh.md). Both production and testnet
DAGs must be imported and fully verified separately. The Burn release source,
validation, publication and master integration evidence are in
[the release report](docs/reports/burn-redesign-2026-11-10.md).

## PR Checklist (must pass before merging)

- [ ] Unit tests added/updated for all new/changed functions and critical paths.
- [ ] `yarn test:unit` and `yarn test:translation` pass locally.
- [ ] Translations regenerated/fixed for any new strings.
- [ ] Documentation updated (comments and any relevant docs).
- [ ] Security reviewed (inputs validated, math safe, no secrets exposed).

If anything here conflicts with explicit user or system instructions, follow those higher‑priority instructions and update this document accordingly.

The complete November 10 Burn and incoming bridge release joins the historical end at 28,191,816 to the recent start at 28,191,817. Personal rewards remain separately guarded. Inspect the current effective writer and campaign under the controller lock before changes. See [the public data release](docs/reports/complete-scope-release-2026-11-10.md).

The permanent archive API selects `zz-110-archived-network-days.conf` on the original Kasumi database. The six verified historical UTC days do not certify historical active accounts or personal rewards; preserve the #109 protected data when rolling this layer back. [Archive source and rollback](docs/reports/archived-network-days-2026-11-10.md#permanent-archive-api)

The verified archive-day website uses production root `bafybeifebnffgvn4jaqf2vl7aczx7y6dcwhop3hqnmwxsenrblk7y2it2y` and paired testnet root `bafybeigl4w7kuhfgcuqlu6udgo6jpe3b6wvwuyoon7bbhtz5kgfocgabce`. Complete UTC days appear separately when interval-wide counts remain unavailable. [Public release and rollback](docs/reports/archived-network-days-2026-11-10.md#public-website)

The nine-day archival extension selects `zz-111-verified-network-day-extension.conf` with the same #110 code, original live database, and previous six days unchanged. [Verification and rollback](docs/reports/archived-network-days-2026-11-10.md#public-nine-day-extension)

The final verified-data download release selects production `bafybeicphwvkvtgea6m7osamlafvac3527ikjvqxkoc7oj6bjtl23a6zua` and testnet `bafybeic74v6pe4kvgj33vqkqlvjq7i2otp2j7fufbqx42o2esyfra645pi`. Preserve the mainnet-only historical CSV and XOR fee-unit correction. [Release verification](docs/reports/archived-network-days-2026-11-10.md#public-csv-and-fee-axis-release)


The Burn redesign published on November 11 (work begun November 10) uses production
root `bafybeiawmv7o6xvcgolgemttjxyckyqwum2jevnwannjjejjjjo42bdz4y` and paired testnet
root `bafybeigyppl2avcuj3n6etj7is2ijgda7ezd6rrup77jtced3yxtvtvohe`. It preserves the
verified Stats download assembly and all entitlement guards. The TONSWAP-only
60-second display retention approved above is now shipped, with independent
expiry even during a pending read; failed or replaced evidence also withdraws
the banner's TS reservation. Both DAGs passed full pin verification, Bunny was
saved/read back/purged, all 933 public files matched, and all nine candidate/live
WebKit routes plus the final Swap check passed with zero failed requests and
console errors. The initial transient CDN audit failure and recovery are retained.
See [Burn redesign release](docs/reports/burn-redesign-2026-11-10.md).

The November 11 New Accounts release is production root
`bafybeidalmpedv6tpwjcu6kuimrg5ulwiwniib6m2izzbxyqzcehoavazq`, paired with testnet
`bafybeigodxgspk5f76xxri52vfhj5or4mq22l2owel2chi25g2cn3vpaiq`. It adds only the
creation-based New Accounts counter to the complete Burn redesign assembly. Both
DAGs passed full pin integrity, Bunny was saved and purged, all 933 public files
matched, and all nine candidate/live WebKit routes passed. The `/private/tmp`
release source no longer exists; its source chain and overlays are retained under
`output/playwright/account-creations-release-20261111/` and on approved Pi.
See [New Accounts frontend release](docs/reports/account-creations-frontend-2026-11-11.md).

From 12 November 18:11 UTC the Pi stats writer failed closed. The SORA Nexus spec
138→141 runtime upgrade at block 28,343,400 had no pinned execution-metadata witness, so
`pi-canonical-stats-live.service` stopped on `Recovery metadata cache witness
mismatch`, and `/graphql` returned 502 from 13 November 07:02 UTC. On 15 November
at about 17:10 UTC a reviewed spec-141 witness layer brought it back. Its rollout
record is in the polkaswap-indexer repository. The writer was still catching up
at 17:30 UTC (`statsReady` false at block 28,348,406 of 28,381,170 finalized).
With Pi answering, the live WebKit gate passed again on Swap, Burn and Stats.
`sorametrics.org` still sends no CORS header. The wallet asks it for token prices
only when the indexer returns nothing, so that fallback fails during a Pi outage.
See [Pi outage after runtime 141](docs/reports/pi-runtime-141-outage-2026-11-15.md).

The November 18 dependency security release uses production root
`bafybeihnslpkcg6t47hrjigpwgshzarduwslwpb5bxdvsbkowzgqgnwsjy`, paired with testnet
`bafybeif3d6jtccn2ohe22jptdfv74ubr2jbrk4fb4syz5i4lrx6w67y6le`. It preserves the
November 11 application and network configurations and ships the audited
dependency updates and Picomatch fixes. Both root pins and full pin integrity
passed on approved Pi. Bunny saved the production origin and accepted the purge.
All 933 public files, all nine candidate/live WebKit routes and the separate
final Swap title check passed. One asset 504 recovered after warming. Stats
also reproduced an intermittent capability timeout on the predecessor before
passing on the new release. See [release verification and source retention](docs/reports/dependency-release-2026-11-18.md).

The November 21 Pi indexer recovery uses `zz-114-runtime-142.conf` for the
reviewed SORA Nexus runtime upgrade and `zz-115-bridge-history.conf` for the
Ethereum Bridge History query and verified settlement data. The live writer
serves port 4039 from the existing Kasumi database. Its finalized checkpoint
and history readiness were verified on production after catch-up. See
[Bridge History production repair](docs/reports/bridge-history-2026-11-20.md).

The December 13 Hashi bridge release uses production root
`bafybeidluodsaqqm342tjcp2koup3obpvi5eeqntfnn34verdatkptarlq`, paired with testnet
`bafybeib7vitixpembaik4sgajdbycqnqmsxpa2imlvafqrbjqu7yvwtqze`. It preserves the
November 18 assembly and fixes SORA v2 signing, retry handling and bridge amounts.
All 65 origin pins and 933 public files passed verification. Bunny saved the new
origin and accepted the purge. The five required routes plus Bridge, Wallet,
Burn and Points passed on the candidate and public site. Stats still recorded
the Pi indexer timeout reproduced on the previous release. The live 66,800 VAL
signing test used a simulated transfer. See [Hashi release evidence and source retention](docs/reports/hashi-bridge-release-2026-12-13.md).

The December 26 bot order fix is production root
`bafybeiezvolbms4wh7di5urbta5uqkdoalypia36e3veqi4ztto66bvt2y`, paired with testnet
`bafybeibxr22dvdsdjcr7tlnrftpfjglt5s2hlg3pt2bjmxhwmpzpthovka`. It is the December 23
mobile bridge fee release (commit `572989e22` plus that release's overlay, tree
`9b2b0fbc4038`) with four patches to three bot source files, tree `79583202f000`.
A stop or goal reset in one browser window now holds against a start in another.
Commit `e7fdce06c` preserves the exact source tree. Use this release history for
subsequent fixes. The combined branch lacks 24 commits of the live history and
includes a larger set of bot changes in `8952dcbaa`. Both DAGs passed full pin
integrity, Bunny was saved and purged, all 927 public files matched, and the ten
routes plus staking passed on the candidate and the public site with zero failed
requests and console errors. See [the release record](docs/reports/bot-order-fix-release-2026-12-26.md);
the patches and their reviews are in `artifacts/live-fix-20261225`.

The later December 26 bot mode change release uses production root
`bafybeifwrh6yesnehinloozmzdv3buzyh7dxnjfmeblq7gcpnbf32fjf4u`, paired with testnet
`bafybeiczt7ziha5buheowwsvsrp7xrjgokog6rkmiolo5bhvxwjdog3oxe`. Build commit
`b880f6164` preserves the preceding order fixes and ends a run on a change between
paper and live mode. An older window can no longer continue the idle bot. Use
**Start** to run it again. All 129 origin pins passed verification. Bunny saved
the new production root and accepted the purge. All 927 public files, eleven
candidate and live routes and the final Swap check passed. See
[the release record](docs/reports/bot-resume-release-2026-12-26.md).

The December 28 Smart v6 release uses production root
`bafybeiek5aeyj2t554vqyyblysyt5k7buzjrc7nj2wdtepimqjy5ovglzq` and testnet root
`bafybeidunkh5iulzhxcipzsdnyruzzlxtq47po5slto6olq27y6yyl5oie`.
New Smart reviews use v6 and Smart Classic uses v2. Existing approvals retain their original rules.
The build is based on the December 28 public source `febd5d5fc` with the verified Smart overlay,
tree `f7be33811be22adc5c1da9f68459224ba34df073`. The overlay is retained locally in
`output/playwright/smart-v6-release-20261228/release.patch`. See the
[release record](docs/reports/smart-v6-release-2026-12-28.md) for checks, provenance and rollback.

The December 29 SOLSWAP burn address check release uses production root
`bafybeiay4xdfc75hhqfqts26zct3dws6i3l72x52dl2y4t3mcao4k4oeee` and testnet root
`bafybeifvjpbuysxgnn52objekbblxuewx74bmxkeaj2laznwtsldgyprna`.
It preserves the December 28 Smart v6 release and clarifies spacing in the 24-word
recovery label. The full source is `febd5d5fc` plus
`output/playwright/burn-spacing-20261229/release.patch`, tree
`6be848cbb13efa0b80427f7bf8a69546e9b473b4`. See the
[release record](docs/reports/burn-spacing-release-2026-12-29.md) for verification and rollback.

The December 30 Smart v28 release uses production root
`bafybeic6x4y5ebjpeoyxd7m3agbzuu3jb52p2pdnpx7kxhcjljetefdub4` and testnet root
`bafybeihd26tuvlikhq3t5bx4uxzcxhsmpsfbvwjws7miphfyl7mljjcgpi`. New Smart reviews use v28. Existing approvals retain the
reviewed policy and pair. It preserves the December 29 deployment. The full
source is `febd5d5fc` plus `output/playwright/smart-v28-release-20261230/release.patch`,
tree `460028fcdd7bb349e0125cf566745e02fe387875`. See the
[release record](docs/reports/smart-v28-release-2026-12-30.md) for checks and rollback.

The later December 30 WalletConnect release uses production root
`bafybeihmq325e3kvgendplexywcus565wjjvymkh7bffxp2yfkwxwnjczy` and testnet root
`bafybeiboh6x52wsczyq4u5dkxqr5rt5gceq6ojfbebem2ovzkbmn7kikda`. It is commit
`b04223bc2`, the direct child of `a31b872b4`, which built the combined release of the
same day (production `bafybeiaqa4z2dwggvbhdz3ycmng6dxivrf4stnowmg37qbfwjoaknkpiam`,
testnet `bafybeiaxf4gp3pfrfy75uwik5t2rcqn2p5hpcugehmuliostbqpcfxjc6i`). WalletConnect windows
open above the dialog that started them. Keep `WALLET_CONNECT_Z_INDEX` above `$app-dialog-layer`.
See the [release record](docs/reports/walletconnect-release-2026-12-30.md) for checks and rollback.
