# Can a 10 XOR Smart wallet reach the profit goal?

SORA v2 · XOR/DAI · Development analysis · 22 December 2026 UTC

**Not today.** A wallet that knew every future price would gain in both currencies in 8 of 10 approved starts under the shipped order rules. In only 5 of 10 would a quarter of that hindsight profit be enough. In all five, XOR ended higher against DAI or less than 1% lower. The current reference captures about 5% of the hindsight profit. With today's lots, only the zero fee passes both goal thresholds among the five fee levels tested.

This study scores no trading rule and selects nothing. Every bound uses the future and **cannot be traded**. **What was fixed in advance.** The [protocol](protocol.md) and Amendments 1 and 2 were written before any run on market data. **Amendment 3 was not.** It defines the "shipped" costs in the headline and was written three minutes after the first market run had started, by the protocol's own time labels (11:47 and 11:50 UTC). The session transcript puts the gap at about two minutes. The log says that the run's output was unread, which a reader cannot check. Amendment 4 was written after the results were read. Everything that rests on Amendment 3 or 4 is **exploratory**: the shipped results from the panels, the list of routes to the goal, and every share of hindsight profit needed. The frozen stressed profile gives the same headline, 8 and 5 of 10.

[Exact results](summary.json) · [Experiment log](experiments.md) · [Corrections](#corrections-after-independent-verification)

## What limits profit

| Constraint        | Number                                                                                                                                                                                                                                     |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Network charge    | 0.100021 XOR per included order, so 0.200041 per round trip                                                                                                                                                                                |
| Pool size         | **81 XOR is typical, 65 XOR is a cautious case.** At the reference's 1,157 filled purchases the pool held 61.6 to 118.4 XOR, median 75.1. The median over the 36 distinct hours is 80.9. The ten approved starts opened with 75 to 118 XOR |
| Lot allowed today | 1.0002 to 1.1800 XOR                                                                                                                                                                                                                       |

| Fall in DAI per XOR needed, shipped costs  | 65 XOR, cautious |   75 XOR | 81 XOR, typical |
| ------------------------------------------ | ---------------: | -------: | --------------: |
| Largest lot today, 1.18 XOR                |       **20.98%** |   20.38% |      **20.09%** |
| Same after one failed sale                 |           26.42% |   25.85% |          25.58% |
| Same if it rose 5% before the retry        |           29.93% |   29.38% |          29.12% |
| Lot of 3 XOR                               |           20.12% |   18.67% |          17.95% |
| Smallest fall that can pay at any lot size |           19.03% |   17.98% |          17.44% |
| Lot size at that smallest fall             |         2.02 XOR | 2.17 XOR |        2.26 XOR |

With the best costs, the 1.18 XOR lot needs 19.02%, 18.62% and 18.43%.

The charge is large compared with the pool. A bigger lot spreads the charge but moves the price more, so size alone saves two to three points.

**Correction to the 8.30% figure.** The [architecture review](../smart-architecture/README.md) gives 16.36% for the current lot and 8.30% for 3 XOR and says that price impact is excluded. With shipped costs the 3 XOR lot needs **17.95%** in a typical 81 XOR pool and 20.12% at 65 XOR. With full sale depth it needs 14.81% and 16.31%.

| Lot, XOR              | 65 XOR pool | 75 XOR | 81 XOR | 100 XOR | 200 XOR | 1,000 XOR | No impact |
| --------------------- | ----------: | -----: | -----: | ------: | ------: | --------: | --------: |
| 1.18, today's maximum |      20.98% | 20.38% | 20.09% |  19.40% |  17.90% |    16.67% |    16.36% |
| 2                     |      19.03% | 18.02% | 17.54% |  16.36% |  13.77% |    11.62% |    11.08% |
| 3                     |      20.12% | 18.67% | 17.95% |  16.23% |  12.38% |     9.13% |     8.30% |
| 5                     |      24.88% | 22.67% | 21.57% |  18.88% |  12.73% |     7.36% |     5.94% |
| 8                     |      32.76% | 29.71% | 28.18% |  24.35% |  15.22% |     6.84% |     4.57% |

Shipped costs, two charges, one wallet. Both books lie on one constant product curve. Use the 81 XOR column for typical conditions and 65 XOR for a cautious plan. The no-impact column repeats the architecture review's definition and is not usable for planning, since price impact is more than half of what a 3 XOR lot needs in pools of 65 to 81 XOR.

## Cost profiles

| Name         | Haircut | Sale depth | Timing                                                          |
| ------------ | ------- | ---------- | --------------------------------------------------------------- |
| **Best**     | 25 bp   | full       | Same hourly observation                                         |
| **Shipped**  | 50 bp   | half       | Same hourly observation. A later order expires without a charge |
| **Stressed** | 50 bp   | half       | One hour later. _Archived stress semantics_                     |

The shipped app signs orders for 64 blocks. An order is included within about 414 seconds of its quote or expires unpaid. The one-hour paid failure in the archived replays cannot happen there. The frozen threshold decision still uses the stressed profile. The quarter-hour tape cannot show price moves inside 414 seconds.

## Hindsight bounds by start

One wallet, 14 days, today's lot and fee. Gains are in XOR on 10 XOR. The hurdle is the gain needed to beat both launch benchmarks.

| Start                    | XOR against DAI | Hurdle |        Best |     Shipped |    Stressed | Hurdle as share of shipped profit | Reference mean |
| ------------------------ | --------------: | -----: | ----------: | ----------: | ----------: | --------------------------------: | -------------: |
| 22 March                 |          −0.02% | 0.0019 |      0.8330 |      0.5680 |      0.5818 |                              0.3% |              0 |
| 31 May                   |          −0.65% | 0.0653 |      2.7857 |      2.2877 |      2.2889 |                              2.9% |        +0.0362 |
| 14 June                  |          −9.99% | 1.1101 |      1.4917 |      1.2849 |      1.3206 |                             86.4% |        +0.1912 |
| 28 June                  |         +11.73% |      0 |      0.2924 |      0.1931 |      0.1931 |                                0% |        −0.1152 |
| 12 July                  |         +23.56% |      0 |      0.7283 |      0.5163 |      0.5163 |                                0% |              0 |
| 26 July                  |         −11.52% | 1.3016 |      0.4475 |      0.3340 |      0.3340 |                  **out of reach** |        +0.0043 |
| 9 August                 |          −0.63% | 0.0635 |      0.0761 |      0.0458 |      0.0458 |                  **out of reach** |              0 |
| 23 August                |          −3.94% | 0.4105 |      0.7576 |      0.6672 |      0.6672 |                             61.5% |        +0.0532 |
| 6 September              |         +15.35% |      0 |      0.8294 |      0.5984 |      0.5984 |                                0% |        +0.0310 |
| 2 December               |          −6.89% | 0.7400 |      0.8268 |      0.7488 |      0.7488 |                             98.8% |        +0.1604 |
| **Total, 10 approved**   |                 |        |  **9.0686** |  **7.2442** |  **7.2950** |                                   |    **+0.3609** |
| **Attainable dual wins** |                 |        | **9 of 10** | **8 of 10** | **8 of 10** |                                   |                |
| _5 April, refused_       |         +78.50% |      0 |      3.0529 |           0 |           0 |                                   |                |
| _19 April, refused_      |         −35.80% | 5.5755 |      1.8126 |      0.0344 |      0.1219 |                      out of reach |                |
| _3 May, refused_         |          +6.84% |      0 |      1.8858 |      0.8883 |      1.2979 |                                0% |                |
| _17 May, refused_        |          −9.99% | 1.1096 |      2.2559 |      1.3345 |      1.6481 |                             83.1% |                |

A hurdle shown as 0 means any gain above zero. "Reference mean" is the hourly result per approved session, inactive sessions included. The shipped column (Amendment 3) and the hurdle share (Amendment 4) are exploratory. The share is arithmetic for today's lot, shipped costs and hourly prices. It is not a requirement on other designs.

- **Margin.** Seven of ten starts could also pay one more charge. The 2 December win clears its hurdle by 0.0088 XOR.
- **Concentration.** Without 31 May the shipped total is 4.96 XOR. Without the adjacent 31 May and 14 June starts it is 3.67, about half.
- **Partial sales.** They could raise the shipped total to at most 7.33 XOR. No additional start becomes a dual win.
- **Cross-check.** With the best costs, the number of hours with a profitable later sale matches the ten counts in the [execution study](../smart-execution-research/README.md).
- **Rounding.** Attainable integer receipts and the certified maximum differ by at most 32 base units here and 221 across all 450 cells below.
- **Stressed above shipped.** The 5% impact limit is judged at the signing book. A delayed order can therefore be larger than an immediate one.
- **The stressed bound is generous.** It may sign a sale before the price falls. The execution study only signed sales whose minimum was already profitable. That rule cuts the hours with a profitable purchase from 1,003 to 544 across the ten starts, and from 116 to 0 on 22 March.
- **Quarter-hour prices.** Only the 2 December start has them. The shipped bound rises from 0.7488 to 0.8625 XOR. Hourly bounds hold for policies that trade on hourly observations.
- **Overlapping starts.** Of 110 approved grants inside the 14 blocks, 76 had an attainable dual win with shipped costs. They are dependent and do not count as 110 pieces of evidence.

## How much is captured now

The [one-entry reference](../smart-second-entry/README.md) gained 64.970 XOR over 1,800 approved sessions with hourly replenishment and 67.103 with persistent impact. By start this matches [comparator.json](../smart-viability/comparator.json) exactly.

|                                                         | Hourly | Persistent |
| ------------------------------------------------------- | -----: | ---------: |
| Mean gain per approved session, summed over starts, XOR | 0.3609 |     0.3728 |
| Share of the best bound                                 |  3.98% |      4.11% |
| Share of the shipped bound                              |  4.98% |      5.14% |

No reference wallet beat the best bound for its start. For one user this is 0.036 XOR per 14-day session, or 0.36%. The median session gained nothing.

## Does the market move enough?

Yes. The moves are large, brief and hard to time.

- The largest 14-day fall in DAI per XOR was 22.5% to 59.2% across the ten approved starts, median 34.7%.
- With shipped costs, today's largest lot could pay in **32 of 140** disjoint 24-hour blocks. After one failed sale it was 18 of 140, and after two it was 5 of 140.
- For 7-day blocks the counts are 15, 11 and 8 of 20.
- In the best trade of each start, the book at the sale stayed unchanged for one hourly observation in seven of ten starts.

At the median fall, any lot from 0.42 to 11.7 XOR would have paid two charges. The trouble is recognizing the high and the low in time.

## What would have to change

**Exploratory.** Hypothetical cells for shipped costs (Amendment 3) over 14 days. Each cell shows starts with an attainable dual win, starts where 25% of hindsight profit is enough, and total hindsight profit in XOR. **Bold** meets both thresholds, at least 8 and 6 of 10. None is a recommendation.

**5% impact limits kept**

| Largest lot   |  Today's fee |          75% |          50% |               25% |              Zero |
| ------------- | -----------: | -----------: | -----------: | ----------------: | ----------------: |
| Today's band  |  8 · 5 · 7.2 |  9 · 5 · 9.9 | 9 · 5 · 13.4 |     10 · 5 · 18.1 | **10 · 7 · 25.4** |
| 2 XOR         | 9 · 5 · 10.5 | 9 · 5 · 13.3 | 9 · 5 · 16.6 | **10 · 6 · 20.8** | **10 · 7 · 27.7** |
| 3, 5 or 8 XOR | 9 · 5 · 10.9 | 9 · 5 · 13.7 | 9 · 5 · 16.9 | **10 · 6 · 21.2** | **10 · 8 · 28.0** |

**5% impact limits lifted.** These cells assume that the pool refills to its recorded state after each trade, even after lots of 5 or 8 XOR.

| Largest lot  |      Today's fee |              75% |               50% |               25% |              Zero |
| ------------ | ---------------: | ---------------: | ----------------: | ----------------: | ----------------: |
| Today's band |      8 · 5 · 7.3 |     9 · 5 · 10.0 |      9 · 5 · 13.6 |     10 · 5 · 18.3 | **10 · 7 · 25.9** |
| 2 XOR        |     9 · 5 · 13.6 |     9 · 5 · 16.4 |      9 · 5 · 19.5 | **10 · 6 · 23.6** | **10 · 7 · 30.1** |
| 3 XOR        |     9 · 5 · 18.3 | **9 · 7 · 21.0** | **10 · 7 · 24.2** | **10 · 8 · 28.1** | **10 · 8 · 34.3** |
| 5 XOR        | **9 · 6 · 21.7** | **9 · 8 · 24.3** | **10 · 9 · 27.5** | **10 · 9 · 31.4** | **10 · 9 · 37.4** |
| 8 XOR        | **9 · 8 · 22.7** | **9 · 9 · 25.3** | **10 · 9 · 28.4** | **10 · 9 · 32.3** | **10 · 9 · 38.2** |

- **Frozen decision.** The stressed profile and both thresholds were fixed in the original protocol. There the same cells pass, plus lots of 3 XOR or more at half the fee with the impact limits kept. Today's band again passes only at zero fee.
- **Lot size.** Raising the lot past about 2 XOR does almost nothing while the 5% limits stay. At half depth the sale limit binds first.
- **Fee mechanisms.** Halving the multiplier (0.100021 XOR per round trip) is the 50% column. A swap in and a resting limit order out (0.138613) lies between 50% and 75%. Two limit orders (0.077184) lie between 25% and 50%. With today's band, all three stay at 5 of 10 on the second threshold.
- **Length.** Seven days gives 6 of 10 dual wins with today's settings. Joining two starts gives 7 of 8 over 28 days, and a quarter of hindsight is enough in 4 of 8. Those windows overlap. They pass with today's band from half the fee down.
- **Share of hindsight profit (exploratory, Amendment 4).** Within these cells, winning both units in 6 of 10 starts would take 62% of hindsight profit with today's settings, 42% with 3 XOR lots and 20% with 3 XOR lots at a quarter of the fee. These figures describe three tested cells. They are not requirements for other designs. The reference captures about 5%. At a uniform 10%, no 14-day shipped cell passes 5 of 10, even with a zero fee.

All 450 cells are in `summary.json`, including 7 and 28 days and the best and stressed profiles.

## Risk of a larger lot

Loss in percent of 10 XOR if DAI per XOR rises after the purchase and the lot is then sold in a 65 XOR pool with shipped costs. Fees are included. In an 81 XOR pool the +10% column would be 3.7% for the 1.18 XOR lot and 14.2% for 5 XOR.

| Lot      | Cash floor needed |  +10% |  +20% |  +30% |  +50% | DAI worthless |
| -------- | ----------------: | ----: | ----: | ----: | ----: | ------------: |
| 1.18 XOR |             87.2% |  3.8% |  4.6% |  5.3% |  6.5% |         13.8% |
| 2 XOR    |               79% |  5.7% |  7.0% |  8.1% |  9.9% |         22.0% |
| 3 XOR    |               69% |  8.5% | 10.3% | 12.0% | 14.5% |         32.0% |
| 5 XOR    |               49% | 15.6% | 18.5% | 20.9% | 24.8% |         52.0% |
| 8 XOR    |               19% | 29.5% | 33.5% | 36.9% | 42.5% |         82.0% |

Over 14 days, the only cells that pass at today's fee use lots of 5 XOR or more without impact limits, **and they need a refilled pool**. A 5 XOR purchase alone moves DAI per XOR by 12.0% in a 75 XOR pool and 11.2% in an 81 XOR pool. The study takes the next recorded book as if that trade had not happened. A 5 XOR lot loses about four times as much as today's lot at every rise shown. Within a 14-day start DAI per XOR rose by 40% to 108% from its lowest to a later high.

**Today's band is almost closed.** The 20% fee-share rule sets the minimum lot at ten charges. The 87.2% cash floor sets the maximum. Both fit only while the balance is at least 11f/0.128 = **8.5955 XOR**. For a 10 XOR wallet, a charge above **0.116364 XOR** (16.3% higher) leaves no legal lot.

## How many wallets fit

All wallets buy the largest current lot from one book and sell into one book, first in, first out. The pair is each start's best in hindsight.

| Ten approved starts                      | Best costs | Shipped costs, exploratory |
| ---------------------------------------- | ---------: | -------------------------: |
| Wallets that break even, median (range)  |    4 (2–9) |                **2 (1–5)** |
| After one failed sale each               |  2.5 (0–8) |                    1 (0–4) |
| Wallets that also beat the DAI benchmark |    2 (0–7) |                    1 (0–4) |
| Starts where ten wallets gain in total   |    4 of 10 |                    2 of 10 |

With shipped costs, the fifth wallet in line needs a fall of about 46% in an 81 XOR pool and 51% at 65 XOR. The tenth needs about 68% and 76%. The frozen stressed profile gives the same medians (2, 1 and 1) and the same 2 of 10. When ten wallets take the same trades throughout a start, their average can be positive in 3 of 10 starts, and the last wallet never gains. Hourly replenishment raises these limits only if arbitrage refills the pool between orders. The best books usually lasted one or two hours.

## Formulas

P is DAI per XOR, X and T are the reserves at the purchase, U and V at the sale. a and b are the pool keep rates (about 0.994), h the haircut, δ is 1 for full and 2 for half sale depth. f is the charge, n the number of charges, K the required gain and q the lot.

1. **Proceeds.** R(q) = Aq/(1 + Bq), with A = abh²TU/(XV) and B = (a/X)(1 + δhT/V). _Proof:_ substitute the DAI bought, aqT·h/(X + aq), into the sale formula and collect q.
2. **Required fall.** The trade pays when the sale-side DAI reserve is at most V* = [√(δ²D² + 4bhXTD/c) − δD]/2, with D = haqT/(X + aq) and c = q + nf + K. On one curve UV = XT, so R ≥ c is a quadratic in V and P must fall by 1 − (V*/T)². In an infinitely deep pool this is 1 − abh²q/(q + nf + K).
3. **Largest affordable charge.** f_max = ⌊(R(q) − q − K)/n⌋.
4. **Lot size.** R(q) − q − nf − K ≥ 0 is a quadratic in q. It has a solution exactly when **√A ≥ 1 + √(B(nf + K))**. The best lot is (√A − 1)/B. The condition contains f only through B·n·f, which is roughly the charge divided by the pool. That ratio is the binding constraint.
5. **Failed sales.** Each failure adds one charge. A rise w before each of r retries multiplies the allowed price ratio by (1 + w)^−r.
6. **Both currencies.** With invested share φ and price ratio ρ = P_sale/P_buy for each cycle, a dual win needs Π(1 − φ + φ/ρ) > max(1, P_launch/P_end), before costs. Each factor is at most 1/ρ when ρ < 1. The falls harvested must therefore exceed the net fall, so **the wallet must avoid at least one rise**. One lot at 11.8% of the wallet cannot offset a 10% net fall unless P falls by about half.
7. **Partial sales.** Splitting one lot at one price recovers at most its impact loss R·δD/V and costs another charge. Two equal parts gain R·y/(2 + y), y = δD/V. In the best trade of each start the most this could add with shipped costs was 0.020 XOR.
8. **Queue.** Wallet k in line receives Aq/[(1 + Bq(k − 1))(1 + Bqk)]. Capacity is the largest k for which this exceeds q + nf + K.

**Cycles for a dual win.** With 1.18 XOR lots and no price impact, a 5% net fall (0.526 XOR) needs 9, 4 or 2 cycles when each cycle falls by 20%, 25% or 30%. A 10% net fall needs 18, 7 or 5. The 2 XOR fee budget allows 9.

**Largest affordable charge per order.** 1.18 XOR lot, 65 XOR pool, shipped costs, two charges.

| Fall in DAI per XOR |   5% |    10% |    15% |    20% |    25% |    30% |    40% |
| ------------------- | ---: | -----: | -----: | -----: | -----: | -----: | -----: |
| XOR per order       | none | 0.0173 | 0.0523 | 0.0917 | 0.1362 | 0.1870 | 0.3136 |

In an 81 XOR pool, falls of 10%, 20% and 30% support 0.0237, 0.0992 and 0.1960.

## Conclusions

1. **Is the goal attainable today?** No, for one wallet with today's lot, shipped costs and hourly prices. Two of ten starts were out of reach even with perfect foresight. In three more the hurdle was 61.5% to 98.8% of hindsight profit, which is an exploratory measure. That leaves about 5 of 10 starts in this data, and those follow the direction of XOR against DAI. It says nothing about designs that were not tested.
2. **What binds?** First the fixed charge relative to a pool that held 62 to 118 XOR when the reference bought. With today's lot the 87.2% cash floor comes next. Allowing 3 XOR lots alone raises the shipped hindsight total from 7.24 to 10.90 XOR, while lifting the 5% impact limits alone raises it to only 7.30. Once lots may exceed about 2 XOR, the 5% limits bind.
3. **Which changes would make hindsight profit large enough? Exploratory.** The four routes below are **alternatives**. None is a necessary condition. Every 14-day shipped cell that passed both thresholds follows one of them:
   - a zero charge with today's lots;
   - a charge of 0.025 XOR or less with lots of 2 XOR or more;
   - a charge of 0.075 XOR or less with lots of 3 XOR or more and no 5% limits;
   - today's charge with lots of 5 XOR or more, no 5% limits, at least about four times today's loss, **and a pool that refills after each trade**.

   At most, this says that one of these was needed on the tested grid of fees, lot sizes and impact limits, given these costs, 14 days and the 25% threshold. That threshold was fixed in the original protocol, but it is a convention and the list depends on it. **The list cannot rule out designs outside the grid and must not be used as a requirement list.** Sessions of 28 days already differ: today's lots pass there at half the fee.

   Passing is not a forecast of profit. By the post hoc measure of Amendment 4, winning in 6 of 10 starts at the mildest cell of each route would take 13% to 24% of hindsight profit. The reference captured about 5%.

4. **What is defensible now?** Trade rarely or stay out. Require a plausible fall of about 26%. That covers one failed sale of today's lot in pools of 65 to 81 XOR, where the need is 26.42% to 25.58%. Admit one or two wallets per book, an exploratory figure. Judge results per start. Do not promise a gain in both currencies. This is a consequence of the arithmetic and has not been tested as a rule.

## Limits of this study

- Ten approved starts from March to December 2026 are few, and two adjacent ones hold about half the hindsight profit.
- Books are exogenous. Large lots depend on this most. After a trade the simulator returns to the observed book as soon as history moves. A real pool would keep the wallet's own impact until someone trades against it.
- A signed minimum is computed from the observed book, without the wallet's own earlier impact. This can only raise the bound.
- The charge is assumed constant. A uniform captured share is a reading aid, since no policy captures the same share everywhere.
- The shipped profile was added after the first market run had started, and the share of profit needed after the results were read. Both are exploratory. Neither changed a frozen threshold.
- Lots above today's band, other fees and other lengths are hypothetical.

## Checks

Two complete passes with different partitions produced identical task files and an identical summary. The independent audit regenerated the same summary. All 42 tests pass under the guard, covering the pool simulator, exhaustive search, a trip-by-trip version of the hindsight program, rounding edges and the corrected figures below. ESLint and Prettier passed. The TypeScript comparison reproduced the 370 existing diagnostics and added none. Nothing under `src/` changed. The [access audit](experiments.md#access-audit) lists every command that departed from the final guard rules.

## Corrections after independent verification

22 December 2026. The [audit](../smart-viability/verification.md) regenerated the results and found faults in several sentences. Old and new wording is in the [log](experiments.md#response-to-independent-verification). No study code, result file, frozen decision or threshold changed. Two tests were added.

| Finding     | What was wrong                                                             | Now                                                                                                                                                               |
| ----------- | -------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 3           | Four alternative routes were each called "a necessary condition"           | Alternatives on the tested grid, not a requirement list. The hurdle shares are labelled the same way                                                              |
| 3, in part  | The audit says that the threshold behind the list was chosen after results | The 25% threshold is in the original protocol text, which still hashes to `4512bd2d…`. Only the "share needed" figures are post hoc                               |
| 14          | "Frozen before any market number was computed" left out Amendment 3        | Amendment 3 followed the start of the first market run. Results that rest on it or on Amendment 4 are exploratory                                                 |
| 15          | A 65 XOR pool was presented as the reference case                          | It is a cautious case. Falls at 75 and 81 XOR stand beside it. After one failed sale today's lot needs 25.85% and 25.58%, and a 3 XOR lot needs 18.67% and 17.95% |
| 17          | The refill assumption for large lots appeared only under Limits            | Stated beside each large-lot claim                                                                                                                                |
| Definitions | Three values of one required fall circulated without a rule                | 81 XOR for typical conditions, 65 XOR for a cautious plan, no-impact values not usable                                                                            |
| Own check   | The 5% impact limits were ranked ahead of the cash floor                   | For today's lot the cash floor binds first. The audit did not raise this                                                                                          |

## Reproduce

```sh
# Whole report in one process
node --import ./scripts/bots/smart-viability-guard.mjs --import tsx \
  scripts/bots/smart-breakeven-report.ts > summary.json

# Or in parts, then join
node --import ./scripts/bots/smart-viability-guard.mjs --import tsx \
  scripts/bots/smart-breakeven-report.ts --part DIR 0 3   # also 1 3 and 2 3
node --import ./scripts/bots/smart-viability-guard.mjs --import tsx \
  scripts/bots/smart-breakeven-report.ts --pack DIR > summary.json

NODE_OPTIONS="--import=$PWD/scripts/bots/smart-viability-guard.mjs" \
  node node_modules/vitest/vitest.mjs run --project unit-scripts \
  tests/unit/scripts/bots/smart-breakeven-{model,bound,frontier,report}.spec.ts
shasum -a 256 -c docs/reports/smart-breakeven/evidence.sha256
```

Code: [formulas](../../../scripts/bots/smart-breakeven-model.ts) · [hindsight program](../../../scripts/bots/smart-breakeven-bound.ts) · [price ranges](../../../scripts/bots/smart-breakeven-frontier.ts) · [report](../../../scripts/bots/smart-breakeven-report.ts)
