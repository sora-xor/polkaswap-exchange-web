# Ending a bot run on a mode change · 26 December 2026 JST

Changing a bot between paper and live mode now ends its run. Returning to the original mode leaves the bot idle.
Use **Start** to begin a new run. A second window with an old **Continue** button can no longer resume that run.

Previously a paused paper bot kept its deadline when another window changed modes. Switching back before the deadline
let the first window continue an idle bot. For a paper AI bot, that could restart paid requests. The controller
clears the deadline on a mode change and checks the stored status before continuing. A running, paused or
attention-required bot still needs time left. This also protects idle and stopped records saved by older versions.

## Release identity

| Package | Previous CIDv1 | New CIDv1 |
| --- | --- | --- |
| Production | `bafybeiezvolbms4wh7di5urbta5uqkdoalypia36e3veqi4ztto66bvt2y` | `bafybeifwrh6yesnehinloozmzdv3buzyh7dxnjfmeblq7gcpnbf32fjf4u` |
| Testnet | `bafybeibxr22dvdsdjcr7tlnrftpfjglt5s2hlg3pt2bjmxhwmpzpthovka` | `bafybeiczt7ziha5buheowwsvsrp7xrjgokog6rkmiolo5bhvxwjdog3oxe` |

Production CIDv0 is `QmadCx3TicxwrACs8JwyUrvqELjUCkDGKeK8GohZ5UQADa`. Testnet CIDv0 is
`QmUNWTDfnYmTz22Ajhiwjry26JpfhQ4ZupdfACA7YUeBGL`. Only production is served through [Polkaswap](https://polkaswap.io/#/bots).

## Source and build

The [preceding bot order release](bot-order-fix-release-2026-12-26.md) is preserved in commit
`e7fdce06cef1d56fcccb0656006bb773e9b79eb4`, tree `79583202f0008c93cdb4c2a029ce85a57705ab7d`.
Its retained build hashed to the public IPFS root, and its index and environment file matched the public site.
The combined branch lacks 24 commits of the production history. The build therefore used an isolated worktree
based on that exact production tree.

The build commit is `b880f6164d642e885edc6808503ac0299a2752b8`, tree
`e214514129007fa0fd2d4f189d3aec58b7b0667b` on `codex/bot-resume-20261226`.
Only `src/features/bot-trading/controller.ts` and `tests/unit/features/bot-trading/paper-ai-stop.spec.ts` changed.
The prior order fixes, Store and its payment package, SORA v2 bridge and staking, network configuration,
entitlement checks and all other routes were retained. No trading strategy, token math or translation changed.

Node 26.15.1 and Yarn 4.18.1 ran `IPFS_PUBLIC_GATEWAY_URL=https://pi.soramitsu.io yarn ipfs:publish`
with `VITE_APP_VERSION=1.46.0-e7fdce06cef1-e21451412900`. Both packages passed static feature parity before pinning.
The production and testnet builds each contain 927 files and differ only in `env.json`.
Of the production files, 371 match the preceding release byte for byte and 555 match after normalizing the version
and generated filenames. Only the bot runtime changed, from `runs-D0-JKSz3.js` (499,997 bytes) to
`runs-Dp7cOg0r.js` (500,072 bytes).

## Tests and limits

- The release passed 1,082 bot tests across 13 files, 327 IPFS tooling tests and 13 translation checks.
  ESLint passed on the two changed files. The three new cases cover a mode round trip, an older idle record
  with a future deadline and a stopped record with a future deadline.
- Two Chromium pages shared real IndexedDB and Web Locks. On the previous production modules, the stale action
  triggered three simulated AI requests in three simulated minutes. With the fix, all 32 assertions passed,
  the bot stayed idle with zero requests, and a new Start still worked. No wallet, funds, real orders or paid
  provider calls were used.
- Separately, the combined branch passed 1,045 focused tests and 712 browser assertions in 95 scenarios.
  These checks used synthetic inputs. They do not cover every simultaneous edit. A paper Start may still
  overwrite an edit made between its last read and its write, and a suspended page can hold an IndexedDB
  transaction open. Neither condition is required to reproduce the issue fixed here.

## Publication and verification

Both roots were pinned locally. The approved OVH Pi origin received the production and testnet CAR files
separately and their SHA-256 hashes matched. Both new pins and the 127 earlier recursive pins passed full
verification. All 24 direct HTTPS checks returned the expected files, MIME types and root headers without
redirects, including the entry assets and lazy-loaded scripts.

Bunny zone `5860217` was set to
`https://pi.soramitsu.io/ipfs/bafybeifwrh6yesnehinloozmzdv3buzyh7dxnjfmeblq7gcpnbf32fjf4u`
with host header `pi.soramitsu.io`. The save and readback preserved the two required edge rules and origin
settings. Bunny accepted the purge at 12:48:40 JST. The public root reported the expected
`x-ipfs-roots` header. Its HTML, entry script and stylesheet all matched. After warming 93 Swap dependencies
sequentially, all 927 public files plus the root matched by length and SHA-256.

The official WebKit checks passed on the candidate and the public site for Swap, Bots, Store, Buy XOR, Get TS,
Wallet, Burn, Points, Bridge, Statistics and SORA v2 staking. All 11 routes mounted at their requested paths
with verified mainnet connections, zero failed requests and zero console errors. A fresh 30-second WebKit check
finished at 12:54:41 JST with HTTP 200, the production root, **Swap - Polkaswap**, the mounted Swap UI
and no request or console errors.

For rollback, verify both preceding pins and their origin bytes, restore the preceding production CIDv1 in
the same zone, confirm the saved settings, purge and repeat the public checks. This restores the old
mode-switch behavior.

Release evidence is retained locally in `artifacts/bot-resume-20261226/`, including the two file manifests,
CAR transfer receipts, pin checks, browser summaries, Bunny receipts and per-file HTTP results.
The two-window tests and their scope are documented in `browser/REPORT.md` there.
