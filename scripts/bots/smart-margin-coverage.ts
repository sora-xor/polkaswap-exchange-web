/** After scoring only. Verify both historical break-even boundaries, then separate subsequent hypothetical sales. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { staleInterval } from './smart-anchor-slippage';
import { cashFlows, quotedCredit } from './smart-cadence-audit';
import { profitableReserve, type selectMargin } from './smart-margin-rule';
import { saleAvailability } from './smart-patience-availability';
import { HOUR, HOURS, panelDigest, units, validationCandidate, xor } from './smart-validation-replay';
import { comparisonPanels, smartTenForwardObservation } from './super-smart-compare';

type Comparison = NonNullable<NonNullable<ReturnType<typeof selectMargin>>['margin']>;
type Trace = Parameters<typeof cashFlows>[0] & {
  scenario: string;
  startMs: number;
  phase: number;
  panel: 'older' | 'recent';
  decisions: { at: number; input: string; fee: string; minimum: string; margin?: Comparison }[];
};
type Lot = { q: bigint; held: bigint };
type Book = { x: bigint; t: bigint };
type Costs = Parameters<typeof profitableReserve>[2];

/** Check every X and X-1 against a separate forward pricer, including pairs outside the historical profit set. */
export function verifyCoverage(books: Book[], original: Lot, smaller: Lot | undefined, costs: Costs, divisor: 1n | 2n) {
  assert(books.length === 503 && costs.slip === units('0.5'));
  const opportunities = (lot: Lot) => {
    const hurdle = lot.q + costs.buyFee + costs.sellFee;
    const priced = books.map(({ x, t }) => {
      const reserve = t / divisor;
      const minimum = profitableReserve(lot, reserve, costs);
      const proceeds = (n: bigint) => quotedCredit('sell', lot.held, n, reserve, costs.sellRate, 50n);
      assert(proceeds(minimum) > hurdle && proceeds(minimum - 1n) <= hurdle);
      return { quote: proceeds(x / divisor), inside: 19n * lot.held <= reserve, minimum };
    });
    return priced.slice(0, -1).map(({ quote, inside, minimum }, i) => ({
      viable: inside && quote > hurdle && priced[i + 1].quote >= quote,
      extra: quote > hurdle + costs.sellFee,
      minimum,
    }));
  };
  const base = opportunities(original);
  const alternative = smaller && opportunities(smaller);
  const indices = base.flatMap((p, i) => (p.viable ? [i] : []));
  const extra = indices.filter((i) => base[i].extra);
  return {
    pairs: indices.length,
    lost: alternative ? indices.filter((i) => !alternative[i].viable).length : 0,
    raised: alternative ? indices.filter((i) => alternative[i].minimum > base[i].minimum).length : 0,
    extraFeeSpan: extra.length ? extra.at(-1)! - extra[0] : 0,
  };
}

/** Delete all repeated starts that used the same quote together. Keep unaltered and refused grants in the denominator. */
export function quoteSensitivity(scheduled: number, rows: { quoteUtc?: string; delta: bigint }[]) {
  assert(Number.isSafeInteger(scheduled) && scheduled >= rows.length && scheduled > 0);
  const net = rows.reduce((sum, r) => sum + r.delta, 0n);
  const groups = new Map<string, { n: number; gain: bigint }>();
  for (const { quoteUtc, delta } of rows) {
    if (!quoteUtc) continue;
    const g = groups.get(quoteUtc) ?? { n: 0, gain: 0n };
    g.n++;
    g.gain += delta;
    groups.set(quoteUtc, g);
  }
  return {
    scheduled,
    meanCashDeltaXor: xor(net / BigInt(scheduled)),
    withoutQuote: [...groups].map(([quoteUtc, { n, gain }]) => ({
      quoteUtc,
      removed: n,
      cashDeltaXor: xor(gain),
      remainingMeanDeltaXor: n < scheduled ? xor((net - gain) / BigInt(scheduled - n)) : null,
    })),
  };
}

/** Independently price both bids on the same hour. Future full-lot bounds ignore discretionary exit gates. */
export function marginCoverage() {
  const panels = comparisonPanels('smart-ten-forward');
  assert.equal(panelDigest(panels.older), '25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9');
  assert.equal(panelDigest(panels.recent), '15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd');
  const { fees } = smartTenForwardObservation();
  const costs = {
    buyFee: units(fees.networkFeeXor),
    buyRate: units(fees.swapFeePercent),
    sellFee: units(fees.sellNetworkFeeXor),
    sellRate: units(fees.sellSwapFeePercent),
    slip: units('0.5'),
  };
  const traces: Trace[] = JSON.parse(readFileSync('docs/reports/smart-margin/fills.json', 'utf8'));
  const prior: Trace[] = JSON.parse(readFileSync('docs/reports/smart-latency/fills.json', 'utf8'));
  return ['direct', 'delay', 'delayHalf'].map((scenario) => {
    const rows = traces.filter((t) => t.scenario === scenario);
    assert.equal(rows.length, 117);
    const comparisons = rows.flatMap(({ startMs, phase, panel, decisions }) => {
      const m = panels[panel];
      const start = m.timestamps.indexOf(startMs);
      assert(start >= 502 && start + HOURS <= m.timestamps.length);
      const book = (i: number) => ({ x: m.xorReserves[i], t: m.tokenReserves[i] });
      return decisions.flatMap((decision) => {
        const choice = decision.margin;
        if (!choice) return [];
        const index = m.timestamps.indexOf(decision.at);
        assert(index >= start && index < start + HOURS && BigInt(decision.fee) === costs.buyFee);
        const credit = (q: bigint, i: number) => quotedCredit('buy', q, book(i).x, book(i).t, costs.buyRate, 50n);
        const lot = (q: string, held: string) => {
          assert.equal(credit(BigInt(q), index), BigInt(held));
          return { q: BigInt(q), held: BigInt(held) };
        };
        const original = lot(choice.original, choice.originalHeld);
        const smaller = choice.reduced ? lot(choice.reduced, choice.reducedHeld!) : undefined;
        const history = Array.from({ length: 503 }, (_, j) => {
          assert.equal(m.timestamps[index - j], decision.at - j * HOUR);
          return book(index - 502 + j);
        });
        assert.deepEqual(verifyCoverage(history, original, smaller, costs, 1n), choice.evidence.full);
        assert.deepEqual(verifyCoverage(history, original, smaller, costs, 2n), choice.evidence.half);
        // The following books are never passed to the decision or its historical verification.
        const subsequent = (bid: Lot) => {
          const principal = xor(bid.q);
          if (scenario === 'direct') return { principal };
          const i = index + 1;
          if (i >= start + HOURS) return { principal, state: 'pending' };
          const held = credit(bid.q, i);
          if (held < bid.held) return { principal, state: 'failed' };
          const books = Array.from({ length: start + HOURS - i }, (_, k) => book(i + k));
          const timing = saleAvailability(
            books,
            held,
            {
              principal: bid.q,
              buyFee: costs.buyFee,
              saleFee: costs.sellFee,
              saleRate: costs.sellRate,
            },
            scenario === 'delay' ? 1n : 2n
          );
          return { principal, state: 'filled', ...timing };
        };
        return [
          {
            startUtc: new Date(startMs).toISOString(),
            phase,
            quoteUtc: new Date(decision.at).toISOString(),
            selectedXor: xor(BigInt(decision.input)),
            reason: choice.reason,
            historical: choice.evidence,
            original: subsequent(original),
            reduced: smaller ? subsequent(smaller) : null,
          },
        ];
      });
    });
    const sensitivity = quoteSensitivity(
      177,
      rows.map((t) => {
        const before = prior.filter(
          (b) => b.scenario === scenario && b.panel === t.panel && b.startMs === t.startMs && b.phase === t.phase
        );
        assert.equal(before.length, 1);
        const quotes = t.decisions.filter((o) => o.margin);
        assert(quotes.length <= 1);
        const delta = cashFlows(t).cash - cashFlows(before[0]).cash;
        return { quoteUtc: quotes.length ? new Date(quotes[0].at).toISOString() : undefined, delta };
      })
    );
    // Can the failed bid possibly be repaired by a change of principal at that same hour?
    const low = 5n * (costs.buyFee + costs.sellFee);
    const high = units(validationCandidate('smart-v22').amount);
    const failedBids = rows.flatMap(({ panel, startMs, failed, decisions }) =>
      failed
        .filter((f) => f.side === 'buy')
        .map((f) => {
          const m = panels[panel];
          const at = f.quotedAt;
          assert(at && f.reason === 'slippage' && f.timestamp === at + HOUR);
          const i = m.timestamps.indexOf(at);
          assert(i >= 0 && m.timestamps[i + 1] === f.timestamp);
          const terms = decisions.find((d) => d.at === at);
          assert(terms && BigInt(terms.input) >= low && BigInt(terms.input) <= high);
          const pool = (j: number) => ({ x: m.xorReserves[j], t: m.tokenReserves[j] });
          const signed = (j: number) =>
            quotedCredit('buy', BigInt(terms.input), pool(j).x, pool(j).t, costs.buyRate, 50n);
          assert.equal(signed(i), BigInt(terms.minimum));
          assert(signed(i + 1) < signed(i));
          return {
            startUtc: new Date(startMs).toISOString(),
            quoteUtc: new Date(at).toISOString(),
            inputXor: xor(BigInt(terms.input)),
            allStale: staleInterval('buy', pool(i), pool(i + 1), low, high, costs.buyRate),
          };
        })
    );
    return { scenario, sensitivity, comparisons, bidInterval: { lowXor: xor(low), highXor: xor(high), failedBids } };
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 2);
  process.stdout.write(JSON.stringify(marginCoverage(), null, 2) + '\n');
}
