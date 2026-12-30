/** Post-score diagnostic. Run from the private study snapshot.
 * node --import tsx scripts/bots/smart-calibrate-legs.ts STUDY > STUDY/legs.json
 * Each clock comparison holds the first signed order and its history fixed.
 */
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import type { BidObservation } from '@/features/bot-trading/latency/observation';
import { quotedCredit } from './smart-cadence-audit';
import { legSummary } from './smart-horizon-legs';
import type { OpportunityEvent } from './smart-opportunity-rule';
import { addedReceipt } from './smart-rebound-entry';
import { calibrateFiles } from './smart-calibrate-attribution';
import { withCalibrateLedger } from './smart-calibrate-ledger';
import { MODES, type CalibrateMode } from './smart-calibrate-validation';
import { withSplitLedger } from './smart-split-ledger';
import { delayEffect, matchBids } from './smart-surge-legs';
import { withUnwindLedger } from './smart-unwind-ledger';
import { boundedMarket, HOUR, HOURS, panelDigest, PRIOR, units, validationCandidate } from './smart-validation-replay';
import { comparisonPanels, smartTenForwardObservation } from './super-smart-compare';
import { launchReview } from './super-smart-forward';

type Arm = 'screen' | 'splitBoth' | CalibrateMode;
type Opening = { add: boolean; rapid: boolean; hourBps: number };
type Trace = Parameters<typeof addedReceipt>[1] & {
  panel: 'older' | 'recent';
  arm: Arm;
  scenario: string;
  startMs: number;
  phase: number;
  history: BidObservation[];
  events: OpportunityEvent[];
  decisions: {
    action: string;
    at: number;
    shock?: Opening;
    defer?: Opening;
    next?: Opening;
    split?: Opening;
    calibrate?: Opening;
  }[];
};
type Row = Parameters<typeof matchBids>[0][number];
type Run = Parameters<Parameters<typeof withCalibrateLedger>[0]>[0];

/** Profile first-order exposure under the four independent receipt clocks, including rapid quote moves. */
function profile(rows: Row[]) {
  return {
    ...legSummary(rows),
    buyDelay: delayEffect(rows, 'sale', 'both'),
    saleDelay: delayEffect(rows, 'buy', 'both'),
    jointDelay: delayEffect(rows, 'neither', 'both'),
  };
}

/** Check the unmodified delayed account in full before evaluating first-order timing alternatives. */
export function calibrateLegs(root: string) {
  const panels = comparisonPanels('smart-ten-forward');
  assert.equal(panelDigest(panels.older), '25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9');
  assert.equal(panelDigest(panels.recent), '15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd');
  const strategy = validationCandidate('smart-v22');
  const rates = { ...smartTenForwardObservation().fees, slippagePercent: '0.5' };
  const buyRate = units(rates.swapFeePercent);
  const serial = (value: unknown) => JSON.parse(JSON.stringify(value));
  const audit = (arm: Arm, run: Run) => {
    const all: Trace[] = JSON.parse(calibrateFiles(root, arm).fills);
    assert(all.length === 441 && all.every((t) => t.arm === arm));
    return ['delay', 'delayHalf'].map((scenario) => {
      const eligible = all.filter((t) => t.scenario === scenario);
      assert.equal(eligible.length, 117);
      assert.equal(eligible.filter((t) => !t.phase).length, 10);
      assert.equal(new Set(eligible.map((t) => t.startMs)).size, 117);
      const starts = eligible.map((t) => [t.startMs, t.panel, t.phase].join()).sort();
      const rows: Row[] = eligible.flatMap((t) => {
        const first = t.events[0];
        if (!first) return [];
        assert(first.side === 'buy' && first.action === 'submit');
        const { at, input, minimum, fee } = first;
        const market = panels[t.panel];
        const i = market.timestamps.indexOf(t.startMs),
          j = market.timestamps.indexOf(at);
        assert(i >= PRIOR && i + HOURS <= market.timestamps.length && j >= i && j < i + HOURS);
        const quote = (k: number) =>
          quotedCredit('buy', BigInt(input), market.xorReserves[k], market.tokenReserves[k], buyRate, 50n);
        const current = quote(j),
          previous = quote(j - 1);
        assert.equal(current, BigInt(minimum), 'Mismatched signed minimum');
        const hourBps = Number((20000n * (current - previous)) / (current + previous));
        const rapid = Math.abs(hourBps) > 50;
        const d = t.decisions.find((o) => o.action === 'opening' && o.at === at);
        const opening = arm === 'splitBoth' ? d?.split : d?.calibrate;
        assert(!d?.calibrate || MODES.some((mode) => mode === arm), 'Unexpected Calibrate trace');
        assert(
          !d?.next && !d?.shock && !d?.defer && (!d?.split || arm === 'splitBoth'),
          'Unexpected prior policy trace'
        );
        if (opening) {
          assert.equal(hourBps, opening.hourBps, 'Mismatched signed move');
          assert.equal(rapid, opening.rapid, 'Mismatched rapid move');
        }
        const added = !!opening?.add;
        const pool = boundedMarket(market, i - PRIOR, i + HOURS);
        const review = launchReview(boundedMarket(market, i - PRIOR, i + 1), strategy, rates);
        assert.equal(review.rejection, undefined);
        const branch = (bid: 0 | 60, after: 0 | 60) => {
          const events: OpportunityEvent[] = [];
          const r = run(pool, strategy, PRIOR, PRIOR + HOURS, rates, undefined, {
            production: {
              grantHours: HOURS,
              quoteMinute: 0,
              inclusionMinutes: after,
              byClose: new Map([[at, { inclusionMinutes: bid }]]),
            },
            fillSlippageBps: 50n,
            exitDepthPercent: scenario === 'delay' ? 100n : 50n,
            opportunity: true,
            conservativeMarks: true,
            impactLimit: BigInt(review.impactLimit),
            bidObservations: t.history,
            observeOpportunity: (e) => events.push(e),
          });
          assert.deepEqual(serial(events[0]), first, 'Clock changed the signed bid');
          const receipts = { fills: r.fills, failed: r.failedFills ?? [] };
          if (bid === 60 && after === 60) {
            assert.deepEqual(serial(events), t.events);
            assert.deepEqual(serial(receipts), { fills: t.fills, failed: t.failed });
          }
          const result = addedReceipt(first, receipts);
          assert.equal(result.bidReceipt, at + (bid ? HOUR : 0));
          return result;
        };
        const branches = { both: branch(60, 60), buy: branch(60, 0), sale: branch(0, 60), neither: branch(0, 0) };
        assert.equal(branches.both.outcome === 'stale', branches.buy.outcome === 'stale');
        assert(branches.sale.outcome !== 'stale' && branches.neither.outcome !== 'stale');
        return [{ start: t.startMs, phase: t.phase, at, added, input, minimum, fee, hourBps, rapid, branches }];
      });
      return { arm, scenario, rows, starts };
    });
  };
  const groups = [
    ...withUnwindLedger((run) => audit('screen', run), 'screen'),
    ...withSplitLedger((run) => audit('splitBoth', run), 'splitBoth'),
    ...MODES.flatMap((arm) => withCalibrateLedger((run) => audit(arm, run), arm)),
  ];
  return groups.map(({ arm, scenario, rows, starts }) => {
    const grade = (daily: boolean) => {
      const choose = (all: Row[]) => all.filter((r) => daily || !r.phase);
      const sample = choose(rows);
      const match = (ref: 'screen' | 'splitBoth') => {
        const baseline = groups.find((g) => g.arm === ref && g.scenario === scenario)!;
        assert.deepEqual(starts, baseline.starts, 'Unmatched calendars');
        return matchBids(sample, choose(baseline.rows), daily ? 117 : 10);
      };
      return {
        all: profile(sample),
        rapid: profile(sample.filter((r) => r.rapid)),
        quiet: profile(sample.filter((r) => !r.rapid)),
        added: legSummary(sample.filter((r) => r.added)),
        retained: legSummary(sample.filter((r) => !r.added)),
        vsScreen: match('screen'),
        vsSplit: match('splitBoth'),
      };
    };
    return { arm, scenario, disjoint: grade(false), daily: grade(true), rows };
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2]);
  process.stdout.write(JSON.stringify(calibrateLegs(process.argv[2]), null, 2) + '\n');
}
