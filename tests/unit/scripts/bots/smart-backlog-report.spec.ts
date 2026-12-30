// @vitest-environment node
/** Replay accounting is deterministic and independent of the historical input loader. */
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { expect, it } from 'vitest';
import { backlogReport, packBacklog } from '../../../../scripts/bots/smart-backlog-report';
import type { backlogStudy } from '../../../../scripts/bots/smart-backlog-study';
import { units } from '../../../../scripts/bots/smart-validation-replay';

const folder = 'docs/reports/smart-backlog/';
const file = folder + 'replay.ndjson.gz';

it('reconciles active sessions and scores the predictions on unchanged control fills', () => {
  const report = backlogReport(file);
  expect(report).toEqual(JSON.parse(readFileSync(folder + 'summary.json', 'utf8')));
  expect(report.verified).toMatchObject({ schedules: 440, shadowIdentical: 96, guarded: 248, outsider: 96 });
  expect(report.details).toHaveLength(344);
  const groups = [report.ordinary.spaced, report.ordinary.steady, report.carry.spaced, report.carry.steady];
  expect(groups.map((g) => g.guard.before.fills)).toEqual([1011, 1006, 881, 898]);
  for (const { guard, outsider, shadow } of groups) {
    expect(guard.after).toMatchObject({ paths: 2520, accepted: 1800, collisionMisses: 0 });
    expect(guard.before).toMatchObject({ paths: 2520, accepted: 1800, collisionMisses: 0 });
    expect(guard.checks - guard.queue - guard.expiry).toBe(
      guard.after.cycles + guard.after.open + guard.after.failedBuys
    );
    expect(shadow.all.filled).toBe(guard.before.cycles + guard.before.open);
    expect(shadow.all.open).toBe(guard.before.open);
    expect(shadow.all.failed).toBe(guard.before.failedBuys);
    expect(shadow.all.profit + shadow.all.closedLoss).toBe(guard.before.cycles);
    for (const k of ['checks', 'filled', 'open', 'profit', 'closedLoss', 'pending', 'failed'] as const)
      expect(shadow.all[k]).toBe(shadow.allowed[k] + shadow.expiry[k] + shadow.queue[k]);
    for (const { full, half } of [shadow.all, shadow.withPeers]) {
      for (const score of [full.solo, full.queue, half.solo, half.queue]) {
        expect(score!.meanProbability).toBeGreaterThanOrEqual(0);
        expect(score!.meanProbability).toBeLessThanOrEqual(1);
        expect(score!.brier).toBeGreaterThanOrEqual(0);
        expect(score!.brier).toBeLessThanOrEqual(1);
        expect(score!.meanAbsoluteHoursError).toBeLessThanOrEqual(335);
      }
    }
    for (const g of [guard, outsider]) {
      expect(g.scenarios).toBe(24);
      expect(g.affected).toBeLessThanOrEqual(g.queue + g.expiry);
      expect(g.laterBuy).toBeLessThanOrEqual(g.affected);
      expect(g.replacement.newlyOpen).toBeLessThanOrEqual(g.transitions.newOpen);
      expect(g.transitions.newOpen - g.transitions.avoidedOpen).toBe(g.after.open - g.before.open);
      for (const r of [g.before, g.after]) {
        expect(r.starts).toHaveLength(14);
        expect(r.starts.reduce((t, s) => t + units(s.totalCashXor), 0n)).toBe(units(r.totalCashXor));
        expect(r.failedBuys + r.failedSales).toBe(r.failures);
      }
    }
  }
}, 60000);

it('round-trips the ordered archive without changing a monetary or timing field', () => {
  assert.deepEqual(gunzipSync(packBacklog(file)), gunzipSync(readFileSync(file)));
}, 30000);

it('rejects an incomplete archive or a forecast using a longer liquidation horizon', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'backlog-archive-'));
  try {
    const path = join(tmp, 'broken.ndjson.gz');
    writeFileSync(path, gzipSync('{}\n'));
    expect(() => packBacklog(path)).toThrow();
    expect(() => backlogReport(path)).toThrow();
    const lines = gunzipSync(readFileSync(file)).toString().trimEnd().split('\n');
    const trial: ReturnType<typeof backlogStudy> = JSON.parse(lines[0]);
    trial.checks[0].forecast.hours++;
    lines[0] = JSON.stringify(trial);
    writeFileSync(path, gzipSync(lines.join('\n')));
    expect(() => backlogReport(path)).toThrow(/Wrong time to expiry/);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}, 30000);
