/**
 * Hindsight diagnostic only. Never import into a strategy. Every hour is an independent
 * hypothetical sale. Run node --import tsx scripts/bots/smart-patience-availability.ts
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import type { QuantFill } from '@/features/bot-trading/quant-loop';
import { quotedCredit } from './smart-cadence-audit';
import { calendar, HOUR, HOURS, panelDigest, units } from './smart-validation-replay';
import { comparisonPanels, smartTenForwardObservation } from './super-smart-compare';

interface Trace {
  panel: string;
  arm: string;
  phase: number;
  scenario: string;
  startMs: number;
  fills: QuantFill[];
  heldDai: string;
}

type Pool = { x: bigint; t: bigint };
type Costs = { principal: bigint; buyFee: bigint; saleFee: bigint; saleRate: bigint };

/**
 * Books start at the purchase receipt and include the grant's final recorded close.
 * The sale quote must come strictly after the purchase and its inclusion one hour later
 * must be observable. Apply the impact ceiling at signing only. Exclude failed fees,
 * premium targets, retry locks and all other gates to bound ordinary whole-lot timing.
 */
export function saleAvailability(books: readonly Pool[], held: bigint, costs: Costs, divisor: 1n | 2n) {
  const { principal, buyFee, saleFee, saleRate } = costs;
  assert(
    books.length &&
      held > 0n &&
      principal > 0n &&
      buyFee >= 0n &&
      saleFee >= 0n &&
      saleRate >= 0n &&
      saleRate < 10n ** 20n
  );
  assert(divisor === 1n || divisor === 2n);
  const cost = principal + buyFee + saleFee;
  const outputs = books.map(({ x, t }) => quotedCredit('sell', held, x / divisor, t / divisor, saleRate, 50n));
  const counts = { hours: 0, withinImpact: 0, positiveQuotes: 0, settledPositiveQuotes: 0, profitableSettlements: 0 };
  for (let i = 1; i + 1 < books.length; i++) {
    counts.hours++;
    if (19n * held > books[i].t / divisor) continue;
    counts.withinImpact++;
    const quote = outputs[i],
      receipt = outputs[i + 1];
    if (quote > cost) counts.positiveQuotes++;
    if (receipt < quote) continue;
    if (quote > cost) counts.settledPositiveQuotes++;
    // This looser count also allows a nonprofitable quote to improve on inclusion.
    if (receipt > cost) counts.profitableSettlements++;
  }
  return counts;
}

/** Count opportunities and affected starts separately. Daily results include phase zero. */
export function availabilityReport() {
  const bytes = readFileSync('docs/reports/smart-patience/fills.json');
  assert.equal(
    createHash('sha256').update(bytes).digest('hex'),
    '621cdba21668d74ffa3a10071507b0f0ae8869bbc6e488d2da9638d9c5913756'
  );
  const { patience }: { patience: Trace[] } = JSON.parse(bytes.toString('utf8'));
  const panels = comparisonPanels('smart-ten-forward');
  assert.equal(panelDigest(panels.older), '25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9');
  assert.equal(panelDigest(panels.recent), '15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd');
  const fees = smartTenForwardObservation().fees;
  const saleFee = units(fees.sellNetworkFeeXor),
    saleRate = units(fees.sellSwapFeePercent);
  return ['delay', 'delayHalf'].map((scenario) => {
    const traces = patience.filter((r) => r.scenario === scenario);
    assert.equal(new Set(traces.map((t) => t.startMs)).size, traces.length);
    const lots = traces.flatMap(({ arm, panel, startMs, phase, fills, heldDai }) => {
      assert(arm === 'patience' && (panel === 'older' || panel === 'recent'));
      const market = panels[panel];
      const start = market.timestamps.indexOf(startMs);
      assert(calendar(market).some((r) => r.index === start && r.phase === phase));
      assert(
        fills.every((f, i) => !f.partial && f.side === (i % 2 ? 'sell' : 'buy')),
        'Expected unsplit round trips'
      );
      const buy = fills.at(-1);
      assert.equal(units(heldDai), buy?.side === 'buy' ? units(buy.output) : 0n);
      if (!buy || buy.side !== 'buy') return [];
      const i = market.timestamps.indexOf(buy.timestamp);
      assert(i > start && i < start + HOURS && buy.quotedAt === buy.timestamp - HOUR);
      const books = market.timestamps.slice(i, start + HOURS).map((at, j) => {
        assert.equal(at, buy.timestamp + j * HOUR);
        return { x: market.xorReserves[i + j], t: market.tokenReserves[i + j] };
      });
      const costs = { principal: units(buy.input), buyFee: units(buy.fee), saleFee, saleRate };
      assert.equal(costs.buyFee, units(fees.networkFeeXor));
      return [
        {
          startUtc: new Date(startMs).toISOString(),
          phase,
          boughtUtc: new Date(buy.timestamp).toISOString(),
          heldDai,
          ...saleAvailability(books, units(heldDai), costs, scenario === 'delay' ? 1n : 2n),
        },
      ];
    });
    const summarize = (daily: boolean) => {
      const accepted = traces.filter((r) => daily || r.phase === 0).length;
      assert.equal(accepted, daily ? 117 : 10);
      const selected = lots.filter((r) => daily || r.phase === 0);
      const tally = (key: keyof ReturnType<typeof saleAvailability>) => ({
        lots: selected.filter((r) => r[key] > 0).length,
        hours: selected.reduce((n, r) => n + r[key], 0),
      });
      return {
        accepted,
        unsold: selected.length,
        eligibleClock: tally('hours'),
        withinImpact: tally('withinImpact'),
        positiveQuotes: tally('positiveQuotes'),
        settledPositiveQuotes: tally('settledPositiveQuotes'),
        profitableSettlements: tally('profitableSettlements'),
      };
    };
    return { scenario, primary: summarize(false), daily: summarize(true), lots };
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.stdout.write(JSON.stringify(availabilityReport(), null, 2) + '\n');
}
