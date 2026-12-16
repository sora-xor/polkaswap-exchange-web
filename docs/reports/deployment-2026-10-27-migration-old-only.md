# Migration old-account signature release — 27 October 2026

Status: **deployed and verified**. All six candidate and live routes passed with
zero failed requests or console errors. Final title: `Swap - Polkaswap`.

New Migration requests require one signature from the old account. The destination
address remains in the signed message, and changing that destination invalidates
the proof. Users do not connect or sign with the new account. Submit and receipt
download become available after the old signature verifies. The page asks users
to check the new address carefully and retains the short Chrome/Fearless update
advice, consent, human review and no-funds-moved notices.

## Protocol and retained evidence

New requests use `version: 2` and a versioned message header, with an exact field
allowlist containing `oldSignature` and no `newSignature`. Both browser and relay
reconstruct the message and independently verify the old-account proof.
Destination control is unverified (`newCrypto: null`). Telegram states this
explicitly; it never presents the missing destination proof as valid.

The relay still verifies the exact legacy v1 message and requires both proofs for
that version. Its original message bytes and receipt ID are checked against a
frozen pre-change fixture. Relabelling a signature between versions, omitting a
required old signature or changing signed fields is rejected. SQLite evidence,
outbox delivery, retries and private browser/network review signals are preserved.
CSV keeps existing column order, leaves absent destination proof/algorithm cells
empty, and appends protocol version and destination-control status.

This is still a request for human review. Neither protocol version authorizes a
transaction, freezes an account, proves rightful ownership of a compromised key,
or approves a runtime ownership replacement. The Telegram destination is unchanged.

## Source and validation

The exact deployed baseline was the October 27 wording release:

- Production: `bafybeibk6f4426cbgv3gvc7vpzd5rdjfxh75hd7udlir5kbvlvztidwbwe`.
- Testnet: `bafybeifmove7norx3bribwy4xicrsbt3fzlfj6ddqe3uebmiatqnn6yotm`.

The isolated candidate is `/private/tmp/ps-migration-old-only-release-20261027`,
version `1.46.0-migration-old-only-20261027`. Its manifest retains **13,142 files:
44 changed, none added or removed**. Changes cover the protocol, relay formatter
and exports, page/state flow, tests/fixture, migration-only content in 31 locale
catalogs, operations documentation and version. The complete Store, Bots, Buy XOR,
Get TS and Swap assembly, wallet signing implementation, client transport,
browser/network collector, public configuration and dependencies are preserved.

Source archive: 865,098,452 bytes, SHA-256
`6cf5d9f815d81ae885f5cfe7ce294eceec500cf4397c05d4a2235a419ef07bc8`.
Every archived entry was checked against the frozen manifest.

- **83 focused tests** passed: 53 frontend/protocol/signing tests and 30 relay
  tests, covering three signature schemes, destination tampering, version
  confusion, missing/wrong proofs, retries, stale prompts, retained v1 evidence,
  exports, dispatch, restart durability and private review signals.
- **13 translation tests**, targeted ESLint/Prettier, relay syntax and focused
  frontend TypeScript checks passed.
- The deployable relay bundle passed an actual local HTTP/SQLite smoke with
  legacy v1 and new v2 evidence. It verified old-only acceptance, tamper rejection,
  immutable retries, private correlations, accurate mocked Telegram formatting,
  exports and restart durability. There were **zero external HTTP calls**.

Evidence is under `output/migration-old-only/`: `focused-tests.log`, `frontend/`,
`release/source-evidence.json`, `release/source-archive.json`, and
`ops/smoke-http-relay.json`.

## Relay rollout

The compatibility bundle was deployed first to the existing service
`system/org.polkaswap.migration-relay` on approved host `207.254.29.218`, loopback
port 5193. The exact process command, service label and owner were checked before
restart. Its SHA-256 is
`c6a05a0409cc5e22e8a49e5ae1728ea18b8267e4baef3562c9b6c1f1096e0c7e`.
The previous bundle was
`9cd53d3e6a9b7c4a00192ac874c627828d39788e0100b2ffb94b3b108264094c`.

The private online SQLite backup and old executable are retained under
`/Users/administrator/apps/polkaswap-migration/ops/20261027-old-only-rollout`.
An initial preparation attempt stopped before changing the executable because a
WAL-mode backup could not be read through its read-only connection. The successful
attempt used a self-contained DELETE-journal backup; the initial preparation
artifacts were retained with private permissions. The live database journal mode
and persistent data were not changed.

After restart, database integrity was `ok`; existing evidence and the private
HMAC key were unchanged. The service had zero requests and pending notifications
at verification time. Database and private environment files remain mode 0600.
nginx, environment values, Telegram configuration and unrelated services were
unchanged. Public HTTPS checks passed for latency, exact-origin CORS, unauthorized
origin rejection and invalid-request rejection. No real recovery claim or new
Telegram preview was sent by these checks.

If a frontend rollback becomes necessary after v2 intake begins, retain the
compatible relay. A v1-only relay cannot verify or dispatch v2 evidence. The
rollout helper refuses to restore the old executable if v2 rows already exist.
See `ops/service-upgrade.json`, `ops/service-final.json`,
`ops/public-relay-checks.json` and `ops/preparation-note.json`.

## Frontend publication

| Build | CIDv1 |
| --- | --- |
| Production | `bafybeicmmk7m4i2e7nn4rxgs4dx6zwj6vlw6jqnp5pidc5azpu3ydnzpni` |
| Testnet | `bafybeic7sacvgutvn7dwog5xoe2joyp37ncxli4loulgwiqfg27o7hwijy` |

Production CIDv0: `QmTUq2RqRyK2oQVPhUdmeanWKFDvdZ6BhF5bQNjQUAAGSD`.
Testnet CIDv0: `QmUmgp93cwVJjMy8mi55JWrgCxmkJC5sGaK53qCEsmYXC1`.
The production Bunny origin is
`https://pi.soramitsu.io/ipfs/bafybeicmmk7m4i2e7nn4rxgs4dx6zwj6vlw6jqnp5pidc5azpu3ydnzpni`,
with host header `pi.soramitsu.io`.

Both builds passed the standard publisher's combined-feature parity gate. Frozen
source hashes were rechecked after the publisher completed. Production and testnet
DAGs were separately exported and imported to the approved origin's private
offline `pi-ipfs` service. Both recursive pins and full retained-pin integrity
passed. Fourteen complete origin bodies matched local build bytes, with HTTP 200,
no redirects and correct JS/CSS types: root, configuration, entry assets, Migration
and Swap chunks for each network.

All six candidate WebKit routes passed with correct mounted UI/titles and zero
failed requests or console errors. The candidate wallet flow supplied only the
public Alice test signing key; the destination had no signer. It passed with one
old signature, a v2 submission/receipt without `newSignature`, and independently
verified relay evidence with `newCrypto: null`. Viewing, review, signing and
receipt download produced no observation collection, probes or intake. Explicit
Submit produced three bounded probes and one intercepted 202 intake in an
in-memory registry. No real claim, Telegram message or transaction was sent.

Safari saved the validated origin. A fresh dashboard reload confirmed its exact
URL and host header. Required origin switches, disabled error caching and both
required edge rules were verified. The full-zone purge was confirmed once; Bunny
displayed **“Pull Zone was successfully purged.”** The transient origin-save
toast was not captured, but fresh dashboard and public HTTP reads confirmed the
persisted value. The root after purge matched the new CID and complete built
HTML bytes. See `ops/bunny-change.json`, `release/origin-replication.json`,
`release/origin-required-checks.json`, `release/candidate-completion.json` and
`wallet-browser/evidence.json` under `output/migration-old-only/`.

After purge, **373 sequential public body checks** passed, matching file sizes,
SHA-256 and MIME types. Root and entry assets were warmed before observed Swap
assets. All six live WebKit routes then passed the exact new CID, mounted UI and
expected title checks, with zero failed requests and zero console errors. The
final Swap title was `Swap - Polkaswap`.

The live page also passed the intercepted one-wallet flow with exactly one old
signature and no destination signer. The old wallet stayed connected; Submit and
Download were enabled after its signature. The resulting v2 receipt omitted
`newSignature`, while the private relay export had `newCrypto: null`. Four
pre-submit checkpoints showed no collection, probes or intake; Submit generated
three bounded probes and one intercepted in-memory intake. There were no browser
errors, failed requests, real claims, Telegram messages or transactions.
The live screenshot was visually checked. See `ops/public-warm/summary.json`,
`ops/live-routes/summary.json`, and `wallet-browser-live/evidence.json`.

The production relay passed a further post-publication service/database check;
the operator SSH connection was closed. Evidence:
`ops/service-post-publication.json`.
