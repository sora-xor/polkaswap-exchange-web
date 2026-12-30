// @vitest-environment node
/** The archived run must reproduce all recorded schedules and joint counts. */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { expect, it } from 'vitest';
import { checkActions, type feeReport } from '../../../../scripts/bots/smart-affordable-report';
import { compatible, feeManifest, type FeeRun } from '../../../../scripts/bots/smart-affordable-study';

const dir = 'docs/reports/smart-affordable/',
  archive = dir + 'replay.ndjson.gz';

it('requires precisely the first intervention and rejects drift before it', () => {
  expect(feeManifest()).toEqual(readFileSync(dir + 'protocol.sha256', 'utf8'));
  const r: FeeRun = JSON.parse(gunzipSync(readFileSync(archive)).toString().split('\n', 1)[0]);
  expect(compatible(r.decisions)).toBe(true);
  const i = r.shadow.findIndex((d) => d.source === 'extra' && d.forecast.enter);
  const changed = {
    ...r,
    decisions: r.decisions.map((d, j) => (j === (i < 0 ? 0 : i) ? { ...d, signed: !d.signed } : d)),
  };
  expect(() => checkActions(r.trial, changed)).toThrow();
  const drift = { ...r, decisions: [{ ...r.decisions[0], held: '0' }, ...r.decisions.slice(1)] };
  expect(() => checkActions(r.trial, drift)).toThrow();
});

it('rebuilds the archived report from causal offers, receipt traces and prior clocks', () => {
  const text = execFileSync(process.execPath, ['--import', 'tsx', 'scripts/bots/smart-affordable-report.ts', archive], {
    encoding: 'utf8',
    maxBuffer: 4 * 1024 * 1024,
  });
  expect(text === readFileSync(dir + 'summary.json', 'utf8')).toBe(true);
  const report: ReturnType<typeof feeReport> = JSON.parse(text);
  expect(report.schedules).toBe(64);
  expect(report.qualifies).toBe(report.hourly.qualifies && report.persistent.qualifies);
  for (const r of [report.hourly, report.persistent]) {
    expect(r.schedules.count).toBe(24);
    expect(r.diagnostics.map((d) => d.kind)).toEqual(['normal', 'slow', 'hour', 'rolling']);
    expect(r.metrics.base.approved).toBe(1800);
    expect(r.candidate.receipts.expiry.atActual).toBe(r.metrics.active.dual);
    expect(r.added.signed).toBe(r.candidate.lots.extra.orders);
    expect(r.added.signed).toBeLessThanOrEqual(r.added.supportsActual);
    expect(r.candidate.lots.all.closed).toBe(r.metrics.active.cycles);
    expect(r.qualifies).toBe(Object.values(r.gates).every(Boolean));
  }
}, 300000);
