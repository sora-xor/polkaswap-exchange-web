# Smart on several pairs

Under **Bots → Strategy**, choose **Smart** (v28, the default), **Smart · slow fills** or **Smart Classic** (v2).
Select DAI, KUSD, VAL or ETH. All three use XOR to buy dips and hold one position per bot.
The review simulates the selected strategy on that pool.
Smart can trade more often than Classic, incur fees and leave a
position unsold. Switching requires a new review. Existing approvals retain their original rules.

<a id="standard-smart"></a>

## Smart Classic

`src/features/bot-trading/pair-rule.ts` holds all of it, in integers and without a clock, wallet or network:

- **Average:** the mean of the last 48 hourly closes of the pool.
- **Buy:** when a return to the average would pay back the order, all fees and 3% more, at the lowest output that the
  order accepts. The drop has to be there at the hourly close and on the live pool.
- **Size** starts at the estimated profit maximum before slippage, limited by spendable funds, 8 XOR and 12% of
  the pool. The smallest order is 1 XOR. Selling at the average may move the pool by at most 12%.
- **Sell:** the whole position, when the pool is back at the average and the sale pays the order, all fees of the
  position (failed sales included) and 3% more. A sale that would move the pool by more than 14% waits.
- **Limits:** one position at a time, one decision per hour, no purchase in the last 48 hours, no stop-loss.

A session is 10 XOR for 14 days. 2 XOR of it pay network fees. A purchase needs enough left for its own fee, the fee of
its sale and that of one failed sale.

## When a smaller order works

Classic reviews use `pair-v2`. If the original size passes, Smart keeps it. If it misses the 3% target or would buy too
many tokens for the approved sale, Smart checks smaller sizes in 0.01 XOR steps. It chooses the largest projected
net gain among those that pass at both swaps' minimum payouts. Ties favor the smaller order. If no size qualifies,
it skips that hour. Previously reviewed `pair-v1` sessions still check only the original size.

The review sets a sale limit equal to twice the budget in tokens at the review price. Planned purchases use at most
98% of that allowance, leaving room for a better fill. A fill above the full limit leaves the tokens in the wallet.
Smart cannot split that sale or exceed the approval. The review replay uses the same sizing rule and token ceiling.

For example, in a pool with 80 XOR and 430 tokens, suppose the average is 21% above the current price, each network
fee is 0.1 XOR and slippage is 0.5% each way. A 3.05 XOR buy would recover at least 3.24450854 XOR after the sale fee
if the pool returns to the average with unchanged liquidity. The target is 3.2445 XOR. The next size, 3.06 XOR,
misses it. The price may never recover, and an open position can lose value.

<a id="smart-active"></a>

## Smart v28

New Smart reviews use `pair-v28`. Existing approvals keep their original
market and rules. The [development replay](reports/smart-pairs-v28.md)
compares the same 872 starts with v27, including failed orders and fees.

- **First purchase.** After a break below a stable floor, Smart can enter
  with more than eight days left. The four hourly closes before the break
  must be within the quote tolerance of the most recent one. Smart requires
  a fresh quote from minute two until minute three and no earlier orders. The wallet
  also checks the eight-day cutoff before signing. V27 required nine days.
- **Sizing.** For a supported dip with a three-day recovery window,
  Smart can increase the order allowance only when the 48-hour average
  is at least 10% above the dip price. The new allowance is limited to 5% of
  pool reserves on shallow pullbacks and 6% on other qualifying dips.
  A repeat entry in a rising range can use the existing rebound allowance
  when a fresh quote confirms the close. Larger orders can increase losses.
  The budget, token allowance, impact, fee and margin checks still apply.
- **Market review.** If a comparison fails or expires, an unsigned Smart
  review with insufficient depth, no completed trade or an unsold position
  still offers other eligible markets in picker order. It omits stale
  impact estimates. Choosing a market discards the old draft and starts
  a fresh review. Smart cannot move an approved position between markets.

## Smart v27

Smart v27 reviews use `pair-v27`. Saved approvals keep their reviewed version
and market. The [v27 development replay](reports/smart-pairs-v27.md) compares
the same starts with v26. Each pair uses its own completed closes and fresh
pool quotes. No rule selects an asset or block by name or predicts fill time.

- **First purchase.** With more than 60 hours and at most four days left,
  Smart can buy after two small advances off a steep fall, subject to
  confirmation between minutes two and three. V26 required more than 72
  hours. In an active market with a rising daily mean, a drop from a recent
  high followed by two equal closes can qualify within the first three
  minutes. Both purchases use the fee-balanced cap, require no previous
  failed order fees and keep over 60 hours at signing.
- **Order size.** A pullback with the 48-hour mean at least 20% above the
  quote can use the supported range allowance. After a drop of at least
  10% but less than 20%, a daily mean above the two-day mean and six prior
  closes within 0.5% of the previous close can support a larger order if the
  recovery target stays within the observed range. Larger orders increase
  exposure. The opening token allowance, budget, share and impact limits,
  and 3% margin still apply.
- **First sale.** In a volatile market, Smart can wait for the next hourly
  close when the price breaks above three equal closes. The first position
  must be under six hours old with more than 48 hours left. This requires a
  rebound of at least 20% from one of the preceding six closes and a six-hour
  mean above the 12-hour mean, which must exceed the 24-hour mean.
- **Repeat sales.** A position reopened after a sale can wait during its
  first 24 hours if the price holds above or at the mean in an active but
  contained range. This wait ends with 24 hours left in the session, down
  from 48. Other sale checks still apply. The extra wait can miss an exit.

## Smart v26

Smart v26 reviews use `pair-v26`. Existing approvals keep their reviewed
rules and market. The [v26 development replay](reports/smart-pairs-v26.md)
compares v25 and v26 on the same 872 starts, including the costs of failed
orders. These rules apply to all four markets.

- **Before approval.** Smart also compares fresh quotes when the selected
  pool cannot fit the minimum purchase for an extended recovery under
  the 12% share limit. This minimum reflects the quoted fees and can
  exceed the ordinary 1 XOR minimum. The alternatives show price impact
  for the same probe. Choosing another market starts a separate review.
- **First purchases.** In limited liquidity, Smart can skip a volatile
  decline with more than a week left. Late in a session it avoids a
  weakening plateau and a sharp break below a gradually falling range.
  With 73–96 hourly periods left, two small advances after a steep drop
  can qualify for a partial recovery toward the last day's mean. This
  requires a fresh quote between minutes two and three, no previously
  paid failure fees and over 72 hours left at signing.
- **Repeat purchases.** A retest that holds above a breakout level can
  use up to 200% of the fee-balanced amount in the sizing calculation,
  up from 160%. Discounted retests retain 175%. Larger orders can deepen
  losses. The approved token allowance, pool share, impact, spendable
  balance, 8 XOR limit and projected margin checks still apply.
- **Sales.** On a first position, Smart can wait for the mean after
  three advances off two equal lows, or wait through the second day
  of a contained recovery. After a week it can target 1% above the
  prior high in a quiet range. A fast breakout or the final 12 hours
  ends that premium. In the last two days a position held at least
  two days can use a third rising close just above the mean. Waiting
  can miss an exit. The entire sale must still clear fees and margin.

## Smart v25

Smart v25 reviews use `pair-v25`. Existing approvals keep their original
rules and market. The [v25 development replay](reports/smart-pairs-v25.md)
compares v24 and v25 on the same 872 starts. The changes use completed
hourly prices, fresh quotes, remaining time and the bot's own fee ledger.
They apply to all four pairs.

- **First purchases.** A narrow range that closes at or above its mean
  can qualify for a fresh discount from minute 50 with more than 48
  hours left. The quote expires within 30 seconds. With four to nine
  days left, a sharp fall after six equal highs in a stable range can
  use the 48-hour mean plus the prior range width as a recovery target.
  Sizing still uses the ordinary mean and the partial recovery limit.
  With over nine days left, a steep first drop from a quiet plateau
  requires another quote after two minutes.
- **Paid retries.** A fresh 2–5% rebound after a failed first purchase
  can qualify until 36 hours before expiry. The separate rising-market
  retry still stops at 48 hours. On a volatile pullback, a different
  retry requires more than 48 hours left and failed fees below twice
  the buy fee. Smart checks again between minutes two and three and
  uses the fee-adjusted minimum. Both retries must project enough to
  cover the paid fees. The wallet checks the deadline again at signing.
- **Size and risk.** A small uptick off the low with more than a week
  left and a recent close within 2% of the high can project a return to
  130% of the mean. It gets the supported range allowance, as does a
  repeat after a quiet decline when the mean is at least 15% above the
  quote. A supported rebound can use 225% of the fee-balanced size.
  A discounted repeat retest or a first high retest can use 175%.
  Larger purchases can increase losses if recovery fails. The order,
  pool share, impact, approved token amount and margin checks still apply.
- **Sales.** For the first six hours of a volatile recovery, Smart can
  aim for the prior day's high when it is below an older high and at
  most 10% above the two-day mean. This rule stops in the last two days.
  Waiting can miss an exit. A sale must still cover the whole position,
  fees and required margin.

## Smart v24

Smart v24 reviews use `pair-v24`. Switching a market or policy
requires a new review. Existing approvals keep their original rules.
The [v24 development replay](reports/smart-pairs-v24.md) compares v23
and v24 after fees under different fill delays.

Before approval, Smart can compare the price impact of a fresh 1 XOR quote
across the available markets. For a new unsigned review, it asks for
this comparison automatically if the replay had fewer than two swaps or
ended with unsold tokens. As before, it also checks a shallow opening.
The comparison requires a verified fee endpoint. It can expire or fail.
The user must choose any replacement and review it separately. Depth
alone cannot tell whether a profitable exit will be available.

The following changes apply equally to all four pairs.

- **First purchases.** With over nine days left and falling averages,
  Smart can recheck a break below four nearly level closes. It waits
  two minutes and the order expires at minute three. The prior close
  must be 5–10% above the new low and the recovery price cannot exceed
  130% of the 48-hour mean. After six rising closes and a reversal,
  an initial retest instead needs a further 5–10% discount between
  minutes three and ten. This purchase uses the fee-adjusted minimum.
  On the penultimate day, a two-step fall below a quiet range can use
  the ordinary mean when it is at least 20% above the new low.
- **Retry after a failed purchase.** A two-step drop to the low in a
  volatile market with a rising daily mean requires a fresh bounce
  of 1–3%. The projected recovery must cover the failed fees. Smart
  tests the lower of the observed high and 130% of the mean. The
  quote expires within 30 seconds and the two-day cutoff still applies.
  An actual sale can cover the current lot and leave an earlier failed
  purchase fee unpaid.
- **Repeat purchases.** When the preceding close is at most 85% of
  the breakout close, a pullback that holds at least 5% above that
  earlier price can use it to project recovery. A repeat retest gets
  the same sizing allowance when the quote is within 10% of the low
  and the mean is at least 10% above the quote. The cap calculation
  uses 160% of the fee-balanced size. The ordinary independent limits on order size,
  pool share, impact, wallet budget and margin continue to apply.
- **Sales.** Smart rechecks a flat close after a week in a position at
  minute two. During the last day a retreat from a volatile rebound
  can trigger an earlier sale on a young first position. A repeat
  held under a day can wait through a pullback while the six-hour
  mean exceeds the twelve-hour mean, which exceeds the daily mean.
  That wait ends on an uptick or in the final day. Every sale must
  still cover the whole lot and pass the minimum payout check.

## Smart v23

The [v23 replay](reports/smart-pairs-v23.md) compares delayed fills, fees,
missing blocks and outcomes without VAL. Adjacent sessions overlap.

V23 changes the following v22 decisions on all four markets. A watched
purchase requires a fresh executable quote, with at most 30 seconds to
sign. The wallet checks the cutoff again before submission. An hourly
review with no intervening observations skips these opportunities.

- **First rebound.** With over a week left, two falling closes can break
  below a volatile range. Every prior close must be at least 20% above
  the new low, the two-day mean 20–50% higher and the daily mean above
  that. The six-hour and twelve-hour means must show a recent decline.
  Smart waits for a 10–15% rebound between minutes three and ten.
  It projects at most the prior high or 130% of the mean, whichever
  is lower. The order cannot exceed the size that balances fees
  against price impact.
- **Support and retries.** A first purchase can use the same test of quiet
  support as a repeat when the close is above the daily mean and the
  six-hour mean is at least the close. The projection stays within 1%
  above the high. A watched retry after a paid failure can qualify until
  two days before expiry. Its recovery still has to cover the earlier fee.
- **Repeat purchases.** With two to four days left, the 1–2% rebound
  in a rising range requires a fresh quote within 0.5% of the close
  between minutes three and ten. With over a week left, a second drop
  above a recent low can reuse the opening test when the short average
  turns up. After a quiet decline, a repeat pullback with the mean at
  least 20% above the quote can use the larger supported range allowance.
  The wallet, pool share and impact limits still apply.
- **When to wait.** With five days or less left, Smart skips a supported
  repeat on two identical closes after a steep fall. After a potentially
  slow sale, Smart also skips a second sharp fall far below a declining
  mean when the previous close is at least 20% higher and the two-day
  mean at least 50% higher.
- **Sales.** A first position can take profit above the mean if a rapid
  recovery stalls in its first six hours with over nine days left, or
  a spike retreats after four days in the position. In a quiet advance
  Smart can still ask for 1% more on a young repeat until the last
  twelve hours. For a high sustained over twelve closes on a position
  held at least four days, that premium ends a full day before expiry.
  Selling the entire position must still meet the net margin at the
  minimum payout. A sale is never guaranteed.

## Smart v22

Reviews created under v22 continue to use `pair-v22`. Existing sessions keep the pair,
policy and limits approved at launch. Smart Classic and Smart · slow fills
are unchanged. The [v22 replay](reports/smart-pairs-v22.md) compares the
versions with fixed fees, delayed fills, competition and missing blocks.

V22 retains the v21 history and exit checks below. It uses the same rules for
each market. All purchases still need 48 consecutive closes. A projected
recovery can fail to occur, and a sale must cover costs at the actual quote.

- **First purchase.** After a rise and a reversal inside a wide range, Smart
  can try only the fee-adjusted minimum order. When the short averages are
  rising rapidly it needs more than 13 days left. With fading momentum it
  needs more than a week and a confirmation between minutes three and five.
  The projected recovery is capped at 130% of the 48-hour mean.
- **Failed first order.** After a sharp fall below the previous low in a
  volatile market, a retry requires a fresh rebound of 2–5% from the close
  between minutes three and ten. It needs more than three days left, a
  30-second quote window and enough projected proceeds at the mean to
  cover the prior failure as well as both swaps. The ledger and the
  executable quote are checked again before signing.
- **Waiting for support.** Smart skips a second decline to a low when the
  short averages are falling and the 48-hour mean is only 5–10% higher.
  A sharp break from twelve equal closes to a new low in a quiet market
  needs more than five days to recover.
- **Repeat purchases.** A discount in a balanced range can qualify after
  a completed sale. The double fee minimum still applies. After a quiet
  floor breaks, a repeat can instead target the prior high if the price
  holds through a five-minute check. In a rising range, a 1–2% rebound
  with two to six days left requires repeated observations near both ends.
  A rebound resting on six closes within 1% can use the existing supported
  range sizing limit. Pool share, impact and wallet limits still apply.
- **Taking profit.** On the second identical high after a quiet breakout,
  a repeat held under a day can wait one more close. The delay ends before
  the final decision hour. In the last four days a first position held less
  than six full hours can sell below the mean after a sharp reversal in
  a volatile market. The close must be at least 40% above a recent low
  and 10% above both the previous close and the twelve-hour mean.
  The whole sale must still meet the required margin after fees.

## Smart v21

Reviews created under v21 continue to use `pair-v21`. Previously approved bots keep
the market, fee limits and policy in their review. Smart Classic and the
separate slow-fill option are unchanged. The [v21 replay](reports/smart-pairs-v21.md)
compares results across execution delays, higher fees, missing blocks and
interruptions in market history.

### Trading on a full window

V21 uses the same rules across DAI, KUSD, ETH and VAL. All purchases require
48 consecutive hourly closes and a fresh quote.

- **Confirming a decline.** With more than a week left, a sharp fall from a
  quiet twelve-hour plateau can require another check at minute two. If the
  projected recovery exceeds the 48-hour mean, Smart applies the higher
  minimum size for extended recoveries. It skips orders that cannot support
  that size after fees and impact limits.
- **First rebound.** When the usual entry is absent, Smart can consider the
  first rebound of up to 2% off a new low in a volatile market. The previous
  fall must be steep, the mean at least 20% above the current close and the
  twelve-hour mean above the daily mean. With more than four days and up to
  nine days left, Smart tries only the fee minimum. The recovery estimate
  cannot exceed the prior high or 130% of the 48-hour mean.
- **Re-entry.** After two declines to a new low in a quiet, weakening market,
  Smart waits for a further 2–5% discount from minute 50 up to minute 59.
  The live quote expires within 30 seconds. A missing or rejected quote can
  cost the entire opportunity.
- **Exits.** A first position held for a week can sell just below the mean
  on a quiet recovery. A repeat position can wait for another test of the mean
  on days three and four. A sustained advance in a quiet market can ask for
  1% above the close during the first four days. These repeat waits stop in
  the final 48 hours. Each sale must independently pass the impact, margin,
  balance and fee checks.

### Selling after a break in the hourly history

V21 can sell a position held across an observed gap before all 48 hours have
refilled. Smart requires evidence on both sides of the gap, two current,
consecutive closed hours within 10% of each other, and a verified pool.
A sale at the lower price using current depth must cover the entire lot,
fees including failed sales and the 3% margin. The actual quote must still
meet the price threshold, margin, 14% impact limit and signed allowance.

The live executor requests the full 48-hour interval again before signing.
A stale close, inconsistent missing count, invalid timestamps or unverified
denomination cannot authorize a sale. A short or missing history alone
cannot establish a gap. Smart never fills in missing prices and cannot open
a new position using this check.

## Smart v20

Existing `pair-v20` sessions retain the v20 market and policy. The [v20 replay](reports/smart-pairs-v20.md)
compares v19 and v20 on the same starts, including competition, signing time,
higher fees and separate runs with individual trade blocks removed.

V20 keeps the v19 review flow, order limits and minimum margin. It uses the
same entry and exit checks for DAI, KUSD, ETH and VAL.

- **First purchases.** After a decline to within 2% above the two-day mean,
  Smart can watch for a live discount when the daily mean remains above the
  close and the six-hour mean exceeds the twelve-hour mean. The observed
  range must extend at least 10% below and 5% above the close. The quote must
  come from minute 50 up to minute 59, be 5–15% below the close and leave
  more than three days. The minimum order is twice the usual minimum for
  an extended recovery. Signing must finish within 30 seconds and before
  both cutoffs. This opportunity cannot open a repeat position.
- **Confirmation and size.** Selected sharp declines through quiet or volatile
  support require another quote at least two minutes into the hour. A drop
  through two equal closes near a volatile low can use only the fee minimum
  with more than a week left. A narrow range closing at or above its mean
  can use the supported dip size. A supported extended recovery with a
  six-day cutoff can use the larger confirmed allowance. Budget, maximum
  impact and sale capacity still constrain the purchase.
- **Retries.** Before the first successful buy, a drop of at least 10% measured
  against the new close can qualify for another attempt if the daily trend
  and recent recovery support it. This requires more than four days left.
  The projected minimum proceeds must cover earlier failed buys as well as
  the new position's costs and margin. The live quote check reads those fees
  again before signing. Actual sales still cover the open lot's costs and any
  failed sales. A completed round trip can leave a net loss on the session.
- **Repeat purchases.** A flat low in a rising market can use a higher recovery
  estimate with more than nine days left if the prior range is contained and
  at least five closes were near the low. On a second decline in a quiet
  range with more than three days left, six closes must support a recovery
  above the mean. That estimate cannot exceed the mean by more than 10%.
- **Sales.** During a volatile recovery inside a contained range, Smart can
  give a repeat position up to a day before returning to the usual checks.
  A broad advance after four days can ask for 1% above the close. Neither
  change applies in the last 48 hours. Neither forces a sale at expiry.

## Smart v19

Existing `pair-v19` sessions keep their reviewed rules. The [v19 replay](reports/smart-pairs-v19.md) compares standard
Smart across different fill delays, including runs without VAL and without the
largest payout. The separate slow-fill preset and Classic are unchanged.

### Reviewing a shallow market

If a 1 XOR buy exceeds 12% of the selected pool, the unsigned review requests
one fresh comparison automatically. Use **Compare · Price impact · 1 XOR** to
refresh it or to check another market from a deeper pool. The ranking uses
current price impact before rounding. It expires with the earliest quote,
within five minutes of the query or finalized observation, or at the next
hourly publication four minutes past the hour, whichever comes first.
If fresh quotes are unavailable, a shallow review still offers unranked links.
Selecting a different pair starts a new review. A low price impact says nothing
about how the price will move.

### Trading rules

- After a sharp drop in a volatile range with a rising daily trend, a first
  purchase requires more than seven days left. Smart tries only the smallest
  order that meets its extended fee limit. Recovery is capped at the lower
  of the previous high and 130% of the 48-hour mean. After a sale, a deep
  discount with the six-hour mean above the 12-hour mean can instead use
  the ordinary 48-hour mean. Both checks expire at minute three.
- If a new low breaks two identical above-average closes on a weakening day,
  Smart waits until minute two to check a qualifying first purchase. This applies
  with over four days left and enough time to recheck the price.
- A flat close below the 48-hour mean but above a recovering daily range
  can qualify for a smaller purchase. The live price must fall 5–15% from
  that close between minute 50 and the start of minute 59. The order expires
  within 30 seconds and must still pass the fee and impact checks.
- With more than two days remaining, a repeat position in a quiet rising
  market can wait through its first six hours. On a quiet advance 1–10%
  above the 48-hour mean, a position younger than two days can ask for 1%
  above the close. Smart recalculates the target every hour. For a monitored
  position aged 24 to 47 hours, a 2–5% hourly rise triggers a fresh check
  at or after minute five. Age is measured at the completed hourly close.
  Waiting can miss a sale. No rule forces a sale at expiry.

## Smart v18

Standard **Smart** v18 reviews used `pair-v18`. Existing approvals, **Smart Classic**
and **Smart · slow fills** retain their rules. Changing versions requires a new review.
Smart only trades the selected market. The [v18 comparison](reports/smart-pairs-v18.md)
includes slow execution of standard Smart and repeats the study without VAL.

- **First purchase.** When two equal closes break sharply in a volatile range and
  the new close is above the daily mean but below the 12-hour and 48-hour means,
  wait for a live discount. The preceding close must be at least 110% of the new
  one, with a prior low at most 80%, a high at least 130% and at least 12 large
  moves in the preceding 47 closes. Only a quote 5–10% below the new close from
  minute three until minute ten qualifies. Use the observed high capped at 130%
  of the 48-hour mean. Allow at most 30 seconds to sign, staying inside minute
  ten and leaving more than 36 hours for sale. The earlier quiet-market exception
  with a 24-hour cutoff is separate.
- **Confirmation and failed buys.** Wait until minute two on a steep pullback
  near support against a weaker day or on a deep, volatile decline with an
  extended quote window. Skip paid retries into that decline and avoid a break
  below a plateau when the six-hour and daily averages are both weakening.
  With over six days left, a retry in a narrow range below the mean can use
  only the smallest size that clears the extended fee floor. Recheck both
  directions of price drift and use a three-minute deadline.
- **Repeat purchases.** After a confirmed sale, a rising close in a narrow
  decline may qualify with more than four days left. The six-hour, half-day
  and daily means must rise in that order, with the daily mean above the
  48-hour mean. Require a prior high at least 15% above the close. Cap the
  projected high squared divided by the close at 130% of the 48-hour mean.
  Both new recovery setups use 150% of the fee-balanced size in the existing
  sizing calculation. All impact, position, budget and fee limits still apply.
- **Sales.** With more than two days left and at least one large prior move,
  a close at the 48-hour high can ask for 1% more when the preceding 12 closes
  are within 1% of that high and the daily mean is above the 48-hour mean.
  Reassess on the next close. The minimum proceeds still cover the entire
  position, its fees and the required 3% margin.

The hourly review cannot observe intrahour quotes. Use the recorded-block study
for execution timing. Its optional `--cap-improvement` flag limits a better fill
to the quoted output on each side while keeping adverse fills and failed fees.
The separate minimum-output simulation ignores this flag.

## Smart v17

Reviews approved under `pair-v17` keep these rules. The [v17 replay](reports/smart-pairs-v17.md)
compares v16 and v17 on the same markets, including five-minute fills.

### Comparing markets before approval

While reviewing an unsigned Smart draft, choose **Compare · Price impact · 1 XOR** to
request fresh quotes for the current pair and eligible alternatives. This also works
when the current pair can take the minimum order. The selection stays visible as a
reference. An alternative must fit the minimum purchase and pass the existing quote
checks. Smart sorts by buy impact before rounding and drops the comparison when the
first quote expires. A comparison needs a fresh quote for the selected pair and at
least one alternative. Choosing another market discards the draft and starts a new
review. Lower price impact alone cannot establish profitability.

### Timing purchases and sales

- On a first hourly buy with more than three minutes of quote validity, wait until
  minute two if the previous close was at least 110% of the current one but below
  the 24-hour mean, that mean exceeds the 48-hour mean and at least 30 of the
  previous 46 hourly intervals were flat. Check a fresh quote against the original
  deadline.
- A purchase included in the first minute may have crossed the hour. In subsequent
  hours, keep the regular sale checks and allow additional quotes from minute 50.
  Purchases included from minute five onward retain the minute-ten watch. For either
  watched position held at least 48 hours, wait until minute two after a close at
  least 20% above the preceding close. All sales still require the entire lot to fit
  the approval and the minimum proceeds to cover costs and margin.
- After a sale included from minute five up to minute fifteen, a falling close with
  the 48-hour mean at least 20% above it and the 24-hour mean below the 48-hour mean
  can pause a repeat purchase. Pause if the preceding 47 closes had at most 12 moves
  larger than 5% in either direction, or if the net cash gain is below 3% of the
  initial budget and every prior close in the window is below twice the current
  close. Retain the deep recovery path when the mean is at least 50% above the
  close and over four days remain. The inclusion minute is a proxy for delay.

Live v17 checks the finalized sale timestamp against the confirmed order before
reentry. It clears that timestamp on the next successful buy. A delayed wallet
receipt still extends the normal cooldown. Paper trades use their execution time.

The hourly preview has no observations inside each hour. The recorded-block study
models the extra quote checks and uses the sale block time for reentry.

## Smart v16

Reviews approved under `pair-v16` keep these rules.
The [v16 replay](reports/smart-pairs-v16.md) measures completed
sales and spendable XOR after fees, including separate results without VAL and without
the largest payout hour. The changes below affect purchases. Sale rules, trade limits,
the fee reserve, slippage limit and 3% minimum projected margin are unchanged.

### Choosing a pool

When the selected pool is too shallow for the minimum purchase, choose **Compare · Price impact · 1 XOR**
to request fresh public quotes for the other eligible pairs. Smart checks both directions on the
main DEX and lists qualifying pairs by the price impact of buying with 1 XOR. It sorts before rounding
the displayed percentages up to four decimal places. Pairs without a usable quote stay available for
manual review. The comparison disappears when the first quote expires. Lower impact alone cannot predict
profit. Selecting any alternative discards the unsigned draft and opens its own review.

### First purchases after a decline

- After a paid failed first buy, Smart can retry with more than four days left. The previous close
  must be the 48-hour low, the close before it at least 15% higher, and the bounce positive and
  at most 10%. The 24-hour mean must exceed the 48-hour mean, which must be at least 15% above
  the close. The prior failed-order checks still apply. Paid fees remain in the session ledger.
- With more than six days left, six consecutive intervals without a decline can qualify when
  the last interval rises, the first price is at most 99.5% of the close and the close is within
  1% of the low. At most four previous moves may exceed 5%. The 24-hour mean must be above the
  close and below the 48-hour mean, which must be at least 15% above the close. The recovery
  estimate stops at the prior high or 130% of the mean, whichever is lower.

Both checks expire three minutes into the hour. They apply only in the absence of another
hourly entry and require a fresh price within 0.5% of the close.

### Checking a dip during the hour

These checks require the close and the 24-hour mean to be below the 48-hour mean. They use
completed hourly prices to identify a range and a new pool quote to decide whether to buy.

- **After a fast rebound**, wait until minute five and stop before minute ten. After at least
  12 moves over 5% and a rise of at least 10%, the mean may be at most 5% above the close.
  Require a fresh discount of 2% to 15% and reject a break below the low.
- **After a small rebound in a volatile range**, only a first purchase may test just below
  the low during minutes 50 to 59. Require at least 18 moves over 5%, a rebound of at most
  2%, a 24-hour mean above the close, a low 5% to 10% below it and a high at least 30% above.
  The existing narrow-range discount and low checks apply. Size is limited to the fee-adjusted
  minimum, 2.04 XOR at the replay fee. A smaller independent cap prevents the trade.
- **After a quiet close**, check from minute 50 until 30 seconds before the next hour.
  The previous close must be within 1%, with at most six earlier moves over 5%, a high at
  least 10% above the close and a low at least 5% below. A first purchase also requires the
  close to be at or below the 24-hour mean. The quote must be within 2% of the low and at
  least 5% below the close. Use the smaller pullback size allowance. After a completed sale,
  cap the recovery estimate at 1% above the observed high.

The 130% recovery ceiling and the 30-second signing limit apply throughout. A quote cannot
extend the end of the observation window. First purchases here require over 72 hours left.
Repeat purchases require over 48 hours and a prior sale.

## Smart v15

Earlier **Smart** reviews using `pair-v15` keep these terms. [The v15 comparison](reports/smart-pairs-v15.md)
uses the same fixed pairs as v14 and includes a replay without the entire hour of
the largest payout. **Smart · slow fills**, Classic and previously approved bots
keep their original policies.

### Check depth before signing

If 1 XOR would exceed 12% of the pool's quoted XOR reserve, the review flags
insufficient liquidity and lists other eligible pairs. This measures depth at
the time of the quote. The pool can change later. Choosing another pair discards
the unsigned draft and runs a fresh review, including the new market's history,
fees, allowance and funding preview. Only the user can choose and approve the
new pair. A running bot stays on the signed pair.

### New entries

- Smart waits after two consecutive falls when each preceding price was at
  least 10% above the next and the mean is less than 10% above the close.
  It also waits on a new low after two equal prices if at least 24 earlier
  hourly changes were flat, the 24-hour mean is below the 48-hour mean and
  the latter is at least 20% above the close. Both checks require at least
  six prior moves greater than 5%.
- Before the first successful purchase, Smart checks any fees already paid on
  failed orders. If the 24-hour mean is below the 48-hour mean, there were at
  least 12 prior moves over 5% and a peak at least 50% above the close, it
  avoids retrying after a rebound from a low at least 10% below the close.
  Once failed fees reach twice the reviewed buy fee, Smart skips all retries
  in that same volatile downtrend. It reassesses at every new hourly close.

- After two declines in a volatile range, Smart can wait for an additional drop
  during minutes three through ten. The 48-hour mean must be above the close
  by less than 5%, with at least 18 prior moves over 5% and a low at least 10%
  below the close. The quoted drop must be 2% to 15%, stay above or at the
  low and arrive before minute ten. The existing 30-second deadline applies.
- With over six days left, a modest rise from a low can qualify for a quote before
  minute three. After a sharp fall the rise must stay within 2% of the low, with
  at least four prior moves over 5% and a range spanning at most 20% of the low.
  The target uses the high squared divided by the close. A quieter first purchase
  requires two equal lows, at most four prior moves over 5%, a rise of at most 10%,
  increasing means over six, twelve, 24 and 48 hours and no ordinary entry.
  This second target stops at the observed high. Both require a 48-hour mean at
  least 10% above the close and a lower 24-hour mean. Neither target may exceed
  130% of the 48-hour mean.
- The repeated-high setup from v14 can make a first purchase with more than
  48 hours left when the 12-hour mean exceeds the 24-hour mean and the 24-hour
  mean is below the 48-hour mean. It keeps the two-minute deadline.
- After a whole-position sale, a retest, breakout or plateau can qualify with
  more than 48 hours left. A pullback can use that shorter window only if
  the 48-hour mean is at least 10% above the close. Other eligible intrahour
  dips still require more than 72 hours. The narrow range remains first-order
  only. A repeat order must still be within its window at signing.
- For volatile retests, breakouts, plateaus and repeated highs, the sizing
  calculation can use 150% of the fee-balanced amount, up
  from 125%. A shallow pullback keeps the 125% limit. The narrow rising range
  keeps its separate limit. Larger purchases can increase losses if the price
  fails to recover.

### New exits

Smart can use the last close as a sale threshold when a rebound stalls for three
equal closes above the 12-hour mean while the 48-hour mean is at least 20% higher.
It can also do so after a retreat of at least 5% from a level or rising price if
the new close is between the 48-hour mean and 105% of that mean, below the
12-hour mean, with at least six prior moves over 5% and a low at least 25% below
the close. In v14's volatile reversal check, a rise followed by a fall of at
least 5% to below the mean can now defer a sale.

The 1 to 8 XOR order range, the pool share and impact limits, the 2 XOR fee
reserve and the whole-position 3% minimum after position fees all still apply.
A failed buy still costs a fee. The bot can hold unsold tokens at expiry.

## Smart v14

Saved `pair-v14` approvals retain the rules below. The
[v14 report](reports/smart-pairs-v14.md) compares the same markets, timestamps, trade
limits and fees as v13. It includes an optimistic check of how many starts could have
traded with hindsight, and repeats the latest sessions after removing individual blocks.

### First purchase near the end

Most purchases stop two days before expiry. V14 allows a first purchase with more than
24 hours and at most 48 hours left only when the ordinary strategy finds a recovery
without raising its estimate above the 48-hour mean or extending its original target.
The preceding 47 closes must all be at least 10% above the new close. Their high must
be within 30% of their low, with at most four moves over 5%. The 48-hour mean must be
at least 20% above the close and above the 24-hour mean.

The quote must stay within 0.5% of the close. The wallet must finish before minute
three and before the last 24 hours begin. This leaves less time to sell. A delayed
fill can still leave the user holding tokens. A previous completed trade, an
intrahour dip or a projected recovery above the mean cannot use this exception.

### Checking a second price

When no hourly purchase level qualifies and more than 72 hours remain, two more
patterns can trigger a fresh purchase quote. Both use the existing projected price,
30-second deadline and one-proposal limit. The hourly review cannot see these quotes.

- After a rise in a mostly flat market, the preceding 47 closes must include at least
  32 unchanged steps. If the mean is still at least 10% above the close, Smart checks
  for a 2% to 5% pullback from minute 50 until just before minute 59.
- After at least 18 moves over 5%, Smart can check a drop from near the high. The
  previous close must be at least 10% above the last close and the high no more than
  5% above the previous close. The last close must be below the mean with a low at
  least 10% below it. From minute three until just before minute ten, the quote must
  be 2% to 10% below the last close and at or above the low.

After a volatile advance where the previous close is at most 85% of the last close,
Smart also accepts a pullback of up to 15% instead of 10%. The quote must still be
below the mean. No named asset, date or block selects a rule.

### Recovery, size and sale

After two identical closes at least 10% above the new close, a projected recovery
between the close and the mean can rise to the lower of the observed high and 130%
of the mean. This requires more than 72 hours left, at least 12 moves over 5%, a low
at least 20% below the close and a high at least 30% above it. A quote must arrive
before minute two and stay within 0.5% of the close.

For that setup and confirmed intrahour dips outside the narrow range, the sizing
calculation uses 125% of the fee-balanced amount instead of 110%. This can put
more XOR at risk. The 8 XOR cap, 12% pool share, projected exit impact, approved
token amount and fee reserve still apply independently.

After at least 18 moves over 5%, Smart skips an immediate reversal of at least 10%
following a move of at least 20% if the prior high is within 50% of the low and
more than 48 hours remain. The next hour gets a fresh decision. Two rising closes
can trigger a sale above the 12-hour mean even when the 48-hour mean is still
at least 10% above the last close. The whole-position
sale, 3% minimum margin after position fees, 14% maximum sale impact and v13
monitored-sale deadline still apply. There is no forced liquidation.

## Smart v13

Saved `pair-v13` approvals retain the rules below.
**Smart · slow fills** still uses `pair-v10-slow`. The [v13 comparison](reports/smart-pairs-v13.md)
tests standard Smart on the original nine development files, including delayed fills, failed
transactions and sessions that finish with tokens. These overlapping replays helped select
the rules. Live results can differ substantially.

### Signing a sale near the hour

When a purchase fills at minute five or later, Smart can check for a whole-position sale
from minute ten of subsequent hours. The ordinary close still gets priority. In the last
minute, Smart skips a quote more than 30% above the completed close. V12 used 10%.

The executor must recheck the signal in its original hour. A monitored sale then expires
30 seconds after the fresh check or at session expiry, whichever comes first. A signature
may finish across the hour only for that sale. The consumed close, original purchase,
whole amount, signed minimum, fee reserve and impact limits still apply. A late signature
cannot start a new decision on the old close. Purchases and ordinary sales keep their own
deadlines. A missed opportunity or a failed sale can still leave a position open.

### Checking a dip after a rise

V13 adds two patterns when the completed hour offers no purchase, no position is open
and more than 72 hours remain. Both require 48 consecutive closes, the last at or above
their mean. The fresh price must be below that mean.

- After a volatile rise, the preceding close is at most 98% of the last close. The low
  is at most 80% and the high at most 101% of the last close. At least 18 earlier steps
  moved more than 5%. From minute 20, the quote must be 90% to 95% of the last close.
- On a plateau, the last two closes equal the high, the low is at most 85% of the high
  and at least 32 earlier steps were flat. The six-hour mean exceeds the 12-hour mean,
  which exceeds the 24-hour mean, which exceeds the 48-hour mean. From minute 50,
  the quote must be 85% to 95% of the high.

These checks stop before minute 59. They use the v12 dip projection and 30-second
purchase deadline below. The review uses hourly closes and cannot simulate these
intrahour opportunities.

### Checking whether a small pool can support a sale

If 12% of the XOR reserve is below 3 XOR and more than four days remain, a first
purchase can qualify after a break below a plateau, a bounce off the low or a sharp
retest after a rise. Smart caps the projected sale price at the second highest of the
preceding 47 closes, 130% of the mean and the price where a 1 XOR purchase could still
exit within 12% planned impact. The quote must arrive before minute two and stay within
0.5% of the close. Smart also skips a fall from a flat top when momentum weakens and
the prior low is still at least 10% below the new close.

For a position held at least four days with at most four days left, a close at least
20% above the mean can trigger a sale when 12% of the reserve is below 2 XOR. All
sales still require the original 3% margin after position fees and at most 14% impact.

## Smart v12

Saved `pair-v12` reviews retain the rules below. The
[paired comparison](reports/smart-pairs-v12.md) includes the original development data and
a separate replay with more observations around slow fills. Standard Smart still loses
spendable XOR on average in the original one-minute quote, five-minute fill test with ten
seconds left to sign. The additional observations also change the result for v11.

### Buying within an hour

When the completed hour gives no purchase level, Smart can check fresh valuations once a
minute from minute 50 until just before minute 59 UTC. It needs 48 consecutive hourly
closes, no open position and more than 72 hours left. Two patterns qualify.

- For a first purchase, the close is at least the mean and the high is at most 110% of the
  low. The live price must reach the low without falling below the low divided by 1.02.
  The mean must be at least 110% of that price.
- For a first or repeat purchase, the close is between 98% and 100% of the mean. The range
  extends at least 10% above and below the close. The 12-hour mean exceeds the six-hour
  mean, which exceeds the 24-hour mean, which exceeds the 48-hour mean. The live price
  has to fall 2% to 5% below the close.

The projected price is the smaller of the high squared divided by the live price and 130%
of the 48-hour mean. The usual fee, margin, impact, order and token limits apply. The
purchase expires at the earliest of 30 seconds from the observation, minute 59 and the
72-hour cutoff. The wallet checks the deadline again before signing and broadcast. No
second proposal can use that hour, including after failure. The review's hourly simulation
has no intrahour prices and cannot show these extra opportunities.

### Changes at the close

Two patterns can raise the recovery estimate under the same 130% cap. They require a quote
within 0.5% of the close before minute two. A repeat drop of at least 10% can revisit a
rising range without breaking the prior low when the prior high is at most 120% of that
low and the four means follow the ordering above. In the third day before expiry, a
volatile decline can qualify after two successive rises when the mean is still at least
120% of the close. After three consecutive rises in a volatile decline, Smart requires
that much discount even earlier in the session. The final 48 hours remain for sales only.

Smart skips shallow, stationary lows and deep breaks below a quiet declining range. It
also caps upward quote drift at 0.5% on sharp new lows when the projected recovery is
below the mean and the 24-hour mean is less than 90% of the 48-hour mean.

### Selling after a delayed purchase

As in v11, a purchase included at minute five or later enables extra checks in subsequent
hours. The ordinary hourly sale still has first priority. A live valuation alone can
trigger a sale from minute ten until ten seconds before the hour. In the last minute a
jump of more than 10% above the close stops the watch. A proposal must still pass the
whole-position margin, wallet and same-hour checks described below. There is no forced
sale at expiry.

## Smart v11

Saved `pair-v11` approvals keep the original five-second watch cutoff and hourly purchases.
See the [v11 development replay](reports/smart-pairs-v11.md) for its timing sensitivity.

### Selling after a delayed purchase

Smart uses the purchase block's time within the UTC hour as a proxy for delay. In paper mode
it uses the simulated trade time. A purchase at minute five or later enables extra sale checks
in subsequent hours. This can also happen when the bot started late in an hour.

Smart first checks the completed close as usual. If it holds and has a valid sale level, it
can check a fresh pool valuation once a minute. From minute five until five seconds before the
hour ends, the live price alone can reach that level, even when the previous close missed it.
The first proposal consumes the hour, including a rejected or failed order. Signing and
broadcast still require the current hour and an unexpired session. Missing a quote or waiting
too long to sign can leave the entire position unsold.

After a strong rally, Smart can also use the close itself as the sale threshold. This requires
at least 18 moves greater than 5% between the preceding 47 closes, a high above twice the low,
and a rising close at least 15% above the 12-hour mean. All sales still require the whole lot,
at most 14% impact and a minimum receipt after the sale fee of at least 103% of principal,
purchase fee and failed sale fees. Failed buys reduce the session balance separately.

### Purchases

Two new patterns can raise the first purchase's recovery estimate to the earlier high squared
divided by the close, capped at 130% of the 48-hour mean. Both require a quote within 0.5%
of the close before minute two when they raise the estimate. Count moves as above.

- Two consecutive declines follow at least 18 large moves. The 48-hour mean is at least
  20% above the close. Either the 6-hour mean exceeds the 12-hour mean or the close two
  hours earlier was at least 10% above the previous close. The additional size cap can
  rise to the minimum order that keeps the fee contribution within 10% of principal.
- With four days or less left, three identical closes end a decline. The 6-, 12-, 24- and
  48-hour means increase in that order. There were at most two large moves, with a high
  at least 15% above the close and at most 20% above the low.

If 12% of the pool holds less than 2 XOR, a first purchase can also follow an uptick
of at most 10% after at least 12 large moves. This needs more than four days left, a
48-hour mean at least 15% above the close and the same prompt, stable quote. The target
is the lower of the second-highest prior close and 130% of that mean. Smart treats this as
an observed price, so the additional 10% fee limit for extrapolations does not apply.
Fees can therefore take a larger share of smaller orders. The 1–8 XOR range, balance,
pool share, impact, token allowance and minimum net return checks still apply.

After a sale, Smart skips a drop of at least 10% from two equal closes if at least 32
of the preceding 46 price changes were zero and the 6-hour mean lies below the 12-hour
mean and above the 24-hour mean. This applies in the last six days when the daily mean
is below the 48-hour mean, otherwise in the last three. All purchases still stop with
48 hours left.

## Smart v10

Saved `pair-v10` reviews keep these rules. Choose **Smart · slow fills** (`pair-v10-slow`) before
review if you expect delays after submission. It can skip many more purchases even when
execution is fast. Neither setting switches automatically. The app's review assumes immediate
minimum receipts. The [development replay](reports/smart-pairs-v10.md) separately measures
delayed execution. Standard v10 lost spendable XOR on average with one minute to quote
and five more to fill.

### Purchases

Both settings keep the v9 fee, impact, wallet and timing checks below. For a projected sale
above the 48-hour mean, Smart can spend more when the 24-hour mean exceeds it, the close is
at least the prior low and the prior high is within 20% of that low. Here the extra size
limit is the greater of the ordinary size and `2 × √(pool XOR × average fee per swap)`.
All other caps still apply, including 8 XOR and 12% of
the pool. A larger position can tie up more XOR or lose more if prices fall.

For standard Smart, the following patterns can raise the v9 estimate to the prior high
squared divided by the close, capped at 130% of the 48-hour mean. A raised estimate
requires a quote before two minutes. Count moves greater than 5% in either direction
between the 47 previous closes. Use those same closes for the high and low.

- With at most four moves and a daily mean below the 48-hour mean, the
  6-hour mean lies between the lower 12-hour and higher 24-hour means. The previous
  close must be at least 8% and the prior low at least 5% above the new close.
- With at least 18 moves and more than three days left, two rising hours ending below
  the daily mean can qualify when the 6-, 12-, 24- and 48-hour means increase in that
  order. Another pattern with at least 18 moves is a new low immediately after the
  previous close set or matched the prior low. The 6-hour mean must then exceed the
  12-hour mean and trail the 24-hour mean.
- Before the first sale, the 24-hour mean exceeds the 48-hour mean and the 12-hour
  mean exceeds the 6-hour mean. Look for either an hourly drop of at least 10% with
  eight or more moves and a 6-hour mean above the 24-hour mean, or three equal closes
  with at most four moves, a 12-hour mean above the 24-hour mean and a high at least
  15% above the close.

These additional projections require more than three days left for a repeat purchase.
When the three-day limit applies, Smart rechecks it before signing and sending.
In the last four days, skip repeat purchases when the daily mean exceeds the 48-hour
mean, at most two large moves occurred and the prior low is at least 5% above the close.

**Smart · slow fills** skips these extra projections. From the first purchase it requires
a pattern eligible for a late v9 quote, more than four days left and a quote within 0.5%
of the close in either direction. A falling close requires at least six large moves
and 30 distinct prices among the prior 47 closes. After an hourly fall of 30% or more,
the order also has a cap of `√(pool XOR × average fee per swap)`.
Round down to the 0.01 XOR grid. The actual fill time is unknown when submitting.

### Sales

Both settings can sell at the mean without an additional wait in the last four days
when the 6-, 12-, 24- and 48-hour means increase in that order. During those four days,
if the position has also been held for at least 96 hours, a close below the mean can
serve as the sale threshold. Live sessions measure age from confirmed inclusion.
The whole position must still clear the 3% margin after fees and the 14% impact limit.
There is no forced exit.

## Smart v9

Saved `pair-v9` approvals keep these rules. All four pairs use the same rules. The [development replay](reports/smart-pairs-v9.md)
compares v8 and v9 at standard speed, with two five-minute waits and with a fast quote followed by a slow fill.
The review in the app still assumes immediate minimum receipts. It cannot estimate those waits.

### How long a purchase stays valid

Measure age from the end of the most recent completed UTC hour. Check the current pool before
reserving funds, and check the deadline again before asking the wallet to sign and before sending.
An expired purchase is skipped. Once sent, it can still fail and cost a fee.

- A purchase normally expires at three minutes. The extra projections for a second drop onto
  support, a swing reversal or a sharp drop out of a quiet range expire at two minutes if they
  raise the v8 estimate. At the deadline itself, these purchases are already ineligible.
- From three minutes through ten minutes inclusive, require more than 96 hours left and a pool
  price within 0.5% of the close in both directions. Only selected patterns qualify. These include
  a confined range with recent movement, a pullback in a rising market and a recovery after
  repeated large moves. The exact comparisons appear in
  [`timedRecovery`](../src/features/bot-trading/pair-rule.ts). Every other purchase stops at three minutes or earlier.
- Never open a position with 48 hours or less left. The clock does not cancel a sale.

### Additional ways to enter and exit

Keep the v8 checks below, including the two-hour loss limit, the extra fee check and both
minimum receipts. The new projections are capped at 130% of the 48-hour mean. Count moves
larger than 5% among the prior 47 closes, excluding the decision close.

When the 24-hour mean exceeds the 48-hour mean, Smart can buy after a rise levels off, including
after a prior sale. Require one large move, a close at least 10% above the prior low, a high no
more than 2% above the close, and a 12-hour mean no higher than the close. The projection
is `close × high² / low²`, rounded down.

Before the first sale, Smart can also project from the previous close or the prior high.
When the 24-hour mean is higher, look for a second drop onto support, a reversal after a
volatile rise or a new low in a narrow range. When it is lower, look for a pullback from a
recent peak with a week left, an uptick after six quiet hours or a sharp drop with four days
left. Project the square of the selected price divided by the close. Keep the v8 estimate
if it is higher.

For sales, return to the 48-hour mean without an extra wait when at most four large moves
preceded the close and at most 96 hours remain. With at least 18 large moves, use the mean
in the last 48 hours. Earlier, wait if the 6-hour mean reaches the 12-hour mean, the 12-hour
mean reaches the 24-hour mean and the 24-hour mean exceeds the 48-hour mean. All sales still
require the whole position to clear the fee, margin and impact checks. A recovery may never come.

## Smart v8

Saved `pair-v8` approvals keep the following rules. All four
markets share the same rules. The review, live decision and development replay use `pairLevel`
on completed closes. Both the close and the current pool must qualify. The review models minimum
receipts at the close. It cannot predict the next quote, the fill or a failed order.

### Checking the quote

V8 skips a purchase if the live pool price has fallen more than 0.5% from the close. It also skips
a rise over 0.5% when the 6-hour mean is at or below the 12-hour mean, the close is at least 75%
of the 48-hour mean, and the high of the preceding 47 closes exceeds 110% of their low.
The executor checks again before signing. Skipping an order costs no network fee. A submitted
order can still fail and incur a fee. The signed minimum output and the sale rules still apply.

### First purchases

Start with the v7 projection below. Never buy on a second consecutive drop if the first drop
was at least 10% and the two-hour loss reaches 35%. The close must remain below the 48-hour mean,
the 24-hour mean at most 105% of that mean, with more than 48 decision hours left.

Before the first sale, v8 can also use the following projections after an hourly drop of at least
10% or an unchanged close. Use the higher qualifying projection, capped at 130% of the 48-hour
mean. Highs, lows and moves over 5% refer to the preceding 47 closes. A projection from a peak
equals the peak squared divided by the current close. Each calculation rounds down.

- When the 24-hour mean reaches the 48-hour mean, look for at least five prior closes at or below
  102% of the close, with the high at most 120% of the low. Project from the prior six-hour peak
  if it is 110–115% of the close. Alternatively, with more than a week left, project from the high
  after a drop of at least 15% from that high to a price with the prior low above 102% of the close.
- When the 24-hour mean is lower but still at least 90% of the 48-hour mean, project from the high
  after twelve unchanged hours if that high is 110–120% of the close and there were at most two
  prior moves over 5%. The same projection applies to a 10–15% drop following six equal closes
  when the prior high was at most 101% of the prior low.
- Otherwise, when the 24-hour mean is below the 48-hour mean and the price drops at least 10%,
  two setups allow adding twice the drop to the 48-hour mean. In the first week, the high must be
  at most 110% of the low, the low at least 105% of the close and the previous price above the
  6-hour mean, below the 48-hour mean and at most 120% of the close. The other setup requires a low
  at most 102% of the close, a 12-hour mean above the 24-hour mean, at most four moves over 5%
  and a previous price at most 115% of the close.

If one of those projections exceeds the v7 estimate or supplies a missing one, the network
fees must add at most 10% of the purchase amount to the required sale. Count 103% of the
purchase fee plus the expected sale fee. For example, two fees of 0.1 XOR require an order
of at least 2.03 XOR. Skip smaller orders even when reducing the size to fit the token limit.
The final quote checks the purchase fee again. Pool fees, impact and minimum receipts remain
part of the separate 3% recovery test.

When projecting above the mean, v8 can spend more on a dip of at least 10% from at least 95%
of the prior high if the prior low is at most 102% of the close. That raises the fee-based
size allowance from 110% to 125% of the square-root size described below. The 8 XOR ceiling,
12% pool share, impact limits, approved token limit and 3% margin still apply.

### Selling into a rise

After a jump of at least 20% out of six closes within 1% of their low, v8 can sell immediately
if the ordinary sale price, fee and impact tests pass. With at least 18 prior moves larger than
5%, a second rising hour at a new high can delay the sale. This requires more than four days
left, or more than two days left with a rise of at least 5% in the last hour. The older waits
below still apply elsewhere. Waiting can miss the sale. There is no forced exit at expiry.

The [v8 comparison](reports/smart-pairs-v8.md) measures the effect of execution delays, fees,
open positions and excluding VAL. It uses the same historical sessions that informed the rules.

## Smart v7

Saved `pair-v7` approvals retain their previous entry, sizing and exit rules.

V7 starts with the v6 rules below. A purchase still requires a close below the 48-hour mean and a
24-hour mean no higher than 105% of it. The order, fee, slippage, pool and impact limits are unchanged.
Both the signal and the final receipt check reserve the last 48 hours for sales, including the exact
cutoff instant. Older approvals still permit entry at that instant.

### When v7 waits

- Skip a fall of 20% or more if the previous close was above the 6-hour mean but below the 24-hour
  mean, that mean is below the 48-hour mean and the preceding low is less than 110% of the close.
- After a sale, skip another entry in the last four days when the previous close exceeds the 12-hour
  mean, which exceeds the 24-hour mean, while the 24-hour mean is below the 48-hour mean.
- When buying again or in the final week, skip an above-average projection in a steady slide.
  This requires the previous close and the 6-, 12-, 24- and 48-hour means to increase strictly in
  that order, a close below 90% of the 48-hour mean and at most 12 prior moves larger than 5%.

### Two additional early entries

These are available only before the first completed sale and with more than seven days left.
The high and low are taken over the 47 closes preceding the current one. For either signal, add
twice the indicated distance to the 48-hour mean, cap the result at 130% of the mean and keep the
higher of this projection and any v6 projection. A higher projection can justify a purchase that
never recovers. Above-average orders still use the size cap described below.

- **Recovery after two drops.** Require two or more hourly declines of at least 10% in the prior
  closes and a high at most 115% of the low. None of the last 12 hourly changes can be negative.
  The current close must exceed the 24-hour mean. Use the distance from the low to the high.
- **Pullback.** The previous close must be 110–112% of the current close and above the 6-hour mean.
  The close must be at or below the 6-hour mean and at least 85% of the 48-hour mean. Require either
  three or more prior moves larger than 5% with the 6-hour mean below the 24-hour mean below the
  48-hour mean, or a drop from the preceding high to the preceding low or just below it. In the latter
  case the low must be at most 102% of the close and the 24-hour mean must exceed the 48-hour mean.
  Use the distance from the current close to the previous close.

### One more reason to wait on a sale

With more than 48 hours left, a downtick after a flat or rising hour defers a sale if the current
price still reaches the 36th lowest close in the 48-hour window. Another downtick or a flat hour
does not extend this wait. The bot can miss the sale. The v6 breakout waits still apply separately.

The [v7 replay and execution checks](reports/smart-pairs-v7.md) compare completed sessions, open
positions and after-fee cash with v6. The [capacity diagnostic](../scripts/bots/pairs-capacity.ts)
uses hindsight only to count potentially tradable sessions. It cannot send orders or select trades.

## Smart v6 rules retained by v7

Saved `pair-v6` sessions retain the following rules. The session, fee reserve, order range, last 48 hours reserved for
sales and 3% net requirement stay the same. The entry rules look for a pullback and estimate how much of a
rebound is plausible. All four pairs use the same rules. Prices and means round down in integer arithmetic.

### Entry timing in v6

V6 distinguishes the first purchase from a new purchase after a completed sale. Failed buys never
count as a completed sale. The launch preview, live signals and recorded replay all use the time
left in the session, including the current decision hour. In the replay the same market hour can be
an opening opportunity for one start and a repeat purchase for another.

Start with 48 completed hourly prices. The close must be below their mean and the 24-hour mean must
be at most 105% of it. Count moves larger than 5% in either direction between the preceding 47 closes,
excluding the current move. The bot can wait even on an otherwise qualifying dip.

- After a sale, skip a short bounce when the previous close is below the 48-hour mean, the 6-hour
  mean exceeds the 12-hour mean and the 12-hour mean is below the 24-hour mean, itself below the
  48-hour mean. In the last six days, also skip repeat entries when the 6-, 12-, 24- and 48-hour
  means are strictly decreasing in that order.
- In the last four days skip a steep decline when the 24-hour mean is below 90% of the 48-hour
  mean and more than 12 of the preceding moves exceeded 5%.

V6 uses the pullback calculation below with the following changes. The price projection is an
estimate of the pool at recovery. It never guarantees a sale.

- A flat hour following a drop of at least 10% but less than 15% from the highest of the preceding
  three closes can qualify with more than four days left. That high must reach 95% of the 48-hour
  high and the prior low must be at most 102% of the close. Both 6- and 24-hour means must exceed
  the 48-hour mean.
  The 12-hour mean must reach the 6-hour mean and exceed the 24-hour mean. Use the projection in
  step 4 with the three-hour high in place of the previous close.
- Otherwise the hourly drop must exceed 2%. Before the first sale, with more than six days left,
  step 4's projection can also apply to a drop of at least 10% at or below the 6-hour mean in two
  cases. The 6-hour mean exceeds the 12-hour mean, which exceeds the 24-hour mean, and the prior
  high exceeds the previous close by more than 10%. Alternatively, at most two preceding moves
  exceeded 5% and at least 45 of the preceding closes were 15% or more above this close.
- For other entries skip a drop of at least 15% when the previous close was below the 6-hour
  mean and below 90% of the prior high, with the 24-hour mean above the 12-hour mean above the
  48-hour mean. For the original step 4 signal, skip the trade after more than 18 large moves.
  With fewer than five such moves and a 24-hour mean below the 48-hour mean, use the ordinary
  pullback estimate instead of extending the rebound.
- The late adjustment in step 6 starts with seven days left. With more than four days left, a
  drop smaller than 3% to a 48-hour low can qualify for a larger estimate if the prior low is
  within 3% of the close. The previous close must be at or below the 6-hour mean, the 6-, 12-,
  24- and 48-hour means must be nondecreasing in that order and the 24-hour mean must reach 90%
  of the 48-hour mean. Use the higher of the ordinary estimate and `high × mean48 / close`,
  capped at 130% of the 48-hour mean.

### Pullback calculation used by v5 and v6

1. Use the last 48 completed hourly closes. Wait unless the latest price fell **more than 2%** in the last hour
   and closed below the 48-hour mean. Skip the hour if the 24-hour mean exceeds 105% of the 48-hour mean.
2. If the price still exceeds the 6-hour mean, skip drops greater than 5%. For a smaller qualifying drop
   in that case, use the 48-hour mean as the recovery price.
3. Otherwise, measure the drop from the lower of the previous close and the 12-hour mean. Add that same
   distance to that lower price to estimate a rebound. This gives `2 × min(previous, mean12) − close`.
   When the 24-hour mean is below 90% of the 48-hour mean, cap this estimate at the 48-hour mean and use it.
   If the estimate falls short of the mean, also cap the order at the fee-based size described below.
4. With more than six days left, consider a larger rebound if the drop was at least 10% from a close
   at or above 95% of the 48-hour high. The 6-hour mean must be at or below the 12-hour mean, and at
   least one of the **preceding** 47 closes must be at or below 102% of the new price. In that case,
   use `previous² / close`, capped at 130% of the 48-hour mean. This assumes the price can rebound
   past the previous close. The bot may be unable to sell if the drop starts a lasting decline.
5. Otherwise use the estimate from step 3 when it falls short of the 48-hour mean and either the price
   is below 85% of the 6-hour mean or the 24-hour mean exceeds the 48-hour mean.
   Skip any projection at or below the close.
6. In the remaining cases, use the 48-hour mean for drops smaller than 10%. Also stay at that mean when
   the 6-hour mean is below the 24-hour mean, the 24-hour mean is below the 12-hour mean and the previous
   close was already below the 12-hour mean. These conditions flag a recent rally that may have reversed.
   With six days or less left, also stay at the mean on a drop under 15% if the previous close was
   above the 12-hour mean but still below the 48-hour mean.
7. For other drops of at least 10%, compare the mean of the 12 highest closes (capped at 110% of the
   48-hour mean) with 105% of the 12-hour mean (capped at 115% of the 48-hour mean). Take the higher,
   limit it to the rebound estimate from step 3, then use at least the 48-hour mean.

A projection above the mean adds a size cap. Compute the fee-based size as
`floor(sqrt(pool XOR × (buy fee + sale fee) / 2))` in base units. The extra cap is the largest of
1 XOR, the ordinary profit-maximizing size at the 48-hour mean and 110% of the fee-based size.
This gives the smallest order a chance to cover its fees. The balance, pool share, estimated sale
impact, token allowance, 8 XOR ceiling, minimum receipts and fresh fee checks still apply.

### Sales and saved approvals

Each hour compute the midpoint of the 48-hour mean and the 36th lowest of the 48 closes. Clamp the result
between the mean and 105% of the mean, rounding down. Both the close and the live price must reach it.
When a price below the mean jumps at least 15% to a high above all 47 preceding closes, v5 and v6 wait
for the next decision unless this is the last hour. V6 can also wait when the previous price was
already at the prior high and the new price jumps at least 20%, or after two consecutive rises totaling
at least 15% when the 12-hour mean is below the 24-hour mean and the 24-hour mean is below the
48-hour mean. The final hour always allows a qualifying sale. A repeat at the same price can sell. A reversal
or a missed quote can leave the user holding the token.
The whole-position sale must separately return at least 103% of principal, purchase fee and failed sale
fees after the sale fee. The target excludes failed buys. Session results charge them.

Saved approvals keep their rules. [Active v5](reports/smart-pairs-coverage.md) uses the original seven steps.
[Active v4](reports/smart-pairs-pullback.md) skips the size limit in
step 3, step 4, the rising-day check in step 5, the late adjustment in step 6 and the wait on new highs.
Its extra size cap uses the larger of
the ordinary size and the unadjusted fee-based size, with no minimum trial. [Active v3](reports/smart-pairs-active.md)
uses the higher of the mean and the 36th lowest close only when the 24-hour mean reaches the 48-hour mean
and the close reaches 95% of the low in the first 45 hours. Its higher projection uses the square-root
cap alone. No version forces a sale at expiry.

The Smart review also simulates Smart Classic with the same verified closes, liquidity and fees. Each
result counts individual swaps. An unmatched buy counts as one swap and the review shows the remaining
token balance. Only the selected strategy goes into the wallet request.

The [v27 development replay](reports/smart-pairs-v27.md) counts sessions with a sale separately from
those that finish with more XOR than they started with and no unsold tokens. It reports cash after
fees and open positions both with and without VAL. The same overlapping sessions were used to choose
the rule. They cannot establish future profitability.

## Historical sizing comparison

The development archive covers 1 March through 25 October 2026. These results include failed transaction fees and
value unsold tokens at the simulated minimum sale proceeds less one network fee. They measure change from 10 XOR per
session. Both versions use the sale limit from the opening pool. The once-only historical test in the
[original report](reports/smart-pairs/README.md) applies only to `pair-v1`.

| Starts per pair | Rule | Sessions | Buys / sales | Up / down / flat | Still holding | Mean change | Worst change |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Every 14 days | v1 | 64 | 50 / 45 | 26 / 5 / 33 | 5 | +0.2950 XOR | −0.5108 XOR |
| Every 14 days | v2 | 64 | 50 / 45 | 26 / 5 / 33 | 5 | +0.2917 XOR | −0.5108 XOR |
| Daily | v1 | 872 | 650 / 584 | 365 / 61 / 446 | 66 | +0.2764 XOR | −1.1693 XOR |
| Daily | v2 | 872 | 651 / 585 | 366 / 61 / 445 | 66 | +0.2739 XOR | −1.1693 XOR |

The daily windows overlap. Neither comparison shows higher mean returns. Peak-to-trough losses reached 39.88%
in the daily runs. There is no stop-loss or guaranteed exit. Two trades illustrate why the results differ.

- In the ETH session starting 11 October, v2 bought with 3.82 XOR on 16 October and sold on 18 October for
  4.3011 XOR before network fees. That earned 0.2811 XOR after both fees. V1 stayed idle. ETH still lost money
  on average.
- In the DAI session starting 31 May, v2 bought with 3.10 XOR on 6 June, an hour ahead of v1's 3.87 XOR order.
  Both sold at the same time. The earlier trade earned 0.3242 XOR after fees, compared with 0.5332 XOR for v1.

In a separate stress test, a competitor took 0.25% of the pool ahead of each attempted swap
(`rivalBps: 25n`). Across the 64 non-overlapping sessions each version completed 49 buys and 44 sales.
Failed orders increased from five to seven. Mean change fell to +0.2494 XOR for v1 and +0.2462 XOR for v2.

To reproduce, use `loadRows` from `scripts/bots/pairs-study.ts` with the `files` list in
[`development.json`](reports/smart-pairs/development.json). For each of XOR/DAI, XOR/KUSD, XOR/VAL and XOR/ETH,
call `buildSeries`. Start at hour index 168 and advance by 336 or 24 hours while a full 336-hour session fits.
Call `runSession(series, start, { ...RULE, policy })` for each version. Count the sign of `result` in base units.
The model uses 0.100021 XOR per transaction, 0.6% pool fees, a 0.5% slippage limit, at least one minute to quote
and another to fill. No competing orders are added. Omitting `policy` preserves the original study's uncapped v1
simulation. The launch replay instead uses hourly closes with the current pool depth and current fees.

## The code

| File                         | Task                                                                           |
| ---------------------------- | ------------------------------------------------------------------------------ |
| `pair-rule.ts`               | the rule                                                                       |
| `pair-policy.ts`             | supported tokens, fixed terms, checks of the ledger, the signal and each quote |
| `pair-replay.ts`             | the 14-day replay in the review, on the verified hourly closes of the pool     |
| `scripts/bots/pairs-compare.ts` | offline comparison across the four development markets, including failures |
| `market.ts`                  | reads the pool's reserves from one verified quote of the pair's own pool       |
| `smart-launch.ts`            | prepares the review for the chosen pair                                        |
| `components/SmartLaunch.vue` | the start card with the choice of the token                                    |

The live executor decides again from the stored record and a fresh quote before it signs. It never sends more than the
approved limits, and never sells another amount than the whole position.

The size and the decision come from the pair's own pool. The order itself takes the best route: it names no source, so
the chain may use others beside the pool. What protects the user is the signed minimum output, which already includes
the 3% gain for a sale.

## Adding a pair

1. The token needs a direct XOR pool with 18 decimals on both sides.
2. Test the rule on data that nobody has used for it, with a protocol that is fixed first. See
   [the report](reports/smart-pairs/README.md) for the tools and for the result of each pair. XOR/VAL failed there and
   is offered by the owner's decision.
3. Add the token to `PAIR_ASSETS` in `pair-policy.ts`. The card, the checks and most tests follow that list.

## Testing with test money

`scripts/chain-tests/app/pairs.ts` runs the bots on a private chain on your own computer, from the review to the sale.
See [its guide](../scripts/chain-tests/README.md#smarts-pair-rule) and
[the results](reports/smart-pairs/README.md#on-a-private-chain). A bot proposes at most one order per hour, so a run takes
one or two real hours.

## Checking the page

The Bots page loads live prices. To look at the card without them, build the app and open it in a browser that blocks
every request to another host. The card needs no network until the user starts a review.
