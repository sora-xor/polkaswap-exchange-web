// @vitest-environment node
/** Score all archived trials, including failed, idle and incomplete sessions. */
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { expect, it } from 'vitest';
import { packRequote, requoteReport } from '../../../../scripts/bots/smart-requote-report';
import type { requoteStudy } from '../../../../scripts/bots/smart-requote-study';
import { units } from '../../../../scripts/bots/smart-validation-replay';

const folder = 'docs/reports/smart-requote/';
const main = folder + 'replay.ndjson.gz';
const immediate = folder + 'immediate.ndjson.gz';

it('reconciles unchanged queue controls and the separate cost of advancing eligible watches', () => {
  const s = requoteReport(main, immediate);
  expect(s).toEqual(JSON.parse(readFileSync(folder + 'summary.json', 'utf8')));
  expect(s.verified).toMatchObject({
    schedules: 440,
    shadowIdentical: 96,
    guarded: 248,
    outsider: 96,
    advances: 0,
    activeIdentical: 344,
  });
  expect(s.qualifies).toEqual({ spaced: false, steady: false });
  expect(s.details).toHaveLength(344);
  expect(s.ordinary.spaced.guard.before).toMatchObject({
    paths: 2520,
    accepted: 1800,
    fills: 1011,
    idle: 1436,
    failures: 9,
    open: 27,
  });
  const review = s.ordinary.spaced.shadow;
  expect(review.busy.all).toMatchObject({ sessions: 208, signed: 136, paidMiss: 4, filled: 132, unsigned: 72 });
  expect(review.busy.larger).toMatchObject({ sessions: 6, starts: 1, open: 6 });
  expect(review.watches.all).toMatchObject({ sessions: 1262, signed: 248, filled: 244, positive: 244, paidMiss: 4 });
  for (const key of ['ordinary', 'carry'] as const) {
    for (const { guard, outsider, shadow } of [s[key].spaced, s[key].steady]) {
      expect(guard.after).toEqual(guard.before);
      expect(outsider.after).toEqual(outsider.before);
      expect(guard.checks).toBe(shadow.watches.all.sessions);
      expect(shadow.earlierSessions.skipped + shadow.earlierSessions.scored).toBe(guard.checks);
      expect(shadow.variable.comparable).toBe(shadow.fixed.comparable);
      expect(shadow.variable.signed).toBe(shadow.watches.all.signed);
      expect(shadow.requirements.variable.advance).toBe(guard.advances);
      for (const sample of [shadow.busy, shadow.watches]) {
        const { all, smaller, same, larger } = sample;
        expect(smaller.sessions + same.sessions + larger.sessions).toBe(all.signed);
        expect(all.signed + all.unsigned).toBe(all.sessions);
        expect(all.paidMiss + all.pending + all.filled).toBe(all.signed);
      }
    }
    const g = s.immediate![key],
      { earlier, transitions, before, after } = g;
    expect(before).toEqual(s[key].spaced.guard.before);
    expect(g.scenarios).toBe(24);
    expect(g.passed).toBe(0);
    expect(g.checks).toBe(g.advances);
    expect(earlier.filled + earlier.failed).toBe(g.advances);
    const net = units(after.totalCashXor) - units(before.totalCashXor);
    expect(units(earlier.totalCashChangeXor)).toBe(net);
    expect(units(earlier.ownCashChangeXor) + units(earlier.otherCashChangeXor)).toBe(net);
    expect(transitions.newOpen - transitions.avoidedOpen).toBe(after.open - before.open);
    expect(after.collisionMisses).toBe(0);
    expect(after.fills).toBe(2 * after.cycles + after.open);
    expect(after.failedBuys + after.failedSales).toBe(after.failures);
    expect(after.starts.reduce((t, r) => t + units(r.totalCashXor), 0n)).toBe(units(after.totalCashXor));
  }
}, 120000);

it('preserves the order, fees and base units of both compressed archives', () => {
  for (const f of [main, immediate])
    assert.deepEqual(gunzipSync(packRequote(f, f === immediate)), gunzipSync(readFileSync(f)));
}, 60000);

it('rejects missing trials or an additional unsigned replacement path', () => {
  const dir = mkdtempSync(join(tmpdir(), 'requote-check-'));
  try {
    const f = join(dir, 'broken.ndjson.gz');
    writeFileSync(f, gzipSync('{}\n'));
    expect(() => packRequote(f, true)).toThrow();
    expect(() => requoteReport(f)).toThrow();
    const lines = gunzipSync(readFileSync(main)).toString().trimEnd().split('\n');
    const trial: ReturnType<typeof requoteStudy> = JSON.parse(lines[0]);
    trial.checks[0].forecast.variable.sizes.unsigned++;
    lines[0] = JSON.stringify(trial);
    writeFileSync(f, gzipSync(lines.join('\n'), { level: 1 }));
    expect(() => requoteReport(f)).toThrow(/Incomplete replacement paths/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 60000);
