# Polkaswap six-feature release · 26 December 2026

## Reproducible source and rollback

The starting point is the deployed bot mode release merged into `develop` at `b19af566e5f965b8aa126a101063f6fbb41e6e0d`. The candidate is signed commit `e44a5265ba04e1574555866e4af3769313c252f9`, tree `4b5bf76a329d771206cd4fc057499601b89a73b0`, version `1.46.0-b19af566e5f9-4b5bf76a329d`. The follow-up changes tests and release records only.

| Build | Production | Testnet |
| --- | --- | --- |
| Previous | `bafybeifwrh6yesnehinloozmzdv3buzyh7dxnjfmeblq7gcpnbf32fjf4u` | `bafybeiczt7ziha5buheowwsvsrp7xrjgokog6rkmiolo5bhvxwjdog3oxe` |
| Candidate | `bafybeidh7pbe7amzlddlzgo53cet43j4awd3yb7l3yp6n4hurazde2r6qi` | `bafybeigppv5wjryuwsc5wlthtm63rxht3hg2fizb2lvzsrqpzvtik5lcai` |

The candidate overlays 84 application, dependency and locale paths on the complete deployed tree. It retains the Store and payment package, bridge, wallet, recovery and entitlement guards, public configuration, publication scripts and all existing translation keys. The production and testnet builds differ only in `env.json`. A comparison of the 927 previous files and 927 candidate files accounted for every previous file. Vite moved the unchanged `DropdownChip` into a shared chunk still referenced by Bots, Buy XOR and Get TS. The new Polkamarkt toolbar uses its own controls and the redesign adds a lazy renderer. Local module references resolve. All 60 files outside the asset directory other than the generated HTML entry stayed byte-identical.

## What changes

1. Pending ordinary bot orders retain their reservation while the app looks for a finalized receipt. The app needs complete finalized coverage before it can release an expired order. A declined Smart quote can be skipped before broadcast.
2. Bot and Autopilot starts recheck the reviewed terms. A late save must preserve a newer pause, stop, mode change or reset in another window. Loss checks retain the saved peak across a cancelled wallet prompt.
3. Polkadot RPC and runtime registry reads retry after failures. The existing subscription cache still retains unchanged balances.
4. Smart offers XOR against DAI, KUSD, VAL and ETH. Earlier approvals keep their terms. New sessions can finish with a position still open. See [bot trading](../bot-trading.md).
5. Discovery controls members as a campaign. The Quant panels explain rejected strategies and the assumptions of an earlier simulation.
6. Polkamarkt features the busiest market and adds filtering, a synchronized ticket and an outcome chart. The board distinguishes probability from the price per share. See [Polkamarkt](../polkamarkt-ui.md).

## Local and candidate results

- Node 26.15.1, Yarn 4.18.1, the standard IPFS publisher and the existing combined feature checks.
- 5,205 passing tests across 80 selected Vitest files, including the seven production bot suites, Polkamarkt, RPC, translations and publication checks. ESLint passed on 111 scoped files. The release helpers passed 25 operator checks and seven Bunny tests.
- Two Chromium windows passed 712 assertions across 95 scenarios with a simulated wallet. Guest Polkamarkt checks passed on desktop and phone layouts in Chromium (29) and WebKit (29) with three synthetic markets.
- Eleven routes passed the official 30-second WebKit check with zero failed requests or console errors. These were Swap, Bots, Store, Buy XOR, Get TS, Wallet, Burn, Points, Bridge, Stats and SORA v2 staking. The Smart selector showed the four pairs.
- Polkamarkt mounted its new board. The general checker did not pass this additional route in 4 attempts. It requires the newest socket to remain active. The existing market reader opens and closes temporary read-only connections, which also reproduced on the previous production build. The second attempt also had two failed requests and one console error.
- A separate 30-second WebKit check matched the fresh footer to the sole persistent connection, verified the mainnet genesis response on all three connections and received storage notifications for five distinct blocks on the persistent one. Both temporary reads closed. No console errors or failed requests occurred in that check. No change was made to the repository checker or market connection behavior.
- The approved origin verified all 131 recursive pins, including both rollback roots. Separate production and testnet CAR imports preserved every prior pin. 26 origin responses matched the expected bytes and MIME types without redirects.

### Limits

The tests used simulated signing and synthetic Smart inputs. No live trade was made. Historical strategy returns were not revalidated. The full repository suite was outside this run. Scoped TypeScript checking reported 624 diagnostics, matching the previous source by file, code and message on the corresponding scope. The type check remains red.

## Publication procedure

Use the merged tree only after confirming it matches this candidate with the test and documentation follow-up. The production origin is `https://pi.soramitsu.io/ipfs/bafybeidh7pbe7amzlddlzgo53cet43j4awd3yb7l3yp6n4hurazde2r6qi` with host header `pi.soramitsu.io`. Read back the saved Bunny zone, purge it, check the public root and entry assets, warm Swap, compare every public file, then repeat all 12 WebKit checks and a final Swap check.

For rollback, restore the previous production root on the same origin, verify the zone settings and edge rules, purge, warm and verify again. Keep both pairs of pins. Never clear browser storage or release a pending order on the basis of a frontend rollback. Public deployment results belong in the merged pull request and the operator receipts under `artifacts/six-20261226`.
