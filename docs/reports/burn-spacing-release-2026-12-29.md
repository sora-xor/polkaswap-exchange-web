# SOLSWAP burn address check · 29 December 2026

The recovery field on [Burn](https://polkaswap.io/#/burn) says **24 recovery words (one space between words)**.
The label stays visible during entry. The check compares the words with the saved SORA Nexus recipient
address and makes no determination about balances, rewards or claims. Validation and handling of recovery
words are unchanged. See [the backup instructions](../sora-nexus-burn-generator.md#check-a-saved-burn-address).

## Package identity

| Network | Previous CIDv1 | New CIDv1 |
| --- | --- | --- |
| Production | `bafybeiek5aeyj2t554vqyyblysyt5k7buzjrc7nj2wdtepimqjy5ovglzq` | `bafybeiay4xdfc75hhqfqts26zct3dws6i3l72x52dl2y4t3mcao4k4oeee` |
| Testnet | `bafybeidunkh5iulzhxcipzsdnyruzzlxtq47po5slto6olq27y6yyl5oie` | `bafybeifvjpbuysxgnn52objekbblxuewx74bmxkeaj2laznwtsldgyprna` |

Production CIDv0 is `QmQ1qi2ZT2xDCFwiN7mhq1cmsbfuMYcMb8yuDbrWGaBQrC`.
Testnet CIDv0 is `QmaYMWQs3U3gpwE79dVx7d2h68JK3ycUL5jcChhumjdLEB`.
The production origin is `https://pi.soramitsu.io/ipfs/bafybeiay4xdfc75hhqfqts26zct3dws6i3l72x52dl2y4t3mcao4k4oeee`
with host header `pi.soramitsu.io`.

## Source

The live root, HTML, environment and Bunny settings matched the December 28 Smart v6 release.
The isolated worktree at `/private/tmp/ps-burn-spacing-20261229` reproduced that source tree,
`f7be33811be22adc5c1da9f68459224ba34df073`. This release changed the recovery label in
31 catalogs and the English message source, two tests and the backup instructions. It retains
the shipped Store configuration, Sora Pay, Smart v6 and Classic, the wallet, bridges, statistics
and entitlement checks. Unrelated edits from the shared workspace were excluded.

Local evidence is under `output/playwright/burn-spacing-20261229/`. Apply `release.patch`
(SHA-256 `e8e5b12ce507cd8c9bd43e9423bc9c379c78610a58d850496da90efe6db4d17a`)
to commit `febd5d5fc984a26afed9ad63dd61123a5ea79c43`, or apply `spacing.patch` to the
December 28 Smart v6 tree. Both paths reproduced tree `6be848cbb13efa0b80427f7bf8a69546e9b473b4`.
The build used `VITE_APP_VERSION=1.46.0-febd5d5fc984-6be848cbb13e`.

## Validation

- Node 26.15.1 and Yarn 4.18.1 completed the offline immutable install. TypeScript, lint and formatting
  passed along with 101 focused Burn and recovery tests, 331 IPFS tests and 13 translation tests.
  The release helpers passed 25 operator, seven Bunny, three Smart selector and one label check.
- `IPFS_PUBLIC_GATEWAY_URL=https://pi.soramitsu.io yarn ipfs:publish` ran static feature parity
  for both networks. Each package has 927 files. Only `env.json` differs between the networks.
  After accounting for version strings and Vite hashes, only the locale modules changed relative to
  production. All 31 built catalogs matched their source and differed from the previous release only
  in `burnPage.nexusRecovery.phraseLabel`.
- Production and testnet were exported separately, transferred to Pi on the approved OVH host,
  checked against local CAR sizes and SHA-256 hashes, and imported into the offline repository.
  All 163 recursive pins passed full integrity verification. The production root, entry script and
  lazy Bots script returned the correct content types and exact bytes over HTTPS without redirects.
- The complete direct HTTPS audit matched all 927 files plus the root on each network. The candidate
  WebKit tests used the verified production files under the public origin. All 12 routes passed on
  the first attempt, with a verified mainnet connection and no failed requests or console errors.
- The Bunny API saved the production origin in zone 5860217. Readback confirmed the host, SSL
  and cache settings and the unchanged `RawDwebOriginHeaders` and `SetPolkaswapCSP` rules.
  Bunny accepted the purge at 07:19:37 JST. The first public root check returned the new CID.
  The entry script and CSS matched their expected bytes. The unchanged CSS initially carried the
  previous root header and returned the new root on a second check after the 93 sequential warmups.
- The dedicated WebKit checks on both the candidate and the live site verified the label before
  and during masked entry at 1366 × 900 and 390 × 844. The label fit at both widths. Closing the
  section cleared the dummy input. No private words, wallet connection or submission were used
  for that check. Separate checks verified the Smart v6 default and the switch to Classic and back.
- All 928 public responses matched on the first audit attempt and carried the new production root.
  The public content security policy matched the publisher's policy. The 12 WebKit routes passed
  on the first attempt on the public site. These covered Swap, Bots, Store, Buy XOR, Get TS, Wallet,
  Burn, Points, Bridge, Statistics, SORA v2 staking and Polkamarkt.
- A separate final WebKit visit at 07:23 JST reached **Swap - Polkaswap** on the new production
  CID with the Swap controls mounted and mainnet verified. All candidate, public and final route
  checks used a 30-second settling interval and recorded zero failed requests and zero console errors.
  The local receipts are `candidate-approved.json`, `live-approved.json`, `public-audit.json`,
  `bunny-confirmed.json` and `final-20261228T222237362999Z/swap.json`.

## Rollback

Check the previous two pins and verify the previous production files on Pi. Restore the previous
production CIDv1 in the same Bunny origin path, verify the saved settings, purge the zone and
repeat public verification. Retain the current production and testnet pins. The wording is the
only user-facing change, so no account or service migration is required.
