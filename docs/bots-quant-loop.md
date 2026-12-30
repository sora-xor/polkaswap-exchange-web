# Smart auto trading and Quant Loop

## Start auto trading

1. Open **Bots** (`/#/bots`) on SORA v2 mainnet. Choose a token to trade against XOR. **Strategy** defaults to **Smart**. You can select **Smart Active** for more entry opportunities or select a standard preset for DAI.
2. Select **Start auto trading** and connect your wallet if prompted. This opens a review. Check the account, starting balance, fees, trade limits and expiry. You can cancel without authorizing trades.
3. Acknowledge the risks and select **Confirm and start trading**. The built-in wallet uses your password to unlock signing for the approved session. An external wallet asks you to sign each swap. Keep the tab open and the wallet connected. You can pause or stop the bot in **My bots**.

| Preset                          | Starting balance                        | Order size           | Session  |
| ------------------------------- | --------------------------------------- | -------------------- | -------- |
| Smart on DAI, KUSD, VAL or ETH   | 10 XOR including 2 XOR for network fees | 1–8 XOR per purchase | 14 days  |
| Smart Active on the same pairs   | 10 XOR including 2 XOR for network fees | 1–8 XOR per purchase | 14 days  |
| Standard rule on DAI            | 10 XOR including 2 XOR for network fees | 2 XOR per purchase   | 24 hours |

[Smart Active](bots-smart-pairs.md#smart-active) checks hourly pullbacks and sizes an order against a projected
rebound that covers fees and the 3% target. More orders cost more in fees and can leave more losing positions at expiry.
Compare the simulated trades, drawdown and return in the review. The selection applies only to the new bot.

For a new standard preset, the review uses the largest price impact from the last 24 hours of simulated fills and the two current quotes. It rounds that percentage up to a whole number and adds one percentage point, with a minimum of 2% and a maximum of 20%. The quotes still count when the simulation placed no orders. Check this limit before confirming. Existing approvals and practice settings stay unchanged.

Ordinary hourly rules wait for the latest completed close. If the indexer still shows the previous hour, the bot checks again after a minute. It processes each new close once. Ordinary sales use at most the available tokens and the approved per-order amount. When the sale pays out in the fee asset, the minimum payout must exceed the fee.

Ordinary rules with a break-even floor also check the minimum the wallet would sign, less the fee ceiling when paid in the same asset. A sale of half the remaining tradeable tokens must recover at least half the gap between the current balance and the starting balance. Fees in another currency come from its own reserve. The executor checks again after the wallet prompt and before sending. A quote below the floor leaves the bot running.

Tokens stay in the wallet. The funding check takes other active allocations into account. [Smart on several pairs](bots-smart-pairs.md) requires current hourly pool history and a finalized two-way fee observation. Its 14-day simulation uses 47 earlier closes to form the first 48-hour average. The review expires five minutes after the fee query. If the connection changes or the review expires, start the review again. A session can end without a trade. The simulation gives no assurance of profit.

**Pausing does not extend the Smart deadline.** Continuing a paused run requires wallet authorization and keeps the original expiry and rules. A new run needs a fresh review. Smart pair bots stop buying with 48 hours left. Pausing, stopping and expiry leave unsold tokens in your wallet and do not cancel a transaction already submitted. Check remaining holdings and pending trades before starting again.

## Ready-made research

The separate **Ready-made bots** section researches rule strategies for six SORA v2 markets in the browser. Its walk-forward selection and configurable session lengths apply to those cards. The XOR / DAI panel above uses the selected preset directly. For the separate AI-built flow see [autopilot.md](autopilot.md).

### Copy guidelines

The page copy is plain and short. Write for someone who has never seen a backtest:

- Say what the user sees or does, not how the research works. Prefer "Test result", "Holding PSWAP", "Biggest drop" and "Trades about once every 20 days" to "walk-forward", "drawdown", "kill rate", "survivors" or "folds".
- Explain the method once, in the disclaimer and the chart caption, without jargon.
- Avoid slogans, live-terminal styling ("LIVE · MAINNET · 01:17 UTC") and vanity counters.

## Why this strategy family

SORA XYK pools are thin. In the bundled archive (March 1 to September 19, 2026), median XOR-side depth is 29 XOR for VAL, 57 for PSWAP and 77 for DAI. ETH, XSTUSD and XST pools hold less than 11 XOR. A single large swap can move such a pool 20–40% away from its recent mean, and the price often stays there until other traders return. Hourly price volatility is 6–9%.

Every swap pays a 0.6% pool fee and a fixed network fee of about 0.10002 XOR. Each order also moves the pool. Small frequent strategies therefore lose to costs. In the reference run, trend, breakout and hour-of-day strategies were rejected on every market. The family that survives is **liquidity-shock reversion**: supply liquidity into a deep dislocation and sell into the recovery, at cost-aware order sizes of 2–3 XOR.

## Research protocol

`quant-loop.ts` is pure and deterministic. It needs no wallet, provider key or network.

1. **Data.** `parseQuantArchive` validates the current study input with hourly, contiguous rows that share one denominator, with u128 reserves. It rebuilds each XOR-paired market with its exact reserves. Closes are the same 36-decimal floors that the history loader produces.
2. **Costs.** The page observes the current network fee and pool fee from a finalized quote (`createResearchFeeLoader`). It retries while the node connects. Slippage of 0.5% is charged as a full cost on every fill, matching the rest of the bots workspace.
3. **Liquidity gate.** Markets with a median XOR depth below 20 XOR are marked _too thin_ and are not simulated.
4. **Candidates.** 672 rule strategies are generated per market. All of them use the live rule language (`strategy-rules.ts`), so any candidate can run unchanged in a bot.
   - Families: dislocation fade, guarded fade (with a 168-hour momentum guard), shock fade, trend and breakout.
   - Each family comes in two order sizes, 2 and 3 XOR.
5. **Fills.** Rules decide on each completed hourly close. The order fills at the next hour's exact constant-product reserves, after the pool fee, slippage and network fee, using the live engine's semantics:
   - while the entry rule holds, the bot buys `amount` XOR every bar;
   - while the exit rule holds, the bot sells lots worth `amount` at the decision close;
   - the exit takes priority, and a 2 XOR fee reserve is protected inside the 10 XOR research capital.
6. **Valuation.** Inventory is valued at its **liquidation value**: what the pool would actually pay for all of it after fees. In a pool of tens of XOR, a spot mark overstates a large position.
7. **Selection.** Each candidate is screened on its training hours. It must make at least 8 trades, a positive return, and a profit in at least 3 of 4 training quarters. Survivors are ranked by `return − 0.5 × drawdown + worst quarter`. Drawdown is penalised rather than capped. A hard 35% cap was tried and removed the configurations that carried the out-of-sample edge, so the drawdown is disclosed instead.
8. **Walk-forward.** The first 50% of hours are the initial training span. The remaining hours are split into 4 expanding folds. Each fold selects only from earlier hours, then trades its own hours blind. Fold results are chained into one equity curve.
9. **Deployment gate.** A market is _live-ready_ when three conditions hold:
   - the selection over all hours passes the gates;
   - the chained walk-forward return is positive;
   - the folds made at least 6 trades.

   Otherwise the loop _sits out_ and keeps the XOR idle.

### Two arithmetic tiers

Ranking thousands of candidates needs speed, so **Tier 1** screens with Float64 arithmetic. Those values only order hypotheses. **Tier 2** (`replayQuantCandidate`) replays every selected candidate with exact bigint arithmetic: constant-product fills, codec fees, and the rule engine's integer comparisons (`quantSignalAt`). Every number shown in the UI or saved with a bot comes from Tier 2.

`tests/unit/features/bot-trading/quant-loop.spec.ts` checks that `quantSignalAt` matches `evaluateStrategyRules` bar by bar on real PSWAP history.

Both tiers support every live condition except `mad`:

- deviation, trend, momentum, breakout, up-move share (`rsi`), efficiency, fall from the high (`drawdown`), return quantile and restoring force;
- `all` and `any` groups.

Exact signals are computed once per rule and market with rolling bigint algorithms, so they never drift. They are kept in a bounded memo that lives as long as the market object. Tier 1 pool depths are converted from the exact reserves once per market, with the same values as before.

Together these took the reference run from about 2.2 s to about 0.4 s, including the strategy map data, with unchanged results.

### Strategy map data

For the strategy map, each simulated market also records every candidate's fixed-parameter Tier 1 results:

- the first half (before the blind start) and the second half;
- the larger biggest drop of the two;
- the share of hours holding the token;
- trades;
- whether it passed every training check and whether it is the final selection.

The candidate distribution, ridges and strategy graph use the selected market's entries in `QuantLoopResult.atlas`. First-pass estimates determine the shapes and colours. The pass counts use the recorded screening flags. The performance chart and individual sale outcomes come from the exact replay.

### Updating the Smart simulation

The static client imports only `src/features/bot-trading/smart-simulation.json`. The scanner refreshes independently. A new development report requires review of the replay dates, book assumptions, fees, delay range, denominators and qualification status. Pin its verified summary digest in [the generator](../scripts/bots/smart-dashboard.ts), then run `node --import tsx scripts/bots/smart-dashboard.ts`. The generator checks the evidence manifest and reconciles the two samples and their base-unit cash totals. Review any changes against the source report and update the projection and display tests. The private calibration snapshot restores the pre-dashboard [scanner](reports/smart-calibrate/quant-loop.ts.txt) so the original development replays retain their source hashes. The [original snapshot helper](reports/smart-calibrate/smart-calibrate-snapshot.ts.txt) remains archived under its existing digest.

## Reference result

This historical regression was run on the bundled archive with the frozen finalized fee observation in `tests/fixtures/bot-trading/mainnetFees20260914.json`. Current studies use a rolling window and newly observed fees. The historical results below are only a regression reference.

| Market           | Status      | Walk-forward (Jun 10 – Sep 19) | Max drawdown | Trades | Token price over the same hours |
| ---------------- | ----------- | ------------------------------ | ------------ | ------ | ------------------------------- |
| PSWAP            | live-ready  | +43.49%                        | 33.72%       | 37     | +60.04%                         |
| DAI              | live-ready  | +11.20%                        | 9.59%        | 8      | −8.26%                          |
| VAL              | sitting out | 0.00%                          | —            | 0      | −8.29%                          |
| XST, ETH, XSTUSD | too thin    | —                              | —            | —      | —                               |

The loop ran 19,372 backtests. At the final selection, 125 candidates passed every gate and 3,907 were rejected. These are hypothetical results on historical pool states with today's costs. They are not a promise of future returns.

## Live signals

For each selected rule, `evaluateQuantSignal` runs the exact rule engine on the latest completed hourly closes. The closes come from `createPlaygroundHistoryLoader`, which merges indexer, archive and repair sources. This is the same evaluation a running bot performs. If recent history is incomplete or out of date, the card shows the source date and withholds the live recommendation.

The gauge shows the current distance from the rule's mean against the buy and sell triggers. It is display-only; the bot uses the exact evidence.

## Going live, paper trading and Swap

- **Go live** first observes a fresh fee quote for that pair. It then builds the bot with `createQuantBot` and attaches a walk-forward research snapshot (`quantResearchSnapshot`). The template goes through `startFromResearch`: wallet connection, `prepareLiveBot` (network, denomination and genesis checks), the funding preview, and the consent dialog.
  - For Quant Loop bots, the dialog opens with a short summary: budget, order size, fee reserve, price-impact ceiling, session length, the test result including the biggest drop, and the two remaining steps.
  - Starting still requires the wallet password (or external-wallet approvals) and the explicit consent checkbox. Nothing is pre-ticked.
  - If the wallet is short of funds, the summary links to **Get XOR**.
- **Paper trade** saves an idle paper bot through the existing research save path, keeping the same rules and provenance.
- **Swap XOR → token** sets the Swap store pair and opens `#/swap/XOR/<token>`, so the user can trade manually.

### Session length and expectations

The strategies trade rarely and hold positions for days. In the reference run:

- PSWAP had 5 trading episodes in 101 blind days, about one every 20 days. Positions stayed open 26–164 hours.
- DAI had 2 episodes, with positions open 9–21 hours.

Each live-ready card shows this cadence ("Trades about once every N days · holds X–Y days · last buy DATE"), and the consent summary repeats it.

Under **Run for**, the card lets the user choose a live session of 1, 3, 7 or 14 days; the default is 7. These ready-made cards use the following extended-session checks.

- `prepareLiveBot(template, research, denomination, { sessionDurationMs })` rejects anything outside one hour to 14 days. Longer sessions require reviewed rules. The ready-made cards use walk-forward validation. The fixed Smart preset and live-only markets follow their own admission checks.
- When an extended session is granted, the bot is marked with `extendedSession: true`.
- `validatePolicy` allows up to 14 days only for marked bots outside discovery campaigns. Discovery campaigns have separate grants. Ordinary unmarked sessions keep the one-day cap.

The tab must stay open for the whole session, as for every browser-run bot.

When a live-ready market's exact rule is in its buy zone, a banner above the bot cards offers **Go live** and **Swap** for that moment.

### Long-running pages

The page is built to stay open for a multi-day session:

- **Calm mode.** The water bubbles and signal pulses can animate on arrival. After 60 seconds without pointer, keyboard, wheel, touch or scroll input, the page sets `--quant-motion: paused`. Every infinite animation reads that variable through `animation-play-state`, and the canvases (including the strategy map) stop scheduling animation frames. Any interaction wakes them.
- **Live signals.** They refresh a few minutes after each completed hour and never overlap. A tab that was throttled in the background catches up when it becomes visible again.
- **Cleanup.** Timers, observers and listeners are released on unmount.
- **Bounded live engine.** The engine keeps per-bot, size-capped state: activity is capped at 200 entries, equity at 1,000 points and observations at 120. One history entry per bot refreshes hourly, and the research history cache holds at most 3 entries. `controller.spec.ts` (_long-running session memory bounds_) checks every cap.
- **Hourly cadence.** Quant bots are checked on every finalized block, but their rules act only on a new completed hourly close.
  - Between closes, the engine skips the block and quotes and revalues the bot at most once a minute. Previously it quoted every six seconds, about 600 quotes an hour.
  - The first block that brings a new close is evaluated immediately.
  - Repeated "no signal" holds share one activity entry, so trades stay visible for days.
  - Equity points are spaced by session length: about every 20 minutes for 14 days, every 10 minutes for 7 days. The 1,000-point chart and its Net P&L therefore cover the whole session.
- **Bounded RPC bookkeeping.** Each evaluation quotes through a short-lived storage subscription. Unpatched `@polkadot/rpc-provider` kept every notification that arrived after such an unsubscribe for the life of the connection, about 0.5 MB per hour with a bot running. The patched provider drops them (see the README's install notes).

Every bot is **capacity-limited** to the researched shape:

- 10 XOR budget, including a 2 XOR fee reserve;
- the researched order size;
- a price-impact ceiling set to the largest researched fill impact, rounded up, plus one point, capped at 20% (`quantImpactCeiling`).

A larger budget would let the bot keep buying into a pool of a few dozen XOR, which the research never tested. The session length is the one chosen on the card (see _Session length and expectations_), and the tab must stay open for all of it.

## Interface

`components/quant/QuantCommandCenter.vue` starts the read-only study as soon as the main Bots page mounts. **Ready-made bots** shows progress and then the verified UTC close. The opening bot in `quant-scanner.ts` uses the board's WebGL or Canvas renderer while the study runs. Its animation is decorative. Only the study worker supplies the completed fraction, market, candidate count and backtest count. Missing values stay unavailable. The first results replace the animation immediately. If the study fails, the heading offers **Retry** and the charts and market recommendations are withdrawn.

On phones the study status holds space for the market selector, keeping the animation in view as the first results arrive. The optional `availability` slot keeps token discovery in the same space. Errors and messages for the expanded AI tools remain at the top of the page. The market selector updates these historical views together. The selected market defaults to the verified DAI pool when eligible. Each tab shows the return from holding the asset over the test window. A short animated trace marks the final verified close. `quant-study-display.ts` checks the hourly archive against the replay before drawing the previews, candles or grid. If the archive is unavailable or mismatched, the chart retains only recorded replay samples.

- **Distribution** (`QuantLattice`) opens on **All candidates** when the study has strategy results. Each ball is one candidate's estimated second-half return, shown in a repeatable mixed order. Choose **Sells** to replay simulated sales in time order, grouped by after-fee return. Both views use nine ranges including a separate bin for break-even. The board keeps your choice as you compare markets and uses the available view if only one sample exists.
  - Loss and profit percentages use only landed balls. The dial fills one dot per landing, grouped clockwise by return range. Its inner arc compares the three outcome counts with the full sample. Inspecting a column isolates its dots and count. On phones, the playback controls, dial and three outcome bars sit below the board. The bars compare the shares among landed results, so the profit bar can reach 100% while the dial still has empty dots.
  - Drag the progress bar or use the arrow keys to pause at a landing. Press **Play** to continue, or **Replay** at the end to start over.
  - After the last landing, the pegs fade and the balls rise into columns. Column height is proportional to the count in each range. **Show distribution** skips the remaining flights. Reduced motion goes directly to the result.
  - Hover or focus a range to see its share of landed results. During playback this also traces one example path. Click or tap to pin the range. On a touch screen, slide across the board to preview adjacent ranges and lift your finger to pin the last one. Vertical swipes scroll the page. Use the link below the board to see matching sales on the return chart or matching candidates on the strategy graph. Only landed results light up, and rewinding updates the selection without changing the study totals.
  - Select the range again, press Escape on the board or use the clear button on the linked chart to remove the highlight. Replaying or switching samples also clears the selection.
- **Simulated return** (`QuantStudySummary`) shows the result, trade count, biggest drop and individual test periods. `QuantEquity` compares the walk-forward portfolio with holding on a shared scale. The chart plays through the recorded window once when it comes into view. The large return stays fixed on the complete test. On phones a ring around the replay control tracks elapsed market time. Pause or replay from the chart header, select a period to jump to its last sample, or point, tap or use the arrow keys to inspect a recorded UTC close. Home and End jump to the first and last samples. Escape returns to the latest close. Gaps indicate missing prices. Smart has its own simulation under **Try a strategy**.
- **Why strategies were rejected** (`QuantSelectionSummary`) shows the counts before each test period, based only on training observations available at that point. Each rule appears once in the first applicable row of failures. The scanner checks for at least eight trades, positive return after costs and profit in at least three of four training segments, in that order. Rejections plus qualified rules equal strategies tested in each column. Selecting a date on the chart highlights its column. **Stayed in XOR** means no rule qualified. A selected rule can also finish its test with zero trades. Older results without these counts leave the breakdown unavailable.
- **Smart simulation** (`QuantSmartSimulation`) appears separately for the verified XOR/DAI market. The [Smart Requote development replay](reports/smart-requote/README.md) uses rotating wallet priority, full participation and mixed execution delays. It compares two ways to model liquidity replenishment on the same dates. Each column of results is a separate scenario group. Trades count filled swaps. Failed swaps incur a fee. Idle sessions have approval but no fills, paid failures or pending orders. Average returns measure the change in spendable XOR after fees per scheduled wallet, including refused starts at zero. Unsold DAI contributes no spendable XOR. Maximum drawdown is the worst individual result. The experiment did not pass the release criteria. It never supplies live signals, recommendations, order sizes or wallet actions.
- **Hourly closes** reads down each column of the grid, from left to right. Green, neutral and pink show an increase, no change and a decrease from the prior close. The first cell is the reference, so the three counts sum to one fewer than the number of closes. On phones the grid spans the panel beneath the three performance metrics. Touching the return chart releases a pinned hour. Point at a cell or tap it to magnify the surrounding hours and read the UTC time and price in XOR. Arrow keys step one hour, Page Up and Page Down step one column, and Home and End reach the endpoints. Escape releases the probe.
  - The chart pauses at the inspected hour. A dashed guide and blank returns mean the study recorded the price but no portfolio value for that hour. The candlesticks in each period show groups of hourly closes, scaled within that period. For periods spent entirely in XOR, the chart can show the intervening hourly price observations at the same verified XOR balance. Active periods use the original portfolio samples.
- **Results by setting** (`QuantRidges`) groups candidates by strategy family and order size. Each ridge shows a smoothed distribution scaled to its own peak. Both halves share the same return axis. Use the period buttons to compare halves and point, tap or use the arrow keys to inspect a row's tested and passed counts. The moving highlight crosses each ridge at the same return. Dots trace the parts of the selected ridge hidden by nearer peaks. The marker starts in its busiest return band. Hover or tap to see the candidate count in a band, or press Shift with the left or right arrow. Escape returns to the busiest band.
- **Strategies tested** (`QuantStrategyGraph`) groups one dot per candidate around its family. Colour shows the sign of the estimated second-half return. Each hub ring shows the split of positive, negative and flat outcomes. The moving pulse connects the families and stops during inspection. Focus a family to narrow the legend counts. The family buttons show how many passed all checks. On phones the families wrap clockwise around a compact plot. Scrolling leaves the full overview active. Tap a family to inspect it. The bar above the plot shows the split of estimated outcomes, while each family row shows the fraction that passed all checks. Select a dot or family to read the rules. The slider, arrow keys and step buttons move between candidates. **Edit this strategy** opens the market and settings in [Strategy Studio](bots-strategy-studio.md).
- **Advanced** opens the seven-axis view. Drag along an axis to filter by idea, order size, trades, time holding, biggest drop or results in either half. Selecting a line pins its rules. **Back** returns to the graph with that candidate selected. Changing markets or refreshing the study clears the selection.

The default slot in `QuantCommandCenter` keeps active sessions and setup mounted below the charts while the study loads, fails or retries. When the user has scrolled into setup, the panel measures its position before and after study updates. It corrects only the movement left by the browser, keeping the controls in view without scrolling visitors away from the opening animation. `SmartLaunch.vue` places the interactive `QuantGlassArt` coins beside the XOR / DAI setup. The animated coins are decorative. Opening **Trading limits** reveals the full Smart schedule. The wallet review still presents the applicable terms before consent.

**Available bots** follows setup. Each offer shows its rules, budget, session choices and actions. Tested offers include their comparison against holding, biggest drop and trading frequency. A current signal can include a `QuantGauge`. Other markets list their reason for exclusion.

The board, ridges and graph use WebGL when available. The board draws glass balls, pins, trails and impact rings together in one sprite pass. If the GPU context is lost, Canvas 2D continues from the same point. The ridges and graph fall back to SVG. The WebGL ridge shader uses each profile’s slope for lighting and the height of the nearer profile for shadows. Scrolling away suspends the board and resizing preserves its progress. Reduced motion and the idle state show the settled results.

`useQuantLoop.ts` runs the search in a module worker (`quant-loop.worker.ts`), with an identical in-thread fallback, and caches the result for the session.

### Water art

`QuantGlassArt` renders three water bubbles and four beads in one full-screen WebGL1 fragment pass. It is presentation only and receives no market data.

- **Optics** (`quant-water-renderer.ts`). Each pixel traces wobbling water surfaces and shades them with exact Fresnel terms, refraction at index 1.334, one internal reflection and Beer–Lambert absorption. A studio key light plus the theme's pink and violet lights are reflected as softboxes.
- **Global illumination.** The backdrop receives soft shadows, sphere ambient occlusion and caustics from all three lights. Caustics come from a table that `quant-water.ts` builds once per page by tracing light through a water ball lens. That takes a few tens of milliseconds and is deferred until after first paint. It covers red, green and blue indices, so caustic edges show dispersion.
- **Coins** (`quant-water-coins.ts`). The PSWAP, XOR and ETH logos are rasterised from the bundled SVGs into one texture atlas. Each logo is printed around its bubble by an azimuthal projection. A turned-away print shows mirrored through the water, and light through the ink tints that bubble's caustic.
- **Motion.** Bubbles drift and oscillate in the two lowest Rayleigh modes, and each coin sways about a near-vertical axis. A pointer swipe across a bubble pushes it and spins its coin, which then settles facing forward. Drawing and pointer tracking use the same centre limits, leaving room for the full wobbling rim at every canvas edge.
- **Compositing.** The canvas is composited relative to the card behind it: open backdrop stays transparent, shadows scale the card, and highlights and caustics brighten it. Bubbles therefore take on the card's real tint and gradients. A host whose backdrop differs from the theme surface can set `--glass-art-backdrop`.
- **Budget.** The canvas uses at most two device pixels per CSS pixel and about 0.6 megapixels, and draws at most 30 frames a second. The frame loop stops while the art is off-screen or the tab is hidden, after 60 s without input, and while the optional `paused` prop is set (pass `calm`). Reduced motion, Save-Data and devices with two or fewer cores or 2 GB or less of memory get one still frame.
- **Fallback.** Without WebGL, high-precision shaders or a surviving context, the art shows static CSS drops with the same logos.

## Extended families (negative)

The six ideas added for the [Strategy Studio](bots-strategy-studio.md) were tested as extra families in the automatic selection, with the same protocol, costs and gates:

- oversold bounce (`rsi`);
- far below the high (`drawdown`);
- rare drop (return quantile with a dislocation);
- choppy-market dip (`efficiency` filter);
- bounce-back market (`restoring` filter);
- quick rebound (an `any` exit on recovery or a sharp jump).

All six together passed many more training checks (355 instead of 103 on PSWAP), but did worse blind:

| Selection                          | PSWAP walk-forward | DAI walk-forward |
| ---------------------------------- | ------------------ | ---------------- |
| Five ready-made families (shipped) | +43.5%             | +11.2%           |
| Plus all six new families          | +31.0%             | +2.3%            |
| Six new families only              | +13.2%             | +2.3%            |
| Five families, plateau selection   | +30.2%             | +11.2%           |

Added one at a time, the choppy-market and bounce-back filters cost the most. Rare drop changed DAI by +0.2 points, which is noise after eight variants. The others did not change the folds.

Plateau selection averages each candidate's score with its grid neighbours, to prefer settings whose neighbours also work.

More candidates gave the training selection more ways to fit noise, so the ready-made bots keep their five families and these numbers stay as published. The new ideas are offered in the studio, where users see both halves for every setting.

## Structure-break research (negative)

We tested whether structural-break detection improves this loop: the ADIA Lab Structural Break Challenge detector (a 1,361-feature LightGBM bag scored causally on hourly returns), Bayesian online changepoint detection (BOCPD), and a windowed z-test. All runs used the same protocol, costs and exact replay. Both thresholds were chosen on training hours only, and random-break placebos were used as controls.

- **Breaks as filters** gave no robust gain:
  - selecting a strategy per structure (shock, drift, range, quiet) cost about 42 points of summed walk-forward return;
  - suppressing entries after breaks, trading only in ranges, and resetting indicator windows at breaks all failed to beat both the baseline and the random-break placebos.
- **Breaks as positive signals** also lost to the baseline in all 12 pre-declared variants: trading only after breaks, sizing up or down near breaks, and faster exits after breaks.
- **Clustering.** Entries do cluster after detected breaks, because one price jump triggers both the alarm and the dislocation rule. However, winning trades are not closer to breaks than losing trades. In the largest sample, losers were closer.
- **Rebound after a detected break.** Dislocations that coincide with a detected regime break rebound less, but on average still positively. Filtering them out therefore removes winners.

The dislocation rule already acts as the relevant break detector for this edge, so no break-conditioned trading is shipped.

## Live-only bots for new deep pools

The archive can only research pools that were deep while it was recorded. XOR-ETH grew from under 1 XOR to about 104 XOR on 2026-10-10 and 2026-10-12, after the archive ended, so the loop rated it `thin` from its archive median. Users can now set up and run a bot on such a pool without a past test (`quant-live.ts`, `useQuantLoop` → `live`, the _Live only_ card in `QuantCommandCenter`).

- **Which pools.** After research finishes, and on every hourly signal refresh, each archive-`thin` market's direct XOR pool is read from the connected node (`readQuantPoolDepth`). A pool whose XOR side holds at least 20 XOR (the loop's liquidity gate) becomes a live-only offer with its last 48 hourly closes from `createPlaygroundHistoryLoader` (exact pool reserves). A still-shallow pool stays under _Other markets_, and its note shows the live depth instead of the archive median.
- **Freshness.** An offer is marked stale when its depth or closes fail to load or its latest close is more than two hours old (the limit a running bot applies). A stale card keeps its information but disables Paper trade and Go live. Both actions first re-read that pool and its closes (`refreshLiveMarket`), so a review is never prepared from an old depth or close.
- **Rule.** Buy when the price is 5, 8 (default) or 12% below its 24-hour average; sell when it is far enough above it. These are ordinary `rules` strategies, so the live engine, limits and paper mode are unchanged.
- **Cost-aware plan** (`quantLivePlan`). A round trip pays price impact on both legs, the pool fee twice and the network fee twice, so:
  - the order size is about √(network fee × pool XOR depth), where impact (≈ order / depth per leg) and the fixed fee (fee / order per leg) cost least: 3 XOR for 0.1 XOR fees and a 104 XOR pool. It is capped at half the budget after the 2 XOR reserve and at 5% of the pool, in 0.5 XOR steps;
  - the sell trigger is set one point above where a round trip from the buy trigger covers its estimated cost, counting buy- and sell-side fees separately: 13.5% on 2026-10-13, giving −5%/+10%, −8%/+7% and −12%/+3%. The card says so in one line;
  - the review quotes fees for the planned order. If fresh fees change the order size, the new order is quoted again, so the saved fee evidence matches the bot.
- **Break-even exit floor.** The exit is measured against a moving average, which can fall below the price the bot paid. Live-only bots therefore carry `strategy.exitFloor: 'break-even'`: the engine holds a sell signal (`bots.events.breakEven`) while selling all holdings at the latest close, after the saved sell-side pool fee, price impact and network fee, would leave the bot below its starting budget (`sellKeepsBreakEven`). If an edit drops the saved costs, holdings are valued at the close alone, so an edited bot can still exit. The floor is opt-in and accepted only on `rules` strategies.
- **Budget.** The pilot budget is fixed at 10 XOR including the 2 XOR fee reserve, which bounds stacked buys during a long slide to two. Larger budgets wait for forward results. The price-impact ceiling is the order's constant-product impact plus two points (`quantLiveImpactCeiling`).
- **Untested, said plainly.** The saved record is `source: 'live'`, `validation: 'none'`, zero trades and zero return; `copyResearchSnapshot` rejects a live record that claims anything else. The card is titled _No past test_, the consent dialog shows "Not tested on past data…" instead of a test result, and a saved bot is titled _Live prices · not tested_ (not "created from a backtest").
- **Sessions.** `prepareLiveBot` allows sessions longer than a day for `rules` bots with walk-forward research or with a live-only record, so live-only bots get the same 1–14 day choice.
- **Live prices for every rule bot.** Running `rules` bots now read hourly closes on the `xor-pool` basis (exact same-block pool reserves), the basis their research uses. The indexed USD price feed applies its own liquidity gate and had no ETH price at all, which would have stopped an ETH bot with a stale-history error. Every bot-eligible asset has a direct XOR pool above 1 XOR, which is exactly the indexer's rule for publishing pool evidence.

On true hourly reserves read from the archive node (2026-10-11 08:00 to 2026-10-13 04:00 UTC), XOR-ETH swung between about 361 and 463 XOR per ETH several times a day. A rough replay suggested that fixed +2–3% exits lose money after costs and that cost-aware exits do better. It resets reserves every hour (ignoring the bot's own fills), counts a final liquidation the engine does not perform and covers only three or four swings, so it is not evidence of profit and the card shows no result.

The indexer's hourly closes for XOR-ETH were stale during that period: its worker did not refresh cached pool reserves after swaps, so closes repeated the reserves of the last liquidity change. Live signals for new pools depend on the indexer fix in `polkaswap-indexer` and on repairing the affected hours.

## Refreshing the data

Ready-made bots and Strategy Studio use the same 1,008 completed hours. The first 21 days train the initial rules and the following 21 days measure performance in four successive tests. This six-week window fits entirely after the October 2026 SORA v2 halt. The historical March–September archive remains available for explicit historical studies and regression tests.

Open Bots to load the latest study. The time beside **Available bots** is the last verified hour in UTC. **Results over time** includes markets that missed a qualification check, even if no strategy qualifies. No trading threshold changes with the refresh.

`quant-history.ts` requests bounded pages of exact XOR pool reserves for VAL, PSWAP, DAI, ETH, XSTUSD and XST from the configured indexer. All seven assets including XOR must agree on the closing and successor blocks, genesis and denomination. The browser keeps one validated window in memory. Each update rechecks the previous boundary before appending new hours. A conflicting boundary discards the retained window.

On a fresh visit, the wallet and Bots share an in-flight download of the versioned token list. Each validates the response independently. The dashboard starts its three public history requests for 1,008 completed hours as soon as the production SORA v2 chain and Pi indexer are configured. Node selection and finalized state reads run alongside that download. The history reader checks the live genesis, denominator, timestamp, client, and closing hour before using the response. A source change invalidates the opening read. The fee reader can prepare finalized state during this work. Quotes wait for verified market selection and available assets. Stale preparation triggers a fresh read.

The automatic connection starts with the first successful latency probe and retains the remaining candidates for fallback. Bots can preload the compressed SORA v2 runtime metadata in `src/lib/substrate/connection/sora-v2-142.bin`. The SDK uses it only for a matching genesis and spec version, after the same official socket confirms the runtime code hash and the browser checks the file length and SHA-256. An unsupported browser, late response, changed runtime or missing asset leaves the SDK on its normal metadata path. To refresh this optional file, confirm identical version 16 metadata and code hash on both default nodes at the same finalized block, decode the SDK's optional opaque wrapper, gzip the raw SCALE bytes, and update the version, hashes, length and tests together.

Each request groups up to four intervals of at most 100 hours per asset. The parser checks each interval separately before joining them in timestamp order. Every interval and all seven assets must pass even if the responses arrive out of order. The usual hourly refresh still needs one request for the overlap and new hour.


`quant-refresh.ts` refreshes the study, fees and signals four minutes after each hour. Returning to a suspended tab catches up immediately. Missing, unverified or stalled reads withdraw the study and trigger another attempt within five minutes. The browser never fills gaps with a previous price. No scheduled server job or IPFS rebuild is needed for new hours.

## Tests

- `tests/unit/features/bot-trading/quant-loop.spec.ts` covers:
  - archive validation;
  - candidate validity against the live rule parser;
  - exact constant-product fills, the fee budget and the protected reserve;
  - determinism and progress reporting;
  - no-lookahead walk-forward selection;
  - bar-by-bar parity with the rule engine on real PSWAP history;
  - bar-by-bar parity of every extended condition and of `any` groups on real VAL, PSWAP and DAI history, plus bounded, market-bound memos;
  - a real-archive regression, including the strategy map data.
- `quant-deploy.spec.ts`: templates, impact ceilings, research snapshot contract, signals.
- `useQuantLoop.spec.ts`: state machine, fee retry, cache, archive fallback, cancellation, live-only offers for archive-thin pools that are deep now, stale marking and the per-market re-read.
- `quant-live.spec.ts`: depth gate, cost-aware order sizing and sell triggers (including asymmetric buy and sell fees), rules, impact ceiling, the bot template with its break-even floor and the untested research record.
- `engine.spec.ts`, _break-even exit floor_: sells above break-even, holds below it with the sell direction kept, the no-cost fallback and rules-only validation.
- `QuantCommandCenter.spec.ts`: chart visibility and order, per-market totals, empty sell histories, progress, signals, action order, emitted payloads, failure and retry.
- `quant-study-display.spec.ts` and `QuantStudySummary.spec.ts` cover archive alignment, exact tiny price moves, idle periods, candle grouping and synchronized selection.
- `QuantLattice.spec.ts` and `QuantRidges.spec.ts` cover outcome bins, replay controls, distributions, return bands and row selection.
- `QuantAtlasMap.spec.ts`, `QuantStrategyGraph.spec.ts` and `QuantParallel.spec.ts` cover family totals, candidate selection, rule navigation, Studio links and the Advanced filters.
- `QuantEquity.spec.ts` covers exact returns, sample selection, repeated closes, missing prices, price spikes, playback, visibility, reduced motion, keyboard controls and touch interaction.
- `BotsPage.spec.ts`, _Quant Loop command center_: page wiring, the consent summary, the funding-short link, paper save and Swap navigation. The _My Bots_ and _Advanced_ header links are covered there too.
- `controller.spec.ts`, _long-running session memory bounds_: activity, equity and chart observations stay capped over a 17.5-hour paper session.

## Comparing a paper session

In **Try a strategy**, choose the **Input token** to spend, the **Output token** to buy and the **Order size** per buy. Reverse the pair with the arrow button or by choosing the token already on the opposite side. The default is XOR → DAI when the verified DAI pool is eligible, with 2 XOR per buy. The initial window is 14 days for XOR → DAI when at least 21 days of verified hourly history are available, leaving a week for the indicators. Otherwise it is seven days. Choosing 1, 3, 7 or 14 days keeps that window across pair changes.

The selectors offer XOR and eligible tokens with matching wallet metadata and complete, sufficiently liquid hourly pool history in the current study. The estimate under the order uses the latest completed reserves, modeled pool fees, price impact and 0.5% slippage. The time is UTC. The count covers the chosen window. The displayed output excludes the separate XOR network fee. It is a historical simulation. The indexer supplies the pool observations, while the browser computes the fills.

- **XOR input** uses the Studio sizes of 1, 2 or 3 XOR. Each rule starts with 10 virtual XOR including a protected 2 XOR network fee reserve. **Edit this strategy** opens the selected rules and order in Studio, whose links represent XOR-funded pairs only.
- **Other inputs** use the latest reserves to find the amount worth one XOR, rounded down to two significant digits within the token's precision. Orders use one, two or three times this unit. Ten units fund the starting input balance, plus 2 XOR for fees. Changing the test window keeps the order fixed. The reserve is valued in the input token each hour. **Hold starting assets** shows how much that original allocation changed in value without trading.
- **Cross-token orders** use both pools through XOR at the same verified hour. The model charges each pool's fee in XOR and applies slippage once to the final output. A reviewed combined route fee replaces both modeled deductions. When buying XOR, the bot can sell only the XOR it acquired in the simulation.

The **Smart** portfolio chart pairs every replay point with the corresponding hourly DAI close and shows the simulated fills. The chart, net change and comparison traces use the full starting XOR balance even if the first close already includes a purchase. A missing or misaligned close suppresses the chart. Technical rules sit under **Trading limits**, with loss and sale-fee warnings next to the paper action.

XOR → DAI starts with **Smart**, the only Smart choice in the picker. It combines four rules, adjusts the amount to market conditions and fees, and shows which rule admitted each purchase. **Compare** runs all 35 current choices side by side. Changing strategies requires a fresh paper review.

XOR → DAI adds 24 single-position strategies to the 11 standard choices. They appear first in a fixed order, independent of recent results. Reversing the pair or choosing another token restores the standard set. The table compares every choice on the same completed hours. Earlier observations warm the indicators. Each rule starts afresh and fills at the next hourly pool state. Net change includes the estimated proceeds from selling remaining inventory after costs. The swap log and fee totals count only simulated fills. Each full round trip shows the change in XOR on the sale line after the original purchase, both network fees and swap costs. An open purchase has no realized result. Sort by trades, network fees, biggest drop or net return. For XOR → DAI, the last column shows net XOR and flags any unsold balance. Its tooltip shows the percentage return. Choose **XOR balance before selling DAI** to compare and sort by the amount of XOR actually held, including the unused fee reserve. Switch back to **Net change after costs** to include the estimated sale of open DAI. The earlier tests always compare total value with holding. Selecting a row shows the individual trades, any remaining inventory and the output token's spot price change. For an open XOR → DAI position, compare the XOR balance before selling with the estimated portfolio value. With XOR as the input, holding the starting balance earns zero XOR and the same-price round trip estimate includes both network fees, both pool fees, slippage and price impact.

**Paper trade** obtains fresh unsigned buy and sell quotes for the chosen pair and order, then recalculates the comparison. Smart requests this review at its maximum size. **Create paper bot** saves the reviewed rule, period and cost evidence as an idle paper bot in My Bots. Expired quotes, a change to either token or the order, or a new study require another review. These previews grant no trading authority.

The command center's `practiceMarket` accessor reuses verified hourly reserves. `quant-practice-route.ts` calculates exact spot prices and swap outputs. `quant-practice.ts` computes comparisons and traces. `QuantPractice.vue` handles selection and review, and `quant-practice-paper.ts` checks both quoted paths and the paper allocation.

## XOR → DAI → XOR

DAI is priced in XOR. For example, buying discounted DAI means spending XOR when one XOR can buy more DAI. The goal is to sell the DAI back for enough XOR to exceed the initial balance after both swaps. **Smart** is the initial selection for the verified XOR → DAI pair. The table gives the defaults. Averages include the completed signal close and span 168 hours unless stated otherwise.

| Strategy          | When it buys DAI                                                                                                                                                                                              |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Smart             | Combines Recovery range, Recovery swing, Quiet range and Momentum range. Adjusts size for costs, drawdown and realized gains up to 1.5 times the base.                                                        |
| Recovery range    | Checks recent prices against a longer recovery and initially asks for a higher sale price.                                                                                                                    |
| Recovery swing    | Allows a smaller late discount after large gains, with the same recovery and sale checks.                                                                                                                     |
| Quiet range       | Looks for a discount in a tight two-day range and requires more than 24 hours for the first buy.                                                                                                              |
| Quiet swing       | Allows a later start and a smaller cushion after strong gains.                                                                                                                                                |
| Rebound range     | Confirms a quiet recovery over two days and checks the wider price range before bidding on moderate daily moves.                                                                                              |
| Rebound swing     | Keeps the extra first bid available until 48 hours remain and can lower the cushion after strong gains.                                                                                                       |
| Momentum range    | A short recovery can open an additional opportunity to buy if the price stays within the limits below.                                                                                                        |
| Momentum swing    | A sustained rise can qualify a bid. Once enough XOR has been earned, it can accept smaller discounts later in the session.                                                                                    |
| Reserve range     | Strong two-way price movement or repeated highs can lower the required cushion. A new purchase late in a session also depends on the settled XOR balance.                                                     |
| Reserve swing     | The first purchase can also use a recent peak in a wider daily range. The same re-entry and sale rules apply.                                                                                                 |
| Session pulse     | A moderate daily range allows a smaller cushion on the first purchase. The required sale output falls over time and can allow a loss near the deadline.                                                       |
| Session swing     | A recent high can also qualify in a wider range. The same deadline rules apply, including possible losses.                                                                                                    |
| Swing premium     | The upper quartile covers the order and both fees with a cushion of up to 20% of the order. The sale must leave at least 8% after fees.                                                                       |
| Swing return      | The same reference covers the order, both fees and up to 15% extra. A lower 2% sale target can release XOR sooner.                                                                                            |
| Active range      | The minimum DAI output covers the order and both fees at the upper quartile of recent prices, with a larger cushion during a wide daily range. New purchases stop once the settled XOR balance has grown 10%. |
| Range switch      | The minimum output passes a check against the average in a narrow range or a recent median or upper quartile in a wide range. It keeps looking for entries after a profitable sale.                           |
| Two-way dip       | DAI is more than 10% below its 48-hour average and below its 24-hour high. Its absolute 24-hour price change is less than half of the distance traveled across all 24 hourly changes.                         |
| Rebound target    | DAI is more than 10% below its 24-hour average. A simultaneous exit signal takes priority.                                                                                                                    |
| Daily recovery    | DAI is more than 10% below average and has gained more than 1% over the last 24 hours.                                                                                                                        |
| Patient dip       | DAI is more than 12.5% below its 192-hour average and upward moves account for under 40% of total movement over 48 hours.                                                                                     |
| Oversold discount | DAI is more than 10% below average and upward moves account for under 20% of total price movement over 24 hours.                                                                                              |
| Confirmed turn    | DAI is more than 7.5% below average, the absolute 24-hour price change is under 20% of total movement, and DAI has risen over 1% in three hours.                                                              |
| Deep pullback     | DAI is more than 15% below average, upward moves account for under 40% of movement over 48 hours, and the absolute 24-hour change is under 40% of total movement.                                             |

All 24 round-trip strategies open one lot at a time and reserve network fees. They sell the lot in full except for Smart’s staged sale of the opening position. A paper bot waits for a continuous history ending at the latest completed hour. If the verified history has a gap in the required window, the scheduler retries after a minute without consuming the signal. Unverified denominations and failed requests still stop execution.

<a id="super-smart--dynamic"></a>

### Smart

**Smart** runs locally without an AI key. [Start auto trading](#start-auto-trading) uses the pair rules above. This section covers **Try a strategy** and **Strategy Studio** for paper trading on the verified XOR → DAI pair. Their 1, 2 and 3 XOR bases have reviewed limits of 1.5, 3 and 4.5 XOR respectively. A paper review never grants wallet access. A new paper Smart session sizes each purchase between half the base and the full base. The reviewed maximum still determines the depth quote and wallet ceiling.

New local reviews use [Smart v22](reports/bots-smart-v22-2026-12-18.md) (`smart-v22`). Saved [Smart v21](reports/bots-smart-v21-2026-12-17.md) sessions retain their 1/1600 grid, cash reserve and original sale targets. Saved [Smart v20](reports/bots-smart-v20-2026-12-17.md) sessions retain their 87.1% cash floor, 1/800 ordinary grid and original entry and exit rules. Saved [Smart v19](reports/bots-smart-v19-2026-12-17.md) sessions retain the 86.85% cash floor and their original purchase and sale rules. Saved [Smart v18](reports/bots-smart-v18-2026-12-17.md) sessions retain the 86.67% cash floor, entry rules and sale targets. Saved [Smart v17](reports/bots-smart-v17-2026-12-17.md) sessions retain the 86.5% cash floor, 4.8% shock budget, sizing grid and sale rules. Saved [Smart v16](reports/bots-smart-v16-2026-12-16.md) sessions keep the 86.25% cash floor, 5% shock check, sizing steps and sale rules. Saved [Smart v15](reports/bots-smart-v15-2026-12-16.md) sessions keep the 86% reserve and original sale rules. Saved [Smart v14](reports/bots-smart-v14-2026-12-16.md) sessions keep their original 85.75% cash floor and order terms. Saved [Smart v13](reports/bots-smart-v13-2026-12-16.md) sessions keep their 85% cash floor, entry tests and sale targets. Existing [Smart v12](reports/bots-smart-v12-2026-12-16.md) sessions keep their 82.5% cash requirement, 15% fee cap and sale rules. Existing [Smart v11](reports/bots-smart-v11-2026-12-16.md) sessions keep their original size tiers, 80% cash check and sale terms. Existing [Smart v10](reports/bots-smart-v10-2026-12-16.md) sessions retain their original sizing, repeat targets and execution rules. Existing [Smart v9](reports/bots-smart-v9-2026-12-16.md) sessions retain their original opening, repeat and partial sale rules. Saved [Smart v8](reports/bots-smart-v8-2026-12-16.md) sessions retain their original 107.5% short recovery, 96.25% opening cap and repeat targets. Saved [Smart v7](reports/bots-smart-v7-2026-12-16.md) sessions retain their 105% opening and original recovery tests. Saved [Smart v6](reports/bots-smart-v6-2026-12-16.md) reviews keep their 110% opening step, 87.5% proceeds order and original targets. Saved [Smart v5](reports/bots-smart-v5-2026-12-16.md) sessions keep their original entry sizes and recovery targets. Saved [Smart v4](reports/bots-smart-v4-2026-12-16.md) sessions retain their earlier sizing, timing and one-third minimum on the first partial sale. Saved [Smart v3](reports/bots-smart-v3-2026-12-16.md) sessions retain their half-sale rule. Saved [Smart v2](reports/bots-smart-v2-2026-12-15.md) reviews retain their exact sizing and whole-position limits. Existing live and paper sessions reviewed under [Orbit](reports/bots-xor-dai-super-smart-orbit.md) keep `super-smart-orbit`, including across a reload. Switching versions requires a new review. Studio links keep the `super-smart-flex` ID. Existing paper bots keep their reviewed rules from [the original Dynamic policy](reports/bots-xor-dai-super-smart-sizing.md), [the adaptive policy](reports/bots-xor-dai-super-smart-risk.md), [the previous loss controls](reports/bots-xor-dai-super-smart-guard.md), [the first variable opening](reports/bots-xor-dai-super-smart-edge.md), [Pulse](reports/bots-xor-dai-super-smart-pulse.md), [Guarded](reports/bots-xor-dai-super-smart-guarded.md) or [Curve](reports/bots-xor-dai-super-smart-curve.md).

**Current entry rules.** Smart searches 12,801 sizes from half to all of the base in steps of 1/25600, rounded down to XOR base units. Openings use 1/160 steps if maximum-order impact exceeds the ordinary limit or two-hour downside reaches 16%. Repeats with estimated two-hour downside of at least 16% use 41 sizes in steps of 1/80 because the entire repeat must fit one exit. The largest affordable size must fit the budget and leave room for a competing buyer of the same size. Smart may then choose a smaller step. When the two-hour downside estimate reaches 11%, an opening aims for 1.25% impact or the smallest economic size. V16 through v22 raise this sizing target to 1.75% after a daily decline of at least 15%, subject to all existing caps. When that estimate is at most 10%, Smart can scale a repeat down to cover its 25% settlement allowance from realized gains. If that would breach the order minimum or fee ceiling, the usual recovery checks still apply. It requires capacity for up to three sales at 13% of current depth on an opening, or one sale at 40% on a repeat. The combined estimated impact must fit the reviewed ordinary limit. Both network fees together must fit 20% of the selected principal. More than 24 hours must remain for the opening and more than 12 for repeats. If none qualifies, it skips the purchase.

Smart prices the selected size on the constant-product curve. It skips an opening after a 5% bounce from the six-close low, or near the sustained daily high if above both prior days. With over five days left, a price in the lowest quarter of the last 48 closes that has stopped falling can use the 90th percentile as a recovery estimate. That bid includes both network fees and extra variable costs. With more than 72 hours left, at the low of the last 48 closes and with estimated two-hour downside up to 5%, another bid projects the same proportional price range above the high. The projected gain is uncertain. A bid still has to cover both fees and the modeled swap costs.

The executable quote must still leave at least 87.2% of peak equity in XOR after the purchase fee. On the first buy v22 reserves an additional twice the estimated delay above 2.5%, capped at 5% of the order. For example, 3.5% delay adds a 2% reserve on the principal. Both fees plus estimated variable costs, two directions of impact and the worse of delayed execution or the measured two-hour downside must fit 4.78% of peak equity. A separate 8% stress check models competition and a failed sale fee. Actual losses can exceed both estimates. The fee budget must cover the buy, the planned sales and one extra attempt. A changed quote may cancel an order. Any new size requires a fresh decision. If failed swaps have cost fees and cash when flat is below the starting balance, Smart stops buying for the rest of the grant. Existing DAI remains eligible for sale.

**Additional v15 through v22 entry checks.** For an opening with over seven days left, a 12-hour range within 3% and a close within 2% of the 48-hour low, Smart can price a recovery at the 48-hour high. That high must be at least 30% above the close. The two-hour downside estimate must be between 5% and 10%. Deduct estimated delay and half the downside from the expected sale rate. Another opening requires over six days left, downside of at least 15%, a close within 5% of the low and in the bottom weekly quartile, and estimated impact on the reviewed maximum above the ordinary limit but at most 5.5%. Deduct delay at the 48-hour high. Only an affordable smaller order can qualify. In both cases charge the modeled costs and both fees. The actual impact limits remain in force.

With over 24 hours left, downside of at least 10% and a close at least 20% below the sustained daily high, an opening can pass the final relative-price check if that high covers the principal and both fees. All independent cost checks still apply. A repeat with gains covering both fees and 20% to under 25% of the order can retain the largest eligible step when the daily change is negative, downside is no more than 10% and the same 20% price gap holds. From over 24 to 72 hours left, it can also use the sustained daily high with a further 3% haircut. Both quartiles and the recovery minimum must still support the order.

**Additional v16 through v22 entry checks.** The [recovery test](../src/features/bot-trading/impact-budget.ts) considers openings within 1% of the 48-hour low. With over six days left, the weekly low must be at most 70% of the close, the weekly high at least 120%, and the estimated downside at most 5%. Price the recovery at the weekly high. With over four and at most six days left, downside must exceed 10% and be at most 15%. Require a 12-hour prior price at most 115% of the close, a sustained daily high at least 125% and a two-day high at least 130%. Use that two-day high. Both calculations include both fixed fees, modeled sale costs and adverse delay. The signal uses only completed closes.

For both openings and repeats, if maximum-order impact is at most 3%, the two fixed fees exceed 16% of this order and estimated downside is at least 5%, require coverage at the sustained daily high after deducting the full estimated downside. This lower bound overrides any cheaper recovery bid. A recovery can fail to materialize.

**Additional v17 through v22 entry check.** At the exact 48-hour low with more than four days left, Smart can price a recovery at the weekly high. This applies when the maximum order exceeds the ordinary impact limit and two-hour downside is at most 10%, or when at most six days remain and maximum-order impact is at least 4%. Deduct the larger of estimated delay and half the downside rounded up in basis points. Include the actual size, reverse impact, swap costs and both fixed fees. The full-downside lower bound above and the actual order limits still apply.

**Additional v18 through v22 entry checks.** In thin liquidity, an opening within 5% of a two-day low can use the weekly high with the full adverse shock if the market is no lower than 48 hours ago and has more than six days to recover. In quiet trading, agreeing weekly and two-day peaks can support a second range projection at the two-day low. A repeat at a volatile low can use the weekly high while retaining the normal recovery floor. See [the precise conditions](reports/bots-smart-v18-2026-12-17.md#decision-rules).

If realized gains cover both fixed fees and at least 20% of repeat principal, Smart may count them toward each alternative upper-quartile test with more than one week left, maximum-order impact at most 2.5% and downside at most 10%. A repeat on a falling daily trend with a sustained high at least 15% above the close may retain its eligible size. This budget uses only settled gains.

**V19 entries.** At a two-day low, Smart can use half of the projected extension above the high when the weekly and two-day highs match, the low remains above the weekly low and there are more than seven but at most twelve days left. This estimate must absorb the larger of downside and delayed execution costs. It requires a falling market, a range of at least 20% of the close, estimated maximum-order impact over 3% and downside above 5% through 10%. A quiet low without enough rebound to cover the fees at the weekly high needs an executable bid against that high. A sparsely traded daily decline of at least 10% ending above the low with downside at most 10% must also cover costs at the sustained daily price.

For repeat purchases, the [v19 rules](reports/bots-smart-v19-2026-12-17.md#decision-rules) limit the use of prior gains under several recovery scenarios. A repeat backed by less than a quarter of its principal is blocked during the last 48 hours when the daily trend is negative and two-hour downside reaches 5%. In every case a fresh quote, capacity and an independent cash and loss check are required.

**Sales.** With more than 36 hours left and no steady recovery signal, the target is 35% net for the first six hours of a purchase. With ten days or less left it can continue until just before hour nine. For v15 through v22 the same unsteady-price target can continue until just before hour 12 on repeats and, with under ten days left and both network fees below 18% combined, until just before hour 24 on openings. Both extensions require more than 36 hours left. Otherwise the opening can target 3% from hour six to just before hour 18. In v17 and v18, when more than 36 hours remain and both fees together reach 18% of the opening principal, the net targets are 35% before hour nine even during a steady recovery, 3% from hour nine until hour 12 and 2% from hour 12 until hour 18. At ages 36 to under 60 hours the opening can target 10% in a steady recovery if more than a week remains. A one-hour jump of at least 15% or a daily range above 25% disqualifies that recovery. From hour 24 until just before hour 48 a repeat backed by gains below 25% of the principal targets 5% if over 72 hours remain. V16 through v22 instead target 4% at that age when gains cover less than 10% and more than 36 hours remain. It can otherwise target cost after one day, or from age 12 hours in the last day before settlement if gains cover less than 25% of principal. At 60 hours any repeat can target cost. Partial sales and the final settlement have their own rules.

**V19 sales.** A daily range above 22% rules out a steady opening recovery. When both fees total at least 16% of principal, the 3% opening target becomes 2.5%. In a steady recovery with over 36 hours left the opening can target 10% from age 18 to under 36 hours. From hour six the 35% target becomes 30% on a repeat backed by at least 25% in gains. A steady repeat with at least one third but less than half its principal covered can target up to 5% from hour 60 to under 96 with over 72 hours left. This premium approaches zero as realized gains approach either boundary. The 5% sale impact ceiling still applies. See [the split calculation](bots-guarded-liquidation.md#live-settlement).

**V20 repeats.** With over 96 hours left, an exact two-day low on a negative trend can qualify for a repeat if realized gains cover estimated downside on the order. Require observed price changes, maximum-order impact at most 4.5%, two-hour downside at most 15%, delay cost at most 3% and fees at most 20% of the order. Use the strictest of three bids. The weekly high absorbs half the downside, rounded up to whole basis points. The lower quartile and lower sustained high each absorb delay cost. Cap the gain credit at one quarter and one eighth respectively of the smaller of gains and combined fees. See the [calculations](reports/bots-smart-v20-2026-12-17.md#decision-rules).

**V20 sales.** On an unsteady opening with at least ten days left, age six to under 24 hours and fees of 16–18% of principal, the net target on a whole sale becomes twice the combined fees if the two-day high is at least 1.5 times the low and over 1.05 times the latest close. For a steady repeat aged 12 to under 24 hours with over 72 hours left, gains covering a third to under half of principal and fees of at least a sixth, the target is 5% before the impact adjustment. The [partial sale rules](bots-guarded-liquidation.md) also change. Sale impact still cannot exceed 5%.

**V21 repeats.** The two-day low rule can apply with more than 72 hours left if gains cover at least 25% of principal and the delay estimate is at most 2%. Smart has two additional ways to price a repeat on a decline with observed price changes and over 120 hours left. Both limit any credit to the smaller of settled gains and both network fees. Existing cash, impact and execution checks apply.

- At the two-day low, require maximum-order impact at most 4%, downside at most 5% and delay at most 1.5%. Gains must cover both the estimated downside and at least half of the fees. The weekly high, stronger sustained high and lower quartile each face the full estimated downside. Only the weaker sustained high can use the credit after delay costs.
- If both quartiles agree within 1% of the larger value, gains below a quarter of principal must cover twice the estimated delay cost. Maximum-order impact, downside and delay must stay within 3.5%, 17.5% and 4%. The stressed weekly high must cover costs and the weaker sustained high can use up to one eighth of the credit.

**V21 whole sales.** At age six to under 18 hours, if at least 72 hours remain and the last 24 completed hourly prices have a high at least 1.5 times their low, an opening with combined fees of 18% through 19% of principal targets a net gain of three times those fees. A steady recovery with at least 96 hours left can extend the 10% opening target from age 36 to under 96 hours. Split sales retain the v20 rules.

**V22 repeats.** Both new bids require observed price changes, the existing economic and quote checks and an independent recovery test at the weekly high.

- With over 96 hours left, require the trend within ±5%, two quartiles within 1%, impact at most 4%, downside at most 10% and delay at most 1.5%. Settled gains must cover two thirds of principal plus the estimated downside. Charge the full delay at the weekly high and the lower of the two sustained highs and two quartiles. Only the latter estimate can count one third of gains toward recovery.
- At the two-day low during a decline with over 60 hours left, limit impact, downside and delay to 4.5%, 20% and 4% respectively. Gains must cover both the delay risk and at least one quarter of the fees. Stress the weekly high by the entire downside and the lower support estimate by half of it, rounded up. No gain credit applies.
- On a repeat sale, taper the required net gain near the 5% impact ceiling using a [cubic function](bots-guarded-liquidation.md). The limit and the three-part opening sale rules are unchanged.

**Reading short results.** The first week of an auto-trading grant retains the 14-day expiry. A seven-day paper session selected in Practice has its own earlier deadline. See the [matched grant replays](reports/bots-smart-v22-2026-12-18.md) for results at different quote times, failures and thin liquidity. Those tests separate settled XOR, spendable cash and the estimated sale value of outstanding DAI.

New Smart reviews cap ordinary price impact at 5%. A sale can use up to 5% when the ordinary limit is lower. If the first position cannot be sold within 5% because of price impact, Smart may quote up to 60% of it. On a repeat sale at 4–5% impact, Smart caps the profit target at the unused fraction of the 5% limit. A repeat with realized gains covering at least 20% of principal limits its settlement loss allowance to 20%. The second partial sale must leave an amount that would fit the estimated pool after that sale. At each later close Smart tries to sell the rest. If the first part was smaller than half, Smart can split the remainder once more. Each sale needs a fresh quote, a network fee and a separate hourly close before expiry. A partial or above-normal sale stops purchases for the rest of that session. See [the sale and valuation rules](bots-guarded-liquidation.md).

Smart v5 through v22 use 168 completed hourly observations for an opening or sale. After a full sale, a repeat needs 169 consecutive observations. After a large one-hour dip Smart may use the previous 168-hour window for recovery prices when settled gains cover at least 40% of the base in v10 through v22 (half in earlier policies) and maximum-order impact is at most 3%. Both windows must pass the crash and downside checks. The current cash, fee, impact and peak-equity constraints and the worse delay estimate apply. In v12 every such repeat also keeps the worse downside estimate. Every purchase still needs a fresh quote.

Smart v6 through v22 add a narrower exception for a positive gain below 10% of base. A one-hour drop of at least 10% and less than 15% can use the previous window only if that window recovered against both prior days and has distinct price runs without a falling signal. Neither window can have the 25% buffer, a downside estimate over 10% or delay risk over 2.5%. The worse of both downside and delay estimates applies. With more than one day and at most two days left, a base repeat can also use the lowest of two sustained prices and two upper quartiles, discounted for costs, depth and delay. Both the full purchase and the execution quote must pass the remaining checks.

On a base repeat backed by less than 30% of its principal in previous gains, Smart can take 9% after fees from hour 12. From hour 18 until hour 24, it can accept 2.5% if previous gains cover less than 10% and it opened with more than four and at most seven days to sell. On the faster schedule, Smart v6 through v10 can accept a 0.5% net gain after 24 hours on a base repeat opened with more than three and at most four days left, if the realized gain before purchase was positive and below 10% of base. Failed sale fees are recovered separately without changing that funding tier. Lower targets and expiry rules retain priority. A live v5 through v10 purchase ages from its verified block time even if confirmation arrives late. Smart keeps the local cooldown separate.

In a falling market Smart v6 can reduce an enlarged opening to 110% of the base if a 15% depth scenario would require more than two sales. Under the same conditions v7 returns to the base and v8 can trim it to 96.25%. All three versions can reduce a base repeat to 97.5% in a thin, volatile market when estimated downside plus impact reaches 25%. Both smaller amounts must pass the ordinary checks. The [calculation and evidence](reports/bots-smart-v6-2026-12-16.md) include adverse scenarios and the cost of carrying less inventory.

In v10 and v11, the faster schedule normally limits the opening to 15/16 of base. A larger downside tail, longer estimated delay or thinner liquidity can reduce that to 8/9. A quiet recovery with a positive buffer may keep the full base. Smart checks whether three 5%-impact sales could absorb a 115% opening after a fall to 14% of estimated depth. If the projection fails it tries 15/16. The projection cannot guarantee liquidation. See [Smart equity](bots-guarded-liquidation.md) for partial sales and fee accounting.

A v10 or v11 repeat can add exactly 1/80 of base if realized gains cover that increment and remain below 5% of base. The hourly and distinct-price upper quartiles and second sustained high must each cover both network fees. The expiry loss allowance stays at one quarter of the base. With a maximum of 3 XOR or less, fees up to 12% of base and estimated maximum-order impact up to 3%, the 75% reinvestment schedule can start at realized gains of 40% of base. Other budget, price and reversal checks still apply.

On the faster schedule, v9 usually limits an ordinary opening to 8/9 of base and keeps any smaller risk limit. A recovery with falling distinct prices and a nonnegative daily trend can retain the 77/80 opening. Only that size qualifies for the earlier dip exit. The 7/6 short recovery must pass a half-sale test at quarter depth. A second path after a sharper decline also requires agreement on a discount of at least 15% and room for up to three sales at 15% depth. Every sale still requires a fresh quote. See [the exit limits](bots-guarded-liquidation.md).

For a qualifying base repeat at age 24 hours, v9 and v10 count settled gains toward the 0.5% target. The current sale must cover principal and both fees. A base repeat opened with at most 48 hours left and less than 10% in settled gains can target 2.5% after 18 hours when at most 24 hours remain. A qualifying full-size repeat needs evidence of a recovery from hourly prices, distinct price runs and two sustained levels, as well as adequate settled gains.

On the faster schedule, v8 trims openings at or just below the base to at most 96.25% of the base. On a 2 XOR base this leaves 1.925 XOR. A sustained dip and recovery over the previous 24 closes can release that order at break-even after fees from age six hours until just before age twelve hours. A low-risk recovery supported by both hourly and distinct-run quartiles can instead qualify for 115%. The [sizing tests](reports/bots-smart-v8-2026-12-16.md) explain both paths.

In a milder decline with a downside tail above 5%, Smart trims an eligible enlarged opening to 105% of base in v7, 107.5% in v8 and 7/6 of base in v9 and v10 when the market is quiet and the upper quartiles from hourly prices and distinct price runs agree within 1%. With more than 96 and at most 120 hours left, it can accept a recovery bid checked against those quartiles, two sustained highs and the peak. At ages one through six hours it can sell the whole position for a net 0.25% gain. If the whole sale breaches 5% impact, the first partial sale can realize a [limited loss](bots-guarded-liquidation.md#reading-an-open-position).

With more than 72 and at most 96 hours left and a positive gain below 10% of base, a base repeat can use the same four-price test with a stronger daily requirement. This replaces the peak and close-or-day price screens for qualifying bids. Subsequent risk checks and the fresh quote remain mandatory. See the [equations, execution tests and risks](reports/bots-smart-v10-2026-12-16.md).

Through v10, Smart can lower the proposed opening increase to 15% when a simulated half sale would breach 5% under reduced depth. In thin, volatile conditions it can use 87.5% of the base or 90% if the extra amount fits the same risk limits and both fees together cost at most 12.5% of base. When the reviewed maximum would have at most 3% impact and settled gains reach half the base, the faster schedule can invest up to three quarters of gains in an increase. A qualifying rising market can instead reduce a repeat to 87.5% of base if gains fully cover it and both fees. In v7 through v10, when the gains left after budgeting both fees are at least 87.5% but below 100% of base, Smart uses that exact amount. An enlarged repeat backed by gains of 60% to under two thirds of its principal can take 1% net in its first six hours with more than four and at most five days left. For a repeat at the reviewed maximum, that band extends to just under 75%. Earlier settlement checks still apply.

Smart, Curve and Guarded check each proposed purchase against the remaining room for an 8% decline from peak equity. The estimate includes fees, slippage, lower liquidity on exit and recent two-hour price drops. After calculating the desired order, the bot can reduce it to the base, 75% or 50% of the base, or skip the purchase. Both network fees together must fit 25% of the order, or 15% for a reduced order. The bot checks that limit at the signal and again at the offered price. A price gap or failed sale can still cause a larger loss. See [how open DAI is valued](bots-guarded-liquidation.md) and the [forward comparison](bots-super-smart-forward.md).

- The faster schedule requires a ceiling at most 3 XOR and both reviewed network fees totaling at most 12% of the base. Through v10 only, a quiet opening on this schedule can use 105%, 115%, 117.5% or 120% of the base. The price must be at or below the median of distinct price runs, with 15% room to the hourly upper quartile and 20% room to sustained prices on two separate days. The revised rules also accept 10% room to the hourly upper quartile when the upper quartile across distinct price runs offers at least 20% room. Both sustained days and the median still have to qualify. Smart v5 and v6 also allow the 115% size when the hourly recovery covers both network fees at that size, distinct price runs offer 20% room, and the price has recovered against both one and two days ago. This needs a two-hour downside tail of at most 5%, delay loss of at most 1% and estimated maximum-order impact of at most 3%. An enlarged opening must fit both 2.5% price impact and 85% of the reviewed impact limit. Smart initially proposes 117.5% when the sustained daily high is less than 5% above the close. Otherwise it chooses 115% when the delay estimate exceeds 1%, or 120% when it does not.
- Smart can also open at 87.5% of the base after a quiet pullback or 97.5% in a choppy decline. Only the smaller step can use a more permissive recovery bid with over six days remaining. It can target a 2% gain after costs during hours 1 through 17. A quiet base order with a tail estimate of at most 1% can use its early bid with more than 138 hours remaining. See [the entry conditions and risks](reports/bots-xor-dai-super-smart-orbit.md#entry-and-sizing).
- Repeats can grow only from settled net XOR. The faster schedule starts with 60% of gains. It can release gains above a cushion of 3/16 of the base, up to two thirds of gains. Orbit also caps the increase at the smaller of 15% of base plus 40% of gains and 45% of base plus 1/32 of gains. Outside the extra v3 release, Smart v2 through v10 release 1/32 of gains above half the base from that cushion. They change the last term from 1/32 to 1/28 of gains below 7/8 of the base, hold it at 1/32 of the base until gains equal the base, then use the original 1/32 slope. If an immediate reversal at estimated unchanged pool depth would cost more than 4.5% of cash, the bot tries the base or less. Using more than 60% of gains requires two adjacent hourly closes supporting the current price. On a day with a range of at least 12%, two adjacent hourly closes must support a price 15% above the signal close or gains must cover 45% of the proposed order.
- The slower schedule uses up to 75% of gains. Normally it requires two adjacent hourly closes within the last 24 hours at least 20% above the signal close. Keep the base size when a 25% cushion applies and gains already reach half the base. For a ceiling up to 3 XOR and fees above 12% through 15% of base, Smart v2 through v10 cap growth at 15% of base plus 37.5% of gains. It also allows a separate two-day support test when gains cover half the proposed order.
- Both schedules round down in base units, respect the ceiling and require gains covering a quarter of an enlarged repeat. The fee reserve and open DAI are excluded. A decline of at least 30% over 48 hours or a lookback high at least twice the close blocks expansion. Each signal fixes one input. A rejected quote consumes the signal. All purchases must fit 85% of reviewed impact and stop with 12 hours left.
- The late opening check applies with up to 122 hours left. At up to 126 hours, a positive one-day trend without a two-day recovery also needs full cost coverage at the second sustained daily high. With more time and a quiet recent market the bot can accept a bid that requires prices to rise beyond recent highs. See the [specific thresholds and limitations](reports/bots-xor-dai-super-smart-curve.md).
- On the faster schedule a repeat with over a day left or a quiet opening in the last day can qualify when several historical prices support recovery. A single peak is insufficient. The [entry rules, sizing equations and measured risks](reports/bots-xor-dai-super-smart-pulse.md) include the additional checks on recovered markets and repeat bids near expiry.
- Exits use the actual principal and purchase fee. On the faster schedule, a base repeat with 35% to under 50% of the order in prior gains and at most four days to sell from entry can take 3% net after a day in a rising market. Eligible enlarged lots held 12 through 24 hours can take 1.5% net on the faster schedule or 2% otherwise. On the faster schedule, prior gains of 40% of the principal allow a 5% target after 48 hours. Prior gains of 50% allow break-even in the last 96 hours. Earlier break-even and final settlement rules take priority.

For a maximum up to 3 XOR and fees above 12% through 15% of base, a quiet repeat with over five days left can ease its recovery minimum by up to 2% at base size or 3% for an enlarged Orbit order when two days of prices support a 3% net gain and the peak supports 20%. Prior gains must cover half the order. Base and enlarged Orbit repeats in that fee range with the same time at purchase and enough gains can take 3% net after 48 hours. Earlier break-even and settlement checks take precedence.

For a reviewed maximum up to 3 XOR and both network fees totaling at most 15% of the base, repeats at least 24 hours old can take 3% net when prior gains cover less than a quarter of the order. In the final six hours, lots under 36 hours old in this fee and size range still require break-even until two hours remain. On the faster schedule this wait can also apply to the first lot after 96 hours when prices are moving in a narrow range or still rising near the daily high. The final two hours retain the 25% loss allowance. Other older lots retain the full six-hour settlement window. A failed sale can leave DAI unsold and losses can exceed this allowance.

#### Earlier Smart paper policy

The following rules describe the original fixed-size `smart` paper policy for interpreting saved results. This policy and its successor below remain available for historical records only. New selections use [Smart](#smart).

1. Apply the chosen price ceiling and freeze all price references at the same completed close. The default Recovery lookback is 168 hours. Quiet range uses up to 120 hours and Momentum range up to 144, each bounded by the selected lookback.
2. At the quote, use Recovery range for the first buy. For a repeat use Recovery swing if both network fees together are at most 8% of the order. This leaves one percentage point inside the 9% allowance. Otherwise keep Recovery range. The swing rule differs only on qualifying late repeats after strong settled gains.
3. With **more than 120 hours left**, allow a second path if **both** Quiet range and Momentum range accept the same offer. Each uses its own entry rules, with the same order, fees and settled XOR. The joint minimum is the larger of the two minimum DAI outputs in base units. The lower of this joint threshold and the Recovery minimum can qualify. Full-window blocks and the Recovery veto always apply. If both paths qualify, the log credits the Recovery rule once.
4. All purchases share one balance, one fee reserve, one session deadline and at most one open lot. Normally a buy may use 95% of the approved price impact ceiling. On repeats use 90% when prior settled gains are below 10% of an order or combined network fees exceed 12%. A sale can use the full approved limit. Neither an open DAI valuation nor a future exit counts toward settled gains.
5. Apply the [Recovery sale rules](#recovery-range-and-recovery-swing) to the whole lot regardless of how it was bought. No purchases are allowed in the last 12 hours. During the last six hours a sale can lose up to 25% of the order after fees. Unsold DAI can lose more.

See the [Smart paper replay and limitations](reports/bots-xor-dai-smart.md). The overview and trade log show which rule accepted each historical purchase. A credit to a strategy does not show that the others would have refused it.

#### Earlier Super Smart paper policy

The archived `super-smart` revision kept the original fixed order size, four strategies, fee reserve and impact limits. Only completed observations enter the signal. The offer, costs and time remaining are checked again at execution.

- Screen the first purchase when both network fees total more than 12% of the order. Screen repeats while settled gains after fees are below 25% of the order.
- Compare every 24-hour move in the completed lookback with an allowance equal to the larger of 9% or the actual fee share, plus one percentage point. If fewer than one in ten moves covered this allowance, require the offer to cover the order, fees and three allowances at the lookback high.
- A screened repeat must also cover the order and fees at the last close including settled gains, or cover the order, fees and one allowance at the daily high.
- When the last 24 closes span less than 12% of their low, covering the order and both fees at the lookback’s upper quartile independently satisfies these initial checks.
- Super Smart also counts each run of equal prices once. With at least 24 runs it can compare the typical price after a change with the typical hourly price. The full hourly history still determines time remaining, trends and eligibility.
- For an opening with more than five days left, a quiet day, zero extra cushion and network fees strictly between 9% and 25% of the order, the upper quartile of those runs can cover the order and both fees. At the hourly upper quartile the shortfall may be at most 5% of the order.
- A sustained price is the highest level supported by both closes of an adjacent hourly pair. In the same time and fee band, with at least 24 runs and no 25% cushion, a close at least as high as both 24 and 48 hours earlier allows a second opening test. The hourly upper quartile must cover costs. Two separate full days must each have sustained a price covering an extra 15% of the order. The ordinary screening floor still applies.
- On a day spanning at least 12% of its low, openings with both network fees below 9% of the order must cover the order and its network allowance within 5% of the order at the sustained daily price. These openings, openings with fees above 12% and all repeat bids also face a stricter check following a drop of at least 30% over 48 hours. The sustained price in the last 12 closes must cover the allowance and an extra 10% of the order.
- With more than 48 hours left, at least 25% of the order already earned and network fees at most 12%, Super Smart can reduce the Recovery discount. It checks the last close together with the lower quartile, the daily median early in the session, or the upper quartile during a quiet market with substantial gains and low costs. The trade log credits the corresponding Recovery strategy.
- In the last 48 hours every repeat must cover the order and network allowance at the upper quartile and another 10% of the order at the daily high. A range of at least 50% rules out a repeat in the last day. Purchases stop with 12 hours left.
- With more than 48 hours left, at least 60% earned, fees at most 12% and no 25% cushion, a repeat may also qualify by covering costs at the hourly upper quartile and an extra 10% at the median of the runs. Inside the last 48 hours, a decline since 48 hours earlier instead requires an extra 5% at the upper quartile of the runs when enough runs are available.
- A repeat lot held for at least 12 hours can take a 5% net gain when the 24-hour rise reaches 5%, the daily range stays within 50% and prior net gains are between zero and 30% of the order, excluding 30%. Lower existing targets and the final six-hour settlement rules still apply.

The comparisons use historical prices. A sale can lose XOR or fail to execute. Missing or non-hourly observations invalidate Super Smart backtests. See the [current price checks and cost tests](reports/bots-xor-dai-super-smart-duration.md), [price-change study](reports/bots-xor-dai-super-smart-events.md), [earlier repeat rules](reports/bots-xor-dai-super-smart-next.md) and [initial comparison with Smart](reports/bots-xor-dai-super-smart.md).

### Recovery range and Recovery swing

In **Bots → Try a strategy → XOR → DAI**, open **Compare** to select **Recovery range** on its own. Select **Recovery swing** to allow a smaller late discount after strong gains. These are paper strategies. Saved bots keep their own policy. See the [results, sensitivity checks and failure cases](reports/bots-xor-dai-recovery.md).

Both build on [Quiet range and Quiet swing](#quiet-range-and-quiet-swing). They look for recovering prices after a drop and wait for a larger gain on a new position when time allows. Each version keeps the Quiet fee allowance, single full-lot sale, impact limits and fee reserve. All prices use completed signal closes. The clock and minimum quoted output are checked at execution. Ranges measure the high relative to the low. Moves compare the last close to the first in the stated window.

**Every purchase.** With 120 hours or less left, reject a quote if the DAI would show at least a 15% gain at the full-window upper quartile but less than 40% at the full high. This checks whether a seemingly large discount might reflect a sudden price drop. Recovery also skips repeat purchases in the last 48 hours if the daily range is at least 50% and earlier gains are below 10% of one order. All buying stops with 12 hours left.

**First purchase.** In the last 24 hours either version requires room for a 10% gain at the regular reference in addition to the usual bid. Earlier, these extra bids can qualify alongside the Quiet checks. Each row requires both value tests. A positive figure is the projected gain as a share of the order after deducting the entry allowance. A negative figure is an allowed shortfall. The allowance is the larger of both network fees together and 9% of the order. Only actual fees are charged. All upper quartiles use the full lookback, normally 168 hours.

| Hours left    | Price conditions                                                                                                                                                       | Required value at high | Required value at upper quartile |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- | -------------------------------- |
| More than 24  | Daily range below 12%. Both 24- and 48-close moves at least +1% with the close in the top quarter of both ranges. Fees at most 12% combined.                           | −6% at the daily high  | −15%                             |
| More than 48  | Range below 12% over 48 closes and a nonnegative 72-close move. Fees at most 12% combined.                                                                             | −6% at the daily high  | −15%                             |
| More than 120 | Nonflat daily range below 5% with the close in the top quarter                                                                                                         | +50% at the full high  | −15%                             |
| More than 120 | Daily range below 12% with the usual quiet-day cushion waived and nonnegative 24- and 48-close moves                                                                   | +10% at the full high  | −5%                              |
| More than 120 | Full range at least 100%. Daily range above 20% and below 50%. Fall of at least 15% over 48 closes and a close in the bottom daily quarter. Fees at most 12% combined. | +20% at the daily high | Break-even                       |

**Sales.** From hour six until just before hour eighteen, a first purchase with both fees above 12% in total can target 4% after costs. Existing lower thresholds take priority. From hour 36 to just before hour 60, with over a week left, a qualifying recovery can restore the 10% opening target. A one-hour jump of 15% or more or a daily range above 25% disqualifies that recovery. When more than 48 and at most 96 hours remain, a regular quiet-day bid with nonnegative earlier gains can use a combined gain requirement of 15% instead of 30%. The 6% minimum for weak results and the 30% requirement on alternate bids still apply. On days with a range of at least 50%, the normal 25% cushion can drop to 18% with over 96 hours left if combined fees exceed 15% and settled gains reach 20%. With at most 96 hours left and gains of at least 25% but below 60%, that 25% cushion can drop to 20%. With gains of at least 60% in the last four days, Recovery swing can lower the quiet-day 15% cushion to 5%. Recovery range keeps 15%.

**Sales.** During the first six hours of a lot, if more than 24 hours remain and earlier gains are below 30% of the order, require a 25% net gain after both fees. Otherwise the Quiet targets apply. Waiting for a larger sale can miss a profitable exit. In the final six hours a sale can lose up to 25% of an order. Unsold inventory can lose more.

### Quiet range and Quiet swing

In **Bots → Try a strategy**, choose XOR → DAI. Select **Quiet range** with a 2 XOR order and a 14-day session to reproduce the earlier comparison. **Quiet swing** can start later and accept a smaller cushion after strong gains. These paper strategies leave saved bots unchanged. See the [weekly results and the latest 14 days](reports/bots-xor-dai-quiet.md).

Both use the [Rebound](#rebound-range-and-rebound-swing) fee allowance, impact limits, regular bid and sale rules. Quiet range needs more than 24 hours left for the first purchase. Quiet swing needs more than 12. Repeat purchases require more than 12 hours for either preset. These deadlines apply at the time of the quote. All reference prices come from completed closes through the signal hour. No rule assumes the next quote will reach a reference price.

**First purchase.** Both can use the Rebound extra bid with more than 48 hours left. Where Rebound requires a 3% rise over 72 closes on a nonquiet day, these presets instead require the latest close to be at least the first of those 72. The top-quarter and wider-range checks still apply.

When the range of the last 24 closes is below 12%, three more ways to qualify are available with more than 48 hours left. Each row requires the quoted minimum DAI to pass both value tests after allowing for the greater of the two network fees combined or 9% of the order. Percentages in the last two columns refer to the order, with the allowance added separately. The upper quartile uses the full lookback.

| Condition                                                                                                | Value at the indicated high    | Value at the upper quartile |
| -------------------------------------------------------------------------------------------------------- | ------------------------------ | --------------------------- |
| Range below 5% over 24 closes and below 12% over 48, with combined network fees at most 12% of the order | 94% at the 24-close high       | 90%                         |
| Rise of at least 5% over 72 closes                                                                       | 106% at the 48-close high      | 85%                         |
| More than 96 hours left, a fall of at least 5% over 72 closes and the regular narrow-day cushion waived  | 110% at the full lookback high | 95%                         |

The first row allows a flat day. That purchase may require a price above the recent high to break even. For the last row, the cushion is waived if the price has recovered at least 10% from the low in the recent half of the window or the high in that half is at least 15% below the full high.

**Repeat purchase.** After a fall of at least 10% over 72 closes, a new bid can use the latest signal price when more than 24 hours remain and settled gains are between zero inclusive and 60% of the order exclusive. The projected gain after the allowance must reach 5% of the order and at least 30% when combined with settled gains. With five days or less left and settled gains below 5%, **every** repeat bid must also show room for 6% at the regular reference price. After gains reach 60%, Quiet swing can reduce the 15% quiet-day cushion to 5% in the last four days. Quiet range keeps the full cushion.

**Risk.** A lower bid requirement can admit a losing purchase. During the last six hours a sale can lose up to 25% of the order after fees. If no sale qualifies, the session ends with DAI and the loss can be larger.

### Rebound range and Rebound swing

For the previous comparison, select **Rebound range** with a 2 XOR order and a 14-day session. **Rebound swing** keeps the extra entry opportunity open a day longer and can accept a smaller discount after strong gains. See the [weekly results, fee sensitivity and latest 14 days](reports/bots-xor-dai-rebound.md). Selecting a new preset leaves existing paper bots unchanged.

Both start with [Reserve range](#reserve-range-and-reserve-swing). Each bid uses the quoted minimum DAI after pool fees, slippage and price impact. For entry checks only, allow for the greater of both network fees or 9% of the order, rounded up to whole XOR base units. This keeps a minimum margin when fixed fees are small relative to the order. Only the actual network fee is deducted on each fill. Sale targets use the purchase fee paid and the quoted sale fee.

For the first purchase, when the 24-close range is 12% to 20% inclusive, the full lookback range must reach 36%. If the daily range is also below 15% and the 48-close range is below 40%, require a 6% cushion on the regular bid. All ranges measure the high relative to the low, with DAI priced in XOR.

An extra first bid can qualify with **more than 72 hours left for Range** or **more than 48 hours for Swing**. Check the clock at execution. Freeze the daily high and all price comparisons at the signal close. The following cases are evaluated in order.

| Last 24 closes                                        | Confirmation                                                                                                                                                                                          | Minimum value at the daily high, plus the entry cost allowance |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| Nonflat range below 12%                               | Latest close at least as high as the first of 24 and at least 1% above the first of 48. It must be at least a quarter of the way up both ranges. Both fees together must be at most 12% of the order. | 94% of the order                                               |
| Range from 12% to 20% and 48-close range at least 40% | The wider move allows a bid at projected break-even                                                                                                                                                   | 100%                                                           |
| Remaining ranges from 12% to below 36%                | At least a 3% rise over 72 closes and a close in the top quarter of the 48-close range                                                                                                                | 106%                                                           |

Except in the projected break-even case, the extra bid must also cover 85% of the order plus the allowance at the full lookback upper quartile. A quiet-day purchase may require a rise beyond the daily high to break even. Flat days and ranges of 36% or more have only the regular bid.

Later purchases follow [Momentum range and Momentum swing](#momentum-range-and-momentum-swing) respectively. With over 96 hours left and settled gains below 60% of the order, an additional quiet-day bid is available after a rise of at least 3% over 72 closes. At the 36-close high the projected gain after the allowance must reach 10% of the order, and at least 30% when combined with settled results. Previous losses count against that threshold.

The Momentum sale rules apply with one change. For a repeat lot held at least 24 hours with earlier gains below 20% of the order, the 12% target falls to 3% until a lower deadline target applies. New buys stop with 12 hours left. **A sale in the last six hours can lose up to 25% of the order after fees. Open inventory can lose more.**

Paper purchases may use up to 95% of the approved price impact limit. Sales can use the full limit. For example, a 6% limit admits a purchase at 5.7% impact and rejects one at 5.8%. Before review, historical replay uses the widest possible ceilings of 19% for a buy and 20% for a sale. A lower reviewed ceiling can change which trades execute.

### Momentum range and Momentum swing

In **Try a strategy**, select XOR → DAI, a 2 XOR order and 14 days. These paper strategies start with the [Reserve range](#reserve-range-and-reserve-swing) entry check. They can accept an additional first purchase when more than 96 hours remain. Only one position can be open. The deadline and fee budget still apply.

DAI prices are in XOR. Compute each rise from the oldest to the newest completed close in the indicated window. The daily range is the percentage by which the highest of the last 24 closes exceeds the lowest. For these additional bids, ignore flat days. The daily high is a reference price. An actual sale may never reach it.

| Condition for the additional first bid | Momentum range                                        | Momentum swing                                                                                                |
| -------------------------------------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Price over the full lookback           | Below 110% of the oldest close                        | At the upper quartile, the offered DAI must cover 85% of the order plus both network fees                     |
| Quiet day, range below 12%             | At least a 2% rise over 24 closes                     | At least a 3% rise over 72 closes                                                                             |
| Wider day                              | Range below 40% and at least a 5% rise over 72 closes | Range below 50%, at least a 3% rise over 72 closes and a close in the top quarter of the 48-close price range |

On a quiet day the close must be at least a quarter of the way up from the daily low. Both network fees together must be at most 12% of the order. The DAI offered at the daily high must cover at least 94% of the order plus both network fees. **The bot may need a rise above the previous high just to break even.** On wider days the minimum rises to 106% plus the fees. Every bid uses the quoted minimum after pool fees, impact and slippage.

Both strategies normally use Reserve range for later purchases, including its check on settled profits in the last 96 hours. Once earlier sales have earned at least 60% of the order in XOR, the following changes apply.

- With more than 96 hours left, use the high of the last 36 closes plus a 6% cushion on quiet days. On wider days require at least a 6% cushion at the usual reference.
- With 96 hours or less left, Momentum range keeps the ordinary entry rules. Momentum swing lowers the quiet-day 15% cushion to 5%. The [cost comparison](reports/bots-xor-dai-momentum.md) shows why this can be risky.

Sale targets are net of the actual purchase fee and the current sale fee. The first lot targets 10% for 18 hours, then accepts break-even. Later lots target 12%, dropping to 5% after 60 hours. Once earlier sales have earned at least 60% of the order, later lots drop to 5% after 48 hours and accept break-even with 96 hours or less left. Only earlier sales count toward this threshold. Restore the amount spent and fee paid on the open purchase to the current XOR balance, then subtract the initial allocation.

In the last 36 hours a lot held for at least 24 hours can sell at break-even. In the last 12 hours, stop new purchases and accept break-even on any lot. **In the last six hours, the bot can accept a net loss of up to 25% of the order.** The deadline does not force a fill. Unsold DAI can lose more.

### Reserve range and Reserve swing

These paper strategies start with the same hourly quote request ceiling and narrow-day check as [Session pulse](#session-pulse-and-session-swing). Each bid uses a reference fixed at the signal close. At execution the minimum DAI output valued at that reference must cover the XOR order, the purchase and estimated sale network fees, and the following share of the order. The output already includes price impact, pool fees and slippage.

| High relative to low over the last 24 completed closes | Reserve range                                                                                                                                                                                                      | Reserve swing                                                                                                                                     |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Below 112%                                             | Full lookback upper quartile with the narrow-day waiver                                                                                                                                                            | Same                                                                                                                                              |
| 112% to 120% inclusive                                 | Daily high plus 5%. Reduce to 4% when the upper quartile equals the high. On the first purchase use 2% instead if the sum of the 23 absolute hourly changes is at least twice the difference between high and low. | Same                                                                                                                                              |
| Above 120% and below 150%                              | Daily upper quartile plus 10%                                                                                                                                                                                      | For the first purchase only, use the daily high plus 8% if the full lookback peak occurred in the last 12 closes. Otherwise follow Reserve range. |
| 150% or more                                           | Daily upper quartile plus 25%                                                                                                                                                                                      | Same                                                                                                                                              |

Once a purchase has filled, the smaller first-purchase cushion cannot be used again. With **96 hours or less left**, later purchases must pass an additional check. Add the gain in XOR already held above the starting balance to the proposed lot’s value at the reference, then subtract the order and both fees. The result must cover 30% of the order. Earlier losses increase the minimum output. On a 2 XOR order with 0.20 XOR in total network fees and 0.15 XOR already earned, the reference value must be at least 2.65 XOR. This is a bid condition. The market may never return to that price.

Each sale disposes of all DAI and counts both network fees. The gain targets apply to the original order.

| Time or position | Minimum net result accepted                                                    |
| ---------------- | ------------------------------------------------------------------------------ |
| First lot        | +10%, then break-even after holding 96 hours                                   |
| Later lots       | +12%, then +5% after holding 60 hours                                          |
| Final 36 hours   | Accept break-even on any lot after both fees.                                  |
| Final 12 hours   | Stop new purchases. Keep checking sales.                                       |
| Final 6 hours    | Accept a loss of up to 25% on the order. This supersedes the previous targets. |

A paper bot checks the actual time after quoting. A replay uses the simulated fill time and each period's own deadline. A refused sale leaves the position open, so **unsold DAI can lose more than 25%**. The [historical comparison](reports/bots-xor-dai-reserves.md) separates changes in XOR held from the estimated value of unsold DAI.

### Session pulse and Session swing

These paper strategies check completed hourly closes. While flat, request a buy quote when the close is strictly below 150% of the 168-hour mean by default. Freeze the reference at this close. The minimum quoted DAI output, valued in XOR at the reference, must cover the order, the current purchase fee, the reviewed sale fee and the extra share of the order below. The upper quartile and narrow-day waiver follow [Swing premium](#swing-premium-and-swing-return).

| High relative to low over the last 24 closes | Session pulse                                              | Session swing                                                                                                                 |
| -------------------------------------------- | ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Below 112%                                   | Full lookback upper quartile plus 15% unless waived        | Same                                                                                                                          |
| 112% to 120% inclusive                       | Daily high plus 2% on the first purchase and 5% thereafter | Daily high plus 5%                                                                                                            |
| Above 120% and below 150%                    | Daily upper quartile plus 10%                              | Daily high plus 5% if the full lookback high occurred in the last 12 closes. Otherwise use the daily upper quartile plus 10%. |
| 150% or more                                 | Daily upper quartile plus 25%                              | Same                                                                                                                          |

Only a completed purchase uses the first-purchase allowance. Skipped offers cost nothing. Each sale must return the order plus its paid purchase fee, the current sale fee and **12% of the order**. After holding this lot for 60 hours the gain target drops to **5%**.

**Both can sell at a loss.** With 12 hours or less left, new purchases stop. With six hours or less left, a full sale may lose up to 25% of the order after fees. For a 2 XOR purchase and a network fee of 0.100020612589707326 XOR per swap, the three successive minimum sale outputs are 2.440041225179414652, 2.300041225179414652 and 1.700041225179414652 XOR. The comparison displays the initial minimum. Impact limits and minimum proceeds can still prevent a sale. Unsold DAI can lose more.

The paper clock runs from session start. The bot checks time remaining again after obtaining a quote and cannot trade at expiry. Each historical period or validation fold has its own fixed end one hour after its final hourly observation. The test applies the clock at the simulated fill and uses only completed prices for the signal. Changing the test length can change earlier trades. See the [comparison and cost sensitivity](reports/bots-xor-dai-round-trips.md).

### Swing premium and Swing return

These paper strategies check a new buy quote each completed hour without a position if the latest close is strictly below the configured ceiling. The default ceiling is 150% of the 168-hour mean. This only determines when to request a quote.

The reference is the upper quartile of completed closes, including the signal hour. Take the price at zero-based index `floor(3 × (count − 1) / 4)` in ascending order. Freeze that price before checking the quote. The minimum DAI output valued at this reference must cover the order, the current purchase fee, the reviewed sale fee and the extra percentage of the order shown below.

| High relative to low over the last 24 closes | Reference window | Swing premium     | Swing return      |
| -------------------------------------------- | ---------------- | ----------------- | ----------------- |
| Below 112%                                   | Full lookback    | 15% unless waived | 15% unless waived |
| At least 112% and below 150%                 | Last 24 closes   | 15%               | 15%               |
| At least 150%                                | Last 24 closes   | 20%               | 15%               |

On a narrow day, look at the most recent half of the window, normally 84 hours. Waive the extra 15% if the signal price has recovered at least 10% from that half's low or if its high is at most 85% of the full window's high. Both fees still have to be covered. A reference can remain out of reach.

Once a lot is open, check the minimum proceeds of a full sale every completed hour. Require the order, the actual purchase fee, the current sale fee and a gain on the order of **8% for Swing premium** or **2% for Swing return**. For 2 XOR with a network fee of 0.100020612589707326 XOR each way, the minimums are 2.360041225179414652 and 2.240041225179414652 XOR. Both resume looking for purchases after a sale while time and the fee budget allow. Neither forces a sale at the end. See the [paper results and limitations](reports/bots-xor-dai-round-trips.md).

### Active range and Range switch

Both strategies are paper-only. While flat, they request a buy quote when the last completed hourly price is strictly below the configured ceiling. By default this is 150% of the 168-hour average. The ceiling controls when to request a quote. The following checks determine whether to buy.

Freeze the reference at the signal close. The minimum quoted DAI output valued at that reference must cover the XOR order, the current buy network fee, the reviewed sell network fee and the entry cushion. Each percentage below is a share of the order. The minimum output already reflects the pool fee, slippage and price impact.

| Last 24 completed closes      | Active range                                              | Range switch                                                                                                               |
| ----------------------------- | --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| High below 115% of the low    | Upper quartile of the configured window, no extra cushion | Mean of that window. Add 5% if the last 72 hourly changes were flat or upward moves made up at most 40% of total movement. |
| High at least 115% of the low | Upper quartile of those 24 closes, plus 15%               | Upper quartile if the price rose over five hours, otherwise the median. Use those 24 closes and add 15% in either case.    |

For a percentile, sort the closes in ascending order and take the zero-based index `floor((count − 1) × percentile / 100)`. This uses an observed price even for an even count. A recovery to that price is uncertain.

With DAI in hand, both check the full sale every completed hour. Minimum XOR proceeds must cover the original order, its paid network fee, the current sell fee and a gain of **5% of the order for Active range** or **10% for Range switch**. For a 2 XOR buy with a network fee of 0.100020612589707326 XOR each way, the respective minimums are 2.300041225179414652 and 2.400041225179414652 XOR. Declining a quote costs nothing. The same limits on lot size, fees, impact and quote freshness apply as for Two-way dip.

Active range stops opening positions when the settled XOR balance reaches 110% of the starting allocation including its fee reserve, or 11 XOR from 10. The bot checks again before accepting a buy quote. Estimated proceeds from unsold DAI never count toward the target. This rule neither forces a sale nor resets on a calendar boundary. Range switch can continue trading within its fee budget.

### Checking the minimum output

**Two-way dip** checks a fresh sale quote on every completed hour with an open position. **Rebound target** checks only when DAI is above its moving average or has gained more than 15% in 12 hours. Neither places a resting order. Both are restricted to paper trading.

1. Record the mean in XOR per DAI at the signal. For a buy, value the minimum DAI output at that fixed mean. It must cover the order, the current buy network fee estimate, the reviewed sell network fee estimate and another 10% of the order. This buffer leaves room for exit costs and forecast error. The price may never return to the mean. Decline any lot larger than the full-sale limit set at creation.
2. For a sale, require minimum XOR proceeds of at least the order plus the recorded purchase network fee, the new sale network fee estimate and 5% of the order. At 2 XOR and 0.100020612589707326 XOR per leg the minimum is 2.300041225179414652 XOR. Each completed sale must recover its own costs. There is no lower bound on the value of an open position.
3. A rejected offer consumes the hourly signal with no trade and no charge. The comparison displays the number of skipped quotes and the sale minimum at the modeled fees. Price impact limits, reserve checks, quote freshness and other policy checks still apply.

`quote-target.ts` computes the thresholds in base units, rounding up. The paper controller checks the SDK's exact minimum before booking the virtual swap. The SDK rounds the slippage deduction down before subtracting it. Historical pool replays conservatively round retained output down. These can differ by one base unit. The paper bot requests a quote after the completed close becomes available. The replay models that quote with the **next** hourly reserves. Neither path uses future prices to set the threshold.

The paper wallet marks remaining tokens using reviewed sell costs and the latest price. The exact historical ledger uses the full position against each hour's reserves. Neither mark fabricates a sale or pays a network fee. The reviewed impact ceiling includes both observed quote directions, even for a zero-fill test, and remains capped at 20%. For all ten paper quote strategies, a valid quote above the impact limit skips the hour without a fill, a fee or a change in holdings. The next hour gets a fresh check. Invalid evidence and expired quotes still fail. The quote strategies keep their reviewed terms fixed. Create another paper bot to change those settings.

### Strategies using paired buy and sell levels

The five longer-window strategies consider selling the full lot when DAI rises more than 10% above the rolling average (7.5% for Patient dip) or gains more than 15% in 12 hours. This avoids repeated hourly purchases and a separate fee for selling a remainder. Existing position and spending limits still apply.

Before buying, the simulation prices both swaps at the decision hour's reserves. It requires enough remaining fee budget for both directions. It then scales the estimated XOR proceeds by the ratio of the configured sell and buy levels on a common average. That estimate must strictly exceed the order plus both network fees. A paper bot uses the reviewed directional fees and impact for this check. A moving average can fall, momentum can trigger an early exit and the next fill price can change. A qualifying entry can lose XOR.

Daily recovery and Patient dip also check the cost of the open purchase before acting on a sell signal. The historical replay uses that hour's full-lot pool proceeds after the sell fee, slippage, impact and network cost. These must cover the original order plus the buy network fee. Profit from a previous purchase cannot subsidize the current one. A passing signal still fills at the next hour, even if the price changes. A failed check can leave the bot holding DAI. The simulation always values remaining DAI at the estimated proceeds after exit costs.

The paper engine retains the open purchase's paid network fee and clears it on sale. It estimates the exit from the completed close and the reviewed sell-side deductions. Editing the rules or policy invalidates the review. Without the required evidence, new entries stop and existing holdings can still exit on a normal sell signal. These two strategies are paper-only in My Bots. **Edit this strategy** opens Strategy Studio with the order, thresholds and position policy intact. A rules-only Strategy Lab link could lose that policy and is omitted for all 15.

**Earlier tests** shows the preceding non-overlapping windows for the selected XOR → DAI row. Every complete earlier window with enough preceding history appears newest first. The summary counts periods ahead of and behind untouched XOR and periods without a fill. An open marker identifies results that depend on estimated liquidation. Each starts with fresh capital and uses the same size, costs, duration and liquidation convention. The displayed history does not enter the trading decision. See the [historical comparison](reports/bots-xor-dai-round-trips.md) for the earlier and recent results, higher costs, and a separate losing week.
