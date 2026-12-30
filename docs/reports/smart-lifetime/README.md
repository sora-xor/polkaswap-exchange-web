# Orders that expire: results

SORA v2 · XOR/DAI · Development simulation · 22 December 2026 · [Protocol](protocol.md) · [Experiments](experiments.md)

**Both windows fail the gates, but the size of the loss follows from an assumed mix of delays. It is not a measurement.** By construction, the replay draws a delay above 414 s for 20% of orders. When those orders expire instead of filling, the reference loses about 20% of its fills and ends with 36–38% less spendable XOR: 41.3 instead of 65.0 XOR with hourly replenishment, and 41.4 instead of 67.1 XOR with persistent impact. At 126 s, 30% of draws are too long and it ends at 11.0 and 19.5 XOR. **With delays of 12–90 s the loss is zero.**

The study shows how expiry must be simulated. It does not measure what expiry costs, because real delays are not known. The simulated wallet also carries on after an expired order. Today's app would not: it ends the session.

This is a correction of the simulator, not a new strategy. The old replay counted every order with a delay of 10 to 45 minutes as a fill. On chain such an order can no longer be included, because its signature has expired. Those fills are about 20% of the reference's total for 414 s and a third for 126 s.

Nothing here is a new baseline, and nothing here measures real delays or the real failure rate.

## What was tested

Every order is valid for `L` seconds from its quote. A drawn delay up to `L` settles as before. A longer one expires at quote + `L`: no receipt, no charge, no change to the wallet's funds. The group's reservation is held until then. The wallet acts again at its next scheduled quote, must confirm an entry again, and loses its previous sale offer. The policy never learns the drawn delay or what would have happened.

- **414 s**: the shipped app's nominal upper limit. 30 s to prepare and broadcast, then `era: 64` at 6 s per block.
- **126 s**: the nominal upper limit with `era: 16`, also at 6 s per block. The app does not use it.

Real windows differ with block time and finality ([below](#what-this-does-not-show)).

All 64 reference cases were replayed over full calendars. The same patched code with nothing expiring reproduced all 64 archived reference records byte for byte.

## Results

48 primary schedules, 24 per book, over 14 calendar starts of which 10 are approved. Each book has 1,800 approved wallet sessions. Totals are sums over those sessions, not one user's income.

| Measure                           | Ref, hourly |     414 s |     126 s | Ref, persistent |     414 s |     126 s |
| --------------------------------- | ----------: | --------: | --------: | --------------: | --------: | --------: |
| Spendable XOR, total              |     +64.970 |   +41.271 |   +10.980 |         +67.103 |   +41.433 |   +19.469 |
| Spendable XOR, median session     |           0 |         0 |         0 |               0 |         0 |         0 |
| Spendable XOR, mean of worst 5%   |      −0.338 |    −0.379 |    −0.462 |          −0.223 |    −0.306 |    −0.382 |
| Marked XOR, total                 |     +92.466 |   +70.020 |   +48.530 |         +85.826 |   +64.881 |   +49.191 |
| Median DAI return, marked         |      −0.63% |    −0.63% |    −0.63% |          −0.63% |    −0.63% |    −0.63% |
| Dual wins                         |         192 |       196 |       150 |             166 |       154 |       123 |
| … after one more charge           |          61 |        60 |        49 |              49 |        48 |        46 |
| … after two more charges          |          19 |        17 |        17 |              18 |         7 |        10 |
| … where XOR was flat or down      |          74 |        74 |        65 |              74 |        73 |        69 |
| Fills                             |       1,239 |     1,042 |       785 |           1,029 |       826 |       672 |
| Round trips                       |         606 |       508 |       375 |             505 |       402 |       322 |
| Idle sessions                     |       1,328 |     1,389 |     1,489 |           1,434 |     1,477 |     1,534 |
| … of which signed, all expired    |           – |        80 |       192 |               – |        80 |       210 |
| Idle groups, of 240               |          80 |        96 |       128 |              80 |        96 |       128 |
| Failed purchases / failed sales   |       4 / 5 |     0 / 0 |     0 / 0 |           0 / 5 |     0 / 0 |     0 / 0 |
| Expired purchases / expired sales |           – | 220 / 257 | 622 / 487 |               – | 176 / 249 | 622 / 472 |
| Unfinished sessions               |          27 |        26 |        35 |              19 |        22 |        28 |
| Pending at the end                |           8 |         0 |         0 |               0 |         0 |         0 |
| Worst drawdown                    |     791 bps |   722 bps |   568 bps |         791 bps |   722 bps |   568 bps |
| Network fees, XOR                 |     124.826 |   104.221 |    78.516 |         103.421 |    82.617 |    67.214 |
| Pool fees, XOR                    |       9.979 |     8.354 |     6.299 |           8.319 |     6.649 |     5.421 |
| Fees per round trip, XOR          |      0.2225 |    0.2216 |    0.2262 |          0.2213 |    0.2221 |    0.2256 |
| Capital in use                    |       0.45% |     0.46% |     0.42% |           0.32% |     0.31% |     0.31% |

A dual win is a finished session that ends with more XOR and a higher DAI value. Repeated failures are zero in both arms, because no order fails.

**The zero failures are an artefact.** Books in this replay change once an hour and quotes fall in the first 15 minutes. An order with at most 414 s can never meet a changed historical book. The same limit means the replay cannot say whether 414 s or 126 s is safer.

## Where the difference comes from

Change in spendable XOR against the reference, exact and additive:

| Effect                                  | 414 s, hourly | 414 s, persistent | 126 s, hourly | 126 s, persistent |
| --------------------------------------- | ------------: | ----------------: | ------------: | ----------------: |
| 1. Failures removed (charges returned)  |        +0.900 |            +0.500 |        +0.900 |            +0.500 |
| 2. Fills lost, other receipts unchanged |      −135.544 |          −128.919 |      −163.378 |          −158.940 |
| 3. Everything after                     |      +110.945 |          +102.749 |      +108.488 |          +110.806 |
| **Total**                               |   **−23.699** |       **−25.670** |   **−53.990** |       **−47.634** |
| Effects 2 and 3 together                |       −24.600 |           −26.170 |       −54.890 |           −48.134 |

| Reference orders beyond the window | 414 s, hourly | 414 s, persistent | 126 s, hourly | 126 s, persistent |
| ---------------------------------- | ------------: | ----------------: | ------------: | ----------------: |
| Filled purchases / sales           |     138 / 109 |         108 / 104 |     212 / 192 |         160 / 183 |
| Failed purchases / sales           |         4 / 5 |             0 / 5 |         4 / 5 |             0 / 5 |
| Pending at the end                 |             8 |                 0 |             8 |                 0 |
| Share of all reference fills       |           20% |               21% |           33% |               33% |

- **Failures removed** are worth less than 1 XOR. Fourteen paid failures disappear. All of them had a one-hour delay.
- **Fills lost** looks large because a lost sale leaves its whole lot unsold in this static edit. Late sales alone account for −133.8 and −129.8 XOR at 414 s. That last split was not in the protocol. It was added after the results were seen and is descriptive only.
- **Everything after** is mostly the same wallets selling those lots at a later quote. It recovers about four fifths of the loss at 414 s, and about two thirds at 126 s.
- What remains is the net cost, in this replay, of purchases that never happened and lots that sold later or not at all.

Expired purchases / sales by the delay they drew:

| Drawn delay | 414 s, hourly | 414 s, persistent | 126 s, hourly | 126 s, persistent |
| ----------- | ------------: | ----------------: | ------------: | ----------------: |
| 180 s       |             – |                 – |       88 / 85 |           92 / 81 |
| 300 s       |             – |                 – |      109 / 83 |          112 / 73 |
| 600 s       |       44 / 35 |           36 / 37 |     100 / 101 |         100 / 100 |
| 900 s       |       84 / 90 |           64 / 79 |     161 / 122 |         184 / 104 |
| 1,800 s     |       40 / 46 |           32 / 48 |       76 / 27 |           58 / 43 |
| 2,700 s     |       40 / 55 |           32 / 50 |       60 / 41 |           52 / 51 |
| 3,600 s     |       12 / 31 |           12 / 35 |       28 / 28 |           24 / 20 |

## Gates

Applied as written in [gates.md](../smart-viability/gates.md), 25 per book. No arm passes all nine criteria in any of the 48 schedules.

| Gate                                         | Needed                 | 414 s, hourly | 414 s, persistent | 126 s, hourly | 126 s, persistent |
| -------------------------------------------- | ---------------------- | ------------: | ----------------: | ------------: | ----------------: |
| Positive spendable XOR                       | 24 of 24               |            21 |                23 |            14 |                17 |
| More spendable XOR                           | 24 of 24               |             3 |                 6 |             0 |                 1 |
| More fills                                   | 24 of 24               |             0 |                 0 |             0 |                 0 |
| Fewer idle wallets                           | 24 of 24               |             0 |                 3 |             0 |                 0 |
| Fewer paid failures                          | 24 of 24, unattainable |             9 |                 5 |             9 |                 5 |
| Lower worst drawdown                         | 24 of 24               |            14 |                14 |            16 |                16 |
| No more unsold positions                     | 24 of 24               |            19 |                17 |            13 |                13 |
| No worse marked XOR                          | 24 of 24               |             0 |                 0 |             0 |                 1 |
| Improvement without any start                | 24 of 24               |             0 |                 0 |             0 |                 0 |
| All nine together                            | 24 of 24               |             0 |                 0 |             0 |                 0 |
| More dual wins                               | > reference            |        **+4** |               −12 |           −42 |               −43 |
| … after one more charge                      | > reference            |            −1 |                −1 |           −12 |                −3 |
| … where XOR was flat or down                 | no fewer               |         **0** |                −1 |            −9 |                −5 |
| More spendable XOR                           | > reference            |       −23.699 |           −25.670 |       −53.990 |           −47.634 |
| More marked XOR                              | > reference            |       −22.446 |           −20.945 |       −43.936 |           −36.634 |
| More round trips                             | > reference            |           −98 |              −103 |          −231 |              −183 |
| More fills                                   | > reference            |          −197 |              −203 |          −454 |              −357 |
| Fewer idle wallets                           | < reference            |           +61 |               +43 |          +161 |              +100 |
| Fewer paid failures                          | < reference            |        **−9** |            **−5** |        **−9** |            **−5** |
| Lower worst drawdown                         | < reference            |   **−69 bps** |       **−69 bps** |  **−223 bps** |      **−223 bps** |
| No more unfinished sessions                  | ≤ reference            |        **−1** |                +3 |            +8 |                +9 |
| More dual wins without any start             | > 0                    |           −10 |               −17 |           −49 |               −54 |
| More spendable XOR without any start         | > 0                    |       −26.584 |           −28.722 |       −58.502 |           −52.892 |
| More dual wins without any adjacent pair     | > 0                    |           −10 |               −17 |           −49 |               −54 |
| More spendable XOR without any adjacent pair | > 0                    |       −26.584 |           −28.722 |       −58.502 |           −52.892 |
| **Gates passed**                             | 25                     |         **5** |             **2** |         **2** |             **2** |

Bold cells pass. Fewer failures in every schedule is out of reach in 34 of 48 schedules, where the reference has none. It counts as failed. Fewer failures overall passes only because failures cannot happen here. Drawdown is lower because less is traded.

## By calendar start

Spendable XOR. The four refused starts are zero.

| Start  | Ref, hourly |  414 s |  126 s | Ref, persistent |  414 s |  126 s | Dual wins, hourly | Dual wins, persistent |
| ------ | ----------: | -----: | -----: | --------------: | -----: | -----: | ----------------: | --------------------: |
| 22 Mar |           0 |      0 |      0 |               0 |      0 |      0 |         0 / 0 / 0 |             0 / 0 / 0 |
| 31 May |       +6.52 |  +9.40 | +11.03 |           +6.80 |  +9.85 | +12.05 |      48 / 52 / 55 |          48 / 53 / 59 |
| 14 Jun |      +34.41 | +21.75 | +17.00 |          +35.62 | +24.06 | +19.30 |         8 / 2 / 0 |             8 / 2 / 0 |
| 28 Jun |      −20.74 | −29.40 | −30.72 |          −10.88 | −23.66 | −23.04 |       22 / 12 / 0 |           20 / 12 / 0 |
| 12 Jul |           0 |      0 |      0 |               0 |      0 |      0 |         0 / 0 / 0 |             0 / 0 / 0 |
| 26 Jul |       +0.77 |  +1.22 |  +0.79 |           +0.49 |  +0.74 |  +0.50 |         0 / 0 / 0 |             0 / 0 / 0 |
| 9 Aug  |           0 |      0 |      0 |               0 |      0 |      0 |         0 / 0 / 0 |             0 / 0 / 0 |
| 23 Aug |       +9.57 |  +9.57 |  +6.53 |           +9.57 |  +9.57 |  +6.53 |       12 / 12 / 8 |           12 / 12 / 8 |
| 6 Sep  |       +5.58 |  +4.12 |  −0.95 |           +4.12 |  +2.10 |  −5.80 |     96 / 110 / 85 |          72 / 69 / 54 |
| 2 Dec  |      +28.86 | +24.61 |  +7.30 |          +21.39 | +18.77 |  +9.91 |         6 / 8 / 2 |             6 / 6 / 2 |

Dual wins are reference / 414 s / 126 s.

- The loss is concentrated. At 414 s, two adjacent starts (14 and 28 June) hold 90% of it in the hourly book and 95% in the persistent book. Without them the change is −2.38 and −1.32 XOR.
- The loss survives any single deletion. Without 14 June, 414 s is still 11.04 XOR behind the hourly reference. Without 28 June it is 12.89 XOR behind the persistent one.
- The totals depend on few starts too. Without its best start, 414 s keeps 16.66 and 17.38 XOR. Without 31 May and 14 June it keeps 10.12 and 7.53 XOR. At 126 s the same deletions give −6.02 and 0.17, then −17.04 and −11.89 XOR.
- Only seven starts trade. That is the real sample size.

## By schedule setting

Spendable XOR:

| Setting              | Ref, hourly |  414 s |  126 s | Ref, persistent |  414 s |  126 s |
| -------------------- | ----------: | -----: | -----: | --------------: | -----: | -----: |
| 5 wallets per group  |      +28.20 | +22.10 |  +5.22 |          +31.56 | +21.22 |  +4.97 |
| 10 wallets per group |      +36.77 | +19.17 |  +5.76 |          +35.55 | +20.21 | +14.50 |
| 50% sale depth       |      +23.46 | +15.61 |  +0.87 |          +24.06 | +18.65 |  +5.96 |
| 100% sale depth      |      +41.51 | +25.66 | +10.11 |          +43.04 | +22.78 | +13.51 |
| 25 bp haircut        |      +33.72 | +23.05 |  +8.11 |          +34.82 | +22.68 | +11.52 |
| 50 bp haircut        |      +31.25 | +18.22 |  +2.87 |          +32.28 | +18.75 |  +7.95 |
| Delay seed 17        |      +18.44 | +17.32 |  +3.96 |          +16.15 | +16.76 |  +9.68 |
| Delay seed 29        |      +30.66 | +22.23 | +14.47 |          +26.71 | +19.51 | +13.82 |
| Delay seed 43        |      +15.86 |  +1.72 |  −7.45 |          +24.25 |  +5.16 |  −4.03 |

The delay seed matters as much as any setting: at 414 s the hourly loss ranges from 1.1 to 14.1 XOR between seeds.

## Fixed delay profiles

One seed, 50% depth, 50 bp haircut, 150 approved sessions per book. Not part of the totals above.

| Delay on every order | Book       | Arm       | Fills | Round trips | Idle | Failed buys / sales | Expired buys / sales | Spendable XOR | Dual wins |
| -------------------- | ---------- | --------- | ----: | ----------: | ---: | ------------------: | -------------------: | ------------: | --------: |
| 12–90 s              | Hourly     | All three |   125 |          61 |  104 |               0 / 0 |                0 / 0 |        +5.896 |        17 |
| 12–90 s              | Persistent | All three |    97 |          47 |  115 |               0 / 0 |                0 / 0 |        +5.395 |        11 |
| 180–900 s            | Hourly     | Reference |    97 |          48 |  110 |               0 / 0 |                    – |        +3.904 |        16 |
| 180–900 s            | Hourly     | 414 s     |    61 |          30 |  121 |               0 / 0 |              47 / 33 |        +2.019 |         9 |
| 180–900 s            | Hourly     | 126 s     |     0 |           0 |  150 |               0 / 0 |              178 / 0 |             0 |         0 |
| 180–900 s            | Persistent | Reference |    63 |          31 |  127 |               0 / 0 |                    – |        +3.072 |        10 |
| 180–900 s            | Persistent | 414 s     |    47 |          23 |  129 |               0 / 0 |              25 / 26 |        +2.129 |         9 |
| 180–900 s            | Persistent | 126 s     |     0 |           0 |  150 |               0 / 0 |              178 / 0 |             0 |         0 |
| One hour             | Hourly     | Reference |    30 |          14 |  123 |              11 / 2 |                    – |        −1.603 |         6 |
| One hour             | Hourly     | 414 s     |     0 |           0 |  150 |               0 / 0 |               76 / 0 |             0 |         0 |
| One hour             | Hourly     | 126 s     |     0 |           0 |  150 |               0 / 0 |              178 / 0 |             0 |         0 |
| One hour             | Persistent | Reference |    27 |          13 |  128 |               8 / 1 |                    – |        −0.239 |         7 |
| One hour             | Persistent | 414 s     |     0 |           0 |  150 |               0 / 0 |               76 / 0 |             0 |         0 |
| One hour             | Persistent | 126 s     |     0 |           0 |  150 |               0 / 0 |              178 / 0 |             0 |         0 |

**With a one-hour delay on every order, the app cannot trade at all.** Every order expires, every wallet stays at its starting balance. Zero is better than the reference's −1.603 and −0.239 XOR only because nothing happened. That is a statement about the app, not a profit. The 22 paid failures the reference shows there could not happen in the app either.

A shorter window frees the group's reservation sooner, so more orders are signed and expire (178 against 76).

## Overlapping calendars

163 overlapping starts, two cases per book, 1,605 approved sessions. They reuse the same hours and add no independent evidence.

| Book       | Arm       | Fills | Round trips |  Idle | Failed buys / sales | Expired buys / sales | Unfinished | Worst drawdown | Spendable XOR | Dual wins | After one more charge |
| ---------- | --------- | ----: | ----------: | ----: | ------------------: | -------------------: | ---------: | -------------: | ------------: | --------: | --------------------: |
| Hourly     | Reference | 1,187 |         580 | 1,159 |              15 / 7 |                    – |         27 |      1,154 bps |       +35.385 |       188 |                    70 |
| Hourly     | 414 s     | 1,035 |         502 | 1,230 |               0 / 0 |            193 / 144 |         31 |      1,058 bps |       +19.267 |       156 |                    60 |
| Hourly     | 126 s     |   828 |         393 | 1,304 |               0 / 0 |            585 / 316 |         42 |      1,058 bps |        +0.444 |       118 |                    51 |
| Persistent | Reference |   964 |         479 | 1,253 |              13 / 7 |                    – |          6 |      1,154 bps |       +45.080 |       152 |                    55 |
| Persistent | 414 s     |   856 |         424 | 1,307 |               0 / 0 |            162 / 122 |          8 |      1,059 bps |       +33.837 |       135 |                    47 |
| Persistent | 126 s     |   697 |         341 | 1,362 |               0 / 0 |            546 / 289 |         15 |      1,059 bps |       +21.987 |       108 |                    48 |

## What this does not show

- **How often a prompt order really fails.** The replay has no price moves inside an hour. The [fill-price study](../smart-fillprice/README.md) could only bound survival at 58–100% with the one-hour book and 92–100% with quarter-hour data on one start. So this result cannot rank 414 s against 126 s on failure risk. It shows only what each window gives up.
- **How long real orders take.** The delay mix (70% up to 90 s, 20% 180–900 s, 10% 900–3,600 s) is an assumption of the program. It puts 20% of draws above 414 s and 30% above 126 s. The loss in the headline follows from that mix. With delays of 12–90 s, both windows cost nothing.
- **The exact window.** 414 s and 126 s are nominal upper limits at 6 s per block. Slower blocks make real windows longer. Two chain heights in the repository's `AGENTS.md`, for 12 and 15 November, imply about 6.8 s per block. At that pace 64 blocks take about 435 s, and the whole window with its 30 s of preparation about 465 s, or 139 s with 16 blocks. This is one stretch of three days. The delay mix has no value between 414 and 465 s or between 126 and 139 s, so the same draws would be too long. Real windows can also be shorter: the signing library starts the era at the last finalized block when that is at most five blocks behind.
- **What the shipped app would earn.** The simulated wallet carries on after an expiry. The app ends the session 90 s after sending if the order is not final, even if it fills later, as described [below](#change-needed-in-the-app).
- **Any prediction.** Both panels have been used for at least 138 earlier policy arms. The early-entry labels still come from the old delays.

## Change needed in the app

Nothing was changed. Line numbers are from the working tree on 22 December 2026, which other sessions are editing.

### Today, an order that never lands stops trading for good

1. After `send`, the app waits at most 90 s for finalization, then raises `bots.errors.pending` (`live.ts:1152`).
2. The error ends the session and sets the bot to `attention` (`live.ts:1192-1214`, `controller.ts:1440-1452`). This also happens to an order that fills after 90 s.
3. The order stays `submitted`. `receipt()` returns nothing when the signature is not found, by design (`live.ts:361`), and `reconcile` settles only a found receipt (`live.ts:626-655`).
4. `settleOrder` refuses to close a submitted order without a finalized receipt (`storage.ts:350-382`), and `reserveOrder` refuses every new order of that account while one is pending (`storage.ts:262-273`, `policy.ts:460-463`). Stopping or deleting the bot is refused too (`storage.ts:861`, `:973`).

So one expired order blocks all live bots of that account in that browser. I found no way out in the code I read. `smart-lifetime-app.spec.ts` runs the two ledger refusals in step 4 against the current code. The rest was read, not run.

The caution is right: a missing order must never be assumed dead while it can still land. What is missing is a proof that it no longer can.

### For the 414 s window

The era is already 64. What has to change is the handling above.

- **Save the last valid block.** When signing, store the birth block and death block of the signed era next to `signedAtBlock` (`live.ts:1067-1090`, `storage.ts:908-928`, `types.ts:307`). `signedAtBlock` is a separate read and is not the era's birth block.
- **Prove expiry.** In `receipt()` (`live.ts:288-363`), return a new "expired" result only if the finalized chain has passed the death block and every canonical block from signing to the death block was read without finding the signature. A failed or partial read proves nothing.
- **Release with no charge.** `settleOrder` accepts that proof, records a new final status, releases the reservation and leaves balances, fees and the trade count alone. `pendingOrder` stays as it is.
- **Wait instead of stopping.** After 90 s, keep the session and the reservation, and let `reconcile` decide between filled, failed and expired. No new order in the meantime.
- **Treat an expiry as this replay does.** Confirm an entry again, drop the previous sale offer, record no delay.
- **Read the nonce from finalized state** after an expiry. A node that still holds the dead order can report the next number.

Tests: order found in the last valid block; death block not final yet; a gap or an error in the scan; a reorganised block; a reload between send and expiry; expiry of a sale with the fee budget nearly spent; expiry after the session ends; two bots waiting for the same account; an order that finalizes after 90 s but in time.

### For the 126 s window

Everything above, and:

- `era: 64` becomes 16 in `live.ts:275` and `goal-signing.ts:62`, and the check `> 64` becomes `> 16` in `live.ts:1082`.
- The finality lag now matters. If the era starts five blocks back, only 11 of 16 blocks are left. The birth block should be read as late as possible, and wallet approval time comes out of the same window.
- Tests that pin 64: `live.spec.ts:242`, `signer.spec.ts:206`, `goal-live.spec.ts:187`, `goal-signing.spec.ts:24`. Add a rejected signature with a longer era and a slow external wallet.

This study gives no reason to prefer 16. It gives up more fills, and its possible benefit, fewer failures from price moves within minutes, cannot be measured here.

## Checks

- **Reference**: all 64 shadow replays equal the archived text.
- **Repetition**: two complete passes, split into 8 and 7 parts, gave 64 byte-identical files and the same archive. The summary was generated twice with the same bytes.
- **Independent audit**: passed for all 64 cases in both arms, and for the reference. It recomputed every delay draw, quote time, price, balance, reservation and refusal without the replay's code. In both arms and all cases together: 6,457 expired orders, each closed at quote + `L` with no charge, and 7,293 fills priced exactly.
- **Before the first expiry**: every chain of starts equals the reference, including all signed terms.
- **Causality**: 512 checks, four for each of the 64 cases and both windows. 470 passed, 42 were inconclusive and none failed. No earlier decision changed in any of them. Late delays were replaced by other late delays, later reserves were changed, later orders swapped between settling and expiring, and the other haircut was used. [Table by case](experiments.md#result-of-the-causality-run), [rows](causality.ndjson).
- **What the 512 rows really cover**: much less than 512 independent tests. The reserve and delay checks cut at 43 distinct hours in 12 starts, the haircut checks at 9 moments in 2 starts. Cases that differ only in haircut or book often repeat the same cut. The 350 passes that compare earlier decisions looked at 1 to 51 of them, median 11, and at fewer than five in 49. They hold 158 different sets of decisions. Only the redraw check compares the whole replay of all starts.
- **What the inconclusive rows left open**: 20 leave nothing open, because nothing expired (8) or no order settled (12). The other 22 are reserve checks that cut at the last order of their start, so nothing could react. All 22 were repeated with a cut one hour earlier, or in the next start that allows one. All 22 pass, with 4 to 37 earlier decisions compared. They cover 7 distinct hours, and one size of change, 5% more XOR in the pool.
- **Early-entry labels**: the causality tool keeps them fixed. A label may count only when its 336 hours are over. A unit test covers both sides of that limit, and a recount of the finished labels agrees with all 10,205 published forecasts.
- **Against a refusal**: driven by hand, an expired purchase led to exactly the same later proposals as an unsigned refusal, an expired sale never sold sooner, and five sales expiring with one charge left in the fee budget cost nothing.
- **Tests and tools**: 59 tests in five files pass, eight of them added with the corrections below. ESLint passes. Prettier passes on every file except the generated `summary.json`. TypeScript reports 370 known diagnostics without this study's files and 371 with them. The extra one is existing code, `src/features/bot-trading/execution-codecs/pool.ts:82`. It appears because `smart-lifetime-app.spec.ts` imports the app's ledger. None is in a file of this study.

## Corrections after independent verification

22 December 2026. The [verification](../smart-viability/verification.md) checked this study. No result, rule or window changed, and nothing was scored again. Old and new wording is in the [experiment log](experiments.md#response-to-independent-verification).

- **Headline (finding 13).** It read as if expiry in the shipped app costs 36–38%. It now says that the loss follows from the assumed delays, is zero at 12–90 s, and that today's app would stop instead of carrying on.
- **Windows (16).** 414 s and 126 s are now called nominal upper limits at 6 s per block throughout. The figure for slower blocks was added.
- **Late sales (23).** The split under "Where the difference comes from" is now marked as added after the results.
- **Causality (24).** The tool crashed when no order settled and passed changes that did nothing. Both are fixed. It now covers all 64 cases, where it covered two.
- **TypeScript.** The count is 371 with this study's files, not 370. The extra error is existing code.
- **Coverage (44), 22 December, later the same day.** The README gave 512 checks without saying that they cut at only 43 distinct hours. It now states the real coverage. The 22 reserve checks that could not show anything were repeated with an earlier cut, and the limit for early-entry labels has a test. Old and new wording is in the [log](experiments.md#response-to-finding-44).
- **Listing of `docs/reports`.** The [log](experiments.md#the-listing-of-docsreports) now says that the names shown contained no protected one, but that the command read the whole folder.

## Reproduce

From the repository root, with the guard:

```sh
G="$PWD/scripts/bots/smart-viability-guard.mjs"
root="$(node --import "$G" --import tsx scripts/bots/smart-calibrate-snapshot.ts)"
cd "$root" # then once per PART of 8
node --import "$G" --import tsx scripts/bots/smart-lifetime-study.ts OUTPUT PART 8
cd - # back in the repository
node --import "$G" --import tsx scripts/bots/smart-lifetime-report.ts --pack OUTPUT > replay.ndjson.gz
node --import "$G" --import tsx scripts/bots/smart-lifetime-report.ts docs/reports/smart-lifetime/replay.ndjson.gz > summary.json
```

`smart-lifetime-mechanics.ts` runs inside the same snapshot, and so does the causality check. It writes one file per case and skips finished ones, so the same command resumes:

```sh
node --import "$G" --import tsx scripts/bots/smart-lifetime-causality.ts --out OUTPUT $(seq 0 63)
```

`smart-lifetime-causality.ts --again causality.ndjson --out OTHER` repeats the reserve checks that had no effect. `smart-lifetime-causality.ts --table causality.ndjson` prints the table of the first round.
