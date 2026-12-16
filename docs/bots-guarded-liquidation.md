# Smart equity for SORA v2 XOR/DAI

[Smart](bots-quant-loop.md#smart) uses the same conservative sale valuation in live and paper sessions. The current revision is [Orbit](reports/bots-xor-dai-super-smart-orbit.md) (`super-smart-orbit`). Older Guarded and [Curve](reports/bots-xor-dai-super-smart-curve.md) paper records keep their original accounting. They cannot authorize live trades.

## Live settlement

[Start auto trading](bots-quant-loop.md#start-auto-trading) opens a wallet review for 10 XOR including a 2 XOR network fee reserve. Smart can spend up to 3 XOR per purchase. It estimates how a proposed order would affect an 8% drawdown allowance from peak equity. A gap in prices or a failed sale can produce a larger loss.

Only a finalized swap changes the live position. The ledger records the purchase principal and actual network fee. A failed transaction can still consume part of the fee reserve. Smart includes fees paid on failed sale attempts in the open position's sale target. An unresolved transaction blocks further trades pending reconciliation.

A pause leaves the original 14-day deadline in place. Expiry ends signing authority and leaves any unsold DAI in the wallet. A positive valuation never guarantees a sale.

## Reading an open position

XOR holdings already reflect the purchase and its network fee. At each valuation the controller
requests an unsigned DAI-to-XOR plan for the entire remaining position. Paper trading can reuse a sale plan already requested during that tick. A buy is saved before requesting the reverse plan. Neither a valuation
nor a declined sale changes holdings, fees paid or trade counts.

Each guarded equity point records `liquidation.heldDaiCodec`, `netXorCodec` and
`creditedXorCodec` in integer base units, along with one of the following statuses.

| Status        | Meaning                                                                                         | Amount included in equity                                     |
| ------------- | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| `flat`        | No DAI remains.                                                                                 | Zero                                                          |
| `quoted`      | A valid whole-lot sale fits the execution limits. The strategy may still wait for its target.   | Minimum XOR output less the sale network fee, floored at zero |
| `blocked`     | The sale exceeds the reviewed limit or available fee allocation, or carries a critical warning. | Zero, even if the indicative net is positive                  |
| `unavailable` | A current, matching sale or fee estimate could not be verified.                                 | Zero                                                          |

For instance, 7.9 XOR plus 4 DAI quoted at a 2.388 XOR minimum with a 0.1 XOR fee gives
10.188 XOR of marked equity. With no valid quote the same holdings contribute 7.9 XOR.
That decline is a conservative risk assessment. The DAI remains in the ledger. Only a filled sale turns it into spendable XOR.

Practice shows the open DAI quantity separately. If the last mark is blocked or unavailable,
the result explains why the unsold DAI contributes zero. The XOR balance before selling
then equals the marked portfolio value.

The controller records `portfolio.guardPeakCodec` before sampling the chart. A new cash peak also
counts. A restored traded ledger missing this field cannot reconstruct it from chart history or
authorize a new purchase. A new order also needs current direct XYK depth, measured from the
existing unsigned XOR-to-DAI market quote at the reviewed order ceiling.

## Comparing simulations

The reserve replay prices the full lot against historical pool reserves. The close-only backtest
and research replay apply their configured sale fee, price impact and slippage to the full lot.
Both paths use the same credit rule and include any unsold DAI in the position record. In both live and paper sessions,
the controller uses the fresh plan's minimum, which already includes trading costs and slippage.
SDK price impact rounds negative values down to two decimal places. A displayed impact of
−15.00% triggers a critical warning even when the raw magnitude is just under 15%.
When high impact is the only critical warning on an otherwise verified Guarded offer,
the bot rejects the offer and can consider a new signal in a later hour. Other critical
warnings still interrupt paper trading for review.

Quotes, historical marks and sampled chart values cannot guarantee future fills or bound losses.
