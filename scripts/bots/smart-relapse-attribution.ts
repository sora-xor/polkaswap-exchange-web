/**
 * Post-score only. Run node --import tsx scripts/bots/smart-relapse-attribution.ts STUDY > STUDY/attribution.json.
 * Translate labels once, before and after the frozen Defer accounting.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { codec, toCodec } from '@/features/bot-trading/amounts';
import { attributeDefer } from './smart-defer-attribution';
import { calibrateOrders, calibrateWaitTotals } from './smart-calibrate-attribution';
import { splitFiles } from './smart-split-attribution';

type Prior = Parameters<typeof attributeDefer>[0];
type Row = ReturnType<typeof attributeDefer>[number];
export const relapseArms = {
  shock: 'next',
  screen: 'screen',
  deferEntry: 'relapseScreen',
  deferRisk: 'relapseRisk',
  defer: 'relapse',
  recheck: 'recheck',
} as const satisfies Record<keyof Prior, string>;
type Arm = (typeof relapseArms)[keyof Prior];
const keys = Object.keys(relapseArms) as (keyof Prior)[];
type Base = Parameters<typeof calibrateOrders>[0];
type Event = Base['events'][number];
type Quote = Event & { calibration?: NonNullable<Event['calibration']> & { available: string; misses: number } };
type OrderTrace = Omit<Base, 'events'> & { events: Quote[] };
const hour = 3600000;
const units = (s: string) => BigInt(toCodec(s, 18));

/** Each annotated quote, including a submission, must be a retry on the
 * current whole lot. Recompute the remaining budget from settled fees.
 * Reuse Calibrate's chronology, receipt and one-wait checks only after
 * verifying the original arm and its own eligibility.
 */
export function relapseOrders(t: OrderTrace) {
  const priorWaits = new Set<number>();
  const receipts = [...t.fills, ...t.failed].sort((a, b) => a.timestamp - b.timestamp);
  const events = t.events.map((e) => {
    const c = e.calibration;
    if (!c) {
      assert.equal(e.action, 'submit', 'Unexpected deferred submission');
      return e;
    }
    assert(c.mode === t.arm && ['relapseScreen', 'relapseRisk', 'relapse'].includes(t.arm), 'Wrong retry mode');
    assert(
      e.side === 'sell' && !e.partial && !e.protectedExit && t.startMs + 336 * hour - e.at > 6 * hour,
      'Protected retry'
    );
    const settled = receipts.filter((r) => r.timestamp < e.at);
    const last = settled.at(-1);
    const buy = settled.findLast((r) => r.side === 'buy');
    assert(last && last.side === 'sell' && 'reason' in last && units(last.fee) > 0n, 'Retry without a paid failure');
    assert(
      buy &&
        !('reason' in buy) &&
        buy.timestamp < last.timestamp &&
        !t.fills.some((r) => r.side === 'sell' && r.timestamp > buy.timestamp && r.timestamp < e.at) &&
        units(buy.output) === codec(e.input),
      'Invalid retry lot'
    );
    assert.equal(
      c.misses,
      t.failed.filter((f) => f.side === 'sell' && f.timestamp > buy.timestamp && f.timestamp < e.at).length,
      'Wrong prior failure count'
    );
    const available = settled.reduce((n, r) => n - units(r.fee), units('2'));
    assert(
      available === codec(c.available) && codec(e.fee) > 0n && available >= 2n * codec(e.fee),
      'Invalid retry budget'
    );
    assert.equal(c.previousWait, priorWaits.has(buy.timestamp), 'Inconsistent prior wait');
    if (c.wait) priorWaits.add(buy.timestamp);
    return { ...e, calibration: { ...c, mode: 'calibrate' } };
  });
  const checked = calibrateOrders({ ...t, arm: 'calibrate', events });
  const waits = checked.waits.map((w) => {
    assert(w.retry, 'Wait on first sale');
    return { ...w, arm: t.arm };
  });
  return { events: t.events.filter((e) => e.action === 'submit'), waits };
}

/** Check the original CSV and trace identities before using their private accounting slots. */
function relapseSlot<T extends OrderTrace>(
  key: keyof Prior,
  source: { csv: string; traces: T[] },
  arm: Arm = relapseArms[key]
) {
  const rows = source.csv.trimEnd().split('\n');
  for (let i = 2; i < rows.length; i += 2) {
    const grant = rows[i].split(',');
    assert.equal(grant[4], arm, 'Unexpected grant arm');
    grant[4] = key;
    rows[i] = grant.join();
  }
  const traces = source.traces.map((t) => {
    assert.equal(t.arm, arm, 'Unexpected trace arm');
    return { ...t, arm: key, events: relapseOrders(t).events };
  });
  return { csv: rows.join('\n'), traces };
}

/** Preserve the ten treatment comparisons and the separate Recheck benchmark. */
export function attributeRelapse(data: Record<Arm, { csv: string; traces: OrderTrace[] }>) {
  const mapped = Object.fromEntries(keys.map((k) => [k, relapseSlot(k, data[relapseArms[k]])])) as Prior;
  return attributeDefer(mapped).map((row) => {
    const summary = Object.fromEntries(
      keys.map((k) => {
        const arm = relapseArms[k];
        const cohort = data[arm].traces.filter((t) => t.scenario === row.scenario && (row.daily || !t.phase));
        return [arm, { ...row.summary[k], ...calibrateWaitTotals(cohort.flatMap((t) => relapseOrders(t).waits)) }];
      })
    ) as Record<Arm, Row['summary']['screen'] & ReturnType<typeof calibrateWaitTotals>>;
    const pair = (p: Row['comparisons'][number]) => ({
      ...p,
      baseline: relapseArms[p.baseline],
      candidate: relapseArms[p.candidate],
      saleWaits: summary[relapseArms[p.candidate]].saleWaits - summary[relapseArms[p.baseline]].saleWaits,
    });
    return { ...row, summary, comparisons: row.comparisons.map(pair), recheckComparison: pair(row.recheckComparison) };
  });
}

type Read = (path: string, encoding: 'utf8') => string;

/** Screen, Next and Recheck retain their pinned archived grants and receipts. */
export function relapseFiles(root: string, arm: Arm, read: Read = readFileSync) {
  if (arm === 'screen' || arm === 'recheck' || arm === 'next') return splitFiles(root, arm, read);
  const dir = join(root, arm);
  return { csv: read(join(dir, 'grants.csv'), 'utf8'), fills: read(join(dir, 'fills.json'), 'utf8') };
}

/** Require the original development schedules, including refusals. */
export function relapseAttribution(root: string, read: Read = readFileSync) {
  const data = Object.fromEntries(
    keys.map((k) => {
      const arm = relapseArms[k],
        { csv, fills } = relapseFiles(root, arm, read);
      return [arm, { csv, traces: JSON.parse(fills) }];
    })
  ) as Parameters<typeof attributeRelapse>[0];
  const rows = attributeRelapse(data);
  for (const row of rows)
    assert(
      row.scheduled === (row.daily ? 177 : 14) && row.accepted === (row.daily ? 117 : 10),
      'Wrong development schedule'
    );
  return rows;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2], 'Expected scored folder');
  process.stdout.write(JSON.stringify(relapseAttribution(process.argv[2]), null, 2) + '\n');
}
