/**
 * Post-score accounting. Run node --import tsx scripts/bots/smart-rebound-attribution.ts STUDY
 * and redirect stdout to STUDY/attribution.json before the impact audit.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { codec, toCodec } from '@/features/bot-trading/amounts';
import { attributeJoint, jointFiles } from './smart-joint-attribution';

type Slots = Parameters<typeof attributeJoint>[0];
type Evidence = Slots['screen'];
type Row = ReturnType<typeof attributeJoint>[number];
export const reboundArms = {
  window: 'joint',
  screen: 'screen',
  jointCash: 'reboundEntry',
  jointRisk: 'reboundRetry',
  joint: 'rebound',
  recheck: 'recheck',
} as const satisfies Record<keyof Slots, string>;
type Arm = (typeof reboundArms)[keyof Slots];
const keys = Object.keys(reboundArms) as (keyof Slots)[];

/** Validate each original identity before assigning its private copy to a frozen audit slot. */
export function reboundSlot<T extends { arm: string }>(key: keyof Slots, source: { csv: string; traces: T[] }) {
  const rows = source.csv.trimEnd().split('\n');
  for (let i = 2; i < rows.length; i += 2) {
    const row = rows[i].split(',');
    assert.equal(row[4], reboundArms[key], 'Unexpected grant arm');
    row[4] = key;
    rows[i] = row.join();
  }
  const traces = source.traces.map((t) => {
    assert.equal(t.arm, reboundArms[key], 'Unexpected trace arm');
    return { ...t, arm: key };
  });
  return { csv: rows.join('\n'), traces };
}

/** A retry wait has no associated receipt. Require the same outstanding lot and an earlier
 * paid failure on that lot. A failed sale from an already closed cycle cannot qualify.
 */
export function deferredSales(t: Evidence['traces'][number]) {
  const unit = (s: string) => BigInt(toCodec(s, 18));
  return t.events.filter((e, i) => {
    assert(!i || t.events[i - 1].at < e.at, 'Repeated or unordered quote');
    if (e.action === 'submit') return false;
    assert(
      e.action === 'wait' && e.side === 'sell' && (t.arm === 'rebound' || t.arm === 'reboundRetry'),
      'Invalid wait'
    );
    assert(
      Number.isSafeInteger(e.at) && e.at % 3600000 === 0 && e.at >= t.startMs && e.at < t.startMs + 336 * 3600000,
      'Invalid wait hour'
    );
    assert(![...t.fills, ...t.failed].some((r) => r.quotedAt === e.at), 'Receipt for a wait');
    const prior = t.fills.filter((r) => r.timestamp < e.at).sort((a, b) => a.timestamp - b.timestamp);
    const purchase = prior.findLast((r) => r.side === 'buy');
    assert(
      purchase &&
        t.failed.some(
          (r) => r.side === 'sell' && r.timestamp > purchase.timestamp && r.timestamp < e.at && unit(r.fee) > 0n
        ),
      'Missing paid failure on current lot'
    );
    const held = prior.reduce((n, r) => n + (r.side === 'buy' ? unit(r.output) : -unit(r.input)), 0n);
    assert(
      held > 0n && codec(e.input) === held && codec(e.fee) > 0n && codec(e.minimum) > codec(e.fee),
      'Invalid deferred lot'
    );
    return true;
  });
}

/** Retain all ten pairs plus Recheck. Only submissions enter the prior signed-order audit;
 * count unsigned waits separately, including repeated waits at the same market hour.
 */
export function attributeRebound(data: Record<Arm, Evidence>) {
  const mapped = Object.fromEntries(keys.map((k) => [k, reboundSlot(k, data[reboundArms[k]])])) as Slots;
  return attributeJoint(mapped).map((row) => {
    const summary = Object.fromEntries(
      keys.map((k) => {
        const arm = reboundArms[k];
        const traces = data[arm].traces.filter((t) => t.scenario === row.scenario && (row.daily || !t.phase));
        const waits = traces.flatMap(deferredSales);
        return [
          arm,
          { ...row.summary[k], saleWaits: waits.length, saleWaitHours: new Set(waits.map((e) => e.at)).size },
        ];
      })
    ) as Record<Arm, Row['summary']['screen'] & { saleWaits: number; saleWaitHours: number }>;
    const pair = (p: Row['comparisons'][number]) => {
      const baseline = reboundArms[p.baseline],
        candidate = reboundArms[p.candidate];
      return { ...p, baseline, candidate, saleWaits: summary[candidate].saleWaits - summary[baseline].saleWaits };
    };
    return { ...row, summary, comparisons: row.comparisons.map(pair), recheckComparison: pair(row.recheckComparison) };
  });
}

type Read = (path: string, encoding: 'utf8') => string;

/** Pin the Joint development evidence and use the existing pinned Screen and Recheck readers. */
export function reboundFiles(root: string, arm: Arm, read: Read = readFileSync) {
  if (arm === 'screen' || arm === 'recheck') return jointFiles(root, arm, read);
  const dir = arm === 'joint' ? 'docs/reports/smart-joint/joint' : join(root, arm);
  const csv = read(join(dir, 'grants.csv'), 'utf8'),
    fills = read(join(dir, 'fills.json'), 'utf8');
  if (arm === 'joint') {
    const digest = (s: string) => createHash('sha256').update(s).digest('hex');
    assert.equal(
      digest(csv),
      '34cd13e764ba9893a4fd6b3f1c0120a05b52d620f20a5728ad2ebc5dfc9ba3be',
      'Changed Joint grants'
    );
    assert.equal(
      digest(fills),
      '047417e5d4ac65a608917b4690f8fa5491dc15222b1c1bd5049179ab6de33705',
      'Changed Joint receipts'
    );
  }
  return { csv, fills };
}

/** Both study calendars must retain the original scheduled and approved grant counts. */
export function reboundAttribution(root: string, read: Read = readFileSync) {
  const data = Object.fromEntries(
    keys.map((k) => {
      const arm = reboundArms[k],
        { csv, fills } = reboundFiles(root, arm, read);
      return [arm, { csv, traces: JSON.parse(fills) }];
    })
  ) as Record<Arm, Evidence>;
  const rows = attributeRebound(data);
  for (const r of rows) {
    assert.equal(r.scheduled, r.daily ? 177 : 14);
    assert.equal(r.accepted, r.daily ? 117 : 10);
  }
  return rows;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 3, 'Expected scored folder');
  process.stdout.write(JSON.stringify(reboundAttribution(process.argv[2]), null, 2) + '\n');
}
