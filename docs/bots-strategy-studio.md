# Strategy Studio: build your own bot

The **Build your own bot** section sits in the Discover workspace (`/#/bots/discover`), under the AI search. It needs no AI key and no wallet. Users pick a market and an idea, tune the rules on past SORA pool data, check whether the rules held up on hours they did not tune on, and paper trade the result. The browser retrieves verified hourly SORA v2 pool observations and computes the results locally. The frontend can run from IPFS.

The main bots page links into it: in **Strategies tested**, clicking a line pins one of the Quant Loop's tested strategies, and **Edit this strategy** opens the studio with that strategy's market and rules (see [Quant Loop](bots-quant-loop.md#interface)).

## How to use it

The section shows four steps:

1. **Pick a market and an idea.** Markets whose pool is too thin for a 2 XOR order (the Quant Loop's 20 XOR median-depth gate) are listed but disabled.
2. **Tune it on the first half.** Each idea has a few settings. They can be changed in four places, and every view follows the same choice:
   - click a column in the 3D chart;
   - drag the pink buy line or the purple sell line on the price chart;
   - click a line in the parallel chart;
   - use the sliders and buttons beside the results.
3. **Check the second half.** The results card shows both halves side by side, each next to what simply holding the token did.
4. **Paper trade it.** _Paper trade_ adds the strategy to _My Bots_ with virtual funds. _Open in Strategy Lab_ loads the same rules as an editable draft there, for other pairs or a different test setup.

A note under the actions says plainly that changing settings until the second half looks good stops it being a fair check.

## Ideas

The Studio starts with [Smart](bots-quant-loop.md#smart) on the verified XOR → DAI pair. Smart combines four existing strategies and shares one balance and fee reserve. Its default order is 2 XOR. The user can proceed directly to paper review or choose a specific strategy. Explicit links and manual choices take precedence. The optional [Super Smart](bots-quant-loop.md#super-smart) adds a fee and price recovery check. The optional [Super Smart · Dynamic](bots-quant-loop.md#super-smart--dynamic) can increase a repeat order using settled gains. All three are hidden on other markets. The Studio remembers its settings when switching away and back unless another strategy was selected. Every idea builds price rules in `strategy-rules.ts`. Five ideas refine the Quant Loop's ready-made families. The [26 round-trip strategies](bots-quant-loop.md#xor--dai--xor) also carry a position policy through replay and paper creation. The Strategy Lab link is hidden for these 26 because its URL can only encode price rules.

**Paper trade** requests current quotes for the selected market and order. For each Smart preset, if the network or swap fee on either leg differs from the Studio estimate, the Studio replays both halves with the directional fees. The figures update and the fee note shows buy / sell rates. **Create paper bot** saves that reviewed result. A changed selection, new study or expired quote cancels the review.


| Idea               | Buys when                                                                          | Sells when                                        | Ready-made family |
| ------------------ | ---------------------------------------------------------------------------------- | ------------------------------------------------- | ----------------- |
| Buy the dip        | price is X% below its N-hour average                                               | price is Y% above that average                    | reversion         |
| Dip in a calm week | the same, and the week's fall is under G%                                          | the same                                          | guarded           |
| Sudden drop        | price fell X% within H hours                                                       | price is back near an average                     | shock             |
| Oversold bounce    | up moves were under L% of all moves (simple RSI)                                   | price is back above an average                    | new               |
| Far below the high | price is X% below its N-hour high                                                  | price is back near an average                     | new               |
| Rare drop          | this hour's change is in the lowest P% of recent hours, and price is below average | price is above average                            | new               |
| Quick rebound      | price is X% below average                                                          | price recovers, **or** it jumps G% within H hours | new               |
| Choppy-market dip  | price is below average, and little of the recent movement went one way             | price is above average                            | new               |
| Bounce-back market | price is below average, and the market recently pulled back to its average         | price is above average                            | new               |
| Follow the trend   | price is X% above its average                                                      | price falls back below it                         | trend             |
| New high           | price makes a new N-hour high                                                      | price makes a new M-hour low                      | breakout          |
| Smart | Recovery accepts the bid or Quiet range and Momentum range agree early in the session | same as Recovery range | paper |
| Super Smart | A Smart bid also clears the applicable cost and recovery checks | same as Recovery range | paper |
| Super Smart · Dynamic | Super Smart with a reviewed maximum of 1.5 times the starting size | actual lot cost, with a 1.5% or 2% net target for qualifying enlarged lots aged 12–24 hours | paper |
| Recovery range | a recent move and a longer price range support the quote | asks for 25% net during the first six hours if earlier gains are small and more than a day remains | paper |
| Recovery swing | same checks with a smaller late discount after strong gains | same as Recovery range | paper |
| Quiet range | a tight two-day range or a wider recovery qualifies with enough time left | same as Rebound range | paper |
| Quiet swing | the first purchase can come later and a repeat bid can accept a smaller discount after strong gains | same as Rebound range | paper |
| Rebound range | a two-day recovery can qualify an early first bid | after a day, a repeat lot can target 3% when settled gains are small | paper |
| Rebound swing | extra first bids remain available until 48 hours are left | same as Rebound range, with a smaller late entry cushion after strong gains | paper |
| Momentum range | a short recovery in a bounded range can qualify the first purchase | first lot targets 10% for 18 hours, then break-even. A loss is possible near expiry | paper |
| Momentum swing | a three-day rise with a second check against the upper quartile | same sale rules as Momentum range, with a smaller cushion on some repeat purchases | paper |
| Reserve range | repeated highs or two-way price moves can lower the required cushion | first lot targets 10%, later lots 12%, with lower targets over time and a possible loss near expiry | paper |
| Reserve swing | a recent peak can qualify a first purchase in a wider range | the same targets and deadline as Reserve range | paper |
| Session pulse | the daily range permits a smaller cushion on the first purchase | 12% after fees, then 5% after 60 hours, with possible losses in the final six hours | paper |
| Session swing | a recent high can qualify even in a wider range | the same targets and deadline as Session pulse | paper |
| Swing premium | the upper quartile covers costs with up to 20% extra during large swings | an hourly sale leaves at least 8% of the order after fees | paper |
| Swing return | the upper quartile covers costs and a cushion of up to 15% | an hourly sale leaves at least 2% of the order after fees | paper |
| Active range | the upper quartile covers costs and the daily range cushion | an hourly quote leaves at least 5% of the order | paper |
| Range switch | the quote passes a check based on the daily range and recent direction | an hourly quote leaves at least 10% of the order | paper |
| Two-way dip | a discount follows two-way movement and the minimum buy output passes | the hourly quote clears the net target | paper |
| Rebound target | a discount and a sufficient minimum buy output coincide | a recovery or jump yields a qualifying quote | paper |
| Daily recovery      | price is below average after a 24-hour rise                                       | recovery or jump with purchase costs covered     | paper             |
| Patient dip         | a deep discount coincides with weak upward moves over 48 hours                    | recovery or jump with purchase costs covered     | paper             |
| Oversold discount  | price is below average and recent downward moves dominate                          | whole lot on a recovery or a 12-hour jump         | paper             |
| Confirmed turn     | price is below average, choppy and starting to rise                                | whole lot on a recovery or a 12-hour jump         | paper             |
| Deep pullback      | a deep discount coincides with weak buying and choppy trading                      | whole lot on a recovery or a 12-hour jump         | paper             |

For [Smart](bots-quant-loop.md#smart), [Super Smart](bots-quant-loop.md#super-smart), [Super Smart · Dynamic](bots-quant-loop.md#super-smart--dynamic), [Recovery range and Recovery swing](bots-quant-loop.md#recovery-range-and-recovery-swing), [Quiet range and Quiet swing](bots-quant-loop.md#quiet-range-and-quiet-swing), [Rebound range and Rebound swing](bots-quant-loop.md#rebound-range-and-rebound-swing), [Momentum range and Momentum swing](bots-quant-loop.md#momentum-range-and-momentum-swing), [Reserve range and Reserve swing](bots-quant-loop.md#reserve-range-and-reserve-swing), [Session pulse and Session swing](bots-quant-loop.md#session-pulse-and-session-swing), [Swing premium and Swing return](bots-quant-loop.md#swing-premium-and-swing-return) and [Active range and Range switch](bots-quant-loop.md#active-range-and-range-switch), tune the lookback from 96 to 192 hours, the quote request ceiling from 0% to 50% above the moving average, and the order size. The defaults are 168 hours, 50% and 2 XOR. The buy line controls when to request a quote. Each offer must also pass the minimum output check. The sale target accounts for both network fees. Active range stops buying once the XOR balance grows by 10% after fees. The other strategies in this group can buy again after a sale while time and the fee budget allow.

Smart, Super Smart, Super Smart · Dynamic, Recovery range, Recovery swing, Quiet range, Quiet swing, Rebound range, Rebound swing, Momentum range, Momentum swing, Reserve range, Reserve swing, Session pulse and Session swing stop buying 12 hours before each period ends. Quiet range also requires more than 24 hours left for the first purchase. In the last six hours they can accept a loss of up to 25% of the order after fees. Unsold inventory can lose more. Each simulation period uses its own end time. The paper bot uses the deadline of its 14-day session. All three Smart presets and the recovery, quiet, rebound, momentum and reserve strategies also check repeat purchases in the last 96 hours using the XOR already earned or lost. In each replay period the first lot and the initial allocation start afresh.

Two-way dip and Rebound target use a fixed quote check. The minimum purchase output at the signal average must cover the order, both network fees and 10% of the order. The sale must leave 5% of the order after both fees. Only the price signals and order size are tunable. If no qualifying offer arrives, the session can end with unsold tokens worth less than the original order. See [the XOR/DAI comparison](reports/bots-xor-dai-round-trips.md) for losing and inactive windows.

The Quant Loop allocates 10 XOR including a 2 XOR fee reserve. For Super Smart · Dynamic the link stores a base of 1, 2 or 3 XOR and the paper review covers the corresponding maximum of 1.5, 3 or 4.5 XOR. For example, `DAI~super-smart-flex~168_50~2` selects a 2 XOR base and reviews 3 XOR. Under the [current Dynamic rules](reports/bots-xor-dai-super-smart-curve.md), a qualifying low-impact opening can risk 2.35 XOR before any profit. Later increases use only settled gains. If projected costs or losses are too high, the bot can reduce a 2 XOR order to 1.5 or 1 XOR, or skip it. Small orders spend a larger fraction of their value on fixed network fees. Existing paper bots keep their reviewed rules. A new paper bot requires a current quote for the same market, order and policy. Changing the selection during review invalidates the pending quote.

## How results are measured

The archive is split at the Quant Loop's blind start (50% of the hours): the first half for tuning, the second half as the check.

Each half is tested as **four consecutive periods**, and each period restarts from the 10 XOR capital and its 2 XOR fee reserve. The results are compounded like the Quant Loop's walk-forward folds; the second half's periods are exactly those folds. A single run over a whole half would let the fee reserve decide the outcome, because 2 XOR covers at most 19 trades. With periods, a studio result reads like a ready-made bot's test result.

Two arithmetic tiers keep speed and money separate, as in the Quant Loop:

- **Tier 1 (positions and colours).** The 3D chart, the parallel chart and the drag preview use Float64 screening (`screenQuantReplay`). For the ten quote strategies the screen uses the same integer ledger as the exact replay because a single base unit can change a fill. Floating-point values only place marks. Tests check they stay within half a percentage point of the exact results.
- **Tier 2 (every printed number).** `studioReplay` runs the exact replay: constant-product fills, codec fees and the rule engine's integer comparisons. Tooltips on the 3D chart and the parallel chart ask the worker for an exact replay of the hovered setting (about 5–15 ms), and show "Calculating…" until it arrives.

Round-trip strategies retain every hourly position value when chaining periods so a transient drawdown is included even between chart samples.

Exact signals for the new conditions use rolling exact algorithms in `quant-loop.ts`. The conditions are up-move share, efficiency, fall from the high, return quantile and restoring force, plus `any` groups. Tests compare them bar by bar with `evaluateStrategyRules` on real VAL, PSWAP and DAI history. Median-deviation conditions (`mad`) are not supported by the loop and are not used by any idea.

## Views

- **Results by setting** (`QuantTerrain`, `quant-terrain-renderer.ts`). This is a WebGL1 3D bar chart of the idea's two main settings, with every other setting fixed.
  - Column height is the first-half result: columns rise above a glass floor for a gain and hang below it for a loss. Column colour is the second-half result on one diverging ramp: pink for gains, blue for losses and grey at zero, matching the bots page's tone classes.
  - Tall columns that turn blue are settings that only worked on the hours they were tuned on.
  - Drag to turn the view. Click a column, or use the arrow keys and Enter, to use its settings; a live region reads out the focused column.
  - New grids grow as a ripple out from the chosen column, and height changes morph.
  - Without WebGL the same data draws as a flat heatmap with the first half as dots.
- **Price and trades** (`QuantSignalChart`). This is a canvas with stacked panels on one time axis:
  - price with buy and sell marks;
  - the buy indicator, and the sell indicator when it differs, with draggable lines that snap to the setting's grid;
  - bot value against holding the token, each half restarting at zero.

  The handles are keyboard sliders (arrows, Home and End). _Replay_ animates the trades across both halves.

- **Every variation of this idea** (`QuantParallel`). This is a parallel-coordinates chart of the idea's whole setting grid, thinned to at most 4,000 combinations, from the settings on the left to the trades, biggest drop and both halves on the right.
  - Dragging along an axis keeps only the lines in that range; click an axis or press Escape to clear.
  - Clicking a line uses its settings.
  - Axes can have a floor, a ceiling, a baseline and an inverted direction, so the biggest drop reads better-upward.
- The results card lists both halves, holding the token, the biggest drop, trades, how often it trades and how long it holds, and the rules in words.

Colours come from theme tokens read through hidden probe elements, so light and dark themes need no separate palette.

## Runtime and long sessions

`useQuantStudio` loads the archive only when the section comes into view. It loads into a module worker (`quant-studio.worker.ts`), with an identical in-thread engine if the worker fails. Then it observes current fees from a finalized quote, retrying while the node connects.

- Each view keeps at most one job in flight and always answers the latest choice, so dragging never queues stale work.
- The worker answers large parameter grids in steps, so exact replays run in between.
- The archive text is not kept after loading.
- Tier 1 and exact memos are bounded and bound to their market; landscapes, grids and probes have small LRU memos.
- After a minute without input, the views stop drawing animation frames. They also stop while off-screen, while the tab is hidden, and with reduced motion. Unmounting terminates the worker and releases the WebGL context.

## Paper trading

`quant-studio-deploy.ts` builds the paper template the same way as a ready-made bot:

- the exact rules and order size;
- a price-impact ceiling from the researched fills (largest, rounded up, plus one point, within 2–20%);
- an output cap of the 10 XOR capital at the latest archived close.

The research record reports the second half as a chronological holdout with `optimized: true`, because the settings were tuned by hand. Before saving, the studio observes fresh fees for the pair. For quote strategies, both reviewed price impacts also enter the ceiling calculation. These strategies receive a 14-day paper session in Studio. Other Studio templates keep one day. **Try a strategy** keeps the chosen test duration. A valid offer above the impact ceiling is skipped for that hour only on paper quote targets. The saved bot stays idle in paper mode with its reviewed terms fixed. The page then saves through the existing paper flow; nothing is signed. Studio strategies are not offered for one-click live trading: real money still goes through _My Bots_' own review and consent.

## Deep links

`?studio=<market>~<idea>~<values>~<order size>` (for example `PSWAP~dip~48_15_10~3`) opens a setting. Links are bounded and must hit the grid exactly; anything else is ignored.

## Research notes

Adding the six newer ideas to the Quant Loop's automatic selection made its blind results worse:

- PSWAP fell from +43.5% to +31.0%, and DAI from +11.2% to +2.3%.
- Choosing plateaus (settings whose neighbours also passed) instead of the single best setting also did worse.

The ready-made bots therefore keep their five families, and the newer ideas are offered here, where both halves are visible. See [Quant Loop: extended families](bots-quant-loop.md#extended-families-negative).

## Tests

- `quant-studio.spec.ts`:
  - recipe grids and live-rule validity;
  - state snapping;
  - mapping every ready-made candidate to the same rules;
  - deep links;
  - period boundaries equal to the Quant Loop folds;
  - exact replays equal to chained period replays;
  - Tier 1 versus exact agreement;
  - views and the engine (job routing, memoisation, thin-market and cost checks, stepped grids).
- `quant-studio.worker.spec.ts`: worker messages.
- `quant-studio-deploy.spec.ts`: the paper template, research record and payload.
- `useQuantStudio.spec.ts`: lifecycle, latest-only jobs, probes, deep links, fee retries, worker fallback and cleanup.
- `quant-loop.spec.ts`, _extended rule kinds_: bar-by-bar parity of every new condition and of `any` groups with the rule engine, plus bounded memos.
- `QuantStudio.spec.ts`, `QuantTerrain.spec.ts`, `QuantSignalChart.spec.ts`, `QuantParallel.spec.ts`, `QuantAtlasMap.spec.ts`, `quant-terrain-renderer.spec.ts` and `studio-colors.spec.ts`: the components, the renderer geometry and picking, and the colour helpers.
