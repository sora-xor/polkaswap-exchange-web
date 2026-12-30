/** Post-score sensitivity to the first historical pair when a new sale has no prior comparison.
 * This audit never selects a size or sends a revised order.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { expiryBook, passage, type Liquidation } from './smart-expiry-model';
import type { firstExit } from './smart-expiry-rule';
import type { saleEpisodes } from './smart-expiry-audit';
import { HOUR, panelDigest, units } from './smart-validation-replay';
import { comparisonPanels, smartTenForwardObservation } from './super-smart-compare';

type Projection = ReturnType<typeof firstExit>;
type Trace = Parameters<typeof saleEpisodes>[0] & {
  decisions: {
    at: number;
    action: string;
    input: string;
    minimum: string;
    floor?: string;
    fee: string;
    projection?: Projection;
  }[];
};

/** Count all signable historical quotes with one observed response. The paired
 * continuation windows retain their original start, deadline and liquidation values.
 */
export function completePairs(q: Liquidation, book: ReturnType<typeof expiryBook>, minimum: bigint, lagMs: number) {
  let samples = 0,
    stale = 0;
  for (let i = 0; i + 1 < book.length; i++) {
    if (!book[i].legal || !book[i].out) continue;
    samples++;
    stale += Number(book[i + 1].out < book[i].out);
  }
  const bad = BigInt(2 * stale + 1) * BigInt(lagMs),
    mass = BigInt(2 * samples + 2) * BigInt(HOUR);
  const gain = minimum - q.cost - q.fee;
  assert(gain > 0n && lagMs > 0 && lagMs <= HOUR);
  let later = 0n,
    peak = 0n;
  for (const path of passage(book, q, false)) {
    const diff = mass * path.wait.cash - (mass - bad) * gain - bad * path.failed.cash;
    later += diff;
    if (diff > peak) peak = diff;
  }
  return { samples, stale, robustLater: String(later - peak), feeCoversMargin: bad * q.fee >= (mass - bad) * gain };
}

/** An advance always requires a prior. Only the defer-versus-submit decision can change. */
export function boundaryReport() {
  const panels = comparisonPanels('smart-ten-forward');
  assert.equal(panelDigest(panels.older), '25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9');
  assert.equal(panelDigest(panels.recent), '15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd');
  const sellRate = units(smartTenForwardObservation().fees.sellSwapFeePercent);
  const all: Trace[] = JSON.parse(readFileSync('docs/reports/smart-expiry/fills.json', 'utf8'));
  return ['delay', 'delayHalf'].map((scenario) => {
    const rows = all.filter((t) => t.scenario === scenario);
    assert.equal(rows.length, 117);
    const checked = rows.flatMap((t) => {
      assert(t.panel === 'older' || t.panel === 'recent');
      const m = panels[t.panel];
      return t.decisions.flatMap((d) => {
        const p = d.projection;
        if (!p || p.prior !== undefined) return [];
        const i = m.timestamps.indexOf(d.at);
        assert(i >= 502 && d.floor && d.action === 'advance');
        const before = [...t.fills, ...t.failed].filter((r) => r.timestamp < d.at);
        const q = {
          cost: BigInt(d.floor) - BigInt(d.fee),
          held: BigInt(d.input),
          fee: BigInt(d.fee),
          remainingMs: p.remainingMs,
          available: units('2') - before.reduce((n, r) => n + units(r.fee), 0n),
          sellRate,
        };
        const quote = BigInt(d.minimum);
        const check = (depth: 1n | 2n) => {
          const b = expiryBook(q, m.xorReserves.slice(i - 502, i + 1), m.tokenReserves.slice(i - 502, i + 1), depth);
          const original = depth === 1n ? p.full : p.half;
          const complete = completePairs(q, b, quote, p.lagMs);
          assert(complete.samples >= original.samples && complete.stale >= original.stale);
          const defer =
            complete.samples > 0 &&
            complete.feeCoversMargin &&
            BigInt(complete.robustLater) > 0n &&
            BigInt(original.wait.withoutBest) > 0n &&
            BigInt(original.wait.cash) > BigInt(original.failed.cash);
          return { ...complete, added: complete.samples - original.samples, defer };
        };
        const full = check(1n),
          half = check(2n);
        const defer = !p.alreadyDeferred && q.available >= 2n * q.fee && full.defer && half.defer;
        const after = quote < BigInt(p.hurdle) ? 'skip' : defer ? 'defer' : 'submit';
        return [
          {
            startUtc: new Date(t.startMs).toISOString(),
            quoteUtc: new Date(d.at).toISOString(),
            phase: t.phase,
            before: p.action,
            after,
            full,
            half,
          },
        ];
      });
    });
    return {
      scenario,
      noPrior: checked.length,
      changed: checked.filter((row) => row.before !== row.after).length,
      checked,
    };
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 2);
  process.stdout.write(JSON.stringify(boundaryReport(), null, 2) + '\n');
}
