# Account migration requests

The public Migration page was retired on 31 October 2026 at the operator's
request. Its route, navigation, frontend source, translations and public config
are removed from the live build. Old bookmarks redirect to Swap. The sections describing its UI below
are retained as historical context for reviewing existing submissions.

The private relay, submitted requests, delivery records and review data remain
intact. The shared v1/v2 verifier now lives at
`scripts/ops/migration-protocol.ts`, alongside the relay, so operator exports
continue to verify retained signatures without any frontend source dependency.
This page removal does not stop or modify the deployed relay.

## User flow

The page displays an informational submission deadline of **Friday, 30 October
2026 at 09:00 Tokyo time (UTC+9)**, the instant `2026-10-30T00:00:00.000Z`.
Its day/hour/minute/second countdown uses the browser clock and the fixed UTC
instant, independent of the device's timezone. At the deadline the display says
that it has passed. This notice does not disable account entry, review, signing,
submission or receipt downloads; the relay continues to accept requests under
its existing validation rules. It does not change any recovery approval policy.

Before unlocking an older Fearless Wallet Chrome extension, open Chrome's
Help → About Google Chrome to check for updates, relaunch if prompted, then check
that the extension is up to date. Chrome and its extensions normally update
automatically, but pending updates can need a browser restart or an idle extension.
The default visible reminder includes the About Chrome check. Expandable steps
also cover `chrome://extensions` → Developer mode → Update; turn Developer mode
off afterwards. Checking Chrome alone is not
confirmation that the wallet extension has updated. See
[Google's Chrome update guide](https://www.google.com/chrome/update/) and the
[extension update lifecycle](https://developer.chrome.com/docs/extensions/develop/concepts/extensions-update-lifecycle).

Create the replacement account with a fresh recovery phrase in a clean, trusted
wallet. Updating software does not revoke keys that may already have been copied.
The page never asks for a recovery phrase or private key. The
[authenticated extension audit](reports/fearless-wallet-published-extensions-review-2026-10-25.md)
distinguishes independently verified packages, investigator reports and
unresolved binaries; the page does not claim an update can undo prior exposure.

The shorter default page shows the update advice, account form, explicit review
consent, human-review requirement and no-funds-moved/protection limitation.
Update instructions and privacy/special-account details use native expandable
sections. The privacy detail preserves the seven-day comparison window and
separate retention of requests/review results. This wording/layout change does
not change collection timing. New requests use the v2 old-account-only proof
described below; existing v1 two-signature evidence remains verifiable.

1. Connect the old account and enter a fresh new account address.
2. Consent to saving the public account addresses and proofs in the private
   registry, using limited browser/network information to detect repeated
   requests, and sending the request and review indicators to the operator's
   private Telegram review chat.
3. Check the new address carefully, review the exact English message, then sign
   with the old account. No connection to or signature from the new account is
   required.
4. Submit the request and download its JSON receipt.

The message binds the `polkaswap.io` domain, SORA Nexus mainnet genesis, block
28,191,817 and its checkpoint hash, both canonical addresses, a random UUID,
and an ISO timestamp. It expressly requests review and does not authorize a
transaction. Signatures use the wallet's `signRaw` byte-message interface or a
local, typed keyring signature over the standard `<Bytes>` envelope. A local
password prompt unlocks only the captured pair and relocks it after signing;
passwords are never sent to the relay or saved by this feature. Account or
signer changes during a prompt invalidate its result. There is no automatic
signing on navigation, no transaction confirmation dialog, and no chain/RPC
dependency for the signing operation itself.

The browser and relay each reconstruct the message and verify the old account's
signature. The destination is covered by that signature, so changing the new
address invalidates the request. Its ownership or control is not verified.
SS58 checksums, AccountId32 size, different old/new identities, the explicit
attacker denylist, signature size, and field allowlists are checked. Intake
accepts requests up to seven days old and permits five minutes of clock skew.
Archived evidence can be verified later without applying the intake age limit.
The UI retains signed evidence in memory for retries, and receipt downloads
remain available if the relay is unavailable. Reloading clears this in-memory
draft; download the receipt before leaving the page.

New submissions use `version: 2` and the `Polkaswap migration request v2` message
header, with exactly the intent fields and `oldSignature`. A v2 request must not
include `newSignature`. The relay continues to accept the exact legacy v1 format,
requiring both valid signatures for that version. Legacy message bytes, receipt
IDs and stored evidence keep their original meaning. A v1 signature cannot be
relabelled as v2 or submitted without its required destination proof. Deploy the
compatible relay before publishing the new frontend so cached v1 clients and new
v2 clients work during rollout. If reverting the frontend after v2 intake begins,
retain the dual-version relay: a v1-only relay cannot verify or dispatch stored
v2 requests. Persistent evidence and the outbox must never be discarded to roll
back a presentation change.

**Receiving a request or verifying its signatures does not confirm on-chain
protection.** The page, receipt and Telegram notification make this explicit.
No chain protection action is issued by this intake service. Both versions
request review of a replacement; existing v1 signatures keep their original meaning.
They must not be reinterpreted as authorization to freeze, quarantine or release
an account. Any separately approved emergency protection policy must identify
its own authority, scope and effects.

## Delivery and review

The deployed destination is the operator's existing verified **private direct
chat**, through `@PolkaswapCommunityStoreBot`. A private group containing only
migration reviewers and the bot is an alternative for a larger review team.
A fixed chat/topic is configured by the operator, never by a browser request.
Each notification includes a receipt ID, old/new accounts,
checkpoint-bound message, the old signature, and the relay's independently
calculated verification result. For v2, it explicitly states that the new account
was not signed and its control is unverified. Legacy v1 notifications retain both
signatures and their independently calculated verification results.

The SQLite registry is the durable record. An intake transaction saves verified
evidence and a pending outbox entry before returning HTTP 202. Telegram failure
does not discard a request. The single worker retries a pending delivery after
five minutes. It marks delivery complete only after Telegram returns a positive
acknowledgement with a message ID. Delivery is **at least once**: a lost response
or a crash after Telegram accepts the message may produce a duplicate Telegram
notification. Match receipt IDs; the registry stores one row per signed request.

The authorized 29 October 2026 end-to-end test is retained in the live registry
with receipt `0x09f52ef4ca5d5e74baa117d22a5479ab1828db950a6f77bc714885d90b7d4e66`.
Telegram notification 12 is labeled TEST ONLY by reply 13. Exclude this request
from real-user counts and recovery mappings. Owner-private test classifications
are stored under `private/synthetic-tests/` on the relay host; raw counts and
exports do not automatically apply them. See the
[test evidence](reports/migration-e2e-2026-10-29.md) before interpreting totals.

Requests sharing the same message are deduplicated. New conflicting mappings
are preserved and flag every directly related registry row for review; they
never overwrite the first request. Five new requests per old account per day,
a global intake limit, body limits, timeouts, and nginx's per-IP throttle bound
abuse. CORS alone is not authentication; a valid old-account proof is required
for v2, and both proofs remain mandatory for legacy v1.

**Signature validity proves key control, not rightful ownership.** Someone with
a compromised old key can submit their own new account. Every export labels
requests `review: required`. Reconcile conflicts, compromise evidence, destination
non-use and the final recovery policy manually. Multisig and derived accounts
need their separate controlling-key/derivation evidence and are not supported
by the direct-signature page.

These signatures are **intake evidence**; the new v2 flow deliberately does not
prove control of the destination. They are not the separate SCALE-encoded
`sora-nexus/replacement-ownership/v1` proof currently required by
`sora2-network/common/src/recovery.rs`. Do not feed an intake CSV directly into
the runtime release. Obtain that final ownership proof and the other required
release evidence after reviewing the requested mapping. This feature does not
change the recovery runtime or approve any mapping.

### Recommended ownership review policy

The following is a recommended operator policy, not an implemented approval
workflow. The relay currently records every request as requiring review and has
no approval or release endpoint. Neither a valid signature, a conflict-free
row, a Telegram notification nor a successful export authorizes replacement.

Require evidence that predates the compromise and is independent of the stolen
key. This DEX has no established exchange-identity links to rely on. Possible
evidence, where it actually exists, includes a previously recorded
identity-to-wallet link or a fresh challenge signed by an uncompromised wallet
with a verifiable earlier relationship. Public funding history is corroboration,
not conclusive ownership proof. Documents or screenshots supplied by a claimant
require verification with their issuer.

Independence is determined by exposure, not simply by using a different seed.
The reviewed extension could collect Substrate and TON recovery material,
passwords and linked Ethereum backups. Treat secrets accessible to an affected
installation as potentially exposed; the audit does not establish that each
individual account was successfully exfiltrated. Another seed in the same
affected extension is not an independent factor. Assess the earliest plausible
exposure before accepting a historical link; a checkpoint date alone does not
establish that the link predates compromise.

Have two reviewers independently record the evidence, decision and exact
old-to-new mapping. After approval, allow a documented challenge period and
notify any independently established contact through its existing channel.
The waiting period helps expose disputes; it does not itself prove ownership.
Never choose the first submission automatically. Hold conflicting or insufficiently
supported mappings out of the release until adjudicated. This concerns approval
of ownership replacement; protection of exposed keys is a separate chain policy.
An old-key-authorized protective action can be appropriate under an explicit
policy, but neither v1 nor v2 review requests authorize it. Account scope,
liabilities, passive economic actions and multisig authority require separate
treatment before any such policy can be activated.
An objection signed only by the same compromised key is not sufficient proof
to cancel a reviewed claim either; adjudicate it against independent evidence.

A newly supplied email address or Telegram identity, public transaction history,
IP address, CAPTCHA or identity document with no established wallet link cannot
substitute for this independent evidence. Do not request seed phrases, private
keys or wallet passwords, and do not collect sensitive identity documents in
Telegram. Use an access-controlled evidence channel if such records are needed.

For future incidents, an independently generated recovery key, recovery code or
guardian arrangement must be registered before compromise. A new factor added
using only the already compromised key cannot repair the ownership ambiguity.
Where no independent evidence exists, signatures alone cannot resolve competing
claims. Keep such mappings out of automated release rather than inventing a
cryptographic ownership guarantee.
This follows the general principle of prearranged recovery methods and matching
identity proofing against a previously established account in
[NIST account recovery guidance](https://pages.nist.gov/800-63-4/sp800-63b/events/#account-recovery).

### Free automated abuse signals

The selected implementation uses the existing private relay and browser APIs.
It requires no claimant fee, CAPTCHA account, KYC, identity documents, selfies,
or additional service subscription. It is a detection layer for review, not a
unique-person check or a migration approval mechanism.

Only explicit submission collects a first-party random browser marker, a coarse
browser profile and approximate HTTP round-trip latency to the relay's own
`/api/migration/ping` endpoint. Viewing the page, signing or downloading a receipt
does not collect these signals. The marker stays in first-party local storage,
with an in-memory fallback if storage is blocked. The profile is bounded to
platform, up to three languages, timezone, screen dimensions/depth and core count;
there is no canvas, audio, font enumeration or cross-site tracking service.

The browser sends this unsigned, optional observation in `X-Migration-Client`,
separately from the signed submission JSON for either version. Three sequential HTTP probes are
limited to one second each and three seconds overall; the median of successful
samples is rounded to a 50 ms bucket. Failed probes leave latency unavailable
without preventing submission. HTTP latency includes browser, connection and
server effects; it is not an ICMP ping or a geographic identity measurement.

After signature verification, the relay derives two secret-keyed correlation
tags: the random browser marker, and the trusted source IP combined with the
coarse profile and bounded user-agent. nginx overwrites `X-Migration-Client-IP`
with its observed peer address, and the loopback-only relay trusts that header
only from loopback. Arbitrary `X-Forwarded-For` values are ignored. Only the tags,
request association, timestamp, coarse latency bucket and approximate IP country
code enter the observation table; raw IP, profile, user-agent and marker are not saved or exported. The
HMAC key is generated once inside the private database and is not exported.
Latency is deliberately excluded from the stable tags because it varies.

Correlation queries cover seven days and count distinct old accounts, so retries
and additional nonces do not inflate the count. Expired observation rows are
removed on intake while signed evidence and outbox delivery records remain.
Private exports and Telegram show short browser and network/browser fingerprint
references, counts, availability, review flags and the client-reported latency
bucket and approximate IP country. The references are truncated, secret-keyed tags so reviewers can compare
submissions. A network count of zero may mean the trusted network context was
unavailable, not that no related request exists. Public acknowledgements and
downloadable signed receipts contain none of these indicators or references. Telegram messages and signed
evidence remain part of the retained review record; the seven-day correlation
window is not a promise to delete those records. Existing private backups must
be protected as well.

Missing, malformed or privacy-restricted observations do not reject a valid
signed request. Signals never automatically approve or deny ownership. The
browser measurements can be observed and forged, markers can be reset, and
shared networks or common device settings can produce similarities. Keeping
matching thresholds and reviewer results private can catch careless bulk
submissions, but does not make the browser collector secret. Review potentially
related requests together and preserve competing claims; the first claimant
does not reserve the account.

These controls constrain migration submissions only. If an exposed old key is
still allowed to spend after restart, its holder can bypass the Migration page.
This feature changes no chain policy or account quarantine behavior. See the
[claim abuse review](reports/migration-claim-abuse-review-2026-10-27.md).

### Approximate IP country

After signature verification and a valid optional browser/network observation,
the relay looks up its trusted source IP in a local copy of
[DB-IP Country Lite](https://db-ip.com/db/download/ip-to-country-lite).
No claimant IP is sent to an external geolocation API. Only the country code is
stored with the existing seven-day observation; the English country name is
derived for private exports and Telegram. Existing records and missing, invalid,
non-public or unmapped addresses show `unknown`. Missing or damaged database
files also leave country unknown without preventing a valid submission.

Telegram shows `IP country (approximate): Japan (JP)`, for example, alongside
the existing fingerprint references and signature results. It explains that a
VPN or proxy can affect the result. Country is not identity, residence or wallet
ownership evidence, and cannot approve or reject a claim. A retry does not change
the first accepted observation. Country is excluded from signatures, public
acknowledgements and downloadable receipts. Telegram retains the review snapshot
under the existing review-record policy after the observation expires.

IP Geolocation by [DB-IP](https://db-ip.com), licensed under
[Creative Commons Attribution 4.0 International](https://creativecommons.org/licenses/by/4.0/).
Notifications with a resolved country include attribution. The relay uses the
provider's country CSV locally and does not modify the source data. The provider
publishes monthly releases; refresh the local file during relay maintenance,
verify its published checksums and retained SHA-256, and restart the relay after
replacing it atomically. Keep the provider release and license alongside the
file. No background download or subscription is required.

## Configure and run the private relay

The retired frontend's `public/migration.json` pointed to
`https://pi.soramitsu.io/api/migration`; the replacement frontend no longer
ships that configuration. The private service continues to use the existing
verified private Telegram destination. Never put a bot token, chat credentials
or registry export in any static asset.

Run the relay on Node 26 with this repository's existing dependencies. No new
package is required. Supply the following through the process manager's secure
environment, never command-line arguments, version control, browser storage or
chat:

| Environment variable           | Value                                                 |
| ------------------------------ | ----------------------------------------------------- |
| `MIGRATION_DB`                 | Absolute path to a persistent private SQLite database |
| `MIGRATION_TELEGRAM_BOT_TOKEN` | Existing bot token from the operator's secret store   |
| `MIGRATION_TELEGRAM_CHAT_ID`   | Numeric ID of the private review group or direct chat |
| `MIGRATION_TELEGRAM_THREAD_ID` | Optional numeric topic ID                             |
| `MIGRATION_PORT`               | Optional loopback port, default `5193`                |
| `MIGRATION_REVIEW_ACCOUNT_THRESHOLD` | Private repeated-account flag threshold, default `3`, range `2`–`100` |
| `MIGRATION_COUNTRY_DB` | Optional absolute path to a local DB-IP Country Lite `.csv` or `.csv.gz`; unavailable data yields unknown country |

Start one relay process per database:

```sh
node scripts/ops/migration-relay.mjs serve
```

The production service is `system/org.polkaswap.migration-relay`, installed at
`/Users/administrator/apps/polkaswap-migration` on `207.254.29.218`. It uses its
own Node 26 binary, a bundled relay under `release/`, private `private/relay.env`
and `private/requests.sqlite`, and loopback port `5193`. Ports `5191`/`5192`
belong to the separate IPFS service. See the
[deployment report](reports/deployment-2026-10-27.md) for release identity and
verification. Do not replace the host's other Node installation or services.

The process binds only `127.0.0.1`. Use the approved MOF host and its existing
nginx HTTPS server; do not alter the indexer, RPC service, or databases. The
example `scripts/ops/migration-nginx.conf.example` shows an exact location and
HTTP-context rate-limit zones. Suppress access/error logging for both intake and
latency probe routes. Keep the trusted IP header overwrite on the intake proxy.
Only `Origin: https://polkaswap.io` is accepted. Preview builds can sign and
download receipts; they cannot submit to the production relay. For automated
verification use in-memory/mocked transport, not production test messages.

Restrict the service account and parent directory, retain the SQLite database
and WAL together using an online SQLite backup or a clean service stop, and
keep backups private. The executable sets umask `077`; the database is `0600`.
There is no public registry read/export endpoint. Monitor pending delivery via
the local export; no token-bearing Telegram error bodies or request metadata
are logged by the relay.

## Operator exports

With `MIGRATION_DB` securely set, export from the host to a restricted directory:

```sh
umask 077
node scripts/ops/migration-relay.mjs export-json > migration-evidence.json
node scripts/ops/migration-relay.mjs export-csv > migration-review.csv
```

Exports reverify stored signatures. JSON retains the exact message, signatures,
request identity, verification algorithms, receive time, delivery state and
private `reviewSignals`. Only shortened correlation references are exported;
full correlation tags and the secret HMAC key stay in the private database.
CSV is a compact review table containing the same proofs. A v2 export has no
destination signature or verification algorithm and explicitly labels destination
control unverified; legacy v1 retains its destination proof. Keep the JSON with
the review decision so the final mapping can be audited. Exporting does not
approve, mutate or delete requests. A signature verification error stops export
rather than marking damaged evidence as verified.

## Validation

The retained private-service tests use public development key pairs, mocked
Telegram and temporary SQLite databases. They cover three signature schemes, tampering,
wrong signers, v2 destination tampering and version confusion, legacy v1 dual-proof
compatibility, old-account-only submission, stale
requests, relay restrictions, durable receipts, conflicts, retries and exports.
Abuse tests cover spoofed forwarding headers, malformed observations, stable private correlation, distinct
account counts, retry immutability and observation retention.
Country tests cover IPv4/IPv6 boundaries, non-public addresses, corrupt or missing
data, trusted source selection, unknown-country fallback, old database schemas,
retry immutability, expiry and private-only reporting. They use synthetic local
datasets and mocked lookups without network access.
Run:

```sh
node .yarn/releases/yarn-4.10.3.cjs test:unit tests/unit/scripts/ops/migration-protocol.spec.ts tests/unit/scripts/ops/migration-relay.spec.ts tests/unit/scripts/ops/migration-country.spec.ts
node .yarn/releases/yarn-4.10.3.cjs test:translation
node .yarn/releases/yarn-4.10.3.cjs build
```

The retired frontend's locale keys and tests have been removed. Historical
browser and wallet test results remain in the retained release reports. The
canonical signed text remains English for verifying existing evidence.

Official protocol references: [Polkadot message signing](https://polkadot.js.org/docs/extension/cookbook/#sign-a-message)
and [Telegram sendMessage](https://core.telegram.org/bots/api#sendmessage).
