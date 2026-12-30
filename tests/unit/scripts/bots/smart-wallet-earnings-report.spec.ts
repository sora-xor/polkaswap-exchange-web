// @vitest-environment node
/** Check the independent end-of-session comparison and the sealed ledgers. */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { expect, it } from 'vitest';
import type { valueReport } from '../../../../scripts/bots/smart-slot-value-report';
import { units } from '../../../../scripts/bots/smart-validation-replay';
import { auditCloses, daiOutcomes, type earningsReport } from '../../../../scripts/bots/smart-wallet-earnings-report';
import type { earningsTrial } from '../../../../scripts/bots/smart-wallet-earnings-study';

const dir = 'docs/reports/smart-wallet-earnings/';
const file = dir + 'replay.ndjson.gz';

/** Obtain one actual intervention with full wallet receipts. */
function intervention(): ReturnType<typeof earningsTrial> {
  for (const line of gunzipSync(readFileSync(file)).toString().trimEnd().split('\n')) {
    const record: ReturnType<typeof earningsTrial> = JSON.parse(line);
    if (record.kind === 'primary' && record.quotes.some((q) => q.signed)) return record;
  }
  throw new Error('Missing signed intervention');
}

it('distinguishes beating passive XOR from gaining in DAI, including an exact tie', () => {
  const g = intervention().trial.replay.outcomes[0];
  const row = { ...g.rows[0], accepted: true, cashXor: '1', markedXor: '1', fills: 2 };
  const spot = { startMs: row.startMs, initial: { x: '1', t: '1' }, end: { x: '2', t: '1' } };
  const result = daiOutcomes([row, { ...row, accepted: false }], [spot]);
  expect(result.active.medianBps).toBe('-4500');
  expect(result.active.passiveMedianBps).toBe('-5000');
  expect(daiOutcomes([], [spot]).approved.medianBps).toBeNull();
  expect(daiOutcomes([row, { ...row, markedXor: '-1' }], [spot]).approved.medianBps).toBe('-5000');
  expect(result.cashWinners).toMatchObject({ sessions: 1, gain: 0, loss: 1, beatHold: 1, passiveLoss: 1 });
  const tie = { ...spot, end: { x: '11', t: '10' } };
  expect(daiOutcomes([row], [tie]).approved).toMatchObject({ gain: 0, loss: 0 });
  expect(daiOutcomes([{ ...row, markedXor: '1.000000000000000001' }], [tie]).active.gain).toBe(1);
  expect(() => daiOutcomes([row], [])).toThrow();
  expect(() => daiOutcomes([row], [spot, spot])).toThrow();
  expect(() => daiOutcomes([row], [{ ...spot, end: { x: '0', t: '1' } }])).toThrow();
});

it('detects changed balances, lots, minimums and spurious acceptance or signature flags', () => {
  const original = intervention();
  expect(auditCloses(original)).toMatchObject({ filled: 1, failed: 0, losingLots: 1 });
  for (const change of [
    { cash: '1' },
    { lot: '1' },
    { fee: '1' },
    { out: '1' },
    { accepted: false },
    { signed: false },
    { wallet: 999 },
  ]) {
    const copy = structuredClone(original);
    Object.assign(
      copy.quotes.find((q) => q.signed)!,
      change
    );
    expect(() => auditCloses(copy)).toThrow();
  }
  const repeated = structuredClone(original);
  repeated.quotes.push(repeated.quotes.find((q) => q.signed)!);
  expect(() => auditCloses(repeated)).toThrow();
});

it('rebuilds all schedules, checks paired change and reconciles the previous report', () => {
  const text = execFileSync(
    process.execPath,
    ['--import', 'tsx', 'scripts/bots/smart-wallet-earnings-report.ts', file],
    { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 }
  );
  expect(text === readFileSync(dir + 'summary.json', 'utf8')).toBe(true);
  const report: ReturnType<typeof earningsReport> = JSON.parse(text);
  const slot: ReturnType<typeof valueReport> = JSON.parse(
    readFileSync('docs/reports/smart-slot-value/summary.json', 'utf8')
  );
  expect(report.qualifies).toBe(false);
  for (const key of ['ordinary', 'persistent'] as const) {
    const b = report[key];
    expect(b.slotEconomics).toEqual(slot[key].model.economics);
    expect(b.economics.before).toEqual(b.slotEconomics.before);
    expect(b.economics.scenarios).toBe(24);
    expect(b.diagnostics).toHaveLength(8);
    expect(b.dates.starts).toHaveLength(14);
    expect(b.dates.incrementXor).toBe(b.changes.close.deltaXor);
    expect(units(b.dates.withoutStrongestXor)).toBe(units(b.dates.incrementXor) - units(b.dates.best.deltaXor));
    expect(b.closes.signed).toBe(b.closes.filled + b.closes.failed);
    expect(b.closes.signed).toBeGreaterThan(0);
    for (const e of [b.reference, b.slot, b.close]) {
      expect(e.approved).toBe(1800);
      expect(e.byStart.filter((s) => s.approved > 0)).toHaveLength(10);
      expect(e.byStart.reduce((n, s) => n + units(s.cashXor), 0n)).toBe(units(e.totalCashXor));
      expect(e.byStart.reduce((n, s) => n + s.cashAndDaiGain, 0)).toBe(e.dai.cashWinners.gain);
      expect(e.positive + e.negative + e.zero).toBe(e.approved);
      expect(e.active + e.idle).toBe(e.approved);
      expect(e.dai.active.sessions).toBe(e.active);
      expect(e.dai.cashWinners.sessions).toBe(e.positive);
      expect(e.dai.approved.beatHold).toBe(e.markedPositive);
      expect(e.medianApprovedXor).toBe('0');
      expect(units(e.totalFeesXor)).toBe(units(e.poolFeesXor) + units(e.networkFeesXor));
    }
    for (const k of ['slot', 'close'] as const) {
      expect(units(b[k].totalCashXor) - units(b.reference.totalCashXor)).toBe(units(b.changes[k].deltaXor));
    }
  }
}, 300000);
