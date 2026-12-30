/** Post-score diagnostic. Run from the private study snapshot.
 * node --import tsx scripts/bots/smart-surge-legs.ts STUDY > STUDY/legs.json
 * Each clock comparison holds the first signed order and its history fixed.
 */
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import type { BidObservation } from '@/features/bot-trading/latency/observation';
import { quotedCredit } from './smart-cadence-audit';
import { withHorizonLedger } from './smart-horizon-ledger';
import { legSummary } from './smart-horizon-legs';
import type { OpportunityEvent } from './smart-opportunity-rule';
import { addedReceipt } from './smart-rebound-entry';
import { surgeFiles } from './smart-surge-attribution';
import { withSurgeLedger } from './smart-surge-ledger';
import { MODES, type SurgeMode } from './smart-surge-validation';
import { withUnwindLedger } from './smart-unwind-ledger';
import {
  boundedMarket,
  HOUR,
  HOURS,
  panelDigest,
  PRIOR,
  units,
  validationCandidate,
  xor,
} from './smart-validation-replay';
import { comparisonPanels, smartTenForwardObservation } from './super-smart-compare';
import { launchReview } from './super-smart-forward';

type Arm = 'screen' | 'horizon' | SurgeMode;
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
    horizon?: { add?: boolean };
    surge?: { add?: boolean; rapid: boolean; hourBps: number };
  }[];
};
type Pair = Parameters<typeof legSummary>[0][number];
type Row = Pair & {
  phase: number;
  added: boolean;
  input: string;
  minimum: string;
  fee: string;
  hourBps: number;
  rapid: boolean;
};
type Clock = keyof Pair['branches'];
type Branch = Pair['branches'][Clock];
type Run = Parameters<Parameters<typeof withSurgeLedger>[0]>[0];

/** Compare the same signed bids with a different clock or continuation policy. */
function pairedEffect(rows: { start: number; a: Branch; b: Branch }[]) {
  let cash = 0n,
    exposure = 0,
    failedSales = 0,
    gains = 0,
    drops = 0,
    winsLost = 0,
    winsGained = 0,
    openAdded = 0,
    openAvoided = 0;
  for (const { start, a, b } of rows) {
    const hours = (v: Branch) =>
      v.outcome === 'stale' ? 0 : ((v.closeAt ?? start + HOURS * HOUR) - v.bidReceipt) / HOUR;
    const diff = units(b.actualXor) - units(a.actualXor);
    cash += diff;
    exposure += hours(b) - hours(a);
    failedSales += b.failedSales - a.failedSales;
    if (diff > 0n) gains++;
    if (diff < 0n) drops++;
    if (a.outcome === 'won' && b.outcome !== 'won') winsLost++;
    if (a.outcome !== 'won' && b.outcome === 'won') winsGained++;
    if (a.outcome !== 'open' && b.outcome === 'open') openAdded++;
    if (a.outcome === 'open' && b.outcome !== 'open') openAvoided++;
  }
  return {
    gains,
    drops,
    winsLost,
    winsGained,
    openAdded,
    openAvoided,
    failedSales,
    exposureHours: exposure,
    cashXor: xor(cash),
  };
}

/** Change one or both legs. All deltas are delayed minus immediate. */
export function delayEffect(rows: Pair[], fast: Clock, slow: Clock) {
  return {
    fast,
    slow,
    ...pairedEffect(rows.map(({ start, branches }) => ({ start, a: branches[fast], b: branches[slow] }))),
  };
}

/** Distinguish a change of admission, signing hour or order terms from a change after the same bid. */
export function matchBids(rows: Row[], prior: Row[], accepted: number) {
  const index = new Map(prior.map((r) => [r.start, r]));
  assert.equal(index.size, prior.length);
  assert.equal(new Set(rows.map((r) => r.start)).size, rows.length);
  const common = rows.flatMap((r) => {
    const p = index.get(r.start);
    if (!p) return [];
    assert.equal(r.phase, p.phase);
    return [{ r, p }];
  });
  const same = common.filter(
    ({ r, p }) => r.at === p.at && r.input === p.input && r.minimum === p.minimum && r.fee === p.fee
  );
  const earlier = common.filter(({ r, p }) => r.at < p.at).length,
    later = common.filter(({ r, p }) => r.at > p.at).length;
  const onlyHere = rows.filter((r) => !index.has(r.start));
  const onlyPrior = prior.filter((p) => !rows.some((r) => r.start === p.start));
  assert(accepted >= rows.length + onlyPrior.length);
  const rapid = (items: Row[]) => items.filter((r) => r.rapid).length;
  const paired = same.map(({ r, p }) => {
    assert.equal(r.rapid, p.rapid);
    return { start: r.start, a: p.branches.both, b: r.branches.both };
  });
  return {
    accepted,
    neither: accepted - rows.length - onlyPrior.length,
    onlyHere: onlyHere.length,
    onlyPrior: onlyPrior.length,
    rapidOnlyHere: rapid(onlyHere),
    rapidOnlyPrior: rapid(onlyPrior),
    common: common.length,
    earlier,
    later,
    changedTerms: common.length - earlier - later - same.length,
    rapidRemoved: common.filter(({ r, p }) => !r.rapid && p.rapid).length,
    rapidAdded: common.filter(({ r, p }) => r.rapid && !p.rapid).length,
    sameBid: same.length,
    sameBidEffect: pairedEffect(paired),
  };
}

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
export function surgeLegs(root: string) {
  const panels = comparisonPanels('smart-ten-forward');
  assert.equal(panelDigest(panels.older), '25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9');
  assert.equal(panelDigest(panels.recent), '15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd');
  const strategy = validationCandidate('smart-v22');
  const rates = { ...smartTenForwardObservation().fees, slippagePercent: '0.5' };
  const buyRate = units(rates.swapFeePercent);
  const serial = (value: unknown) => JSON.parse(JSON.stringify(value));
  const audit = (arm: Arm, run: Run) => {
    const all: Trace[] = JSON.parse(surgeFiles(root, arm).fills);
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
        if (d?.surge) {
          assert.equal(hourBps, d.surge.hourBps, 'Mismatched signed move');
          assert.equal(rapid, d.surge.rapid, 'Mismatched rapid move');
        }
        const added = !!(d?.surge?.add || d?.horizon?.add);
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
    ...withHorizonLedger((run) => audit('horizon', run), 'horizon'),
    ...MODES.flatMap((arm) => withSurgeLedger((run) => audit(arm, run), arm)),
  ];
  return groups.map(({ arm, scenario, rows, starts }) => {
    const grade = (daily: boolean) => {
      const choose = (all: Row[]) => all.filter((r) => daily || !r.phase);
      const sample = choose(rows);
      const match = (ref: 'screen' | 'horizon') => {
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
        vsHorizon: match('horizon'),
      };
    };
    return { arm, scenario, disjoint: grade(false), daily: grade(true), rows };
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2]);
  process.stdout.write(JSON.stringify(surgeLegs(process.argv[2]), null, 2) + '\n');
}
