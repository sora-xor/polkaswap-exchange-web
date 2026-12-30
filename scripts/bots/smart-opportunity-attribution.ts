/**
 * Post-study diagnostic only. Reprice both chosen and missed sale receipts from the archived books.
 * Run node --import tsx scripts/bots/smart-opportunity-attribution.ts > NEW_FILE.json
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { toCodec } from '@/features/bot-trading/amounts';
import early from '../../tests/fixtures/bot-trading/xorDaiSmartTiming20261216.json';
import middle from '../../tests/fixtures/bot-trading/xorDaiSmartSix20261216.json';
import fourth from '../../tests/fixtures/bot-trading/xorDaiSmartEight20261216.json';
import { quotedCredit } from './smart-cadence-audit';
import { smartIntrahour } from './smart-intrahour';
import type { withOpportunityAudit } from './smart-opportunity-audit';
import type { OpportunityEvent } from './smart-opportunity-rule';
import { HOUR, HOURS, units, xor } from './smart-validation-replay';
import { comparisonPanels, smartNineForwardObservation, smartTenForwardObservation } from './super-smart-compare';

type Audit = ReturnType<ReturnType<typeof withOpportunityAudit>['audit']>;
interface Trace {
  arm: string;
  panel: 'older' | 'recent';
  startMs: number;
  scenario: string;
  events?: OpportunityEvent[];
}

/** Refuse to attribute outcomes from another experiment. */
function archived(file: string, sha: string) {
  const raw = readFileSync('docs/reports/smart-opportunity/' + file);
  assert.equal(createHash('sha256').update(raw).digest('hex'), sha);
  return JSON.parse(raw.toString());
}

/** Report the signed value of submitting now minus waiting. Never subtract asynchronous marks. */
export function exitAttribution() {
  const audit: Audit = archived('audit.json', '1e0c2b4b83e9df62c1af249ecb3c5741c94cf06edc04658ce46c2d003dcf8041');
  const traces: Trace[] = archived('fills.json', '8bf5903cfe1aa1e962ad06ad1709d30706f8a91d74c3948bac2929293abb6cab');
  const panels = comparisonPanels('smart-ten-forward');
  const observed = smartTenForwardObservation();
  const rate = BigInt(toCodec(observed.fees.sellSwapFeePercent, 18));
  const { pools } = smartIntrahour(
    15,
    early.quarter,
    middle.quarter,
    fourth.quarter,
    smartNineForwardObservation().quarter,
    observed.quarter
  );
  let index = 0;
  const rows = traces.flatMap((trace) => {
    if (trace.arm !== 'opportunity') return [];
    const { scenario, startMs } = trace;
    const panel = panels[trace.panel];
    assert(trace.events);
    return trace.events.flatMap((e) => {
      if (!e.score) return [];
      const row = audit[index++];
      assert.deepEqual([row.startMs, row.scenario, row.at, row.action], [startMs, scenario, e.at, e.action]);
      assert.equal(e.side, 'sell');
      const clock = /^quote(0|15|30|45)lag(0|15|30|45|60)$/.exec(scenario);
      assert(clock || ['delay', 'delayHalf', 'delayHeadroom', 'mixed'].includes(scenario));
      const fast = scenario === 'mixed' && Math.floor(e.at / (24 * HOUR)) % 2 === 1;
      const inclusion = e.at + (clock ? Number(clock[2]) * 60000 : fast ? 0 : HOUR);
      const scale = scenario === 'delayHalf' ? 2n : 1n;
      const credit = (at: number, haircut: bigint) => {
        assert(at >= startMs && at <= startMs + (HOURS - 1) * HOUR);
        const i = panel.timestamps.indexOf(at);
        const reserves = i >= 0 ? [panel.xorReserves[i], panel.tokenReserves[i]] : pools.get(at);
        assert(reserves);
        return quotedCredit('sell', BigInt(e.input), reserves[0] / scale, reserves[1] / scale, rate, haircut);
      };
      const minimum = credit(e.at, 50n);
      assert.equal(minimum, BigInt(e.minimum));
      const amount = credit(inclusion, scenario === 'delayHeadroom' ? 25n : 50n);
      const failed = amount < minimum;
      assert.equal(row.submit.receipt, failed ? 'failed' : 'filled');
      assert.equal(row.submit.netReceiptXor, xor((failed ? 0n : amount) - BigInt(e.fee)));
      const aligned = row.submit.markTime === row.wait.markTime && row.submit.markTime === e.at + 2 * HOUR;
      return [
        {
          start: new Date(startMs).toISOString(),
          scenario,
          at: new Date(e.at).toISOString(),
          action: e.action,
          submitReceipt: row.submit.receipt,
          netMinimumXor: xor(minimum - BigInt(e.fee)),
          twoHourMarkedDifferenceXor: aligned
            ? xor(units(row.submit.markedEquityWithinTwoHours) - units(row.wait.markedEquityWithinTwoHours))
            : null,
          finalCashDifferenceXor: row.missedCashXor,
          finalMarkedDifferenceXor: row.missedMarkedXor,
          failedDifference: row.submit.failed - row.wait.failed,
          drawdownDifferenceBps: row.submit.drawdownBps - row.wait.drawdownBps,
        },
      ];
    });
  });
  assert.equal(index, audit.length);
  return rows;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  process.stdout.write(JSON.stringify(exitAttribution(), null, 2) + '\n');
