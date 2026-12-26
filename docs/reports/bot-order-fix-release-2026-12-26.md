# Bot order fix on Polkaswap · 26 December 2026 JST

The [Bots page](https://polkaswap.io/#/bots) no longer lets one browser window undo what another window decided
about the same bot. Before this release a bot that was stopped, or whose goal was reset, in one window could be
continued by a second window that was already waiting, and could trade again. The same code could also lose a new
price high of a drawdown goal, so that the loss limit acted too late, and could carry a bot on past a goal that had
ended. A paper AI bot stopped in another window could come back and send paid requests to the AI provider.

The release changes three source files of the bots and nothing else in the application.

## What changed

| Patch | What it does                                                                                          |
| ----- | ----------------------------------------------------------------------------------------------------- |
| Core  | Closes the stop race and the five problems listed below, with the cases two independent reviews found |
| O1    | A Start by hand is refused once when the page showed other settings than the stored ones              |
| O2    | An AI connection stays tied to the provider, model and address it was made with                       |
| O3    | An order that is confirmed while a bot starts keeps its time, so the next order does not come early   |

The five problems, all present on the site until this release:

1. Continuing a live bot with a drawdown goal at a new high forgot that high.
2. One window waited to continue a live bot while another stopped it and reset its goal: the bot could start again
   and trade.
3. Browser storage failed twice just as the price reached a new high: that high was lost.
4. A goal ended but this could not be stored during an automatic continue: the bot could later carry on.
5. A paper AI bot stopped in another window could come back and send paid requests.

One thing looks different to a user. If another window changed a bot's settings and this window still shows the old
ones, the first press on **Start** answers "The trading session is inactive, expired, or no longer matches this
wallet." and the bot stays stopped. A second press, or a reload, starts it with the stored settings. The wording
speaks of a wallet also for paper bots; that text was left as it is. An order that was never sent is now listed as
**Skipped** in the bot's log instead of **Status**.

## Release identity

| Network    | Previous CID and CIDv1                                                                                           | Published CID and CIDv1                                                                                          |
| ---------- | ---------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Production | `QmZ99xsi73dc1dQxBT4ydktMJy5kbfoQoe47iPP3iiD34e` / `bafybeifap2vdaawnckvvn2exywh3anytnrdu3zdvaw7q66vnlirafo4wvm` | `QmYgWqct6zeJoRbfS2v5FaKXGPPuagaEnjKi2X1fFUTAxV` / `bafybeiezvolbms4wh7di5urbta5uqkdoalypia36e3veqi4ztto66bvt2y` |
| Testnet    | `QmZpWoDcek67oWaKU5RHm1x5B86jgJmzQV13u9ANkTaWNT` / `bafybeifksppxil2qeup2pa5adalvkmxv5yo25juv2inrpgmm2rwxri7qla` | `QmS5XLjcuEPBuYCN12PwwrNNy6PM4kHC2x9cqM32cew6to` / `bafybeibxr22dvdsdjcr7tlnrftpfjglt5s2hlg3pt2bjmxhwmpzpthovka` |

Each package contains 927 files. Only `env.json` differs between them.

## Source

The release was built from the source of the [mobile bridge fee release](bridge-mobile-fee-release-2026-12-23.md),
not from the combined branch, which lacks 24 commits of the live history. Before the build the public `index.html`
and `env.json` matched that release's saved build, and the saved build hashed to the live CID.

The index kept by that release's source folder gives tree `9b2b0fbc4038946de465ef82cd4587736c5de1fe` with 13,687
files, the tree its record names. Applying its retained overlay patch to commit
`572989e2239e482f878e28ac1314267d2273f538` in a separate index gives the same tree. The four patches on top give tree
`79583202f0008c93cdb4c2a029ce85a57705ab7d` with 13,695 files. Thirteen paths differ: `controller.ts`, `live.ts` and
`storage.ts` in `src/features/bot-trading`, two changed test files and eight new ones. Everything else, including
the network configuration, Store, bridge, staking and the entitlement guards, is the same Git object as in the
previous release.

The build ran with Node 26.15.1 and Yarn 4.18.1, version `1.46.0-572989e2239e-79583202f000`. The build folder was a
sparse checkout that leaves out research reports the build does not read; every file present in it equals the
release tree. Commit `e7fdce06cef1d56fcccb0656006bb773e9b79eb4` now preserves the exact release tree.
The four patches, the overlay and both CAR files are retained with the evidence. A second copy of the
patches and both reviews is in `artifacts/live-fix-20261225` outside Git.

Compared with the live build after generated names and the version text are set aside, one compiled file differs:
the bots chunk `runs-*.js`, 498,505 bytes before and 499,997 now. Of the other files, 371 are byte for byte the
same and 555 differ only in chunk names or the version.

## Verification before the switch

- On the frozen source: 1,079 bot tests in 13 spec files, 327 release tooling tests and 13 translation checks
  passed, and ESLint reported nothing on the changed files. Earlier on the same three source files: 134 new tests
  that fail without the patches they belong to (36 pass on the live code, 134 with all four), 1,085 tests in 17
  existing bot spec files, and two independent reviews with planted errors and random two-window runs. Of 400 random
  runs per kind of bot, 40 (live), 35 (paper) and 24 (paper AI) broke a safety rule on the live code and none with
  the fix.
- The standard publisher used `IPFS_PUBLIC_GATEWAY_URL=https://pi.soramitsu.io`, and its static feature check
  passed (833 modules, 8,378 imports). Separate production and testnet CARs matched their transfer hashes on the
  approved OVH origin. Both new recursive pins and all 125 earlier pins passed full verification. All 94 checked
  origin responses matched the build with no redirect.
- The official WebKit check passed on the candidate for Swap, Bots, Store, Buy XOR, Get TS, Wallet, Burn, Points,
  Bridge and Statistics, each at the first attempt with zero failed requests and zero console errors. SORA v2
  staking passed its ordinary and guest checks.

## Two windows in a real browser

Paper bots were used in two windows of one headless Chromium, on the live build and on the candidate. Every request
was answered from the build or refused, so no price or chain data was read, and no wallet was connected. A paper
bot with scheduled buying was started in one window and stopped from the other; it stayed stopped for 40 seconds,
more than six of its intervals. Starting again, pausing in one window and resuming in the other, 55 quick rounds of
stop and start, edits from the other window and reloads of both windows gave the same results in both builds, with
no error in the page. The single difference is the refused first Start described above.

This check covers ordinary use. It does not reproduce the races themselves, which only the unit tests and the
random runs cover, and it did not use live bots, AI bots, Smart, real block events, Safari or Firefox.

## Public site

Bunny's previous origin was confirmed again before the change. At 00:10 JST it was set to
`https://pi.soramitsu.io/ipfs/bafybeiezvolbms4wh7di5urbta5uqkdoalypia36e3veqi4ztto66bvt2y` with host header
`pi.soramitsu.io`; the other settings and both edge rules are unchanged. Bunny accepted the purge after the save.
The first public read still returned the previous release and the second, four seconds later, the new one.

All 927 public files and both root reads matched the build in 929 responses, with no retry and no redirect. The ten
routes and staking passed their live WebKit checks at the first attempt with zero failed requests and zero console
errors. A final 30-second WebKit check confirmed **Swap - Polkaswap**, HTTP 200, the production CID and a mainnet
RPC connection.

Verification finished at 00:21 JST on 26 December 2026. Local evidence is in
`output/playwright/bot-order-fix-release-20261225`. Its `completed.json` has SHA-256
`6ded163a614927603d64a689bc835c8dd4717c18c9a445453522fa446140dda7`.

## Not tested, and left as it is

- No real wallet was connected and no live bot was run with this build. The private-chain runs of 25 December used
  the combined branch's code, not this build.
- The Autopilot's review dialog shows its own copy of the settings, and another window can change the bot
  meanwhile. The cure touches page files and is only on the combined branch.
- The settings form of a window can show older values than the bot list until the page is reloaded.
- After an AI connection is refused because its provider changed, the page still says "Connected".
- A stopped bot with a loss limit keeps a price spike that a start saw even if that start never ran. The next start
  can then say that the goal has ended; **New run** starts a new goal.
- Goal progress that the browser could not store is lost when the page is reloaded.

To roll back, verify the previous pins and bytes, restore the previous production CIDv1 on the same origin host,
read back the settings, purge, warm in order and repeat the public checks. Rolling back brings the faults above
back.
