// @vitest-environment node
/** End-to-end checks of the frozen economics and archived ledgers. */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { expect, it } from 'vitest';
import { signedLots, type timingReport } from '../../../../scripts/bots/smart-idle-timing-report';
import type { timingTrial } from '../../../../scripts/bots/smart-idle-timing-study';
import { HOUR, HOURS, units } from '../../../../scripts/bots/smart-validation-replay';

const folder = 'docs/reports/smart-idle-timing/';
const archive = folder + 'replay.ndjson.gz';

it('rebuilds the complete summary under tsx and compares sealed primary schedules against both archived references', () => {
  const raw = execFileSync(process.execPath, ['--import', 'tsx', 'scripts/bots/smart-idle-timing-report.ts', archive], {
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  });
  expect(raw === readFileSync(folder + 'summary.json', 'utf8')).toBe(true);
  const report: ReturnType<typeof timingReport> = JSON.parse(raw);
  const old = JSON.parse(readFileSync('docs/reports/smart-first-group/summary.json', 'utf8'));
  for (const key of ['ordinary', 'persistent'] as const) {
    const b = report[key];
    expect(b.first.economics).toEqual(old[key].first.economics);
    expect(b.first.groups).toEqual(old[key].first.groups);
    for (const a of [b.wait, b.model]) {
      expect(a.economics.details).toHaveLength(24);
      expect(a.economics.before).toEqual(b.first.economics.before);
      expect(a.economics.after.paths).toBe(2520);
      expect(a.economics.after.accepted).toBe(1800);
      expect(a.groups.idle.groups).toBe(80);
      expect(a.groups.idle.activated + a.groups.idle.idleAfter).toBe(80);
      expect(a.groups.idle.activated).toBeGreaterThanOrEqual(a.lots.idle.positiveLotAndGroup);
      expect(a.lots.idle.orders + a.lots.trading.orders).toBe(a.lots.all.orders);
      const x = a.lots.all;
      expect(x.immediate + x.deferredPrice.improved + x.deferredPrice.unchanged + x.deferredPrice.worsened).toBe(
        x.orders
      );
      expect(x.filled + x.failed + x.pending).toBe(x.orders);
      expect(x.positive + x.nonpositive + x.open).toBe(x.filled);
      const rest = a.starts.filter((r) => r.startMs !== a.bestStartMs);
      expect(rest).toHaveLength(13);
      expect(units(a.meanDeltaWithoutBestXor)).toBe(rest.reduce((n, r) => n + units(r.deltaXor), 0n) / 2340n);
    }
    expect(b.wait.lots.all.immediate).toBe(0);
    const { all, matched, divergent, withoutProbe } = b.comparison;
    expect(all.groups).toBe(80);
    expect(matched.groups + divergent.groups + withoutProbe.groups).toBe(80);
    expect(all.waitXor).toBe(b.wait.groups.idle.deltaXor);
    expect(all.modelXor).toBe(b.model.groups.idle.deltaXor);
    expect(all.firstXor).toBe(b.first.groups.idle.deltaXor);
    for (const section of [b.forecasts.idle, b.forecasts.trading]) {
      expect(Object.values(section.reasons).reduce((n, v) => n + v, 0)).toBe(section.probes);
    }
    expect(b.forecasts.idle.reasons.enter).toBe(b.model.lots.idle.orders);
    expect(b.forecasts.idle.selected?.events ?? 0).toBe(b.model.lots.idle.positive);
    expect(b.forecasts.trading.selected?.count ?? 0).toBe(b.model.lots.trading.orders);
    expect(b.diagnostics).toHaveLength(8);
    for (const d of b.diagnostics) {
      for (const a of [d.wait, d.model]) expect(a.cash.grants).toBe(d.kind === 'rolling' ? 163 : 14);
    }
  }
}, 180000);

it('isolates a delayed first round trip from later buys, including failed sale fees and a receipt at the six-hour boundary', () => {
  const { wait }: ReturnType<typeof timingTrial> = JSON.parse(
    gunzipSync(readFileSync(archive)).toString().split('\n', 1)[0]
  );
  const p = wait.probes.find((p) => p.added)!;
  const g = wait.trial.replay.outcomes.find((g) => g.startMs === p.startMs)!;
  const control = structuredClone(wait.trial);
  control.replay.outcomes.find((g) => g.startMs === p.startMs)!.traces = [];
  const first = wait.probes.find((b) => b.startMs === p.startMs)!;
  wait.probes = [first, p];
  first.minimum = p.minimum;
  first.input = p.input;
  first.fee = p.fee;
  const purchase = g.traces.find((o) => o.wallet === p.wallet && o.quotedAt === p.at)!;
  const at = g.startMs + (HOURS - 6) * HOUR;
  const sale = {
    ...purchase,
    side: 'sell' as const,
    input: '1000',
    quotedAt: at - 60000,
    due: at,
    output: String(BigInt(p.input) + 3n * BigInt(p.fee) + 1n),
  };
  g.traces = [
    { ...purchase, status: 'filled', output: '1000' },
    { ...sale, quotedAt: at - HOUR, due: at - HOUR + 60000, status: 'failed', output: null },
    { ...sale, status: 'filled' },
    { ...purchase, quotedAt: at + HOUR, due: at + HOUR + 60000, status: 'failed' },
  ];
  const score = () => signedLots([{ control, action: wait }]).idle;
  expect(score()).toMatchObject({
    orders: 1,
    immediate: 0,
    positive: 1,
    failedSales: 1,
    closedInFinalSixHours: 1,
    cashXor: '0.000000000000000001',
    deferredPrice: { unchanged: 1, improved: 0, worsened: 0 },
  });
  expect(units(score().networkFeesXor)).toBe(3n * BigInt(p.fee));
  g.traces[2].due--;
  expect(score().closedInFinalSixHours).toBe(0);
  first.minimum = String(BigInt(p.minimum) - 1n);
  expect(score().deferredPrice.improved).toBe(1);
  first.minimum = String(BigInt(p.minimum) + 1n);
  expect(score().deferredPrice.worsened).toBe(1);
  g.traces = [{ ...purchase, status: 'pending', output: null }];
  expect(score()).toMatchObject({ pending: 1, networkFeesXor: '0', cashXor: '0' });
  g.traces = [{ ...purchase, status: 'failed', output: null }];
  expect(score().failed).toBe(1);
  expect(units(score().cashXor)).toBe(-BigInt(p.fee));
});
