// @vitest-environment node
/** Reconstruct the paired accounting using only the sealed development records. */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { expect, it } from 'vitest';
import { auditSecond, idleReasons, packSecond, secondReport } from '../../../../scripts/bots/smart-second-entry-report';
import { entryCases, entryReferences, type secondEntry } from '../../../../scripts/bots/smart-second-entry-study';
import { units } from '../../../../scripts/bots/smart-validation-replay';

const root = 'docs/reports/smart-second-entry/';
const archive = root + 'replay.ndjson.gz';

it('reproduces each book, accounts for idle approvals and removes the best whole paired start', () => {
  const report = secondReport(archive);
  expect(report).toEqual(JSON.parse(readFileSync(root + 'summary.json', 'utf8')));
  const prior = JSON.parse(readFileSync('docs/reports/smart-regime-odds/summary.json', 'utf8'));
  expect(report.tradingImproved).toBe(false);
  for (const key of ['ordinary', 'persistent'] as const) {
    const book = report[key];
    expect(book.diagnostics).toHaveLength(8);
    for (const row of book.diagnostics) {
      const rolling = row.kind === 'rolling';
      expect(row.approved).toBe(row.users * (rolling ? 107 : 10));
      expect(row.starts).toBe(rolling ? 163 : 14);
      expect(row.second.seconds).toBe(row.withSecond);
      expect(row.before.idle - row.after.idle).toBe(
        row.activity.transitions.idleToActive - row.activity.transitions.activeToIdle
      );
    }
    for (const arm of ['regime', 'pooled'] as const) {
      const {
        economics,
        activity,
        second,
        idleReasons: reasons,
        bySize,
        bestStartMs,
        meanDeltaWithoutBestXor,
        descriptive,
      } = book[arm];
      const { before, after, details } = economics;
      expect(before).toEqual(prior[key][arm].economics.after);
      expect(details).toHaveLength(24);
      expect(bySize.map((r) => r.users).sort((a, b) => a - b)).toEqual([5, 10]);
      expect(bySize.reduce((n, r) => n + r.extraFills, 0)).toBe(after.fills - before.fills);
      expect(bySize.reduce((n, r) => n + r.extraCycles, 0)).toBe(after.cycles - before.cycles);
      expect(bySize.reduce((n, r) => n + r.descriptive, 0)).toBe(descriptive);
      expect(descriptive).toBeLessThanOrEqual(economics.criteria.positiveWithoutAnyStart);
      expect(economics.passed + book.zeroBaselineFailures).toBeLessThanOrEqual(24);
      expect(reasons.groupsActivated).toBe(0);
      expect(reasons.inIdleGroupsAfter).toEqual({ noCheck: 360, unsupported: 240, shortHistory: 0, odds: 0, cap: 0 });
      expect(activity.after.idleGroups).toBe(80);
      expect(activity.before.idleGroups).toBe(80);
      expect(book.identicalLedgers).toBe(24);
      expect(units(meanDeltaWithoutBestXor)).toBeLessThan(0n);
      expect(economics.criteria.moreFills).toBe(24);
      expect(book[arm].moreCycles).toBe(24);
      expect(economics.criteria.fewerIdle).toBe(24);
      const risk = book[arm].drawdowns;
      expect(risk.higher + risk.lower).toBeLessThanOrEqual(after.accepted);
      expect(risk.afterMeanBps).toBeLessThanOrEqual(after.worstDrawdownBps);
      expect(risk.beforeMeanBps).toBeLessThanOrEqual(before.worstDrawdownBps);
      for (const side of ['before', 'after'] as const) {
        expect(activity[side].approved).toBe(1800);
        expect(activity[side].idle).toBe(economics[side].idle);
        expect(Object.values(reasons[side]).reduce((a, b) => a + b, 0)).toBe(economics[side].idle);
      }
      expect(activity.transitions.idleToActive - activity.transitions.activeToIdle).toBe(before.idle - after.idle);
      expect(second.seconds).toBe(second.pendingBuy + second.failed + second.filled);
      expect(second.filled).toBe(second.positive + second.nonpositive + second.open + second.pendingSale);
      expect(units(second.secondWalletDeltaXor) + units(second.otherWalletDeltaXor)).toBe(
        units(after.totalCashXor) - units(before.totalCashXor)
      );
      const other = after.starts.flatMap((s, i) =>
        s.startMs === bestStartMs ? [] : [units(s.totalCashXor) - units(before.starts[i].totalCashXor)]
      );
      expect(other).toHaveLength(13);
      expect(units(meanDeltaWithoutBestXor)).toBe(other.reduce((a, b) => a + b, 0n) / BigInt(13 * 180));
    }
  }
}, 120000);

it('rejects an altered control, a changed second decision and an impossible third signature', () => {
  const [item] = entryCases(),
    reference = entryReferences()[item.base];
  const trial: ReturnType<typeof secondEntry> = JSON.parse(gunzipSync(readFileSync(archive)).toString().split('\n')[0]);
  const verify = () => auditSecond(item, trial, reference);
  verify();
  trial.control.checks[0].forecast.days++;
  expect(verify).toThrow(/reference changed/);
  trial.control.checks[0].forecast.days--;
  const group = Array.from(Map.groupBy(trial.active.checks, (c) => c.startMs).values()).find(
    (g) => g.filter((c) => c.advanced).length === 2
  )!;
  const [, second] = group.filter((c) => c.advanced);
  second.forecast.matches++;
  expect(verify).toThrow();
  second.forecast.matches--;
  const another = group.find((c) => !c.advanced && c.at > second.at)!;
  another.advanced = true;
  another.forecast.advance = true;
  expect(verify).toThrow();
}, 30000);

it('detects a leaked primary date in the rolling calendar and rejects missing approval dates', () => {
  const cases = entryCases();
  const i = cases.findIndex((c) => c.kind === 'rolling' && c.design.schedule.users === 5);
  const reference = entryReferences()[cases[i].base];
  const trial: ReturnType<typeof secondEntry> = JSON.parse(gunzipSync(readFileSync(archive)).toString().split('\n')[i]);
  const verify = () => auditSecond(cases[i], trial, reference);
  const grants = trial.control.replay.outcomes;
  const [first] = grants;
  grants[0] = reference.regime.replay.outcomes[0];
  expect(verify).toThrow();
  grants[0] = first;
  grants.splice(
    grants.findIndex((g) => g.rows[0].accepted),
    1
  );
  expect(verify).toThrow();
}, 30000);

it('only counts the cap when all other early-entry conditions allow an idle wallet to sign', () => {
  const trial = entryReferences()[0].regime;
  const original = trial.checks.find((c) => c.advanced)!;
  const grant = trial.replay.outcomes.find((g) => g.startMs === original.startMs)!;
  trial.replay.outcomes = [grant];
  for (const w of grant.rows) Object.assign(w, { fills: 0, failures: 0, pending: false });
  trial.checks = [0, 1, 2, 3].map((wallet) => ({
    ...original,
    wallet,
    advanced: false,
    supported: wallet !== 0,
    forecast: { ...original.forecast, advance: false, days: wallet === 1 ? 13 : 14, scarce: wallet !== 2 },
  }));
  expect(idleReasons([trial])).toEqual({ noCheck: 6, unsupported: 1, shortHistory: 1, odds: 1, cap: 1 });
  grant.rows[3].failures = 1;
  expect(idleReasons([trial]).cap).toBe(0);
}, 30000);

it('packs exactly one line per schedule in ordinal order and rejects incomplete and multiline inputs', () => {
  const dir = mkdtempSync(join(tmpdir(), 'smart-second-pack-'));
  try {
    expect(() => packSecond(dir)).toThrow();
    const lines = entryCases().map((c, i) => JSON.stringify({ i, kind: c.kind }));
    for (const [i, line] of lines.entries()) writeFileSync(join(dir, i + '.json'), line + '\n');
    expect(gunzipSync(packSecond(dir)).toString()).toBe(lines.join('\n') + '\n');
    writeFileSync(join(dir, '63.json'), '{}\n{}');
    expect(() => packSecond(dir)).toThrow();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
