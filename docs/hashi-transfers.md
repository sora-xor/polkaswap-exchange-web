# Hashi transfers from SORA v2 to Ethereum

An outgoing transfer starts with the SORA v2 wallet. The Ethereum claim follows the bridge approvals. A failure before the first signing prompt and a delay after submission need different checks.

## Signing

Use `bridgeStore.beforeTransactionSign(ethBridgeApi)` for the SORA v2 leg. The wallet store controls the built-in wallet prompt. `BridgeTransactionSignDialogMode.Bridge` is reserved for an external Substrate account. Extension signers continue to use their own wallet.

The root wallet and Hashi APIs share a key pair. An interactive confirmation belongs to one request on that pair. Closing the dialog without confirming cancels the request, even if the pair was previously unlocked. The saved-password preference for users who disabled confirmation remains in effect.

The outgoing reducer holds a Web Lock for the network and draft ID while checking the persisted draft, requesting confirmation and submitting. It rechecks the account, recipient, amount, asset, network and saved transaction evidence after the prompt. A signed row continues to tracking. For a report with a transaction ID or request hash, check that existing transfer before considering another submission.

## Interpreting a failed transfer

On the November 18 production build, an outgoing transfer from a built-in wallet requiring confirmation can stop with `Transaction sign visibility store is unavailable.` The wallet dialog never opens. A rejected source draft with no recorded ID can show both **Waiting for confirmation** and **Retry**. A dismissed wallet request can leave the same screen. The screen alone cannot establish either the cause or the chain outcome.

The corrected transaction page shows **Transaction failed** for that rejected source draft. The header retains the destination amount. The **Received** row appears only after completion. Opening a failed draft does not start another transfer. Retry uses the same draft. A pending Ethereum claim can still require an explicit wallet action. If submission is uncertain, check Bridge History and the source wallet's activity for an existing transaction first.

The notice below **Status** explains the recorded failure and the next step. An unsigned draft with a canceled wallet confirmation can offer **Retry**. If the browser lacks Web Locks, open Polkaswap in an up-to-date browser and check **Bridge History** before trying again. **Show history** opens the history page without signing. An unknown error calls for checking both the wallet and Bridge History. Neither a fee estimate nor a missing local hash proves whether a transfer settled.

For a signed transfer with an uncertain outcome, use **Retry status check**. A canceled Ethereum claim only needs attention on the Ethereum side. Keep the original transfer and follow the [recovery instructions](hashi-status-recovery.md). A confirmed rejection or broken bridge request can require support with the public transaction or request hash.

The [failure mapper](../src/utils/bridge/common/failure.ts) recognizes wallet codes, saved messages and chain errors. The page translates only known reasons and actions under `bridgeTransaction.failure`. Keep raw provider text and signing data out of the notice. New error cases should cover both saved history and the live reducer, including any recorded submission evidence.

## Wallet and network changes

Restore the enabled network's catalog ID. Hashi history also accepts the exact decimal strings for Ethereum mainnet and Sepolia saved by older clients. Reading these entries preserves the hashes and leaves storage untouched. A wallet change during a registry fetch refreshes token metadata against the newly fetched registry. The previous network's addresses and precision must never replace the new response.

## Ethereum Bridge History

Connect the SORA v2 account that sent or received the transfer, select Ethereum and open [Bridge History](https://polkaswap.io/#/bridge/history). Search by transaction or request hash. The refresh icon spins while older pages load. Existing transfers remain available during that time. **Restore history** reads from the beginning and preserves local drafts and broadcast evidence. **Retry** after a history read failure repeats a read without requesting a signature.

History waits up to 30 seconds for the selected SORA v2 node to finish connecting. The outgoing query uses the SORA v2 signer. Incoming multisig records can identify the recipient only inside the call, so the client checks each page locally. The two queries run independently, with a 30-second limit per indexer page. A failed page, a repeated cursor or a change of account prevents the scan from advancing its checkpoint. The first successful scan replaces the old completion marker, which could have been written after a partial read.

If Etherscan is unavailable, an incoming transfer can still appear when Pi supplies a successful settlement with the Ethereum hash and sender and the mapped SORA v2 request is complete. Missing Ethereum block times use the saved transfer time or the SORA v2 settlement time. Unknown fees stay unset. History refresh does not authorize a claim or resubmission.

## Mobile wallets and the Ethereum fee

A phone usually connects through WalletConnect, which answers `eth_chainId` with a number (`1`). Browser extensions return hex (`0x1`). Builds before the December 23 fix accepted only hex when estimating the Ethereum fee. The form then showed **Ethereum Network Fee is not available** with **Retry** and kept **Next** disabled, whatever the ETH balance. The same account worked through a desktop extension.

Read a wallet's chain with `parseEvmChainId` or `isEvmChain` from [chainId.ts](../src/utils/connection/evm/chainId.ts). Do not compare the raw answer with `'0x1'`. Keep gas prices, nonces and balances strict.

## Amounts

For the current Ethereum `Thischain` XOR registration, the SORA v2 runtime applies a factor of one. The Ethereum token address may be populated after registry lookup, so use the registered kind. Apply the global coefficient to legacy XOR and TBCD as before. The Ethereum claim still uses the peer-signed amount and validates the recipient and currency.

The bridge compares the requested amount with the spendable balance and transfer limit separately. Max respects both limits and stays hidden when balances are hidden. The review dialog displays all supplied digits of both amounts with locale separators.

## Offline regression checks

Run `yarn test:unit --project unit tests/unit/stores/bridge tests/unit/utils/bridge tests/unit/views/BridgeTransaction.spec.ts tests/unit/lib/soraneo-wallet/util/transactionSign.spec.ts tests/unit/lib/soraneo-wallet/components/SigningConfirmDialog.spec.ts tests/unit/stores/assets/index.spec.ts tests/unit/stores/web3/index.spec.ts tests/unit/lib/substrate/sdk/bridgeProxy/eth tests/unit/components/pages/Bridge tests/unit/components/shared/Dialog/ConfirmBridgeTransaction.spec.ts`. The integration tests exercise the Pinia wallet and bridge stores with a simulated signer. No funded wallet or external provider is required.
