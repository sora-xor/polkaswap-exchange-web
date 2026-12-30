/**
 * Additional post-score baseline, specified after inspecting Next timing errors.
 * Run after forecast.json. Never import it in a trading or selection rule.
 * node --import tsx scripts/bots/smart-next-history.ts STUDY > STUDY/history.json
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { nextFiles } from './smart-next-attribution';
import { gradeNext, type nextAudit } from './smart-next-forecast';
import { nextTiming } from './smart-next-model';
import { HOUR, HOURS } from './smart-validation-replay';

type Row = ReturnType<typeof nextAudit>['rows'][number];
type Query = Pick<Row, 'panel' | 'phase' | 'scenario' | 'start' | 'at'>;
type Previous = Pick<Query, 'panel' | 'phase' | 'scenario'> & {
  startMs: number;
  events: { side: string; action: string; at: number }[];
  fills: { side: string; timestamp: number }[];
  failed: { side: string; timestamp: number }[];
};
const duration = HOURS * HOUR;

/** At the same elapsed hour, condition only on the absence of a signature through
 * that hour. No subsequent quote, account outcome or current panel clock estimate
 * is used to choose an earlier start. With no history use the expiry-only baseline.
 */
export function historicalWait(q: Query, history: readonly Previous[]) {
  const age = q.at - q.start;
  assert(age >= 0 && age % HOUR === 0 && age < duration - 24 * HOUR);
  const completed = history
    .filter(
      (t) =>
        t.panel === q.panel &&
        t.phase === q.phase &&
        t.scenario === q.scenario &&
        t.startMs + duration + 24 * HOUR <= q.start
    )
    .sort((a, b) => a.startMs - b.startMs);
  const idle = { sign: null, stale: false, weight: 1n, lag: 1 as const };
  const paths = completed.flatMap<Parameters<typeof nextTiming>[0][number]>((t, index) => {
    if (index) assert(t.startMs >= completed[index - 1].startMs + duration, 'Overlapping prior approvals');
    const event = t.events[0];
    if (!event) {
      assert(!t.fills.length && !t.failed.length);
      return [idle];
    }
    assert(event.action === 'submit' && event.side === 'buy' && event.at >= t.startMs);
    if (event.at <= t.startMs + age) return [];
    const sign = (event.at - t.startMs - age) / HOUR;
    const first = t.fills.find((r) => r.side === 'buy');
    if (first) assert.equal(first.timestamp, event.at + HOUR, 'Unexpected buy clock or later replacement');
    else
      assert(
        t.failed.some((r) => r.side === 'buy' && r.timestamp === event.at + HOUR),
        'Missing paid miss'
      );
    return [{ ...idle, sign, stale: !first }];
  });
  return {
    completed: completed.length,
    eligible: paths.length,
    through: completed.length ? completed.at(-1)!.startMs + duration : null,
    forecast: nextTiming(paths.length ? paths : [idle], duration - age).summary,
  };
}

/** Reuse the same scoring denominators as Next. Display cold starts separately. */
export function historicalAudit(root: string) {
  const traces: Previous[] = JSON.parse(nextFiles(root, 'screen').fills);
  const { rows }: ReturnType<typeof nextAudit> = JSON.parse(readFileSync(join(root, 'forecast.json'), 'utf8'));
  assert.equal(rows.length, 2872);
  const sample = rows.map(({ start, panel, scenario, phase, at, horizon, bidAt, fillAt, next }) => {
    const q = { start, panel, scenario, phase, at };
    const { completed, eligible, through, forecast } = historicalWait(q, traces);
    assert.equal(start + duration - at, horizon);
    return { ...q, horizon, bidAt, fillAt, completed, eligible, through, defer: next, next: forecast };
  });
  const score = (group: typeof sample) => {
    const { perHour, perProposal, proposals, hours, starts } = gradeNext(group);
    const unpack = (value: typeof perHour) => {
      if (!value) return null;
      const { defer, next, ...realized } = value;
      return { ...realized, model: defer, history: next };
    };
    return { proposals, hours, starts, perHour: unpack(perHour), perProposal: unpack(perProposal) };
  };
  const summary = ['delay', 'delayHalf'].flatMap((scenario) =>
    [false, true].map((daily) => {
      const group = sample.filter((r) => r.scenario === scenario && (daily || !r.phase));
      assert.equal(group.length, daily ? 1436 : 98);
      return {
        scenario,
        daily,
        all: score(group),
        supported: score(group.filter((r) => r.eligible)),
        cold: score(group.filter((r) => !r.eligible)),
        first: score(
          Array.from(Map.groupBy(group, (r) => r.start).values(), (g) => g.reduce((a, b) => (a.at < b.at ? a : b)))
        ),
      };
    })
  );
  return {
    summary,
    rows: sample.map(({ scenario, start, at, completed, eligible, through, next }) => ({
      scenario,
      start,
      at,
      completed,
      eligible,
      through,
      forecast: next,
    })),
  };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2]);
  console.log(JSON.stringify(historicalAudit(process.argv[2]), null, 2));
}
