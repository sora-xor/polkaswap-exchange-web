# Migration review signals release — 27 October 2026

Status: **deployed and verified**. The relay and frontend are live; all six
candidate and public WebKit routes passed with zero failed requests or console
errors. Final title: `Swap - Polkaswap`.

The Migration page now adds optional first-party browser/network correlation and
approximate HTTP latency to the existing signed-request review flow. Telegram
submissions include short fingerprint references, repeated-old-account counts,
latency and independent verification of both signatures. Every mapping still
requires human review. No KYC, claimant fee, external verification account,
automatic ownership decision, quarantine or runtime change was introduced.

## Release identity and preserved features

| Build | CIDv1 |
| --- | --- |
| Previous production | `bafybeiaxyb5r5qddy7vbgt3cnizz4ynmvpxip27xsdvmdmd3gda7t2tkwe` |
| Production | `bafybeibgcbjgo3fpglk33g5pt6u7d2t253l4ygc6qqtv6owe5tet7ijdum` |
| Testnet | `bafybeifjkiqq2dhh7gjxd67pn7oj46hp52xsm64megx5h3jwsi43gpxduy` |

Production CIDv0: `QmQuEdur41XJBVNxCtC93UfnwrPZFj9EKcb4AkJH1kQtCr`.
Testnet CIDv0: `QmZjcFDKE2BuBpxqVgGBsZs6uQQ7vQ7secg6ciLakcacN1`.
Bunny zone `polkaswap` / `5860217` uses the production CID at
`https://pi.soramitsu.io/ipfs/<production-cidv1>`, host header `pi.soramitsu.io`.

The isolated source is `/private/tmp/ps-migration-review-release-20261027`,
version `1.46.0-migration-review-20261027`. It starts from the exact deployed
Migration source, preserving the combined Store, Bots, Buy XOR, Get TS and Swap
assembly, configuration, dependency declarations, lockfile and signed v1 protocol.
Unrelated working-tree changes were excluded. Only migration locale content was
merged into all 31 catalogs.

The final manifest contains **13,142 files: 41 changed, four added, none removed**.
The retained source archive is 865,102,701 bytes, SHA-256
`06dc0303db0ea81bd5f18900386b68070b7fa1002f78f4c0c61417e614ff3453`.
The last Telegram-reference adjustment affected only relay/tests/documentation;
all **932 built files** were rehashed unchanged, so frontend CIDs remain identical.
Initial and final source manifests/archives are retained separately.

Evidence is under `output/migration-review/release/`: `source-evidence.json`,
`source-archive.json`, `post-build-review-refresh.json`, `candidate-completion.json`
and `release-cids.json`.

## Validation and publication

- **70 focused unit tests** passed: 44 frontend/page/flow tests and 26 relay tests.
- **13 translation tests** passed. Targeted lint, relay syntax/formatting and
  strict standalone collector TypeScript checks passed.
- Production and testnet builds passed the standard publisher's feature-parity
  gate. All 105 installed direct dependency versions matched the retained lock.
- All six candidate WebKit routes passed their mounted UI/title checks with zero
  failed requests or console errors.
- Both DAGs were exported/imported separately into the approved origin's private
  `pi-ipfs` repository; recursive pins and full retained-pin integrity passed.
- **1,698 complete origin HTTP bodies** (849 per network) matched pinned files,
  with HTTP 200, no redirects and correct JS/CSS MIME types. Required root,
  entry JS/CSS, configuration and lazy-page files were also checked explicitly.
- Safari saved the Bunny origin and confirmed it after a fresh dashboard reload.
  Required origin switches and edge rules were checked. The authorized full-zone
  purge was confirmed for `polkaswap`; its dialog closed without error. Transient
  save/purge toasts were not captured. Fresh public root responses independently
  matched the new CID and exact built HTML bytes.
- **373 sequential public body checks** passed after purge, warming root and
  entry JS/CSS before the observed Swap assets. All six live routes then passed
  exact-CID, mounted UI/title and zero-failure/error checks. Final Swap title
  was `Swap - Polkaswap`. Evidence: `ops/public-warm/summary.json` and
  `ops/live-routes/summary.json` under `output/migration-review/`.

Candidate and live instrumented two-wallet WebKit flows use public development
keys and an intercepted in-memory relay. Five checkpoints before Submit—mount,
consent/review, old signature, both signatures and receipt download—showed zero
profile/marker collection and zero probes/intake. Submit produced three bounded
204 probes and one verified 202 intake. Signed evidence stayed byte-equivalent;
private exports contained fingerprint references and latency, while public
receipts contained no review signals. Final runs had zero browser errors or
failed requests. The first live test's currency-feed fixture was corrected in
the local harness only; both attempts are retained. No production claim,
Telegram test message or transaction was sent during these checks.

See `output/migration-review/wallet-browser/` and `wallet-browser-live/`,
`focused-tests.log`, and `ops/smoke-http-relay.json`. The full prior Migration
baseline suite had already passed; this release used focused regression tests.

## Relay rollout and data boundaries

The existing approved host `207.254.29.218` runs
`system/org.polkaswap.migration-relay` on loopback port 5193. The verified bundled
relay SHA-256 is
`9cd53d3e6a9b7c4a00192ac874c627828d39788e0100b2ffb94b3b108264094c`.
The service identity/owner was verified before restart; private online SQLite,
old-bundle and nginx backups are retained under its `ops/20261027-review/` folder.
The update preserves the existing requests/outbox, adds private observation
storage, and generates a 32-byte HMAC key inside the 0600 database. No environment
secret or Telegram destination changed. Final service inspection showed a running
process, SQLite integrity `ok`, zero request rows and no pending Telegram delivery.

nginx overwrites the trusted client-IP header and adds a separately limited,
no-store latency route. Syntax validation passed before reload; unrelated
IPFS/indexer/RPC configuration was preserved. Public HTTPS checks verified the
204 latency response, exact-origin CORS, rejection of unauthorized origins,
allowance for the new optional observation header, and rejection of invalid
signed evidence. The real bundled service also passed an offline HTTP/SQLite
smoke covering legacy database migration, sr25519/ECDSA proofs, immutable retries,
mocked Telegram delivery and restart durability.

Requests continue to the existing **private @mtakemiya chat through
@PolkaswapCommunityStoreBot**. Telegram contains the signed submission and:

- `B-…`: a short keyed reference for the first-party browser marker.
- `N-…`: a short keyed reference for the trusted IP plus coarse browser profile.
- Distinct old-account counts over seven days, review flags and approximate
  client-reported latency, rounded to 50 ms.

Raw IP, browser profile, user-agent and marker values are not retained in the
observation table or sent to Telegram. Full keyed tags and the secret stay private;
only shortened references enter human review records. Missing/malformed signals
remain unavailable and do not reject a valid signed claim. Expired observations
stop affecting reads immediately and are physically deleted on later intake;
signed evidence, private backups and Telegram review records have separate
retention. The page discloses the limited browser/network use before consent.

These signals can connect careless repeated submissions; they do not establish
unique people or prior ownership. They are never automatic approval or rejection.
Existing v1 signatures retain their original review-only meaning, and receipts
explicitly state that acceptance does not establish on-chain protection. See
[operations](../account-migration.md) and
[claim abuse review](migration-claim-abuse-review-2026-10-27.md).
