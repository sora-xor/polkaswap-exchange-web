# Migration deadline notice — 29 October 2026

Status: **deployed and verified**. Bunny was saved and purged; all six live
routes and desktop/mobile countdown checks passed.

The Migration page displays **Friday, 30 October 2026 at 09:00 Tokyo time
(UTC+9)** with a day/hour/minute/second countdown. Its fixed instant is
`2026-10-30T00:00:00.000Z`. At zero the page says the deadline has passed.
The deadline is informational: account entry, review, signing, submission and
receipt download remain available. The relay is unchanged and keeps accepting
requests under its existing validation rules.

The deadline uses absolute browser-clock time, so the timezone setting cannot
move the target instant and suspended tabs catch up on their next tick. Its
one-second timer is cleared on unmount and does not announce every tick to
screen readers. Three special-script catalogs use the numeric label
`2026-10-30 09:00 (+09:00)` to preserve the exact date and timezone.

## Provenance

The isolated candidate is
`/private/tmp/ps-migration-deadline-release-20261029`, based on the complete
verified Chrome-guidance frontend release. Previous production CID:
`bafybeiekp2dowy7vqr47hx66qvt3xfk5dhf6gvvz27szwxjgp2nngbmomm`.
Previous testnet CID:
`bafybeibqhdw6u4nlfptkchtsmvhuqcsmmvof6dcewajsomjyr653ebt5pe`.

Production: `bafybeigxwtbobqufsx7gal2zsmjou2s5jdhfilae24a6jjfxo53eqc25aq`
(`QmcrgELNyZtJVPViiZjZ5UdW8e5P7UenKRC5smpeNVYYmy`).
Paired testnet: `bafybeic6qmakqglplllfa4fmqhl4ylca77wmpjjj5wgke3krrnsfum64om`
(`QmUhatiVJASMdjr47YhswjNbQ6soej8H7ysNT6zH77X7QN`).

The source overlay changes the Migration page, adds a pure countdown helper,
updates page/helper tests, adds four Migration keys across 31 catalogs, updates
the flow documentation and bumps only the release version. The previously
deployed country relay/reader/tests are carried from their verified source
snapshot for provenance; they are not deployed or modified by this release.
The signing protocol, submission flow/client, review signals, public config,
dependencies and all shipped routes are preserved.

Source evidence is retained under `output/migration-deadline/release/`.
The full baseline archive and preceding Chrome overlay plus this release's
overlay reconstruct the complete source manifest. An initial build was stopped
before publishing or pinning to correct the three special-script date labels;
its evidence and logs are retained separately. No public origin change occurred
during that discarded attempt.

The full source manifest contains 13,146 files (38 changed, four added, none
removed relative to the verified baseline), with SHA-256
`fffc6db5f03b9103e6c577a039df123d24740d9ab446dffd2eb90fedc8f8fe28`.
The reconstruction archives, in extraction order, are:

| Archive | Bytes | SHA-256 |
| --- | ---: | --- |
| `output/migration-old-only/release/source-snapshot.tar.gz` | 865,098,452 | `6cf5d9f815d81ae885f5cfe7ce294eceec500cf4397c05d4a2235a419ef07bc8` |
| `output/migration-chrome-about/release/source-overlay.tar.gz` | 3,112,728 | `cfc3eb0199d8d8511d92935aebde36e0efef05eeec86c2d099121bda9e0d8b07` |
| `output/migration-deadline/release/source-overlay.tar.gz` | 3,147,840 | `04e7327aef3e545eaa6e07c486596abe2c6f946a75d8bd492c388e74e06c02e3` |

Every reconstructed file hash and the post-build source manifest matched.

## Validation

All 64 Migration unit tests and 13 translation tests passed. Focused tests cover
the exact instant, rounding of partial seconds, before/at/after states, clock
jumps, timer cleanup, and signing/submission after the
deadline. Translation consistency, special-script constraints, lint, formatting
and targeted TypeScript checks passed.

The standard publisher built production and testnet with combined feature
parity intact. Both DAGs were exported and imported separately on the approved
origin, and full recursive pin integrity passed. All 14 required HTTPS origin
bodies matched the local build byte-for-byte, with correct MIME types, status
200 and no redirects. CAR evidence is retained in
`output/migration-deadline/release/origin-replication.json`.

All six candidate WebKit routes mounted their intended UI with zero failed
requests and console errors; the final title was `Swap - Polkaswap`. Separate
desktop and mobile checks tested countdown ticking, a final partial second,
the exact deadline and the following day with the device timezone set to
Los Angeles. No wallet signatures or Migration API requests were made.

## Production delivery

Bunny zone `5860217` (`polkaswap`, `polkaswap.io`) now points to
`https://pi.soramitsu.io/ipfs/bafybeigxwtbobqufsx7gal2zsmjou2s5jdhfilae24a6jjfxo53eqc25aq`,
with Host header `pi.soramitsu.io`. The save success toast was observed and the
complete origin value was verified after reloading the dashboard. The full-zone
cache purge was confirmed through the authorized Bunny UI; its dialog closed.
The subsequent public root returned the new CID and the exact built HTML.
Forward-host, TLS verification, redirect, cache-error and required edge-rule
settings were checked and preserved. Detailed records are in
`output/migration-deadline/ops/bunny-before.json` and `bunny-change.json`.

All 373 sequentially warmed public files matched the built bytes and SHA-256,
starting with the root and entry JavaScript/CSS and then the observed Swap
assets. The public desktop/mobile countdown checks passed the same six clock
states as the candidate, including exact-deadline and next-day form
availability. Both root responses matched the new CID. No overflow, console
errors, failed requests, signatures, observations or Migration API calls were
recorded. Evidence and screenshots are retained under
`output/playwright/migration-deadline/live/`.

All six official live WebKit route checks passed: Migration, Bots, Store,
Buy XOR, Get TS and Swap. Each retained its requested route, mounted its feature
UI, returned the expected root CID and recorded zero failed requests or console
errors. The final check reached `Swap - Polkaswap`. The final public root body
also matched the built HTML and expected CID. Route records and screenshots are
under `output/migration-deadline/ops/live-routes/`; completion evidence is
`output/migration-deadline/completion.json`. The private relay has not been
changed or restarted.

The before/after relay inspections are identical. The bundle SHA-256 remains
`b34238203e8963f8c96e24c40f6185a8fcd410303e6d7b925db10af8d76ed129`; the environment,
LaunchDaemon and nginx hashes also match. SQLite integrity is `ok`. No test
submissions or Telegram messages were sent during this release.

## Rollback

The preceding production and testnet roots remain pinned. If rollback is needed,
restore the previous production origin above, preserve `pi.soramitsu.io` as the
Host header and the validated Bunny settings, then save, purge and repeat all
six live route checks. Keep the current country-enabled, v1/v2-compatible relay
running; this frontend release has no backend migration or deadline gate.
