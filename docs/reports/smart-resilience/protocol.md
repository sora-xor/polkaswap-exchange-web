# Smart XOR/DAI opening bids and profitable sales

SORA v2 · December 18, 2026 · Development protocol

Freeze one alternative called resilience before replay. Compare first with [patience](../smart-patience/README.md), then with the liquidity limit alone (nativeNow), the earlier forecast with that limit (anchorNow) and production Smart v22. No live changes, holdout access, metadata inspection, parameter search or revision in response to scores. Use only the two previously exposed development panels ending December 16 at 06:00 UTC. Historical failures, sale feasibility and counts of positive trailing half-depth quotes at the old first bids were already examined. Treat all results as exploratory.

## Hypothesis

A profitable price in isolation can be gone by inclusion. Test whether requiring evidence of a complete quote and settlement at reduced liquidity before taking inventory helps under sustained delay. Also let a stable bid qualify when there have been many economically usable sales. The separation of submission and inclusion is motivated by [Trading in CEXs and DEXs with Priority Fees and Stochastic Delays](https://arxiv.org/abs/2602.10798). This replay has one order outstanding and cannot purchase faster execution. No empirical parameters transfer from that paper.

## Fixed decisions

Keep the existing review, fee budget, final 24-hour opening restriction, 87.2% cash reserve after entry, buy impact and 5% sale limit, recovery checks, signed haircut and existing [size candidates](../../../scripts/bots/smart-timing-capacity.ts). Keep the half-depth liquidity limit on this book and all 502 one-step reserve projections. Evaluate each distinct admissible candidate in descending order. A rejected ceiling no longer rules out a smaller initial bid on an ordinary fresh quote. Never resize a competing prequote in place. Existing retry, repeat and pending-receipt restrictions continue to apply.

For an opening spending q XOR with signed minimum H DAI, halve both reserves of each of the 503 trailing hourly books with integer floors. For half reserves X and Y require 19 H ≤ Y. Compute signed proceeds S by flooring HX/(Y+H), then applying the sale pool charge and the 50 bp haircut with separate floors. An inadmissible sale scores zero. Count a quote only if S strictly covers q, both network fees and any paid opening failure, and the next completed book's S is at least as large. Require two such quote hours at least 24 hours apart so a single short burst cannot qualify a purchase. These are historical feasibility checks at the guaranteed inventory. A better buy receipt could deliver more inventory. Neither future depth nor future profit is assured.

The [private overlay](../../../scripts/bots/smart-resilience-ledger.patch) exposes the existing recovery floor separately from Smart's combined bid. An alternative first bid may miss the combined price signal only if it clears that floor, all other gates, and the following two tests.

- The same size priced at the preceding completed book and the fresh quote must agree to within 50 bp of the smaller minimum. Use the full hour because no receipt exists yet.
- At least a quarter of all 168 most recent hourly pairs must also cover one extra failed sale fee. The upper quartile uses Smart's weekly horizon. Pairs overlap. They do not represent independent trials.

Never substitute a historical output for the signed minimum. Log an alternative separately and omit the ordinary Smart bid label. No decision reads the future settlement haircut, inclusion schedule, sale stress label, or another session's result.

After a delayed buy keep the two-offer rule for advancing an ordinary profitable whole sale. In addition to the existing time-dependent premium reserve a possible retry cost. Among preceding steady moves in the 168-close window, let F count subsequent declines and N count all observed successors. Use p = (2F+1)/(2N+2) times the forecast fraction of an hour. Both offers must cover paid costs, the sale fee f and the greater of the existing discretionary premium or ceil(fp/(1−p)). Apply the original target if lower. This model estimates the geometric cost of repeated failures. It does not assume independent fills in the replay. Preserve eligible ordinary, partial, stressed and final sales.

## Evaluation

Reconcile all 3,064 control rows. Use the same 14 disjoint fortnight starts and 177 overlapping daily starts including refusals. Under both one-hour delays require more fills, fewer paid failures, greater spendable and marked XOR, no more fee-only or unsold sessions and no higher maximum drawdown on both calendars. Report strict drawdown changes and closed trips. Require at least as many immediate fills, at least as much spendable XOR and no extra idle sessions. No promotion on a partial pass.

Preserve 14 alignments, 91 depth cases, 20 intrahour schedules, ten changing clocks, 337 slow-to-fast switches and receipt lifecycle tests. Inspect paired openings, paid fees, exposure, leave-one-out differences and 10,000 paired block draws by panel at lengths one through four. Run 11 chronological folds with a 502-hour lookback and at least 24 hours of embargo. Expand the joint sign-flip diagnostic to 21 recorded trials × ten stresses × four measures. After scoring, also report sensitivity to the entire 0–50 bp integer settlement haircut range at both delayed depths. Never use those results to choose an execution haircut.
