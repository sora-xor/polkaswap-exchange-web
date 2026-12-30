// @vitest-environment node
/** Reconcile the saved trials against the independent one-entry ledgers. */
import { execFileSync } from 'node:child_process';
import { readFileSync, rmSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { expect, it } from 'vitest';
import { createCalibrationSnapshot } from '../../../../scripts/bots/smart-calibrate-snapshot';
import { auditFirst } from '../../../../scripts/bots/smart-first-group-audit';
import { firstReport } from '../../../../scripts/bots/smart-first-group-report';
import { withinGroupRank } from '../../../../scripts/bots/smart-first-group-review';
import { firstControls, type firstStudy } from '../../../../scripts/bots/smart-first-group-study';
import { entryReferences } from '../../../../scripts/bots/smart-second-entry-study';
import { units } from '../../../../scripts/bots/smart-validation-replay';

const folder = 'docs/reports/smart-first-group/';
const archive = folder + 'replay.ndjson.gz';

it('checks every activation, economic criterion and comparator without pooling the timing diagnostics', () => {
  const report = firstReport(archive);
  expect(report).toEqual(JSON.parse(readFileSync(folder + 'summary.json', 'utf8')));
  const prior = JSON.parse(readFileSync('docs/reports/smart-second-entry/summary.json', 'utf8'));
  for (const key of ['ordinary', 'persistent'] as const) {
    const b = report[key];
    expect(b.diagnostics).toHaveLength(8);
    for (const d of b.diagnostics) {
      expect(d.starts).toBe(d.kind === 'rolling' ? 163 : 14);
      expect(d.idle.activated + d.idle.idleAfter).toBe(d.idle.groups);
      expect(units(d.idle.deltaXor) + units(d.trading.deltaXor)).toBe(units(d.delta.totalCashXor));
    }
    const { idle, trading } = b.opportunities;
    expect(idle.groups).toBe(80);
    expect(trading.groups).toBe(160);
    for (const v of [idle, trading]) {
      expect(v.hours).toBe(v.pass + v.watch);
      expect(v.hours).toBe(v.profit + v.concentration + v.inventory + v.wait + v.enter);
    }
    for (const a of [b.model, b.first]) {
      const { groups, economics, purchases } = a;
      expect(economics.before).toEqual(prior[key].regime.economics.before);
      expect(economics.details).toHaveLength(24);
      expect(groups.idle.groups).toBe(80);
      expect(groups.idle.wallets).toBe(600);
      expect(groups.idle.activated + groups.idle.idleAfter).toBe(80);
      expect(groups.idle.activated).toBeGreaterThanOrEqual(purchases.idle.orders);
      expect(purchases.all.orders).toBe(purchases.idle.orders + purchases.trading.orders);
      expect(purchases.all.orders).toBe(purchases.all.pending + purchases.all.filled + purchases.all.failed);
      expect(purchases.all.filled).toBe(purchases.all.positive + purchases.all.nonpositive + purchases.all.open);
      const rest = a.startDeltas.filter((r) => r.startMs !== a.bestStartMs);
      expect(rest).toHaveLength(13);
      expect(units(a.meanDeltaWithoutBestXor)).toBe(rest.reduce((n, r) => n + units(r.deltaXor), 0n) / 2340n);
    }
  }
}, 120000);

it('rejects tampered opportunity prices, elapsed grant odds and changed decisions', () => {
  const control = firstControls()[0],
    labels = entryReferences()[0].labels;
  const record: ReturnType<typeof firstStudy> = JSON.parse(gunzipSync(readFileSync(archive)).toString().split('\n')[0]);
  const check = () => auditFirst(record, control, labels);
  check();
  const p = record.observed[0];
  const min = p.minimum;
  p.minimum = String(BigInt(min) + 1n);
  expect(check).toThrow();
  p.minimum = min;
  p.forecast.history.groups++;
  expect(check).toThrow();
  p.forecast.history.groups--;
  const order = record.first!.probes[0];
  order.added = false;
  expect(check).toThrow();
  order.added = true;
  order.forecast.half.wait = String(BigInt(order.forecast.half.wait) + 1n);
  expect(check).toThrow();
}, 30000);

it('gives half credit for tied opportunities and omits groups with no ranking comparison', () => {
  const a = { feasible: true, score: 10n },
    b = { feasible: false, score: 5n };
  expect(withinGroupRank([])).toBeNull();
  expect(withinGroupRank([a, a])).toBeNull();
  expect(withinGroupRank([a, b])).toBe(1);
  expect(withinGroupRank([a, b, { ...b, score: 10n }])).toBe(0.75);
  expect(withinGroupRank([a, { ...b, score: 11n }])).toBe(0);
});

it('rebuilds the separate retrospective diagnostic on pinned development panels', () => {
  const cwd = createCalibrationSnapshot();
  try {
    const review = execFileSync(
      process.execPath,
      ['--import', 'tsx', 'scripts/bots/smart-first-group-review.ts', archive],
      { cwd, encoding: 'utf8' }
    );
    expect(review).toBe(readFileSync(folder + 'review.json', 'utf8'));
    const saved = JSON.parse(review);
    for (const b of [saved.ordinary, saved.persistent]) {
      expect(b.groups).toBe(80);
      expect(b.profitableAtFirst + b.onlyLater).toBe(b.executableProfit);
      expect(b.atLeastOneFill + b.withoutProbe).toBeLessThanOrEqual(b.groups);
      expect(b.executableProfit).toBeLessThanOrEqual(b.saleMinimumCoveredCosts);
      expect(b.profitable).toBe(b.profitableWatch + b.profitablePass);
    }
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}, 240000);
