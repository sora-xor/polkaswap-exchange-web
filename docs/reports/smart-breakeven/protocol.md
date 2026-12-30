# Can a 10 XOR Smart wallet be profitable at all?

SORA v2 · XOR/DAI · Development protocol · 22 December 2026 UTC · Frozen before any empirical number was computed

This study derives the economics of a Smart round trip and computes hindsight upper bounds on every policy. It scores no trading rule, trains nothing and selects nothing. The [ground rules](../smart-viability/ground-rules.md) apply. Data comes only from `cohortPanels()` ([loader](../../../scripts/bots/smart-cohort-panels.ts)), ending 16 December 2026 at 06:00 UTC, and from the published development summaries. No holdout, network, wallet, `src/` or default changes.

**Known before freezing.** The published reports give the opening band, the 16.36% / 22.01% / 18.48% / 24.76% drops, the hindsight opportunity table by start, and the reference outcomes. Archived replay rows show pool reserves of roughly 60 to 70 XOR against 450 to 480 DAI. No clairvoyant wealth, frontier quantile, capacity figure or hypothetical cell had been computed.

## 1. Notation and accounting

P = DAI per XOR = T/X. C = 10 XOR. f = observed charge per included order. a = 0.994 and b = 1 − SELL_RATE/10²⁰ are pool keep rates, h the haircut multiplier (25 or 50 bp), δ = 1 for full and 2 for half sale depth, n the paid submissions of one round trip (2 plus failed sales), K the required surplus. Every token amount is a BigInt in base units and every receipt follows `priceCohortOrder` in [smart-cohort-book.ts](../../../scripts/bots/smart-cohort-book.ts), including its floors. Floats appear only in descriptive statistics of prices.

## 2. Formulas to validate

Each is implemented in integers and must agree with the pool simulator or with exhaustive enumeration in unit tests.

1. **Required move.** For books on one constant product curve, a lot of gross size q nets more than K after n charges exactly when the sale-side DAI reserve is at most V* = [√(δ²D² + 4bhXTD/c) − δD]/2 with D = haqT/(X + aq) and c = q + nf + K. The required drop in P is 1 − (V*/T)². With infinite depth it reduces to 1 − abh²q/(q + nf).
2. **Fee ceiling.** f_max = ⌊(R(q) − q − K)/n⌋.
3. **Size.** R(q) = Aq/(1 + Bq), A = abh²TU/(XV), B = (a/X)(1 + δhT/V). Viable sizes are the interval between the roots of −Bq² + (A − 1 − B(nf + K))q − (nf + K) > 0. The interval is nonempty exactly when √A > 1 + √(B(nf + K)). The best size is (√A − 1)/B.
4. **Failed sales.** r failures, each followed by an adverse rise w in P before the next attempt, multiply the required ratio at the first quote by (1 + w)^−r with n = 2 + r.
5. **Dual win.** W > C and W·P_T > C·P_0. For cycles with invested fraction φ_k and price ratio ρ_k = P_sale/P_buy, a dual win needs Π(1 − φ_k + φ_k/ρ_k) > max(1, P_0/P_T) even without costs. Hence Π 1/ρ_k > P_0/P_T is necessary: the harvested declines must exceed the net decline, so at least one rise must be avoided.
6. **Partial sales.** The gain of any split over the best single sale of the same lot is at most the whole sale's impact loss R·y, y = δD/V, minus one charge per extra order. Two equal pieces at one price gain R·y/(2 + y).
7. **Capacity.** With N identical lots on one book pair, first bought first sold, rank k receives R(kq) − R((k−1)q) = Aq/[(1 + Bq(k−1))(1 + Bqk)]. The capacity is the largest k whose proceeds exceed q + nf + K.

Scenario grid for these tables, all cells reported: q ∈ {10f, 0.128C − f, 2, 3, 5, 8} XOR; n ∈ {2, 3, 4, 5}; h ∈ {25, 50} bp; X ∈ {50, 65, 100, 200, 1000 XOR, unlimited}; δ ∈ {1, 2}; fee ∈ {100, 75, 50, 25, 0}% of observed; rank ∈ {1, 5, 10}; adverse rise after a failure w ∈ {0, 1, 2, 5, 10}%; adverse move for drawdown ∈ {10, 20, 30, 50}% and total loss of the lot.

## 3. Clairvoyant bound

One wallet, no competitors, each observed book exogenous. Knowing the full path, maximize terminal spendable XOR. A session is a sequence of whole round trips, because the v22 replay buys only when flat (`positionMode: round-trip`). Let M_k(i) be the greatest spendable balance while flat after book i using at most k cycles:

M_k(j) = max{ M_k(j−1), M_{k−1}(j), max over i < j and legal q of M_{k−1}(i) − q − 2f + R_ij(q) }.

Because the largest legal lot grows with the balance, more wealth is never worse, so tracking only the maximum is exact. Constraints:

- **Band lot:** 10f' ≤ q ≤ balance − f' − ⌈0.872·balance⌉, the cash floor with the peak at its most favorable value (equal to cash). Fees scale both ends. **Fixed lot m:** 10f' ≤ q ≤ m.
- Network budget: total charges at most 2 XOR, so k ≤ ⌊⌊2/f'⌋/2⌋. At zero fee, iterate until no cycle adds wealth.
- Buy and sale quotes each at most 5% impact (19·input ≤ reserve at the quote book), sale side at the stated depth.
- Delay d: an order included at book i was signed at book i − d with the minimum computed there at 50 bp, and is used only if the receipt at book i with the settlement haircut meets that minimum. No order can be signed before the launch observation. The next order needs a strictly later book.
- Ignored, which can only raise the bound: signals, reviews, confirmations, regime vetoes, the shock limit, target stops, and unfavorable peaks. Failed orders never help a clairvoyant.

Two numbers per cell: an **achievable** value from integer receipts, and a **certified upper** value from the real-valued concave maximum rounded up. Report the largest gap. A second **split** upper bound allows any number of partial sales at any later books: proceeds of the lot at most the larger of the best whole sale less one charge and the impact-free value at the best later price less two charges.

Persistent impact equals hourly replenishment for this single wallet: if reserves have not moved since the purchase no round trip can profit, and once they move the simulator returns to the observed book.

**Today's constraints.** Band lot, observed fee, 14 days, h ∈ {25, 50}, δ ∈ {1, 2}, d ∈ {0, 1 hour}, on all 14 starts. On the quarter-hour tape (only the 2 December start): d ∈ {0, 15 minutes, 1 hour} with the same h and δ. Two named profiles are used elsewhere: **best** (25 bp, full depth, no delay) and **stressed** (50 bp, half depth, one hour).

**Hypothetical grid.** Fee {100, 75, 50, 25, 0}% × lot {band, 2, 3, 5, 8 XOR} × length {7, 14, 28 days} × profile {best, stressed} × 5% impact limit {kept, lifted}. 7 days is the first 168 observations of a start. 28 days joins two consecutive starts in one panel. Those windows overlap and are reported with that note. Every cell is reported and none is a policy.

**Herd.** All N ∈ {1, 5, 10} wallets take the same legs on the same books. Report the average wallet (B multiplied by N) and the last wallet (rank N on both legs).

**Per start and cell:** best terminal spendable XOR; surplus M − C; the dual hurdle H; whether M − C > H; cycles in the optimum (fewest among ties); fewest cycles reaching a dual win; buy hours with at least one profitable later sale, and the distinct reserve pairs among them; whether the dual win survives one more charge. **Across starts:** attainable dual wins out of the ten approved starts, the refused four separately, sum, median and minimum of surplus, and leave-one-start-out.

**Consistency check.** No resolved reference wallet should exceed the best-profile bound for its start, except where peers' purchases moved the book in its favor. Report any that do.

## 4. Capture and plausible fractions

Reference capture = mean spendable change per approved session of the [one-entry reference](../smart-second-entry/README.md) divided by the clairvoyant surplus, by start and book, from `docs/reports/smart-viability/comparator.json` if it exists, otherwise from the archived replay, reconciled to the published totals of 64.970013 and 67.102659 XOR. For each cell report the approved starts in which κ × surplus > H for κ ∈ {10, 25, 50, 100}% and for the measured aggregate capture.

A cell **supports the goal** when, in the stressed profile, (G1) a dual win is attainable in at least 8 of 10 approved starts, and (G2) κ = 25% of the surplus still beats the dual hurdle in at least 6 of 10. These thresholds are descriptive definitions fixed here. Passing them is necessary for a consistent dual-unit product and never sufficient.

## 5. Opportunity frontier

For each start and horizon in {1, 2, 3, 6, 12, 24, 48, 72, 168, 335} hours, report the largest peak-to-trough and trough-to-peak move of P. For horizons {24, 48, 72, 168, 336} split each start into disjoint blocks and count blocks whose largest within-block drop pays for a cash-maximum lot, tested on the actual books, for n = 2, 3, 4 under both profiles without delay, and for the hypothetical fee and lot levels at n = 2. Report the block's own start count next to every block count. Also report total upward and downward variation of ln P per start at hourly and 24-hour steps. Hours are never treated as independent.

Secondary: today's two profiles on all 177 overlapping grants, reported as counts per primary block and labelled dependent.

## 6. Capacity

For each approved start take the pair with the greatest single-lot net at the cash maximum in each profile. Report the last rank that breaks even in XOR (n = 2), after one failed sale (n = 3) and with the start's dual hurdle, the total group surplus by N, and how many consecutive hours each of the two books stayed unchanged. Persistent impact gives the rank limit once per unchanged book. Hourly replenishment multiplies it by at most the shorter run length.

## 7. Reporting

Group by start. Counts carry denominators. Leave out each start and each adjacent pair. Keep hypothetical cells labelled. Later changes are dated amendments below this line.

---

**Amendment 1, 22 December 2026, before any run on market data.** Found while testing the code on synthetic paths.

1. The recursion in section 3 writes M_{k−1}(i). The constraint list requires the next order to use a strictly later book. The code follows the constraint: a purchase at book i starts from the balance after book i − max(1, d), and from C before the first cycle.
2. The impact-free split bound is very loose for lots above 2 XOR. Add a Lagrangian bound on partial sales. Value each DAI bought at λ XOR, let every later book contribute its best sale at that price less one charge, and minimize over λ. Weak duality makes every λ an upper bound for any number of parts. It keeps the 5% limit per part when the cell does and ignores missed orders. Report the smaller of the two partial-sale bounds, for today's cells and for every hypothetical cell.
3. Herd figures use the costs of both profiles without delay, because the minimum signed by a queued wallet depends on peers the bound does not model.
4. A 28-day session joins the 336 observations of two consecutive disjoint starts whose timestamps are contiguous. The launch approval is the first start's.

**Amendment 2, 22 December 2026, before any run on market data.** Display grids for the closed-form tables that section 2 describes without listing values. The sustainable fee uses moves of 5, 10, 15, 20, 25, 30 and 40% on one curve. The dual hurdle uses net declines of 1, 2, 5, 10 and 20% with cycle declines of 20, 25 and 30%. The smallest viable size uses the 25%, 50% and 75% quantiles across the ten approved starts of the largest 14-day peak-to-trough drop, at the median launch reserve, with n = 2, 3 and 4. The reference by start comes from the control rows of the archived one-entry replay, which reproduce both published totals to the last base unit.

**Amendment 3, 22 December 2026, 11:50 UTC.** The first run on market data had started at 11:47 and none of its output had been read. Two facts came from the [architecture review](../smart-architecture/README.md) through the orchestrator, checked against `src/features/bot-trading/live.ts` (era of 64 blocks, requote after signing).

1. The shipped app signs orders that expire after 64 blocks, 384 seconds. An order is included within about 414 seconds of its quote or expires without a charge or a fill. The one-hour delay with a paid failure cannot occur there. The frozen one-hour cells stay and are labelled **archived stress semantics**.
2. Add a third named profile, **shipped**: 50 bp, half sale depth, inclusion in the same hourly observation as the quote. An order that would arrive later is an uncharged expiry, which a clairvoyant never uses. Run it through the whole hypothetical grid and the crowding section, and report G1 and G2 for it beside the frozen stressed decision, which it does not replace. The no-delay stressed costs in the frontier and herd sections are this profile and take its name. On the quarter-hour tape the shipped reading is inclusion in the same or the next step, so both d = 0 and d = 15 minutes apply. That tape cannot resolve price moves inside 414 seconds.
3. The network charge is flat per submitted swap and does not depend on size or outcome. Mapping of named mechanisms onto the frozen fee grid, without new cells: halving the fee multiplier is the 50% column (0.100021 XOR per round trip). A swap in with a resting limit order out (0.138613, no charge on a failed sale) lies between 50% and 75%. Two limit orders (0.077184) lie between 25% and 50%. All are hypothetical.

**Amendment 4, 22 December 2026, 12:28 UTC, after run 5 was read.** Post hoc and descriptive. Each cell also reports the smallest share of hindsight surplus that wins both units in 50%, 60% and 80% of its approved starts. It is arithmetic on numbers already reported, H divided by M − C, because the frozen κ steps hide where the starts divide. It changes no definition, threshold or decision.
