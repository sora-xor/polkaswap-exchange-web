/** Supplementary disjoint-calendar replay. Run smart-feecover-sweep.ts
 * [FIRST LAST] to score inclusive schedule indices, numbered from zero. */
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { latencySchedule } from './smart-continuation-clocks';
import { executionResult } from './smart-execution';
import { executionMetrics } from './smart-execution-metrics';
import { withFeecoverLedger } from './smart-feecover-ledger';
import type { FeecoverEvent } from './smart-feecover-rule';
import { lastchanceSchedules } from './smart-lastchance-sweep';
import { GrantHistory } from './smart-latency-history';
import { withReplacementLedger } from './smart-replacement-ledger';
import {
  boundedMarket,
  calendar,
  CASH,
  HOURS,
  panelDigest,
  PRIOR,
  validationCandidate,
  xor,
} from './smart-validation-replay';
import { comparisonPanels, smartTenForwardObservation } from './super-smart-compare';
import { launchReview } from './super-smart-forward';

type Schedule = ReturnType<typeof lastchanceSchedules>[number];
type Run = Parameters<Parameters<typeof withFeecoverLedger>[0]>[0];

/** Preserve the previous study's ordering of 91 fixed depths and 50 clock switches. */
export const feecoverSchedules = lastchanceSchedules;

/** Keep an independent receipt history in each branch. Retain the timing
 * and effects of each changed grant so concentrations can be checked. */
export function feecoverSweep(first = 0, last = 140) {
  const schedules = feecoverSchedules();
  assert.equal(schedules.length, 141);
  assert(
    Number.isSafeInteger(first) && Number.isSafeInteger(last) && first >= 0 && first <= last && last < schedules.length,
    'Invalid schedule range'
  );
  const { older, recent } = comparisonPanels('smart-ten-forward');
  assert.equal(panelDigest(older), '25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9');
  assert.equal(panelDigest(recent), '15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd');
  assert.equal(recent.timestamps.at(-1), Date.UTC(2026, 11, 16, 6));
  const rates = { ...smartTenForwardObservation().fees, slippagePercent: '0.5' };
  const strategy = validationCandidate('smart-v22');
  const grants = Object.entries({ older, recent }).flatMap(([panel, m]) =>
    calendar(m)
      .filter((g) => !g.phase)
      .map(({ index, phase }) => ({
        panel,
        phase,
        startMs: m.timestamps[index],
        market: boundedMarket(m, index - PRIOR, index + HOURS),
        check: launchReview(boundedMarket(m, index - PRIOR, index + 1), strategy, rates),
      }))
  );
  assert.equal(grants.length, 14);
  const compare = (schedule: Schedule, base: Run, value: Run, model: Run) => {
    const { depth, period, invert } = schedule;
    const histories = { base: new GrantHistory(), value: new GrantHistory(), model: new GrantHistory() };
    const rows = grants.map(({ panel, phase, startMs, market, check }) => {
      const simulate = (key: keyof typeof histories, run: Run) => {
        const decisions: Pick<FeecoverEvent, 'at' | 'kind' | 'wait'>[] = [];
        if (check.rejection !== undefined) return { result: CASH, decisions };
        const chain = histories[key].open(panel, phase, 'sweep', startMs);
        const account = run(market, strategy, PRIOR, PRIOR + HOURS, rates, undefined, {
          production: {
            grantHours: HOURS,
            quoteMinute: 0,
            ...(period === null
              ? { inclusionMinutes: 60 as const }
              : { byClose: latencySchedule(market.timestamps.slice(PRIOR), period, invert) }),
          },
          opportunity: true,
          conservativeMarks: true,
          fillSlippageBps: 50n,
          exitDepthPercent: BigInt(depth),
          impactLimit: BigInt(check.impactLimit),
          bidObservations: chain.history,
          observeOpportunity: (o) => {
            const e = (o as typeof o & { feecover?: FeecoverEvent }).feecover;
            if (!e) {
              assert(key === 'base' || o.action === 'submit', 'Unexpected untagged wait');
              return;
            }
            assert(key !== 'base' && o.side === 'sell' && e.at === o.at);
            assert.equal(e.mode, key === 'value' ? 'feecoverValue' : 'feecover');
            assert.equal(e.wait, key === 'value' ? e.value : e.robust);
            assert.equal(e.wait, o.action === 'wait');
            decisions.push({ at: e.at, kind: e.kind, wait: e.wait });
          },
        });
        chain.close(account);
        return { result: executionResult(account), decisions };
      };
      return {
        meta: { panel, phase, startMs, review: check.rejection ?? 'accepted' },
        base: simulate('base', base),
        value: simulate('value', value),
        model: simulate('model', model),
      };
    });
    const score = (key: 'model' | 'value') => {
      const paired = rows.map((r) => ({ ...r.meta, baseline: r.base.result, candidate: r[key].result }));
      const metrics = executionMetrics(paired);
      assert.equal(metrics.candidate.accepted, 10);
      const decisions = rows.flatMap((r) => r[key].decisions.map((d) => ({ ...d, startMs: r.meta.startMs })));
      const changed = paired.flatMap(({ startMs, baseline: a, candidate: b }) => {
        if ((Object.keys(a) as (keyof typeof a)[]).every((k) => a[k] === b[k])) return [];
        return [
          {
            startMs,
            cashXor: xor(b.cash - a.cash),
            markedXor: xor(b.marked - a.marked),
            drawdownBps: Number(b.drawdown - a.drawdown),
            fills: b.fills - a.fills,
            failures: b.failures - a.failures,
            open: Number(b.unsold) - Number(a.unsold),
          },
        ];
      });
      return { summary: metrics.candidate, decisions, changed };
    };
    const baseline = executionMetrics(
      rows.map((r) => ({ ...r.meta, baseline: r.base.result, candidate: r.base.result }))
    ).baseline;
    return { ...schedule, baseline, value: score('value'), model: score('model') };
  };
  return withReplacementLedger(
    (base) =>
      withFeecoverLedger(
        (value) =>
          withFeecoverLedger(
            (model) => schedules.slice(first, last + 1).map((s) => compare(s, base, value, model)),
            'feecover'
          ),
        'feecoverValue'
      ),
    'replacement'
  );
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 2 || process.argv.length === 4);
  const args = process.argv.slice(2).map(Number);
  console.log(JSON.stringify(feecoverSweep(args[0], args[1]), null, 2));
}
