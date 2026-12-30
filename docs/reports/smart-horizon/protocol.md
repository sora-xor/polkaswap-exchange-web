# Smart unsold inventory at expiry

SORA v2 · XOR/DAI · December 19, 2026 · Development only

Freeze HorizonEntry, HorizonExit and Horizon against [Screen](../smart-unwind/README.md). Only Horizon is eligible for promotion. Use the two pinned development panels ending by December 16, 2026 at 06:00 UTC. Leave the holdout and its metadata untouched. No tuning after scoring. The same development data have informed earlier studies.

## Terminal outcomes

Predict the risk of an unclosed lot separately from a paid sale at a loss. Charge principal, purchase costs and prior failed fees once. At each hourly review sign a strictly profitable whole sale within 5% impact if funded. In the final six hours permit a discount of one quarter of principal from break-even, limited to the final two hours on lots younger than 36 hours. This is a forecast approximation. Account scoring retains the full simulator including partial exits, discretionary targets and protection rules.

Apply pool fees, 50 basis points of slippage and integer floors. Require an actual modeled receipt at least as good as the signed quote and strictly before expiry. A failed sale consumes one fee, raises the next hurdle and keeps the lot open. The next review must follow the receipt. Record profitable closes, other closes and unclosed balances separately. Classify unsold risk by exhausted budget, failed attempts, insufficient executable price or no impact-eligible quote in that order. Keep all unpaid proceeds at zero. Measure the probability and amount of spendable XOR tied up, exposure to closure or expiry, failed attempts and net cash.

## Decisions

HorizonEntry prices the guaranteed purchased lot at both full and half sale depth before any paid attempt with more than a day left. Use every full remaining horizon ending one day apart working back over 502 prior hourly books. Keep historical reserve levels. These overlapping paths assume the pool can revisit earlier prices. Reserve one hour for the purchase, start sale reviews at hour two and allow an hour to inclusion. Use Window’s purchase access estimate including the extra delayed miss. Count failed purchase fees in expected cash. Preserve all original size, balance, reserve, approval and signature guards.

Leave an established fast clock alone. Add a Screen rejection only with access matches, estimated purchase success above one half and agreement at both depths. Require positive expected net cash after removing the best path’s gain and average unsold debit conditional on a fill no larger than one sale fee. Veto an admission only if both depths have at least two unclosed paths, their combined debit exceeds all profitable gains and conditional cash stays negative after forgiving the worst path. A veto leaves the normal unsigned watch state.

HorizonExit may advance a whole profitable quote below the current discretionary hurdle after a delayed purchase. Require an ordinary funded sale with at least two fees available, more than six hours left and all protection and impact checks intact. Never defer an original sale. Use [Passage’s relative reserve paths](../smart-passage/protocol.md) at visible sale depth and the lag estimate from settled receipts. Compare signing now to waiting one review on identical paths with the same terminal rules. Require lower unclosed probability and debit, no more expected failures, less than half the weight missing the first retry or sale, and an expected cash gain after removing the most favorable paired origin. Horizon combines the two decisions.

## Evaluation

Retain every [previous promotion, risk and activity condition](../smart-rebound/protocol.md) with Screen, Recheck and Wait references. Use 10 XOR for 336 hours, 2 XOR fee allowance, 87.2% protected capital and refusals at zero. Keep 14 disjoint starts primary and 177 overlapping starts diagnostic. Preserve 3,064 paired v22 controls per arm, ten stresses, 91 depths, 20 intrahour schedules, speed changes and the latest complete grant. Run twice. Use 11 chronological folds with 502 hours of history and at least one day embargo, 10,000 paired bootstrap draws within panels per block length one to four and shared sign flips for 61 policies across ten scenarios and four metrics.

After scoring, audit unclosed inventory and losing sales separately. Measure forecast errors on delayed Screen purchases and independently on the original idle single-bid alternatives, with equal weight per decision and per distinct hour. Compare to a forecast that counts every absence of a profitable sale as unsold. Audit all opening and sale changes against executed orders and report concentration by hour. Keep retrospective labels isolated. No live or wallet changes.
