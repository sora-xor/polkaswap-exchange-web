/**
 * Retrospective impossibility check, never a quote signal. Requires the next observed book.
 * node --import tsx scripts/bots/smart-anchor-slippage.ts PATH_TO_FILLS_JSON > NEW_JSON
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { quotedCredit } from './smart-cadence-audit';
import type { CadenceEvent } from './smart-cadence-rule';
import type { recoveryAttribution } from './smart-recovery-attribution';
import { HOUR, HOURS, panelDigest, units, validationCandidate } from './smart-validation-replay';
import { comparisonPanels, smartTenForwardObservation } from './super-smart-compare';

type Book = { x: bigint; t: bigint };
const RATE = 10n ** 20n;

/**
 * On either side write the gross output as m V / (U + m), using the net input m.
 * The numerator of the deterioration divided by m is affine in m. Bound it below at
 * both endpoints, bound the denominator above, then allow three units for floors in
 * gross output, output fee and haircut. False means inconclusive, never a guaranteed fill.
 */
export function staleInterval(
  side: CadenceEvent['side'],
  before: Book,
  after: Book,
  low: bigint,
  high: bigint,
  rate: bigint
) {
  assert(low > 0n && high >= low && rate >= 0n && rate < RATE);
  assert([before.x, before.t, after.x, after.t].every((v) => v > 0n));
  const buy = side === 'buy';
  const [u, v, a, b] = buy ? [before.x, before.t, after.x, after.t] : [before.t, before.x, after.t, after.x];
  const input = (q: bigint) => (buy ? (q * (RATE - rate)) / RATE : q);
  const l = input(low),
    h = input(high);
  const cross = (m: bigint) => v * (a + m) - b * (u + m);
  const lower = cross(l) < cross(h) ? cross(l) : cross(h);
  const denominator = (u + h) * (a + h);
  const keep = buy ? RATE : RATE - rate;
  return l * lower * keep * 9950n >= 3n * denominator * RATE * 10000n;
}

type Trace = Parameters<typeof recoveryAttribution>[0][number] & { events?: CadenceEvent[] };

/** Reconstruct each failed swap before testing the entire economic input interval at that hour. */
export function slippageAudit(traces: readonly Trace[]) {
  const panels = comparisonPanels('smart-ten-forward');
  assert.equal(panelDigest(panels.older), '25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9');
  assert.equal(panelDigest(panels.recent), '15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd');
  const fees = smartTenForwardObservation().fees;
  const ceiling = units(validationCandidate('smart-v22').amount);
  const floor = 5n * (units(fees.networkFeeXor) + units(fees.sellNetworkFeeXor));
  return ['delay', 'delayHalf'].map((scenario) => {
    const rows = traces.filter((r) => r.arm === 'anchor' && r.scenario === scenario);
    assert(rows.length === 10 && new Set(rows.map((r) => r.startMs)).size === 10);
    const failures = rows.flatMap((r) => {
      assert((r.panel === 'older' || r.panel === 'recent') && !r.fills.some((f) => f.partial));
      const m = panels[r.panel];
      return r.failed.map((f) => {
        const { quotedAt, side, timestamp } = f;
        assert(
          quotedAt && timestamp === quotedAt + HOUR && quotedAt >= r.startMs && timestamp < r.startMs + HOURS * HOUR
        );
        assert(f.reason === 'slippage');
        const e = r.events?.find((e) => e.at === quotedAt);
        assert(e && e.action === 'submit' && e.side === side && e.fee === String(units(f.fee)));
        const i = m.timestamps.indexOf(quotedAt);
        assert(i >= 0 && m.timestamps[i + 1] === timestamp);
        const d = side === 'sell' && scenario === 'delayHalf' ? 2n : 1n;
        const book = (j: number) => ({ x: m.xorReserves[j] / d, t: m.tokenReserves[j] / d });
        const before = book(i),
          after = book(i + 1),
          amount = BigInt(e.input);
        const fee = BigInt(e.fee);
        const rate = units(side === 'buy' ? fees.swapFeePercent : fees.sellSwapFeePercent);
        const out = (b: Book) => quotedCredit(side, amount, b.x, b.t, rate, 50n);
        assert(out(before) === BigInt(e.minimum) && out(after) < BigInt(e.minimum));
        // Any sale returning more than its network fee must satisfy m X/(T+m) > fee.
        assert(before.x > fee);
        const low = side === 'buy' ? floor : (fee * before.t) / (before.x - fee) + 1n;
        const high = side === 'buy' ? ceiling : before.t / 19n;
        assert(low <= amount && amount <= high);
        return {
          startUtc: new Date(r.startMs).toISOString(),
          quoteUtc: new Date(quotedAt).toISOString(),
          side,
          input: e.input,
          low: String(low),
          high: String(high),
          minimum: e.minimum,
          actualQuote: String(out(after)),
          allStale: staleInterval(side, before, after, low, high, rate),
        };
      });
    });
    return { scenario, attempts: rows.reduce((s, r) => s + r.fills.length + r.failed.length, 0), failures };
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3);
  process.stdout.write(
    JSON.stringify(slippageAudit(JSON.parse(readFileSync(process.argv[2], 'utf8'))), null, 2) + '\n'
  );
}
