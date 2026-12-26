# Live Migration intake test — 29 October 2026

The user authorized one production end-to-end test. The live Migration page
submitted a real, cryptographically signed v2 request through the public relay.
Telegram acknowledged the notification as message **12**, on the first delivery
attempt. The relay received it at **15:14:48 Tokyo time**.

This is a synthetic request, not a recovery claim. Exclude its receipt ID from
claim counts and recovery mappings:

`0x09f52ef4ca5d5e74baa117d22a5479ab1828db950a6f77bc714885d90b7d4e66`

## Browser and intake evidence

The browser loaded production root
`bafybeigxwtbobqufsx7gal2zsmjou2s5jdhfilae24a6jjfxo53eqc25aq` through
`https://polkaswap.io/#/migration`. It connected a newly generated disposable
sr25519 account, entered a separately generated destination, accepted the
review consent, reviewed the exact message, signed with the old account,
downloaded the signed receipt, submitted and downloaded the acknowledgement.

The wallet API was supplied by an injected test adapter with the signing key
held only in memory. This tests the real page and byte-message signature path;
it does not test an installed Fearless or Polkadot.js extension's approval UI.
The destination was never asked to sign. No transaction was signed or sent,
and no wallet key was written to the evidence files.

The production migration configuration, CORS, three observation probes and POST
used the real network. Unrelated indexer/currency UI calls were stubbed, and
chain RPC was restricted to read methods. The result was three HTTP 204 probes,
one valid old-account signature and one HTTP 202 intake acknowledgement.
There were no browser, console, failed-request or HTTP error responses.

The signed receipt was independently verified in the harness and matched the
submitted body and the returned request ID. The page initially showed delivery
as queued; the relay's background worker then received Telegram's positive
acknowledgement and stored `telegram_status=sent`, `telegram_message_id=12`,
`attempts=1`. At the subsequent check there were no pending Telegram deliveries.
The stored observation had country **JP** and approximate latency **250 ms**.

Evidence, UI snapshots, screenshots and both downloaded receipts are retained
under `output/playwright/migration-e2e-20261029/`. The browser execution guard
prevents rerunning the one-shot harness accidentally.

## Test classification

The registry retains the signed test evidence for auditability. Before this
test it contained zero requests; immediately afterwards it contained one
synthetic request and zero real requests. Do not interpret the raw row count
as the real-claim count. The observation follows the existing seven-day
retention window; signed evidence and Telegram records are retained separately.

Telegram reply **13** explicitly marks notification **12** as **TEST ONLY** and
excludes it from recovery and real-user totals. Telegram returned the original
message in its reply response; its text was checked for the exact receipt ID,
valid sr25519 signature, unsigned destination, both fingerprint references,
Japan (JP) and the 250 ms bucket. This confirms the actual Telegram content,
in addition to the relay's delivery acknowledgement.

An owner-private exclusion record is retained at
`/Users/administrator/apps/polkaswap-migration/private/synthetic-tests/0x09f52ef4ca5d5e74baa117d22a5479ab1828db950a6f77bc714885d90b7d4e66.json`.
The relay does not automatically filter exports using this sidecar; operators
must apply these known-test exclusions when counting claims or preparing a
review mapping. The test row was not deleted and its evidence was not altered.
The local `delivery-verified.json` includes counts with and without this test;
`telegram-test-annotation.json` records the confirmed reply and original-text
verification.

The verification helper opens SQLite read-only and checks stored evidence
against the exact browser receipt. Annotation requires its explicit mode and
reserves a durable marker before sending to prevent automatic duplicate replies.
Five offline tests for these guards passed. The production relay bundle,
configuration, launcher and nginx hashes are unchanged. No restart, frontend
publication, application patch or schema change was needed.
