# Super Smart · Dynamic on XOR/DAI

**15 December 2026, 09:00 UTC (18:00 Tokyo).** The latest 14-day replay starting at 2 XOR ended with **11.766921 XOR**, compared with 11.573213 at a fixed 2 XOR. The two runs made five profitable round trips at identical times. Only the second purchase increased. More trading occurred over earlier overlapping tests. The extra exposure raised the latest maximum drawdown from 3.13% to 3.50%.

This is a paper experiment on SORA v2. Choose **Bots → Try a strategy → XOR → DAI → Super Smart · Dynamic**, or use Strategy Studio. The starting size and maximum appear before review. No existing bot gains a larger allowance. Smart remains the default. No real fees were generated. Accumulating XOR can still mean a loss in DAI or fiat value.

## What changed in the latest fortnight?

Each independent session started with 10 XOR, including 2 reserved for network fees. This window uses 336 closes from 1 December 10:00 through 15 December 09:00 UTC. Both versions use the same historical pools and fill assumptions. Net results subtract both network fees, both pool fees, price impact and slippage. All latest sessions finished without DAI.

| Starting order | Dynamic maximum | Fixed gain | Dynamic gain | Trips each | Higher-cost fixed gain | Higher-cost Dynamic gain | Higher-cost trips, fixed → Dynamic |
| -------------- | --------------- | ---------- | ------------ | ---------- | ---------------------- | ------------------------ | ---------------------------------- |
| 1 XOR          | 1.5 XOR         | +0.561961  | +0.615310    | 2          | 0                      | 0                        | 0 → 0                              |
| 2 XOR          | 3 XOR           | +1.573213  | +1.766921    | 5          | +1.249284              | +1.418559                | 2 → 2                              |
| 3 XOR          | 4.5 XOR         | +2.515610  | +2.751698    | 5          | +1.884823              | +2.352831                | 4 → 3                              |

The first 2 XOR sale earned 0.878722475534524337 XOR. At the next qualifying signal, 75% of that gain rounded down to 0.659041856650893252 XOR. The larger purchase on 2 December at 21:00 UTC returned 0.721873 XOR net on 5 December, up from 0.528165. The three remaining orders returned to 2 XOR. This single change accounts for the entire **+0.193708 XOR** difference. Both runs paid 1.000206125897073260 XOR in network fees. The [fill ledger](bots-xor-dai-super-smart-sizing-fills.csv) records every completed lot.

**How much came from more capital?** Dynamic bought with 10.659042 XOR in total over five sequential purchases. Spreading that total evenly across the same five entry and exit times, allocating the last two base units to the earliest orders, gives +1.710041 XOR. The remaining 0.056879 XOR is attributable to the uneven allocation in this decomposition. At higher costs, spreading the total equally over the two actual trades gave +1.472319, beating Dynamic. This calculation uses future trade times and total turnover. As a separate diagnostic, a fixed 2.131808371330178650 XOR strategy choosing its own trades earned +1.597290 at standard costs. A fixed 3 XOR earned more than the 2 XOR starting strategy, but risked 3 XOR on its very first purchase.

**Why no sixth sale?** An offline dynamic program tried one position at a time, one hour minimum between fills, positive net trades, whole sizes from 1 through the selected ceiling, the reviewed impact and fee budgets, and no purchases in the last 12 hours. For an eligible purchase at hour $i$ and sale at $j$, the candidate value for $k$ trips is the value of the best $k-1$ trips ending before $i$ plus the proceeds at $j$ less the principal and both fees. The recursion also permits skipping a trade. At a fixed 2 XOR the maximum with five profitable trades was +1.573213 and with six it was +1.427923. Six trades can be profitable at other sizes. The discrete bound does not cover arbitrary fractional orders. The running bot never sees this calculation. An aggressive trial using an early 1% sale threshold closed six profitable lots but earned only +1.38068.

**Latest week.** Starting at 2 XOR, both policies gained 0.012264 at standard costs and stayed idle at higher costs. Even the hindsight search found no profitable higher-cost pair at whole sizes 1 through 4. At 3 XOR both policies lost **0.458785 XOR** under those higher costs. Of 25 adjacent fortnight cutoffs at 2 XOR, Dynamic improved 15, tied nine and did worse once. At the worst of those cutoffs, Dynamic earned 0.383632 XOR less.

## Sizing and risk model

A completed [Super Smart signal](bots-xor-dai-super-smart-duration.md) supplies the prices used for sizing. At that signal, let $B$ be the initial order, $M=\lfloor 3B/2\rfloor$ the approved maximum and $G$ settled XOR above the initial balance before opening another lot. All amounts are integers in XOR base units. On the first purchase or with nonpositive gains, use $B$. Otherwise compute

$$
Z=\min\{M, B+\lfloor 3G/4\rfloor\}, \qquad 4G\ge Z.
$$

Only an order satisfying that inequality can expand. This budgets the permitted 25% final settlement loss against already realized gains. The calculation cannot protect an open lot whose sale is unavailable. An accepted larger order risks additional capital. The remaining 25% of realized gains is excluded from the increase.

With $p$ the last completed XOR per DAI close, $H$ the highest close in the selected window, and $S$ the largest lower member of any adjacent pair in the last 24 closes, expansion also requires $5S\ge6p$, $H<2p$ and $10p>7p_{t-48}$. The widest ordinary entry cushion, 25%, combined with $2G\ge B$ returns the order to $B$. These are empirical filters. Repeated quotes can be stale. The [implementation notes](../bots-quant-loop.md#super-smart--dynamic) cover time cutoffs and paper review.

The later quote must admit exactly that input. It checks actual fees, the expiry clock, minimum output, portfolio availability, lot cap and 85% of the approved impact ceiling. No second amount is tried on rejection. In the last day the bot skips a repeat if the close has already recovered to both the 24- and 48-hour marks. On a qualifying enlarged repeat held 12 through 24 hours inclusive, a 2% net sale can lock in a gain. Existing lower break-even and settlement targets take priority. The next successful sale returns the entire purchased DAI lot. The recorded principal and the actual purchase fee survive a restart. No mark or future quote increases the spending limit.

### Why a larger order can help or hurt

Let $x,y$ be entry reserves, $Y$ the DAI reserve on a hypothetical exit, $P$ the exit price in XOR per DAI, $a$ the buy pool retention, $b$ the buy slippage retention, $d$ the compounded exit retention and $F$ the two fixed fees. For principal $z$ the continuous XYK approximation gives

$$
q=\frac{a b y z}{x+a z},\qquad
A=\frac{x}{a b y},\qquad T=\frac{1}{b y}+\frac1Y,\qquad
g(z)=\frac{dPz}{A+Tz}-z-F.
$$

For a target gain $hz$ the required recovery price is $((1+h)z+F)(A/z+T)/d$. It reaches its minimum at $z^2=FA/((1+h)T)$. For $v>u>0$ the larger order needs a lower recovery price exactly when $FA>(1+h)Tuv$. The larger order earns more at a given recovery price exactly when $dPA>(A+Tu)(A+Tv)$. These are different objectives. We checked the identities in 2,304 rational examples. The future $P$ and $Y$ are unknown. This diagnostic motivates limits and depth tests. The paper simulator uses the realized-gain rule and exact rounded quotes.

## Earlier periods and uncertainty

The two separate hourly histories span 1 March 01:00 to 20 September 00:00 UTC (4,872 closes) and 2 November 13:00 to 14 December 12:00 UTC (1,008 closes). The gap is excluded. Earlier closes within each panel can warm the 168-hour signal. A close used in a decision cannot also fill that decision. The projections use 20% as the absolute impact ceiling before the policy's additional bid restrictions.

| Standard 2 XOR starts   | Mean cash gain, fixed → Dynamic | Completed trips | Losing sales | Losing sessions after valuing DAI | Idle      |
| ----------------------- | ------------------------------- | --------------- | ------------ | --------------------------------- | --------- |
| 5,210 hourly fortnights | 0.951932 → 0.981263             | 16,291 → 16,421 | 140 → 139    | 10 → 10                           | 0 → 0     |
| 5,546 hourly weeks      | 0.426458 → 0.431333             | 8,778 → 8,770   | 185 → 185    | 86 → 86                           | 338 → 338 |
| 219 daily fortnights    | 0.967693 → 0.996466             | 689 → 695       | 2 → 2        | 0 → 0                             | 0 → 0     |
| 233 daily weeks         | 0.438773 → 0.444602             | 372 → 372       | 2 → 2        | 0 → 0                             | 15 → 15   |
| 17 separate fortnights  | 1.034858 → 1.034487             | 56 → 56         | 1 → 1        | 0 → 0                             | 0 → 0     |

For 2 XOR, the daily fortnight comparison had 23 improvements, 188 ties and eight declines. In the hourly sample, average paid network fees per fortnight rose from 0.625503 to 0.630495 XOR. At 3 XOR, hourly losing sales increased from 141 to 144. These overlapping starts often recycle the same trades. The 17 separate fortnights end at the panel boundaries and include three improvements, 13 ties and one decline. Summing returns across restarts would misrepresent what one wallet could earn.

Within each panel we resampled circular blocks of consecutive paired daily differences, preserving each panel's length, with 10,000 draws and seed 20261215. The mean fortnight improvement was +0.028773 XOR. The central 95% ranges were **−0.009898 to +0.090344** for 14-day blocks and **−0.009721 to +0.092099** for 28-day blocks. Both include zero. Selecting the rule after many experiments introduces further uncertainty. The search used the latest fortnight during development. It provides no blind holdout.

The [session metrics](bots-xor-dai-super-smart-sizing-sessions.csv) include marked returns and the mean of the lowest 5% with fractional weighting. Average log growth uses $\log(1+v/10)$ for each marked XOR gain $v$. The adverse column shifts 10% of the empirical distribution to its worst outcome. This measures sensitivity within the observed sample. It cannot model unseen losses. The [daily changes](bots-xor-dai-super-smart-sizing-changes.csv) show every change to cash, inventory valuation, completed trades or order size. In the sessions file, `shift` means the 25 neighboring cutoffs, `fixed` means separate periods, and `latest` refers to the single December cutoff. Volume sums XOR input and XOR sale output, with fees reported separately.

### Which rule changed the results?

We repeated each standard-cost 2 XOR replay at the common 20% impact ceiling. Each row adds a rule to the row above. The [component comparisons](bots-xor-dai-super-smart-sizing-components.csv) include other starting amounts and costs. The two intermediate rules are offline diagnostics.

| Rules in effect                             | Latest 14 days, net XOR | Mean cash gain across 219 fortnights | Round trips | Losing sales |
| ------------------------------------------- | ----------------------- | ------------------------------------ | ----------- | ------------ |
| Fixed Super Smart                           | +1.573213               | +0.967693                            | 689         | 2            |
| Dynamic entry restrictions, fixed size      | +1.573213               | +0.967693                            | 689         | 2            |
| Add larger repeat orders                    | +1.766921               | +0.981658                            | 683         | 2            |
| Add the 2% target on qualifying larger lots | +1.766921               | +0.996466                            | 695         | 2            |

The larger second purchase explains the latest improvement. Across the 219 historical starts, sizing alone reduced the number of completed trades by six. The earlier sale rule added 12 back. That rule also cost some upside. Across the 17 separate fortnights the mean fell from +1.039304 with sizing alone to +1.034487 with the earlier sale rule. In the CSV, `base_only` suppresses expansion and `sizing` enables expansion with the ordinary sale targets. The `loss` column counts losing sessions after marking DAI.

To check sensitivity to the calendar, we shifted each panel's end back by zero through 13 days and worked backwards in complete, separate fortnights. Each schedule had 15 to 17 starts. The mean Dynamic advantage ranged from −0.016212 to +0.063481 XOR. Ten schedules improved and four deteriorated. Different schedules share history. They cannot be counted as 14 independent experiments.

## Execution tests and attribution

Standard fills pay 0.100020612589707326 XOR on each leg, a 0.6% pool fee on XOR and 0.5% slippage on output. Higher costs use 0.125025765737134158 XOR per leg and 1% slippage. These are frozen scenarios. The latest paper review may quote different charges. The 2 XOR fee budget supports at most nine or seven completed trips at these respective costs.

We also estimated what the paper review would have allowed before each session. There are 219 weekly and 191 fortnightly starts with a preceding window of equal length. The previous projection and a paired quote at the first signal determine each limit. The review quotes the fixed order or Dynamic maximum. This changes the ceiling and can affect even the base-sized orders. Both policies buy at most once per observed signal. All sales face the full approved ceiling. In the [execution file](bots-xor-dai-super-smart-sizing-execution.csv), `own` means separate reviews, `old` applies the fixed ceiling to both, `new` applies the Dynamic ceiling to both, and `wide` applies 20% to both. The 85% Dynamic bid allowance applies in every case. Standard Super Smart uses 90% or 95%.

| Standard costs at 2 XOR, one hour to fill | Fixed cash per start | Dynamic cash per start | Completed trips | Losing sales | Idle starts |
| ----------------------------------------- | -------------------- | ---------------------- | --------------- | ------------ | ----------- |
| 191 fortnights, separate reviews          | +0.911293            | +1.001216              | 577 → 605       | 2 → 2        | 0 → 0       |
| 191 fortnights, fixed ceiling for both    | +0.911293            | +0.939008              | 577 → 576       | 2 → 2        | 0 → 5       |
| 191 fortnights, Dynamic ceiling for both  | +0.992642            | +1.001216              | 614 → 605       | 2 → 2        | 0 → 0       |
| 219 weeks, separate reviews               | +0.401619            | +0.449814              | 332 → 354       | 2 → 2        | 15 → 10     |

A substantial part of the activity difference comes from the review. Under the Dynamic ceiling for both, the weekly cash advantage reversed. The higher-cost 2 XOR comparison with separate reviews improved from +0.588743 to +0.679885 XOR per fortnight, with 364 → 397 trips and 34 → 27 idle starts.

- **Delay.** At two hours to fill, the separately reviewed standard 2 XOR fortnights had 560 → 580 completed trades and two → four losing sales. Both had ten unsold positions and five losing sessions after marking DAI. The two-hour test uses an hourly signal stream and skips signals preceding a fill.
- **Thin pools.** Reducing both reserves to 50% after review preserved historical signal prices. Over 219 standard weeks with 2 XOR, mean cash deteriorated from −0.008930 to −0.019446 and losing sessions from ten to 16. No enlarged order was filled. The different reviewed ceiling alone can add risk. At 75% depth, losing sessions fell from 22 to 19.
- **Large orders.** At 3 XOR and higher costs, 191 separately reviewed fortnights averaged +0.897434 → +0.884909 XOR in cash. Marked gains rose to +0.926156 from +0.907213, while unsold lots rose from one to four and losing sessions from one to three. None of the four unsold orders had expanded. Estimated sale value can include an exit the actual policy would reject.

The independent SDK calculation agreed with all 9,233 accepted Dynamic fills and 6,454 sampled rejected quotes in 3,084 paper scenarios. A second accounting implementation matched the product's 7,452 chronological projections and 22,172 fills. SDK and projection round at slightly different steps and may differ by the last base units. None of these simulations contains the intrahour path, competing order flow or the lasting effect of a hypothetical trade on subsequent reserves.

## Literature review and alternatives

The following work informed the model and its tests. Several recent studies are preprints. None establishes an XOR/DAI return.

- **Fixed costs and price impact.** Adams and colleagues measured the trade size dependence of network fees, price impact and slippage on two Uniswap markets in [Don't Let MEV Slip](https://arxiv.org/abs/2309.13648). [Optimal Routing for Constant Function Market Makers](https://arxiv.org/abs/2204.05238) and [Optimal Routing across Constant Function Market Makers with Gas Fees](https://arxiv.org/abs/2603.02844) address routing with fixed costs. They motivate evaluating no trade separately. Their venues and routing assumptions cannot supply an expected XOR return.
- **Execution over time.** [Optimal execution on Uniswap v2/v3 under transient price impact](https://arxiv.org/abs/2601.03799) studies liquidation with changing liquidity. It motivated stressing both reserves after review. We use a constant reduction in liquidity to test sensitivity. It cannot estimate how impact recovers between blocks.
- **Exposure and drawdown.** [Risk-Constrained Kelly Gambling](https://arxiv.org/abs/1603.06183) and [On Drawdown-Modulated Feedback Control in Stock Trading](https://arxiv.org/abs/1710.01503) examine the relation between trading exposure and risk budgets. Our realized-gain constraint is a separate deterministic rule. It inherits no probability guarantee from those models. There is too little independent trade history to estimate stable win odds and adopt a full Kelly allocation.
- **Model uncertainty.** [On Cost-Sensitive Distributionally Robust Log-Optimal Portfolio](https://arxiv.org/abs/2410.23536) considers log growth under cost and distribution uncertainty. [Conformal Kelly](https://arxiv.org/abs/2608.01494) illustrates why well-calibrated intervals need not yield useful trading results. We evaluated cash, log growth, lower-tail outcomes, execution and inactivity together. The contamination test above is simpler than a full distributionally robust portfolio optimizer.

**Negative results.** Increasing every repeat by half of realized profits up to the same ceiling reduced the latest standard 2 XOR gain to about 1.28572 and caused one losing sale. Automatically reinvesting all gains left DAI unsold in the higher-cost replay. We tried different percentages, discrete increments, sustained prices, elapsed-time exits and impact limits. Several hundred combinations were considered. The retained rule is exploratory. A useful next test would freeze these settings before collecting consecutive new sessions, retaining rejections and open inventory.

## Reproduction

The [SORA v2 Pi indexer](https://pi.soramitsu.io/graphql) returned 22 consecutive completed observations for each of seven assets. All 21 overlapping closes matched the previous capture. The [new fixture](../../tests/fixtures/bot-trading/xorDaiSuperSize20261215.json) records block 28,732,316 and the response SHA-256. The [latest replay tests](../../tests/unit/features/bot-trading/quant-round-trip.spec.ts) check the exact purchased amounts and net outcomes. The [quote tests](../../tests/unit/features/bot-trading/quote-target.spec.ts) include sizing boundaries, sale timing, fees and impact. Run these offline with Node 26 and the pinned Yarn version.

```sh
yarn vitest run --config vitest.config.mjs --project unit tests/unit/features/bot-trading/{quote-target,quant-round-trip,engine,QuantPractice,QuantStudio}.spec.ts
```
