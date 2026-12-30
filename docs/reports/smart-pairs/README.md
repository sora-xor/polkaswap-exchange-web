# Smart on several pairs: result

24 December 2026. Nothing here is committed, published or traded with real money.

## Result

Smart has a new rule, `pair-v1`, and trades XOR/DAI, XOR/KUSD, XOR/VAL and XOR/ETH. It was scored once on 8 November to
16 December 2026, a period that played no part in choosing it. Each session is 10 XOR for 14 days, after all fees.

| Pair     | Verdict      | Mean of 25 daily starts | Worst | Sessions up / no trade / down | Two separate sessions | Purchases |
| -------- | ------------ | ----------------------- | ----- | ----------------------------- | --------------------- | --------- |
| XOR/DAI  | **pass**     | +0.35 XOR               | 0.00  | 15 / 10 / 0                   | +0.31                 | 4         |
| XOR/ETH  | **pass**     | +0.36 XOR               | 0.00  | 14 / 11 / 0                   | +0.22                 | 3         |
| XOR/KUSD | **untested** | 0                       | 0.00  | 0 / 25 / 0                    | 0                     | 0         |
| XOR/VAL  | **fail**     | −0.27 XOR               | −1.89 | 10 / 0 / 15                   | +0.34                 | 4         |

The previous Smart rule had +0.25 XOR on XOR/DAI in the same sessions, and +0.03 in the two separate ones.

- **VAL is offered although it failed.** The protocol had decided that a pair that fails leaves Smart, so it was taken
  out after the test. The owner was shown this result and decided on the same day to add it back like the other tokens,
  without an extra warning on the page. The verdict stays "fail". The rule bought on 3 December and the price did not
  come back before the sessions ended.
- **KUSD stays without evidence** from this test: the rule never bought.

## What this does not show

- It is not proof of a profit. DAI and ETH passed on seven purchases, and those fall into the same two periods, 13 to
  14 and 21 to 22 November. That is about two independent events, not seven.
- ETH lost slightly in development (−0.02 XOR per session) on a single purchase, so its pass rests on this test alone.
- An open position was down by up to 17% of the budget on DAI and 21% on ETH before it recovered. In development it was
  up to 40% on DAI.
- There is no stop-loss. VAL shows what happens when a price does not come back.
- The daily sessions overlap, so the 25 results are not 25 tests.
- The replay has no competing traders. In development, competitors taking 0.25% of the pool before each order cost
  about 0.02 to 0.07 XOR per session on DAI, KUSD and VAL.

## Why a new rule

The previous rule bought 1 to 2 XOR at a time and had many special cases that were fitted to XOR/DAI. With network fees
of 0.2 XOR per round trip, orders of that size leave little. In development it made 0.15 XOR per session on DAI until
18 September and lost 0.17 after that. The new rule takes the size of each order from the pool itself, so the same few
lines work for every pool. It made 0.77 on DAI in the first period and lost 0.13 in the second. `protocol.md` has the
full development table, every change that was tried and the mistakes that were found.

## Reviews

Two independent reviews ran before the freeze. The first checked the scoring code and found no look-ahead and no
accounting error, but prices up to 27 minutes late, which are now refused. The second checked the app and found two
ways in which a position could get stuck, a test that proved nothing, and smaller points. All of them are fixed, except
that the fee of a failed purchase is not part of the sale target. The page says so.

## Open points

- The Studio, the practice mode and the pinned simulation still use the previous rule. They are marked "earlier
  version".
- A pool that was nearly empty a day ago can look like a dip. The app's price history has no pool sizes to detect this.
- After a change to `controller.ts`, `live.ts` or `storage.ts`, run `pair-live.spec.ts` and `pair-policy.spec.ts`
  again, and the runs on the private chain.
- No pair bot has run in a real wallet or with real money yet. The runs on a private chain are described below.

## On a private chain

On 24 December 2026, and again on 25 December, the rule ran on a private copy of the SORA chain with runtime 142,
development keys and made-up prices. The runs show that the app reviews, starts, decides, signs, sells and keeps its
books as intended. They say nothing about profit: the script moved the prices so that every bot could sell with a gain.

The app code ran in a separate process against the real node software. Only the price history came from a local server,
because the chain starts empty. The page itself was not part of the runs.

| Run           | What happens                                                                   | Orders of a bot        |
| ------------- | ------------------------------------------------------------------------------ | ---------------------- |
| `pairs`       | Four bots buy DAI, KUSD, VAL and ETH. The app is killed and opened again.      | buy, sell              |
| `failed-buy`  | The price rises while the first purchase is on its way, so the purchase fails. | failed buy, buy, sell  |
| `failed-sale` | The price falls while the first sale is on its way, so the sale fails.         | buy, failed sale, sell |
| `waits`       | One close stays below the average. The bot must not order until the next one.  | buy, sell              |

Three complete passes ran. The first used earlier versions of `controller.ts`, `live.ts` and `storage.ts`. The second
used the versions of commit `6a1450766`. The third, on 25 December, used the order code after the third release review:
`controller.ts`, `live.ts`, `storage.ts` and `policy.ts` had changed since the second pass (start, Continue, goals and
two windows, see [`docs/bots-order-recovery.md`](../../bots-order-recovery.md)), and the other 103 app files of the
bundle had not. Every evidence file names the hash of each app file in its bundle.

| Evidence        | App files | Orders | Checks passed | Change of the account |
| --------------- | --------- | -----: | ------------: | --------------------: |
| `pairs-4`       | first     |      8 |      19 of 19 |          3.398401 XOR |
| `failed-buy-4`  | first     |      3 |      10 of 10 |          0.407670 XOR |
| `failed-sale-4` | first     |      3 |      10 of 10 |          0.675739 XOR |
| `waits-4`       | first     |      2 |      11 of 11 |          0.721863 XOR |
| `pairs-5`       | second    |      8 |      19 of 19 |          3.404144 XOR |
| `failed-buy-5`  | second    |      3 |      10 of 10 |          0.407670 XOR |
| `failed-sale-6` | second    |      3 |      10 of 10 |          0.675739 XOR |
| `waits-5`       | second    |      2 |      11 of 11 |          0.721863 XOR |
| `pairs-6`       | third     |      8 |      19 of 19 |          3.375445 XOR |
| `failed-buy-6`  | third     |      3 |      10 of 10 |          0.407670 XOR |
| `failed-sale-7` | third     |      3 |      10 of 10 |          0.675739 XOR |
| `waits-6`       | third     |      2 |      11 of 11 |          0.721863 XOR |

In every completed run:

- The first purchase had exactly the size that the rule gives for the pool: 6.22 XOR for DAI, 4.66 for KUSD, 7.78 for
  VAL and 8 for ETH.
- Every sale sold the whole position, at or above the average, and its signed minimum covered all costs and 3% more.
- No bot sent more than one order per hour. A failed order cost one network fee, about 0.1 XOR, and the bot tried again
  only after the next close.
- The XOR balance of the account changed by exactly the amount in the bots' books, and no token was left over.
- No fill was worse than what the rule calculates for the pool, to one part in a billion.

Passes 1 to 3 are not results. In passes 1 and 2 the test script did not start the bots or found an old chain. In pass 3
the orders were right, but the script could not write the final state, and it expected orders that name the pool as
their only source, which the app does not do on purpose. `failed-sale-5` stopped before a bot started, because the chain
had bought VAL with collected fees during setup. None of this led to a change in the app. The files of these runs are
kept as they are, except that local folder names were shortened. The third pass had no run that was stopped or repeated:
its four runs started together and each completed with no deviation.

How to repeat the runs: [the guide of the chain tests](../../../scripts/chain-tests/README.md#smarts-pair-rule).

## Departures from the rules for this data

Readers who must not know prices from after 8 November should not open the section of the same name in `protocol.md`,
nor `result.json`, `test-run.log` or the `validation` files. That includes everyone in the XOR/DAI viability study.

- **Live prices seen before the freeze.** On 24 December at about 17:29 JST the author opened the app's Bots page with
  network access to check the new token choice. It showed percentage price changes of single tokens, for a few days
  inside the test period and for days after 16 December. The freeze was at 17:48. The 48-hour average, the 3% margin and
  the 12% share had been chosen before. These decisions came after it: the smaller purchase after very deep falls, the
  fee kept back for a failed sale, 2% room below the approved token amount, reading the pair's own pool, closer blocks
  for late quotes, and keeping 48 hours and 3% when the averages and margins were compared again on exact closes. The
  reviews gave the reasons for the changes, and none of them moved a development result by more than about 0.04 XOR. The
  author still knew the figures.
- **A request past the cutoff.** The first collector asked the archive for up to 16 blocks after 16 December 06:00 UTC.
  It refused the answer by its times. No price was shown or saved.
- **No guard.** The replays, the collector, the tests, ESLint and the type check ran without the viability study's
  guard script. The project-wide type check loads the source of every script in `scripts/bots`. No protected data file
  and none of the specs that the study calls unsafe was opened by the author, and no protected content was shown.
- A file search listed names, sizes and dates in protected folders. None of the files was opened.
- **One later pool state seen.** While preparing the private chain, after the test, the author read a file of the chain
  tests that holds the XOR/DAI reserves of mainnet block 28,834,564 (about 23 December). The rule was already frozen and
  scored, and the runs do not use these numbers.
- **A count over a file that should stay closed.** While preparing the commit on 24 December, an automatic line count
  ran over the changes of all modified documents, and `docs/bots-super-smart-forward.md` was among them. Only the number
  was seen.

## Files

| File                                    | Content                                                    |
| --------------------------------------- | ---------------------------------------------------------- |
| `protocol.md`, `protocol.lock.json`     | the rules of the test and the hashes of everything it used |
| `test-run.log`, `result.json`           | the run and its complete result                            |
| `development.json`                      | development figures of the frozen rule                     |
| `data/`                                 | pool reserves from the archive                             |
| `chain/`                                | evidence of every run on the private chain                 |
| `design-history/`, `collector-history/` | scripts of the experiments and of the first collector      |
| `sources/quant-loop.ts.txt`             | exact replay source used for the Smart v22 comparison      |
| `sources/quote-target.ts.txt`           | exact quote policy used for the Smart v22 comparison       |

## Verify the original comparison

Commit `6a14507666a49df71e2e494a029efdf1cc5ac447` contains the frozen study. The app's replay engine has since
changed. From the repository root, run `yarn test:unit --project unit-scripts tests/unit/scripts/bots/pairs-score.spec.ts`
to verify the SHA-256 digests of the replay and quote sources against their original entries in
`protocol.lock.json`. The Studio source has the same digest as the [archived Screen version](../smart-viability/sources/quant-studio.ts.txt)
and is checked there. This check leaves the sealed data and the one-time score unopened.

How the feature works: [`docs/bots-smart-pairs.md`](../../bots-smart-pairs.md).
