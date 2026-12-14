# Hashi Ethereum fee estimates

The wallet supplies `eth_chainId` and `eth_gasPrice` as positive hexadecimal quantities. Each must have a lowercase `0x` prefix, no leading zero and at most 64 digits. The estimate uses integer wei throughout. Multiply the reported price by 1,355, divide by 1,000 rounding down, then add 1,500,000,000 wei. Reject an adjusted result above the unsigned 256-bit limit.

The five-second cache belongs to one provider and chain. Check the chain on each lookup and again after fetching an uncached price. Wallet replacement, network change and disconnection invalidate both stored and pending prices. An invalid response or a switch during a request leaves the price unavailable.

For deposits from Ethereum, use the contract runner’s positive gas estimate when available. If estimation fails, the runner is missing or the result is invalid, use the existing fallback of 26,093 gas for native ETH or 53,000 gas for ERC-20 transfers. Add 45,000 gas when the token allowance is insufficient. The final fee depends on actual execution.

Run `yarn test:unit --project unit tests/unit/utils/ethers-util.cache.spec.ts tests/unit/utils/bridge/ethNetworkFee.spec.ts` to check precision, response validation, wallet changes and method-specific fallbacks with mocked providers.

## Reviewing a new transfer

The form requests an estimate 250 ms after the last edit. It also refreshes on the normal block updates. Requests for the same draft share a single pending lookup. The selected chain, provider, account pair, direction, token registration and amount identify the draft. The wallet must report the selected EVM chain. Editing a draft invalidates its previous estimate immediately.

A missing, malformed, zero or timed-out result keeps **Next** disabled and hides the fee breakdown. The user can retry the estimate after a failed read or a 15-second timeout. Retry only requests a price. It does not ask the wallet to sign. A changed price or draft closes an open review so the user can check the new values. A refresh that returns the same price keeps it open.

**Buy XOR** also requests an estimate after preparing its transfer, since the bridge form is not mounted there. Substrate transfers have separate fee rules. Existing history with recorded amounts remains accessible without a current form estimate.

The form and store checks live in `tests/unit/components/pages/Bridge/BridgePage.amounts.spec.ts`, `tests/unit/stores/bridge/index.spec.ts` and `tests/unit/features/misc/useBuyXorCardRun.spec.ts`.
