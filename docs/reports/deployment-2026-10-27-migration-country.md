# Migration IP country review — 27 October 2026

Status: **deployed and verified** on the existing private migration relay.
New requests with valid optional review observations include an approximate IP
country in the private Telegram message and operator exports. Missing data
shows `unknown`; no country result approves or rejects a migration.

## Scope and release identity

The trusted IP comes from the existing nginx overwrite, after signature
verification and valid optional observations. Country is looked up locally in
DB-IP Country Lite; no claimant IP goes to a geolocation API. Only the country
code enters the existing seven-day observation table. Raw IP addresses remain
transient. Telegram includes the country name/code, approximation/VPN caveat and
provider attribution. Public acknowledgements, signed messages and receipts do
not include country. Retries preserve the original observation, and existing
records without country remain unknown.

This is a backend-only release on the approved host `207.254.29.218`, service
`system/org.polkaswap.migration-relay`, loopback port `5193`. The launcher, nginx,
other services and complete deployed frontend remain unchanged. Production CID:
`bafybeiekp2dowy7vqr47hx66qvt3xfk5dhf6gvvz27szwxjgp2nngbmomm`.
The live root matched the retained deployed HTML byte-for-byte. No IPFS
publication, Bunny origin change or purge was needed.

Bundle SHA-256:
`b34238203e8963f8c96e24c40f6185a8fcd410303e6d7b925db10af8d76ed129`.
Previous compatible bundle:
`c6a05a0409cc5e22e8a49e5ae1728ea18b8267e4baef3562c9b6c1f1096e0c7e`.
The scoped source snapshot and manifest are under
`output/migration-country/source/` and `source-manifest.json`. The frontend,
signing protocol, public configuration and dependency lock match the retained
Chrome-guidance release. No dependency was added.

## Country data and privacy

The retained October 2026 dataset contains 710,834 ranges: 362,122 IPv4 and
348,712 IPv6. Provider `ZZ` and non-ISO `XK` ranges return unknown. Private,
loopback, link-local and other conservatively excluded special-use addresses
also return unknown. The parser bounds file/decompressed sizes, validates
ordered non-overlapping ranges, and uses binary search. Invalid or unavailable
data cannot prevent a valid migration request.

Source: [DB-IP Country Lite](https://db-ip.com/db/download/ip-to-country-lite),
licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
Original compressed data is unchanged; attribution is included with resolved
country results. The local copy is refreshed during maintenance, not by sending
request IPs to the provider or downloading on intake.

Compressed size: 4,491,785 bytes. Expanded CSV: 31,210,433 bytes. Published raw
MD5 and SHA-1 matched the provider's download page. Retained compressed SHA-256:
`097426b8ddae89157d444a59ac1847e873f7943c32d52becc4371c8b0273af80`.
The deployed file is
`/Users/administrator/apps/polkaswap-migration/private/dbip-country-lite-2026-10.csv.gz`,
mode `0600`, configured through `MIGRATION_COUNTRY_DB` in the existing private
environment. The data license/provenance are stored alongside it. Existing
Telegram credentials and destination were preserved.

## Validation and rollout

All 134 focused tests passed across 10 files: 53 frontend/protocol tests,
40 relay tests and 41 country-reader tests. Targeted lint, formatting and syntax
checks passed. Tests cover trusted IP selection, spoofed country headers,
proof/observation gating, unavailable data, legacy read-only schemas, durable
country storage, immutable retries, expiry, both signature versions and private
Telegram/CSV output. No network service is required by unit tests.

The actual bundle passed an offline HTTP/SQLite/startup smoke using public
development wallets, the actual provider dataset and mocked Telegram delivery.
The preview included `IP country (approximate): Australia (AU)`. Legacy v1 and
old-account-only v2, schema upgrade, restart/outbox behavior and country-free
public acknowledgements passed. All external HTTP was blocked. The synthetic
preview is local only: `output/migration-country/telegram-preview-not-sent.txt`.

Before replacement, the exact running process command/owner, bundle, launcher
and nginx hashes were checked. A private online SQLite backup and previous
executable/environment were retained at
`/Users/administrator/apps/polkaswap-migration/ops/20261027-country-rollout`.
Only the relay executable, local dataset and one environment setting changed.
The schema adds a nullable `country_code` column; existing evidence,
observations, HMAC and outbox were preserved. Database integrity passed. There
were zero requests and pending deliveries before and after this release.

Deployed readiness independently loaded all 710,834 rows using the production
Node binary and environment path, checked the dataset/source hashes and ran
public fixture/private-address lookups. Public ping and preflight returned
204; wrong origin returned 403; an unsigned invalid payload returned 400. No
redirects occurred. No signed production request or Telegram test message was
sent. The operator SSH connection was closed after verification.

Evidence is retained under `output/migration-country/`: `validation.json`,
`unit-tests.log`, `bundle-manifest.json`, `data/provenance.json`,
`smoke-bundle.json`, `service-before.json`, `service-upgrade.json`,
`service-final.json`, `country-ready.json`, `public-checks.json` and
`completion.json`.

## Rollback

The preceding dual-version relay can read the database with the additional
nullable observation column. Restore its backed-up executable/environment if
required, while preserving the live SQLite database, HMAC and outbox. Do not
restore an older database snapshot over accepted requests or revert to a
v1-only relay. Frontend rollback remains independent of this country metadata.
