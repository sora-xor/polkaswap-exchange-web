/**
 * Post-study diagnostic only. Never imported by the candidate or the simulator.
 * node --import tsx scripts/bots/smart-capacity-latency.ts > NEW_FILE.csv
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import type { QuantFailedFill, QuantFill } from '@/features/bot-trading/quant-loop';
import { comparisonPanels, smartTenForwardObservation } from './super-smart-compare';
import { panelDigest, units } from './smart-validation-replay';
import { toCodec } from '@/features/bot-trading/amounts';

const RATE = 10n ** 20n;
type Book = { input: bigint; output: bigint; slip: bigint };

/**
 * Uniform lower bound in output base units on the signed minimum minus the
 * receipt. The input interval is net of any buy fee. The common denominator
 * is largest at hi and the affine factor in the numerator has its minimum
 * at one endpoint. Subtract three units for all floors applied to the quote.
 * Zero is inconclusive. Never infer a fill from failure to prove a shortfall.
 */
export function guaranteedShortfall(quote: Book, inclusion: Book, sellRate: bigint, lo: bigint, hi: bigint) {
  assert(lo > 0n && hi >= lo && sellRate >= 0n && sellRate < RATE);
  for (const b of [quote, inclusion]) assert(b.input > 0n && b.output > 0n && b.slip >= 0n && b.slip < RATE);
  const signed = quote.output * (RATE - quote.slip);
  const paid = inclusion.output * (RATE - inclusion.slip);
  const linear = (u: bigint) => signed * (inclusion.input + u) - paid * (quote.input + u);
  const start = linear(lo),
    end = linear(hi);
  const least = start < end ? start : end;
  if (least <= 0n) return 0n;
  const gap = (lo * least * (RATE - sellRate)) / ((quote.input + hi) * (inclusion.input + hi) * RATE ** 2n);
  return gap > 3n ? gap - 3n : 0n;
}

interface Trace {
  panel: 'older' | 'recent';
  scenario: string;
  arm: 'capacity' | 'control';
  startMs: number;
  fills: QuantFill[];
  failed?: QuantFailedFill[];
}

/** Reconstruct only the frozen slippage failures and test a superset of admissible sizes at each recorded time. */
export function latencyAudit() {
  const file = readFileSync('docs/reports/smart-capacity/fills.json');
  assert.equal(
    createHash('sha256').update(file).digest('hex'),
    '8eeeeeda7643faa200be89d7421ae6441e8b2705c3be6ea612f8586eaaf64595'
  );
  const traces: Trace[] = JSON.parse(file.toString());
  const panels = comparisonPanels('smart-ten-forward');
  assert.equal(panelDigest(panels.older), '25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9');
  assert.equal(panelDigest(panels.recent), '15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd');
  const costs = smartTenForwardObservation().fees;
  const networkBuy = units(costs.networkFeeXor),
    networkSell = units(costs.sellNetworkFeeXor);
  const net = (q: bigint) => (q * (RATE - BigInt(toCodec(costs.swapFeePercent, 18)))) / RATE;
  const lines = [
    'grantUtc,scenario,arm,quoteUtc,inclusionUtc,side,feeXor,inputLowerCodec,inputUpperCodec,minShortfallCodec',
  ];
  for (const row of traces) {
    if (!['delay', 'delayHalf', 'delayHeadroom'].includes(row.scenario)) continue;
    const panel = panels[row.panel];
    assert(!row.fills.some((f) => f.partial), 'This proof requires an undepleted sale book');
    for (const f of row.failed ?? []) {
      assert(f.timestamp - f.quotedAt === 3600000 && f.reason === 'slippage');
      const buy = f.side === 'buy';
      assert.equal(units(f.fee), buy ? networkBuy : networkSell);
      const book = (at: number, slip: bigint) => {
        const i = panel.timestamps.indexOf(at);
        assert(i >= 0);
        const divisor = !buy && row.scenario === 'delayHalf' ? 2n : 1n;
        const x = panel.xorReserves[i] / divisor,
          t = panel.tokenReserves[i] / divisor;
        return buy ? { input: x, output: t, slip } : { input: t, output: x, slip };
      };
      const quote = book(f.quotedAt, RATE / 200n);
      const inclusion = book(f.timestamp, row.scenario === 'delayHeadroom' ? RATE / 400n : RATE / 200n);
      // Any economically useful sale must at least gross its own network fee.
      // The quote impact ceiling includes equality at exactly 5%.
      assert(buy || quote.output > networkSell);
      const lo = buy
        ? net(5n * (networkBuy + networkSell))
        : (networkSell * quote.input + quote.output - networkSell - 1n) / (quote.output - networkSell);
      const hi = buy ? net(units('2')) : quote.input / 19n;
      const gap = guaranteedShortfall(
        quote,
        inclusion,
        buy ? 0n : BigInt(toCodec(costs.sellSwapFeePercent, 18)),
        lo,
        hi
      );
      lines.push(
        [
          new Date(row.startMs).toISOString(),
          row.scenario,
          row.arm,
          new Date(f.quotedAt).toISOString(),
          new Date(f.timestamp).toISOString(),
          f.side,
          f.fee,
          lo,
          hi,
          gap,
        ].join(',')
      );
    }
  }
  return lines.join('\n') + '\n';
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.stdout.write(latencyAudit());
