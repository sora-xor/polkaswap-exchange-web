# WalletConnect window release · 30 December 2026

On [Burn](https://polkaswap.io/#/burn), choosing WalletConnect showed only a spinner. The QR
window did open, but behind the account dialog. The Ethereum wallet picker had the same fault.

- WalletConnect windows now open above the dialog that started them. The two layers have names:
  `$app-dialog-layer` in `src/styles/_layout.scss` and `WALLET_CONNECT_Z_INDEX` in
  `src/lib/soraneo-wallet/src/services/walletconnect/config.ts`. Keep the second one higher.
- The dialog pauses its focus trap and ignores Esc while such a window is open. The trap had
  cancelled every click inside the window. `externalOverlay.ts` holds the shared state.
- WalletConnect can be opened again after a cancelled attempt. It used to fail until a reload.
  A declined request and an ended session no longer count as a connection.

## Packages

| Network | Previous CIDv1 | New CIDv1 |
| --- | --- | --- |
| Production | `bafybeiaqa4z2dwggvbhdz3ycmng6dxivrf4stnowmg37qbfwjoaknkpiam` | `bafybeihmq325e3kvgendplexywcus565wjjvymkh7bffxp2yfkwxwnjczy` |
| Testnet | `bafybeiaxf4gp3pfrfy75uwik5t2rcqn2p5hpcugehmuliostbqpcfxjc6i` | `bafybeiboh6x52wsczyq4u5dkxqr5rt5gceq6ojfbebem2ovzkbmn7kikda` |

| Network | CIDv0 | CAR bytes | CAR SHA-256 |
| --- | --- | ---: | --- |
| Production | `QmeFxHXTLyKGUJapyDjK1g5FZjZAUupa3gujB25F7wFhQh` | 49,017,409 | `b8106080627444d4d88ebeef9124ff605c4ca93e279a9ab1e84c4a7ab47f9b8f` |
| Testnet | `QmRTBnhVSCzReSQHAwfJzSjFjqzfp5LAm8VthKC88gbW8F` | 49,015,704 | `7e12ba928d280025bd89a2869ed5ba1672a074a11c6c12a01c8c7b4cb87adc8a` |

## Source

The previous release of the same day was built from `a31b872b4c014d5abf69a749a5720028c9c40c59`. The public
HTML matched that build before this work began. This release is its direct child, signed commit
`b04223bc2ddeb3753bdc85f0de2116147eeecd45`, tree `6581cec8503e2e095865f2f540d62f6c6d9c0fa1`. It changes ten
source files and eight test files. The build used a clean detached checkout, an offline immutable
install and `VITE_APP_VERSION=1.46.0-b04223bc2dde-6581cec8503e`. The package has one more file than
before, the `externalOverlay` module. Local evidence is in
`output/playwright/walletconnect-release-20261230/`.

## Validation

- The unit project ran in four parts: 18,863 tests in 1,257 files. Six bot tests in five files exceeded
  their time limits while other work loaded the machine. Those five files passed in full when rerun.
  The 402 IPFS and build tests, 13 translation tests and the app typecheck passed.
- The rest of the `unit-scripts` project and the repository's Playwright suite were not run.
- Both packages passed static feature parity. Pi received two separate CARs with matching sizes and
  checksums. All 169 recursive pins and all 933 HTTPS responses per network were verified.
- Bunny zone 5860217 saved the new production origin and accepted the purge at 18:53 JST. The host,
  SSL and cache settings, both edge rules and the public content security policy were confirmed.
  All 933 public responses matched the build and carried the new root.
- Twelve WebKit routes passed on the candidate and on the public site with a verified mainnet
  connection, no failed requests and no console errors: Swap, Bots, Store, Buy XOR, Get TS, Wallet,
  Burn, Points, Bridge, Statistics, SORA v2 staking and Polkamarkt. A final visit reached
  **Swap - Polkaswap** at 18:58 JST.
- `wallet-window/check.cjs` in the evidence folder opened WalletConnect from Burn in WebKit and
  Chromium, and from the Ethereum picker in Chromium. On the candidate and the public site the window
  was on top, closed with its own button and opened again. On Burn, Esc closed only the QR window.
- No wallet was paired, connected or asked to sign. Scanning the code with a phone was not tested.
  Recovery after a cancelled Google sign-in or an ended session is covered by unit tests only.

On phones the SORA WalletConnect sheet lists no wallets and offers only the QR code. That was already
the case and is unchanged.

## Rollback

Confirm the previous two pins on Pi, restore the previous production CIDv1 in the Bunny origin, read the
settings back, purge the zone and repeat the public checks. Keep the current pins. No account or service
migration is involved.
