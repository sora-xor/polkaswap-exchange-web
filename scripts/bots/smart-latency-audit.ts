/** Hindsight only. Price an earlier whole sale for every newly unsold single-lot purchase. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { quotedCredit } from './smart-cadence-audit';
import { saleAvailability } from './smart-patience-availability';
import { HOUR, HOURS, panelDigest, units, xor } from './smart-validation-replay';
import { comparisonPanels, smartTenForwardObservation } from './super-smart-compare';
import type { QuantReplay } from '@/features/bot-trading/quant-loop';

type Trace = {
  panel: 'older' | 'recent';
  arm: string;
  scenario: string;
  startMs: number;
  heldDai: string;
  fills: QuantReplay['fills'];
  failed: NonNullable<QuantReplay['failedFills']>;
};

/** Attribute changed inventory on matched delayed calendars without supplying future books to Smart. */
export function inventoryAudit() {
  const panels = comparisonPanels('smart-ten-forward');
  assert.equal(panelDigest(panels.older), '25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9');
  assert.equal(panelDigest(panels.recent), '15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd');
  const { fees } = smartTenForwardObservation();
  const saleRate = units(fees.sellSwapFeePercent),
    saleFee = units(fees.sellNetworkFeeXor);
  const read = (name: string): Trace[] =>
    JSON.parse(readFileSync('docs/reports/smart-' + name + '/fills.json', 'utf8'));
  const before = read('arrival'),
    after = read('latency');
  return ['delay', 'delayHalf'].flatMap((scenario) => {
    const traces = after.filter((t) => t.scenario === scenario);
    assert.equal(traces.length, 117);
    return traces.flatMap((t) => {
      const matched = before.filter((b) => b.scenario === scenario && b.startMs === t.startMs && b.panel === t.panel);
      assert.equal(matched.length, 1);
      const [b] = matched;
      if (!units(t.heldDai) || units(b.heldDai)) return [];
      assert(t.fills.length === 1 && b.fills.length === 2 && !t.failed.length && !b.failed.length);
      const [purchase, sale] = b.fills;
      const [smaller] = t.fills;
      assert(smaller.side === 'buy' && purchase.side === 'buy' && purchase.timestamp === smaller.timestamp);
      assert(sale.side === 'sell' && sale.quotedAt === sale.timestamp - HOUR);
      const m = panels[t.panel];
      const i = m.timestamps.indexOf(smaller.timestamp),
        end = m.timestamps.indexOf(t.startMs) + HOURS;
      assert(i >= 0 && end <= m.timestamps.length);
      const books = m.timestamps.slice(i, end).map((at, k) => {
        assert.equal(at, smaller.timestamp + k * HOUR);
        return { x: m.xorReserves[i + k], t: m.tokenReserves[i + k] };
      });
      const index = m.timestamps.indexOf(sale.timestamp) - i;
      const d = scenario === 'delay' ? 1n : 2n;
      const inspect = (fill: typeof smaller) => {
        const held = units(fill.output),
          principal = units(fill.input),
          buyFee = units(fill.fee);
        const credit = (j: number) => quotedCredit('sell', held, books[j].x / d, books[j].t / d, saleRate, 50n);
        const output = credit(index),
          min = credit(index - 1);
        return {
          principal: fill.input,
          minimum: xor(min),
          output: xor(output),
          clearsMinimum: output >= min,
          insideImpact: 19n * held <= books[index - 1].t / d,
          netIfSettled: xor(output - principal - buyFee - saleFee),
          ...saleAvailability(books, held, { principal, buyFee, saleFee, saleRate }, d),
        };
      };
      const baseline = inspect(purchase);
      assert(baseline.clearsMinimum && baseline.insideImpact && units(baseline.output) === units(sale.output));
      return [
        {
          scenario,
          startUtc: new Date(t.startMs).toISOString(),
          boughtUtc: new Date(smaller.timestamp).toISOString(),
          soldUtc: new Date(sale.timestamp).toISOString(),
          baseline,
          candidate: inspect(smaller),
        },
      ];
    });
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 2);
  process.stdout.write(JSON.stringify(inventoryAudit(), null, 2) + '\n');
}
