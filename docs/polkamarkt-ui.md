# Polkamarkt browsing and trading

Polkamarkt opens at `/#/polkamarkt`. The most active market is featured at the top
(`FutureSightHero`) with its question, closing date and odds; **Pick YES** or
**Pick NO** opens it with that side ready in the trade ticket. Below it, three
short steps explain how a market works. An account with positions, trades or
markets of its own sees those instead of the steps.

The other markets follow as cards. A card opens its market, and its YES and NO
buttons open it with that side chosen. The status control (**Active**, **Closed**,
**All statuses**), search and, for a connected account, the creator-only filter
are always visible; category buttons appear when the listed markets have more
than one category. **Clear filters** restores the active-market view. The featured
market is left out of the cards until a filter is used, but it still counts.

Selecting a market opens its existing hash route, and **All markets** returns to
the board with the current filters preserved. The next market starts on YES again.

## The future-sight animation

Each market is drawn as a bundle of possible futures. Threads of light leave a
cat's-eye crystal ball and end at YES or NO, and the share that ends at YES equals
the market's YES chance: 60 of 100 threads for 60%. A possible but tiny chance
keeps one thread. Unknown odds stay unsorted and are never drawn as an even split.
A resolved market sends every thread to its result.

- `lib/futures.ts` holds the shared geometry. The hero (`FutureSightArt`), the
  cards (`MarketFuturesFan`) and the time left in **Chance over time** all use it.
- The hero uses WebGL (`lib/futureSightRenderer.ts`), loaded after first paint. The
  eye follows the pointer, pointing at a side lights its futures, and opening a
  market or submitting a trade sends a wave through them.
- It pauses off-screen, in a hidden tab and after two minutes without input. Reduced
  motion, data saving, small devices and devices that cannot keep up get one still
  frame. Without WebGL the same picture is drawn as SVG.
- The art is decorative and hidden from screen readers. It receives a display
  percentage only, never token amounts, and the numbers beside it carry the
  information. In right-to-left languages it is mirrored.
- With `vector-effect: non-scaling-stroke`, write dash lengths in screen pixels and
  do not set `pathLength`: browsers measure those dashes on the screen.

## Market questions and odds

- YES is green and NO is red on market cards, charts, trade tickets and shared
  images. A thicker border marks the selected trade. For new outcome displays,
  use `data-polkamarkt-outcome="YES"` or `"NO"` with `outcomes.css` and draw SVG
  marks with `currentColor`. The PNG uses a fixed palette for its dark background.
- Cards show the first question from the original market title, current YES/NO
  percentages, and market context. They do not paraphrase thresholds, dates, or
  other conditions. Titles without a safe question boundary remain intact.
- The full original title and additional description remain available under
  **Market rules** in the detail view. Short headings are a browsing aid; the
  complete rules define the outcome.
- Put percentages in `<bdi dir="ltr">`. Without it, `<1%` reads as `1%>` in Arabic,
  Hebrew and Urdu.
- Dates use the language of the app (`lib/marketDates.ts`), not that of the computer.
  Closing dates are estimated from the closing block and are left out until the
  current block is known.
- Card percentages use the current market probability. NO is its complement.
  They are display values, not guaranteed outcomes or an executable trade quote.
  Missing, invalid, or out-of-range probabilities display as unavailable.
- Cards have no synthetic history charts and do not request per-card history; their
  threads show the current chance only. Opening a market still loads its detailed
  outcome history.
- **Chance over time** places trades by date and ends at today. While the market is
  open, threads lead from today's chance to both possible results at the closing
  date. They are possibilities, not a forecast, and have no prices or probabilities
  of their own.

### Market connection lifecycle

The board reads the indexer immediately and reuses the selected SORA v2 connection
for runtime data. An empty successful runtime response completes the read. Allow
eight seconds for the app to connect before opening a temporary reader. A failed
or unsupported runtime query can also use that reader. It closes after the read,
after 15 seconds, on a node change or when leaving the board. The shared connection
belongs to the app and stays open.

Run `yarn typecheck:app` for TypeScript and TSX in `src`, including SDK declarations.
Use the production build and browser checks for the Vue pages.

### Probability data contract

Both Polkaswap and the standalone Polkamarkt app treat `probability` as a
percentage, `priceYes` as a fractional legacy fallback, and implied probability
basis points as hundredths of a percent. Values below one retain their units;
for example, `probability: 0.8` means 0.8%, not 80%. Missing values are not zero.
Implied probability fields take precedence over legacy indexed fields. Current
runtime odds replace stale indexed odds while indexed metadata is retained.

The runtime fallback uses the DPM virtual shares on both outcomes, with integer
arithmetic and the same basis-point truncation as the pallet. Real-position
totals alone are not market probabilities. Market discovery uses the public
indexer's supported `ID_DESC` ordering; the board ranks results locally.

Cards, detail labels and shares use one complementary rounding rule: round YES
once, then display NO as its complement. Nonzero probabilities below 1% appear
as `<1%` (and their complements as `>99%`). Historical snapshots retain their
precision; detail labels prefer the current quote over an older snapshot.

## Sharing a market

**Share image** opens the device's share menu with a PNG of the market, a text
summary and the market link. If the browser cannot share files, it copies the
PNG to the clipboard or downloads it. **Download PNG** saves the image directly.

**Share link on Telegram** and **Share link on X** open the selected service
with the summary and market link ready to review. To include the chart, attach
the downloaded PNG or choose the app from the **Share image** menu.

## Trading

Choose YES or NO, then **Buy shares** or **Sell shares**. When buying, **You pay
(KUSD)** identifies the collateral amount being entered, and **Shares you receive**
identifies the quoted output. When selling, the input is shares and **You receive**
identifies the quoted collateral output. The trading fee remains visible in the
quote summary. Slippage is available under **Trade settings**. **MAX** fills in the
whole balance without rounding, and an account short of KUSD gets a link to the
swap page.

Each side shows its chance and its price per share. They are different numbers: a
pari-mutuel curve charges more than the chance, so the price comes from
`getPricingCurvePosition`. The chance stands in for the price only for old markets
without a curve.

**You get if YES wins** estimates what the quoted purchase would pay out if nobody
traded afterwards: `(market collateral + this purchase after the fee) × shares
received ÷ (winning shares + shares received)`, as the pallet divides it. Its
virtual starting shares do not take part. The estimate (`lib/payout.ts`) reads the
market state after the quote. It can be below the amount paid when an outcome is
already likely, and is then shown in the warning color. It never blocks, delays or
feeds a transaction; without the market state it is left out.

Reporting a result early needs a bond and evidence, so it is not a third trade tab.
**Is the result already known? Report it** opens it from the end of the ticket while
the market is open and has no pending report.

The pricing curve remains visible for a selected DPM market. It is drawn once, in the
market details after the chance over time. It must not be hidden inside a collapsed
disclosure: users need to see the current curve position and
understand how trades move prices. The written explanation under **How prices move**
can be collapsed. Supporting oracle and mechanism metadata can
remain in expandable sections.

## Implementation constraints

This is a presentation change within the existing static Vue application. Keep
the existing wallet connection, quote validation, signing, claim, and market
creation flows. Token calculations continue to use the existing precision-safe
amount helpers. Hash navigation and relative assets remain compatible with IPFS;
the simplified UI introduces no server runtime.

Maintain keyboard-operable controls and visible focus states. Category and status
buttons expose their selected state; native disclosures keep their built-in
keyboard behavior. Hover effects must honor reduced-motion preferences, and
layouts must support narrow screens and right-to-left locales.
