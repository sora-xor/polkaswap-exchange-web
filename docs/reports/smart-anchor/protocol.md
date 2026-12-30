# Smart XOR/DAI with conditional price recovery

SORA v2 · December 18, 2026 · Development protocol

One candidate, named **anchor** in the research files. The approved product strategy remains Smart v22. Use the same historical development inputs as the [recovery study](../smart-recovery/README.md), ending December 16 at 06:00 UTC. Keep the holdout and its metadata untouched. Before scoring, hash this protocol and all decision and scoring changes. No parameter search, new dates, alternate model selection or revisions after observing results. The five previously idle sessions and previous results are known. The first rejected quotes in those sessions informed the hypothesis that rebasing every future price move to a depressed entry can hide attainable exits. This is exploratory evidence.

## Market model

Use only the current executable quote, settled portfolio, previous receipt times and the trailing 503 closed hourly books available at decision time. Let X and T denote XOR and DAI reserves and R = sqrt(X/T). Estimate the slope ρ of a least squares regression of R[i+1] on R[i] with an intercept using the 502 transitions. Clip it to [0,1] and use 1 when the denominator is zero. This is refit from scratch per decision. Use fixed-point floors at 18 decimals for R, the slope and each successive power. All reserves, fees, amounts and utility comparisons use integer base units.

Keep the [prior full-horizon paths](../smart-recovery/protocol.md), with origins spaced by 24 hours, the original 47 signal warm-up closes, and daily origins ending no later than the decision. For origin s, lag h and current quote c, use the following formula before flooring the two reserves.

```text
w(h) = ρ ^ max(0, h − 1)         w(0) = w(1) = 1
g(h) = w(h) + (1 − w(h)) R[s] / R[c]
X′(h) = X[c] X[s+h] / X[s] × g(h)
T′(h) = T[c] T[s+h] / T[s] ÷ g(h)
```

This preserves the first hour's historical move for a stale purchase. Later the initial price displacement decays. At unit persistence the old rule is recovered exactly. When the weight reaches zero the projected price tracks the historical price level, up to rounding. The reciprocal adjustment preserves the previous relative liquidity path X′T′. No improvement in depth is inferred from a change of price alone. This is a hypothesis about conditional prices. Neither a stationary price process nor a calibrated probability model is assumed. Work on [finite deadlines and trading costs](https://arxiv.org/abs/1707.03498) and [AMM execution](https://arxiv.org/abs/2307.03499) motivates separating the deadline, price and reserve constraints. The formula and decision below are specific to this experiment.

## Order and decision

Keep every entry signal, approval, current quote check, delayed repeat constraint, signed minimum, 5% exit impact limit, fee budget and exit decision. In addition to the earlier ceiling, one-retry cash limit and minimum economic size, find the largest principal on the existing approved grid whose pre-slippage DAI quote H satisfies 19 H ≤ floor(min(T)/2), including the current quote in the minimum. Search only from half of the base through the original ceiling. Add it as an alternative if economic and distinct. This is a sizing option, with no guarantee of a whole exit at the future receipt. Keep the minimum of five times combined fees and recheck each candidate quote. Never resize a competing prequote or a pending swap.

Project each amount separately to expiry, including paid failures, partial sales and residual executable credit. Keep four branches for immediate or delayed inclusion at full or half sale liquidity. Require a positive total net outcome excluding the worst origin and at least one fully realized profitable sale in that same branch for that exact amount. This optimistic screening test can still admit losing trades. With prior receipts, also require a positive paired sum after excluding its worst origin at a qualifying depth. Pair immediate and delayed net outcomes by origin before exclusion. Weight delay by (observed inclusion hours + ½) / (receipt count + 1), including failures. If no size remains, stay in cash and reassess at the next signal. Otherwise rank eligible amounts only, largest first, using the [same paired utility](../smart-recovery/protocol.md) charging time underwater, duration, sale fee and squared depth of loss. A smaller size must improve on the largest eligible amount even after deleting its most favorable paired origin. Log all alternatives and eligibility.

## Evaluation

- Reproduce prior recovery and opening grant rows exactly, keep v22 unchanged and use the original eight economic and six recovery checks. Retain 14 disjoint fortnight starts including four cash refusals, 177 overlapping daily starts, 14 alignments, ten named stresses, 91 depth levels, 20 intrahour schedules, ten alternating clocks, 337 speed changes and the nine lifecycle interventions on each side. Separate idle, pending, fee-only and filled sessions. Report the fate of previously idle sessions, new idles and common starts.
- For a broad improvement over recovery require fewer idle starts, more filled starts, more fills and higher mean after-fee spendable XOR under immediate execution on both calendars. On those calendars also require no increase in failures, fee-only sessions, worst marked drawdown or unsold inventory and no decrease in mean after-fee cash or marked XOR under immediate, delayed and combined delay and half depth. Require strict reductions in failures and worst drawdown under at least one sustained delay on the disjoint starts. Report all tradeoffs. Require each selected order to pass its own cost check. No rewards for fee-only attempts.
- Retain 10,000 paired moving-block resamples at lengths one to four, 11 chronological comparisons with 502 hours of history, 336 grant hours and 24 embargo hours, and the final four-start diagnostic. Include this candidate and all eight identified previous trials in simultaneous sign reversals across ten scenarios and four outcomes, for 360 comparisons. Vary blocks from one through four starts and whole panels. Earlier searches outside this list remain unadjusted. The data have been reused. These checks cannot certify generalization or justify deploying this experiment.
