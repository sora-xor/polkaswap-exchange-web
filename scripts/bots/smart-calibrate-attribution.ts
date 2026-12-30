/**
 * Post-score only. Run node --import tsx scripts/bots/smart-calibrate-attribution.ts STUDY > STUDY/attribution.json.
 * Translate labels once, before and after the frozen Defer accounting.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { codec, toCodec } from '@/features/bot-trading/amounts';
import { attributeDefer, deferFiles } from './smart-defer-attribution';
import type { deferAccount } from './smart-defer-outcomes';

type Prior = Parameters<typeof attributeDefer>[0];
type Row = ReturnType<typeof attributeDefer>[number];
export const calibrateArms = {
  shock: 'splitBoth',
  screen: 'screen',
  deferEntry: 'calibrateEntry',
  deferRisk: 'calibrateSale',
  defer: 'calibrate',
  recheck: 'recheck',
} as const satisfies Record<keyof Prior, string>;
type Arm = (typeof calibrateArms)[keyof Prior];
const keys = Object.keys(calibrateArms) as (keyof Prior)[];
export type CalibrateMarker = NonNullable<Parameters<typeof deferAccount>[1]['decisions'][number]['defer']>;

type Base = Prior['screen']['traces'][number];
type Event = Base['events'][number] & {
  calibration?: { wait: boolean; mode: string; previousWait: boolean; signal: boolean };
  originalTarget?: string;
  protectedExit?: boolean;
  partial?: boolean;
};
type OrderTrace = Omit<Base, 'events'> & { events: Event[] };
const hour = 3600000;
const units = (s: string) => BigInt(toCodec(s, 18));

/** Reconcile each unsigned sale to an outstanding full lot before handing
 * actual submissions to the signed-order auditors. A wait is never a retry fee.
 */
export function calibrateOrders(t: OrderTrace) {
  const end = t.startMs + 336 * hour;
  const seen = new Set<number>();
  const receipts = [...t.fills, ...t.failed];
  const waits = t.events.flatMap((e, i) => {
    assert(!i || t.events[i - 1].at < e.at, 'Repeated or unordered quote');
    if (e.calibration) {
      const c = e.calibration;
      assert(
        e.side === 'sell' &&
          c.mode === t.arm &&
          (t.arm === 'calibrate' || t.arm === 'calibrateSale' || t.arm === 'calibrateEntry'),
        'Invalid sale annotation'
      );
      assert(typeof c.signal === 'boolean' && typeof c.previousWait === 'boolean', 'Invalid sale flags');
      assert.equal(c.wait, t.arm !== 'calibrateEntry' && !c.previousWait && c.signal, 'Inconsistent sale wait');
    }
    if (e.action === 'submit') {
      assert(!e.calibration || e.calibration.wait === false, 'Signed wait');
      return [];
    }
    assert(
      e.action === 'wait' &&
        e.side === 'sell' &&
        e.calibration?.wait === true &&
        (t.arm === 'calibrate' || t.arm === 'calibrateSale'),
      'Unexpected deferred submission'
    );
    assert(
      Number.isSafeInteger(e.at) && e.at >= t.startMs && end - e.at > 6 * hour && !e.partial && !e.protectedExit,
      'Protected or invalid wait'
    );
    assert(!receipts.some((r) => r.quotedAt === e.at), 'Receipt for a wait');
    const prior = t.events[i - 1];
    assert(
      prior && prior.action === 'submit' && receipts.some((r) => r.quotedAt === prior.at && r.timestamp < e.at),
      'Wait before receipt'
    );
    const buy = t.fills
      .filter((f) => f.side === 'buy' && f.timestamp < e.at)
      .sort((a, b) => b.timestamp - a.timestamp)[0];
    assert(
      buy && !t.fills.some((r) => r.side === 'sell' && r.timestamp > buy.timestamp && r.timestamp < e.at),
      'Wait without an intact lot'
    );
    assert(!seen.has(buy.timestamp), 'Repeated wait on lot');
    seen.add(buy.timestamp);
    assert(
      codec(e.input) === units(buy.output) &&
        codec(e.fee) > 0n &&
        codec(e.minimum) > codec(e.fee) &&
        (e.originalTarget === undefined || codec(e.minimum) >= codec(e.originalTarget)),
      'Invalid wait terms'
    );
    const retry = t.failed.some((r) => r.side === 'sell' && r.timestamp > buy.timestamp && r.timestamp < e.at);
    const next = t.events[i + 1];
    assert(!next || (next.side === 'sell' && next.action === 'submit'), 'Wrong order after wait');
    const receipt = next && receipts.find((r) => r.quotedAt === next.at);
    const outcome = !next
      ? 'expired'
      : !receipt
        ? 'pending'
        : 'reason' in receipt
          ? 'failed'
          : receipt.partial
            ? 'partial'
            : 'filled';
    return [
      {
        arm: t.arm,
        scenario: t.scenario,
        phase: t.phase,
        startMs: t.startMs,
        at: e.at,
        buyAt: buy.timestamp,
        retry,
        nextAt: next?.at ?? null,
        outcome,
        hoursToNextSaleOrExpiry: ((next?.at ?? end) - e.at) / hour,
      },
    ];
  });
  return { events: t.events.filter((e) => e.action === 'submit'), waits };
}

/** Wait counts are supplemental to the paid ledger, including waits that never led to an order. */
export function calibrateWaitTotals(rows: ReturnType<typeof calibrateOrders>['waits']) {
  const count = (status: string) => rows.filter((r) => r.outcome === status).length;
  const saleRetryWaits = rows.filter((r) => r.retry).length;
  return {
    saleWaits: rows.length,
    saleWaitHours: new Set(rows.map((r) => r.at)).size,
    saleWaitStarts: new Set(rows.map((r) => r.startMs)).size,
    saleFirstWaits: rows.length - saleRetryWaits,
    saleRetryWaits,
    afterWait: {
      filled: count('filled'),
      partial: count('partial'),
      failed: count('failed'),
      pending: count('pending'),
      expired: count('expired'),
      hoursToNextSaleOrExpiry: rows.reduce((sum, r) => sum + r.hoursToNextSaleOrExpiry, 0),
    },
  };
}

/** Run each treatment that may add or veto a purchase through the full auditor once. */
export function calibratePass(entry: boolean) {
  return entry ? ({ ...calibrateArms, deferEntry: 'calibrate', defer: 'calibrateEntry' } as const) : calibrateArms;
}

/** Convert just the Calibrate annotation for the prior auditors. Reject stale or mixed annotations. */
export function calibrateDecisions<T extends { action: string; admitted: boolean; calibrate?: CalibrateMarker }>(
  arm: Arm,
  slot: Parameters<typeof deferAccount>[0],
  decisions: T[]
) {
  const first = decisions.findIndex((d) => d.action === 'opening');
  return decisions.map(({ calibrate, ...d }, i) => {
    assert(!('split' in d), 'Unexpected Split marker');
    assert(!('next' in d), 'Unexpected Next marker');
    assert(!('defer' in d), 'Unexpected Defer marker');
    assert(!('shock' in d), 'Unexpected Shock marker');
    if (calibrate === undefined) return d;
    assert(slot !== 'screen' && calibrate?.mode === arm && i === first, 'Wrong Calibrate decision');
    assert(
      Number.isSafeInteger(calibrate.hourBps) && calibrate.rapid === Math.abs(calibrate.hourBps) > 50,
      'Invalid Calibrate speed'
    );
    // Exclude forecasts from the nested prior auditors. Only the policy action affects attribution.
    const { add, veto, original, rapid, hourBps } = calibrate;
    assert(arm !== 'calibrateSale' || (!add && !veto), 'Opening change in sale control');
    assert(
      [original, add, veto].every((v) => typeof v === 'boolean') && !(add && original) && !(veto && !original),
      'Wrong original admission'
    );
    assert.equal(d.admitted, add || (original && !veto), 'Admission disagrees with Calibrate marker');
    // The older entry-only slot cannot represent vetoes. Both entry policies
    // are independently audited in the combined slot on separate passes.
    return slot === 'deferEntry' ? d : { ...d, defer: { add, veto, original, rapid, hourBps, mode: slot } };
  });
}

/** Check the original CSV and trace identities before using their private accounting slots. */
export function calibrateSlot<T extends OrderTrace>(
  key: keyof Prior,
  source: { csv: string; traces: T[] },
  arm: Arm = calibrateArms[key]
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
    return { ...t, arm: key, events: calibrateOrders(t).events };
  });
  return { csv: rows.join('\n'), traces };
}

/** Preserve the ten treatment comparisons and the separate Recheck benchmark. */
export function attributeCalibrate(data: Record<Arm, { csv: string; traces: OrderTrace[] }>) {
  const mapped = Object.fromEntries(keys.map((k) => [k, calibrateSlot(k, data[calibrateArms[k]])])) as Prior;
  return attributeDefer(mapped).map((row) => {
    const summary = Object.fromEntries(
      keys.map((k) => {
        const arm = calibrateArms[k];
        const cohort = data[arm].traces.filter((t) => t.scenario === row.scenario && (row.daily || !t.phase));
        return [arm, { ...row.summary[k], ...calibrateWaitTotals(cohort.flatMap((t) => calibrateOrders(t).waits)) }];
      })
    ) as Record<Arm, Row['summary']['screen'] & ReturnType<typeof calibrateWaitTotals>>;
    const pair = (p: Row['comparisons'][number]) => ({
      ...p,
      baseline: calibrateArms[p.baseline],
      candidate: calibrateArms[p.candidate],
      saleWaits: summary[calibrateArms[p.candidate]].saleWaits - summary[calibrateArms[p.baseline]].saleWaits,
    });
    return { ...row, summary, comparisons: row.comparisons.map(pair), recheckComparison: pair(row.recheckComparison) };
  });
}

type Read = (path: string, encoding: 'utf8') => string;

/** Pin archived grants and receipts to docs/reports/smart-split/evidence.sha256. */
export function calibrateFiles(root: string, arm: Arm, read: Read = readFileSync) {
  if (arm === 'screen' || arm === 'recheck') return deferFiles(root, arm, read);
  const dir = arm === 'splitBoth' ? 'docs/reports/smart-split/splitBoth' : join(root, arm);
  const csv = read(join(dir, 'grants.csv'), 'utf8'),
    fills = read(join(dir, 'fills.json'), 'utf8');
  if (arm === 'splitBoth') {
    const digest = (s: string) => createHash('sha256').update(s).digest('hex');
    assert.equal(
      digest(csv),
      '91599ddaa00517132402c428207bb66ee1cbec1f2e1c98278405644c74cf8a71',
      'Changed Split grants'
    );
    assert.equal(
      digest(fills),
      '74eae7085a7460bdc0d9db3ff442c647ab3fe2f5b20d7ddd3cf84880c5f1a059',
      'Changed Split receipts'
    );
  }
  return { csv, fills };
}

/** Require the original development schedules, including refusals. */
export function calibrateAttribution(root: string, read: Read = readFileSync) {
  const data = Object.fromEntries(
    keys.map((k) => {
      const arm = calibrateArms[k],
        { csv, fills } = calibrateFiles(root, arm, read);
      return [arm, { csv, traces: JSON.parse(fills) }];
    })
  ) as Parameters<typeof attributeCalibrate>[0];
  const rows = attributeCalibrate(data);
  for (const row of rows)
    assert(
      row.scheduled === (row.daily ? 177 : 14) && row.accepted === (row.daily ? 117 : 10),
      'Wrong development schedule'
    );
  return rows;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2], 'Expected scored folder');
  process.stdout.write(JSON.stringify(calibrateAttribution(process.argv[2]), null, 2) + '\n');
}
