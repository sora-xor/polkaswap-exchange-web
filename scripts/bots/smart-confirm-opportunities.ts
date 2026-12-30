/** Independent price audit for hourly openings. No data from this module flows into replay. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { staleInterval } from './smart-anchor-slippage';
import { auditQuote } from './smart-arrival-audit';
import { quotedCredit } from './smart-cadence-audit';
import type { ConfirmOpening } from './smart-confirm-rule';
import { HOUR, HOURS, panelDigest, units, validationCandidate, xor } from './smart-validation-replay';
import { comparisonPanels, smartTenForwardObservation } from './super-smart-compare';

type Trace = {
  panel: 'older' | 'recent';
  startMs: number;
  phase: number;
  scenario: string;
  decisions: Array<ConfirmOpening | { action: string; at: number }>;
  events: Array<{ at: number; action: string; side: string; input: string; minimum: string }>;
  failed: Array<{ quotedAt: number; side: string; reason: string }>;
  fills: Array<{ quotedAt: number; side: string; output: string }>;
};

/** Compare successive ratios directly, without the decision code's difference or time scaling.
 * Only hourly books ending at the decision are allowed here.
 */
export function checkSurvival(quotes: readonly bigint[]) {
  assert(quotes.length >= 3 && quotes.every((q) => q > 0n));
  const a = quotes.at(-2)!,
    b = quotes.at(-1)!;
  assert(a !== b);
  let cleared = 0,
    stale = 0;
  for (let j = 2; j < quotes.length; j++) {
    const left = quotes[j - 1] * a,
      right = quotes[j - 2] * b;
    if (b > a ? left < right : left > right) continue;
    if (quotes[j] < quotes[j - 1]) stale++;
    else cleared++;
  }
  return { cleared, stale };
}

/** Verify each quoted minimum on the completed prefix, then independently inspect the next receipt
 * and the existence of a later whole-lot exit. Such a sale might not satisfy the live timing gates.
 */
export function confirmOpportunities() {
  const panels = comparisonPanels('smart-ten-forward');
  assert.equal(panelDigest(panels.older), '25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9');
  assert.equal(panelDigest(panels.recent), '15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd');
  const { fees } = smartTenForwardObservation();
  const costs = {
    buyFee: units(fees.networkFeeXor),
    saleFee: units(fees.sellNetworkFeeXor),
    buyRate: units(fees.swapFeePercent),
    saleRate: units(fees.sellSwapFeePercent),
  };
  const low = 5n * (costs.buyFee + costs.saleFee);
  const high = units(validationCandidate('smart-v22').amount);
  const traces: Trace[] = JSON.parse(readFileSync('docs/reports/smart-confirm/fills.json', 'utf8'));
  return ['delay', 'delayHalf'].map((scenario) => {
    const session = traces.filter((t) => t.scenario === scenario);
    assert.equal(session.length, 117);
    assert.equal(new Set(session.map((t) => t.startMs)).size, 117);
    const starts = session.map((t) => {
      const m = panels[t.panel];
      const begin = m.timestamps.indexOf(t.startMs);
      assert(begin >= 502 && begin + HOURS <= m.timestamps.length);
      const book = (i: number) => ({ x: m.xorReserves[i], t: m.tokenReserves[i] });
      const first = t.events.find((e) => e.action === 'submit');
      const decisions = t.decisions.filter((d): d is ConfirmOpening => d.action === 'opening');
      assert.equal(decisions.filter((d) => d.admitted).length, Number(!!first));
      const offers = decisions.map((d) => {
        const i = m.timestamps.indexOf(d.at);
        assert(i >= begin && i + 1 < begin + HOURS && d.elapsedMs === HOUR);
        const q = BigInt(d.input),
          min = BigInt(d.minimum);
        assert(q >= low && q <= high);
        const quotes = Array.from({ length: 503 }, (_, k) => {
          const j = i - 502 + k;
          assert.equal(m.timestamps[j], d.at - (502 - k) * HOUR);
          return quotedCredit('buy', q, book(j).x, book(j).t, costs.buyRate, 50n);
        });
        assert.deepEqual(quotes.slice(-3), [BigInt(d.earlier), BigInt(d.prior), min]);
        if (d.confirm && ['supported', 'reversal'].includes(d.confirm.reason)) {
          const { cleared, stale } = d.confirm;
          assert.deepEqual(checkSurvival(quotes), { cleared, stale });
        }
        // Future books are used only after all timing inputs have been validated.
        const books = Array.from({ length: begin + HOURS - i }, (_, k) => book(i + k));
        const result = auditQuote(books, q, min, costs);
        if (d.admitted) {
          assert(first && first.at === d.at && first.input === d.input && first.minimum === d.minimum);
          const receipt = [...t.fills, ...t.failed].find((f) => f.quotedAt === d.at);
          assert(receipt && receipt.side === 'buy');
          if ('reason' in receipt) assert.equal(receipt.reason, 'slippage');
          assert.equal(result.received, 'output' in receipt ? String(units(receipt.output)) : null);
        } else assert(!first || first.at > d.at);
        return {
          atUtc: new Date(d.at).toISOString(),
          submitted: d.admitted,
          inputXor: xor(q),
          test: d.confirm?.reason ?? 'price',
          stableEntry: !!d.stableEntry,
          fastCredit: !!d.fastCredit,
          wouldFill: result.fills,
          possibleSale: scenario === 'delay' ? result.full : result.half,
          allStale: !result.fills && staleInterval('buy', books[0], books[1], low, high, costs.buyRate),
        };
      });
      return { startUtc: new Date(t.startMs).toISOString(), phase: t.phase, offers };
    });
    return { scenario, starts };
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 2);
  process.stdout.write(JSON.stringify(confirmOpportunities(), null, 2) + '\n');
}
