# Swap quote and review behavior

The swap form keeps minimum received (or maximum sold for exact-output trades) and named price impact visible above its primary action. Unavailable quotes show a dash. Above a 1024px viewport, Fees and trade details are always shown below the action with no collapse control, including while a quote is unavailable. The desktop heading keeps the original small, centered uppercase label, and the content retains the disclosure's neumorphic surface without an outlined border. At 1024px or less, the same content uses the inline disclosure. Resizing updates this presentation without changing the trade or saving a layout preference.

The form uses equal vertical padding on both sides of each summary and trade detail row. The two exchange rates appear together once both token symbols are available. Clearing either token hides both rates and leaves the fee rows in place.

Swap keeps an 8px gap between each label and its info icon. In right-to-left languages, labels align to the right and icons sit to their left.

In both the form and the confirmation dialog, the Route row centers a 12px chevron between token symbols so a single line matches the surrounding rows. When a longer route wraps, each chevron stays with the next token.

The separate Route card reserves nine desktop grid rows so the bottom padding is visible before an amount is entered. Saved layouts with shorter cards use the same minimum. The grid measures one list throughout the quote cycle so the card can grow for additional sources and shrink again when the amount is cleared.

**Price impact** measures the effect of trade size across the whole quote. The SDK compares the quoted amount with `amountWithoutImpact`, which uses the same fee settings. **Fiat value change** in Route compares each source's estimated output and input values using the wallet's current prices. It reflects pool fees and can move independently as those prices refresh. The network fee is separate. For example, when fiat prices match the XYK spot rate, a 1 XOR trade with a 0.006 XOR pool fee can show −1.65% impact and −2.24% fiat value change. Route shows a dash if either price is missing or the input has no positive value.

`services/readiness.ts` separates verified route absence from failed RPC evidence. Route and initial quote requests time out after 15 seconds. Retry refreshes read-only quote data and preserves the pair, entered side, amount, and slippage. A lifecycle generation invalidates callbacks and timers after retry, pair changes, disconnect, and unmount.

`services/feeAssessment.ts` computes XOR fee shortages using codec strings and chain precision. Native input can use the existing Max action, which reserves the native fee margin. Native output may cover the fee only when positive output remains. Exact shortages are hidden when balances are hidden. Receive XOR opens in place so the swap draft remains mounted.

`types/review.ts` describes captured trade terms and signing identity. Confirm is controlled by the form: invalidation keeps it open, changed terms require explicit review, and wallet rejection preserves the draft. Submission takes a lock and revalidates the captured terms after wallet preparation, immediately before executing. Only a successful `withNotifications` submission result closes review and clears amounts. Neither quote retry nor review refresh submits a transaction.

Behavioral regression tests live in `tests/unit/components/pages/Swap` and pure evidence/amount tests in `tests/unit/features/swap`. These use mocked wallet and RPC dependencies; they do not sign or access external services.

The Swap header contains the page customization menu. Default desktop layouts use equal form and chart columns. Above a 1024px viewport, the grid selects at least the saved small-desktop layout even when the sidebar reduces its container width; it does not rewrite saved geometry. At viewport widths of 1024px or less, a presentation-only vertical stack places the form first, followed by the chart disclosure and optional widgets. The chart starts closed and mounts a 360px body when opened; hiding the chart through customization remains a separate saved preference. Dragging and resizing are available on larger screens, while widget visibility and Reset remain available on mobile.

In desktop Edit mode, dragging a card’s resize handle previews its size while the other cards stay in place. Releasing the handle snaps the card to the grid, allows room for its content and moves neighboring cards out of the way. Returning the handle to its original grid cell leaves the saved layout unchanged.

The optional Transactions card shows five swaps per page. Each input and output keeps the token logo, amount, symbol and fiat value together. Below 520px of card width, the date, copyable account and explorer menu move below the trade. Resizing the card or opening it in a separate window uses the same layout rules. Long values wrap within their column.

On medium and large desktop grids, the two columns use 14 of 16 and 20 of 24 grid tracks respectively. The chart and Transactions start at 16 and 18 rows so that their combined height with the gap is 868px. Cards grow with their content. Swap widens saved columns only if every visible widget still has its previous default horizontal position and width. It shortens the saved chart and history together only when both retain their previous default heights and vertical positions. On mobile, the stack uses the app shell’s side padding.

The grid rounds the measured bottom edge once so fractional pagination heights cannot add a grid row on each resize. When loading a saved layout, Swap treats a Transactions height above 40 grid rows as a result of the old resize loop and restores the default height for that breakpoint.

Saved layouts keep the `swapGrid:v3` storage key and its existing IPFS CID scope. A one-time migration detects and removes the legacy Customize widget, updates untouched desktop geometry, preserves custom desktop geometry and hidden widgets, and stacks existing narrow-layout widgets. Only explicit widget changes or drag/resize gestures persist; opening the chart or resizing the viewport does not save presentation geometry. Reset restores default visibility and layout and closes the disclosure. Leaving Swap clears transient state after grid watchers are disposed, so returning can hydrate the saved layout safely.

## Trading chart

**Avg close** is the arithmetic mean of the visible closing prices. Zooming or changing the interval recalculates it using only observed candles. Select a price in the legend to toggle its horizontal guide. Prices outside the plotted range remain in the legend.

On Swap and Order Book pair charts, **My swaps** shows the connected wallet’s successful direct swaps among the latest 100 indexed swap records for that pair. For XOR/DAI a buy receives XOR, and prices are in DAI per XOR. Reversing the pair switches the trade direction and units. **Entry** is the earliest buy in that sample. **Avg buy** and **Avg sell** each divide the total quote amount by the total base amount for that side. These are historical swap statistics. They exclude separate network fees, transfers and limit orders, and do not establish the cost basis of current holdings.

Upward and downward triangles mark buys and sells on the corresponding line point or candle. Hover or tap the interval for the amount and price. Multiple trades on one side in an interval share a marker with their count, total amount and weighted price. **My swaps** toggles the entire personal overlay. Hiding wallet balances also disables history reads.

If the indexer is refreshing its current prices, Order Book can still show historical candles. The live subscription stays unavailable for that load. A book with no current bid or ask can report a zero close. The chart excludes these incomplete candles from the average and shows a dash for a missing latest quote. Intervals with no recorded prices show “No data”.

`useTradeChartHistory` requests only the pair and owner from the selected indexer on mount and 30 seconds after each read completes. It discards late results after account, pair, network or endpoint changes. Failed and empty reads leave the market chart available without personal guides. No wallet history pagination or signing state is changed.
