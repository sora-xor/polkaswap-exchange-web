# Hashi bridge amounts

The SORA v2 and Ethereum amount fields share the lower precision of the two registered assets. Each wallet balance still uses its own network's precision. For example, a token with 18 decimals on SORA v2 and six on Ethereum accepts up to six meaningful fractional digits in the form.

## Entering a fiat amount

The token and fiat editors use the same locale separators. With German selected, typing `12,34` into either field means twelve and thirty-four hundredths. The stored decimal uses a period.

The fiat conversion divides the entered value by the price in the selected currency to obtain a whole number of the smallest transferable units. It drops fractions of a unit before producing the token draft. At $3 per token, $2 buys at most `0.666666` tokens at six-decimal precision. On blur the fiat field reflects the resulting quantity. An amount below one unit produces zero tokens.

## Changing the token or direction

Changing assets keeps an edited amount only if the new token can represent it exactly. Otherwise both fields clear so the user can choose a new amount. `hasBridgeAmountPrecision` checks the original digits before any fixed-point conversion. Additional trailing zeroes are safe. A fresh bridge draft with excess precision in either field cannot be saved. Existing history keeps its explicit amounts.

The outgoing transfer limit belongs to the selected token and network. Reversing the form keeps its limit subscription active, so returning to SORA v2 → Ethereum uses the latest available cap. Selecting a new token replaces the subscription.

## Offline checks

Run `yarn test:unit --project unit tests/unit/stores/bridge/amounts.spec.ts tests/unit/stores/bridge/index.spec.ts tests/unit/components/shared/Input/TokenInput.spec.ts tests/unit/components/pages/Bridge/BridgePage.amounts.spec.ts`. The tests use simulated prices, balances and limits.

## Opening the bridge from Wallet

Wallet forwards a single 32-byte SORA v2 asset ID in the `assetId` query parameter. The bridge waits for the selected network registry, starts an outgoing draft with blank amounts and selects the token only when registered. A missing registration leaves the selection empty and displays a notice. Invalid or repeated IDs are ignored. Guided funding flows keep their own selection. Reconnecting does not replay the shortcut over an edited draft.

The navigation tests are in `tests/unit/views/Wallet.spec.ts` and `tests/unit/views/BridgeContainer.spec.ts`.
