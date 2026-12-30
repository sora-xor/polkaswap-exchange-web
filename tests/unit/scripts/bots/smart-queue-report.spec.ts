// @vitest-environment node
/** Check the complete queue evidence and paired decisions without loading price panels. */
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { expect, it } from 'vitest';
import { packQueue, queueReport } from '../../../../scripts/bots/smart-queue-report';
import type { queueStudy } from '../../../../scripts/bots/smart-queue-study';
import { units } from '../../../../scripts/bots/smart-validation-replay';

const root = 'docs/reports/smart-queue/';
const file = root + 'replay.ndjson.gz';

it('rebuilds every paired comparison with identical disabled controls and no participant collisions', () => {
  const report = queueReport(file);
  expect(report).toEqual(JSON.parse(readFileSync(root + 'summary.json', 'utf8')));
  expect(report.verified).toMatchObject({ schedules: 440, identical: 96, guarded: 248, outsider: 96 });
  expect(report.qualifies).toEqual({ spaced: false, steady: false });
  const groups = [report.ordinary.spaced, report.ordinary.steady, report.carry.spaced, report.carry.steady];
  expect(groups.map((g) => g.guard.before.fills)).toEqual([808, 843, 704, 745]);
  for (const { guard, outsider, incomplete } of groups) {
    expect(guard.scenarios).toBe(24);
    expect(guard.after).toMatchObject({ paths: 2520, accepted: 1800, collisionMisses: 0 });
    expect(guard.after.failures).toBe(guard.after.failedBuys + guard.after.failedSales);
    expect(guard.after.fills).toBeGreaterThan(guard.before.fills);
    expect(guard.after.idle).toBeGreaterThan(guard.before.idle);
    expect(guard.after.open).toBeGreaterThan(guard.before.open);
    expect(outsider.before).toEqual(guard.before);
    expect(outsider.after.collisionMisses).toBeGreaterThan(0);
    for (const key of ['paths', 'fills', 'failures', 'collisionMisses', 'open'] as const)
      expect(incomplete.participants.after[key] + incomplete.outsideWallet.after[key]).toBe(outsider.after[key]);
    for (const g of [guard, outsider]) {
      const { changesByStart, netChangeXor, failedFeesSavedXor, remainingChangeXor } = g.cashBreakdown;
      expect(new Set(changesByStart.map((s) => s.startMs)).size).toBe(14);
      expect(changesByStart.reduce((sum, s) => sum + units(s.xor), 0n)).toBe(units(netChangeXor));
      expect(units(netChangeXor)).toBe(units(g.after.totalCashXor) - units(g.before.totalCashXor));
      expect(units(failedFeesSavedXor)).toBe(units(g.before.totalFailureFeesXor) - units(g.after.totalFailureFeesXor));
      expect(units(remainingChangeXor) + units(failedFeesSavedXor)).toBe(units(netChangeXor));
      expect(g.audit.deniedBuys + g.audit.deniedSales).toBe(Object.values(g.matches).reduce((a, b) => a + b, 0));
      expect(g.audit.laterFill).toBeLessThanOrEqual(g.audit.laterOrder);
      expect(g.audit.laterOrder).toBeLessThanOrEqual(g.audit.deniedWallets);
    }
  }
}, 60000);

it('round-trips every schedule and all unsigned refusals in design order', () => {
  assert.deepEqual(gunzipSync(packQueue(file)), gunzipSync(readFileSync(file)));
}, 30000);

it('rejects both missing schedules and a refusal attributed to its own wallet', () => {
  const dir = mkdtempSync(join(tmpdir(), 'queue-report-'));
  try {
    const archive = join(dir, 'broken.ndjson.gz');
    writeFileSync(archive, gzipSync('{}\n'));
    expect(() => packQueue(archive)).toThrow();
    expect(() => queueReport(archive)).toThrow();
    const lines = gunzipSync(readFileSync(file)).toString().trimEnd().split('\n');
    const index = lines.findIndex((line) => JSON.parse(line).denials.length);
    const trial: ReturnType<typeof queueStudy> = JSON.parse(lines[index]);
    const refusal = trial.denials[0];
    refusal.holder = refusal.wallet;
    lines[index] = JSON.stringify(trial);
    writeFileSync(archive, gzipSync(lines.join('\n')));
    expect(() => queueReport(archive)).toThrow(/Invalid reservation identity/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 30000);
