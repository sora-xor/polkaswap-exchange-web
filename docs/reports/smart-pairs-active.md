# Smart Active v3 and standard Smart after fees

This comparison covers saved `pair-v3` rules. For new Smart Active reviews see the
[v4 pullback replay](smart-pairs-pullback.md).

[Smart Active](../bots-smart-pairs.md#smart-active) increased completed round trips by 15.4% and mean net gains
by 14.1% on the 872 overlapping development sessions. The improvement varied by market and reversed in the
latest part of the archive. The default remains standard Smart. Selecting Active requires a separate review.

## Simulated results

Each session started with 10 XOR including a 2 XOR fee reserve. A completed round trip is one filled purchase
followed by a sale of the whole position. Net change includes both pool fees, price impact and network fees,
including fees on failed orders. It values any unsold tokens at the final pool's minimum sale proceeds less the
sale fee, floored at zero. This is an estimate. The bot does not force that sale, and its trading limits can
prevent it. Each mean includes idle, losing and still-open runs.

| Starts | Strategy | Runs | Buys | Round trips | Failed orders | Gained / lost / flat | Unsold | Mean XOR | Worst XOR |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Every 14 days | Smart | 64 | 50 | 45 | 5 | 26 / 5 / 33 | 5 | +0.2917 | −0.5108 |
| Every 14 days | Active | 64 | 58 | 53 | 4 | 28 / 5 / 31 | 5 | +0.3368 | −0.6711 |
| Daily | Smart | 872 | 651 | 585 | 69 | 366 / 61 / 445 | 66 | +0.2739 | −1.1693 |
| Daily | Active | 872 | 749 | 675 | 58 | 386 / 65 / 421 | 74 | +0.3126 | −1.1693 |

**Median net change was zero** in all four rows. Counting only the change in the wallet's XOR balance, with
no credit for unsold tokens, the mean increased from +0.0672 to +0.1130 XOR across daily starts and from
+0.0350 to +0.1111 XOR across separate starts. This measure deducts the full cost of any remaining tokens.

The daily windows share up to 13 of 14 days. A single market move can affect many starts. The 64 runs avoid
time overlap within a pair, though all four markets share XOR. Maximum peak-to-trough drawdown reached 39.88%
in daily runs and 16.53% on the separate starts for both rules. Network fees across daily runs rose from
130.53 to 148.23 XOR. These totals count repeated simulations of the same capital and trading dates.

### Markets

Each pair had 218 daily starts. DAI and VAL account for the increase in completed trades. KUSD had two fewer
round trips and higher mean net gains. ETH lost money on average under both rules.

| XOR pair | Smart round trips | Active round trips | Smart mean XOR | Active mean XOR | Smart unsold | Active unsold |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| DAI | 267 | 307 | +0.6365 | +0.7242 | 18 | 19 |
| KUSD | 157 | 155 | +0.2467 | +0.2561 | 9 | 13 |
| VAL | 160 | 212 | +0.2327 | +0.2903 | 27 | 30 |
| ETH | 1 | 1 | −0.0204 | −0.0204 | 12 | 12 |

### Dates and execution assumptions

The development files span March 1 through October 25, 2026. Earlier sessions were used to compare recovery
prices, trend filters, order caps, entry cutoffs and exit levels. The first candidate used a 24-hour upper
quartile with the 95% low test. It completed 774 round trips across 872 runs, averaging +0.2919 XOR including
inventory, but left 121 positions open. Mean cash change fell to −0.0292 XOR and the latest 92 sessions
averaged only +0.0617 XOR including inventory. That candidate was discarded.

The next comparison on the earlier period also required improvement in the ending XOR balance. The selected
rule uses the full 48-hour quartile and only raises the recovery price when the last 24-hour average is at
least the 48-hour average. Its separate and daily results improved on both measures in that period.
The later dates had already been examined for the first candidate and earlier research. All results are
exploratory and lack independent validation. The original one-time study applies only to the old v1 rule.

| Scenario | Runs | Smart round trips | Active round trips | Smart mean XOR | Active mean XOR |
| --- | ---: | ---: | ---: | ---: | ---: |
| Earlier daily starts ending by the split | 728 | 523 | 603 | +0.3030 | +0.3547 |
| Later daily starts | 92 | 44 | 42 | +0.2143 | +0.1303 |
| Later starts every 14 days | 8 | 4 | 4 | +0.0960 | +0.0510 |
| Competitor before every order, daily | 872 | 575 | 653 | +0.2352 | +0.2635 |
| Competitor before every order, every 14 days | 64 | 44 | 51 | +0.2462 | +0.2792 |
| Minimum fills at the close, daily | 872 | 610 | 691 | +0.2835 | +0.3061 |

The split is September 19 at 01:00 UTC. The 52 sessions crossing it appear only in full-period totals.
In the later 92 runs, Active ended with unsold tokens 40 times versus 35 for Smart. Active lost money
in 34 runs versus 31 for Smart. No rule guarantees an exit or a positive return.

The recorded simulation requests a quote at least one minute after each signal, then a fill at least one
minute later. A delay exceeding ten minutes on either leg skips the order. The archive has uneven coverage
around signals. Delays skipped 71 Active opportunities and 11 standard ones across the daily runs. The
hourly samples can be 40 minutes early or 15 seconds late. The study uses recorded depth at the close while
the live bot infers that depth from the newer quote. Each replay assumes the pool resumes its recorded path
after an order.

The competitor moves the pool in the same direction by trading 0.25% of its input reserve before each fill.
The minimum-fill scenario takes the minimum accepted output at the hourly close and removes quote delays,
missed fills and competing trades. It tests sensitivity to missing observations and cannot bound live losses.

## Reproduction

Run `yarn tsx scripts/bots/pairs-compare.ts` from the repository root. Use the `pair-v2` and `pair-v3` rows
for this comparison and omit the per-market `later-<symbol>` breakdown. It reads the nine development files in
[the manifest](smart-pairs/development.json) locally. It uses the 0.6% XOR-side pool fee, 0.5% slippage limit,
0.100021 XOR per attempted swap, the opening pool's approved sale limit and the last 48 hours reserved for exits.
The first session starts at hour index 168. The script advances 24 or 336 hours and only scores full 336-hour
windows. Later separate starts are anchored at the split. The output uses XOR base units with 18 decimals.
The [comparison CSV](smart-pairs-active.csv) expresses those amounts in XOR. The app review uses current fees
and current depth across the last 14 days, so its results will differ.
