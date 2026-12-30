// @vitest-environment node
/** Audit all intervention and comparison ledgers and reconcile cash,
 * removed starts, blocked watches and every separate evaluation calendar. */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { expect, it } from 'vitest';
import type { displacementReport } from '../../../../scripts/bots/smart-displacement-report';
import { displacementScores, slotConflict } from '../../../../scripts/bots/smart-displacement-scores';
import { firstControls } from '../../../../scripts/bots/smart-first-group-study';
import type { timingTrial } from '../../../../scripts/bots/smart-idle-timing-study';
import { units } from '../../../../scripts/bots/smart-validation-replay';

const folder = 'docs/reports/smart-displacement/';

it('rebuilds all four alternatives against the same control and compares the frozen mechanical ledger', () => {
  const out = execFileSync(
    process.execPath,
    [
      '--import',
      'tsx',
      'scripts/bots/smart-displacement-report.ts',
      folder + 'replay.ndjson.gz',
      folder + 'slot.ndjson.gz',
    ],
    { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 }
  );
  expect(out === readFileSync(folder + 'summary.json', 'utf8')).toBe(true);
  const report: ReturnType<typeof displacementReport> = JSON.parse(out);
  const prior = JSON.parse(readFileSync('docs/reports/smart-idle-timing/summary.json', 'utf8'));
  for (const key of ['ordinary', 'persistent'] as const) {
    const book = report[key];
    expect(book.wait.economics).toEqual(prior[key].wait.economics);
    for (const arm of [book.wait, book.fee, book.model, book.exploratory]) {
      const { after, before } = arm.economics;
      expect(before).toEqual(book.wait.economics.before);
      expect(after.paths).toBe(2520);
      expect(after.accepted).toBe(1800);
      const { all, idle, trading } = arm.attribution;
      expect(idle.groups).toBe(80);
      expect(trading.groups).toBe(160);
      expect(all.orders).toBe(idle.orders + trading.orders);
      expect(arm.trading.orders).toBe(trading.orders);
      expect(arm.trading.blockedAfterForecast).toBeLessThanOrEqual(arm.trading.blockedWatches);
      expect(arm.trading.blockedWatches).toBeLessThanOrEqual(trading.orders);
      expect(all.feesRecovered).toBeLessThanOrEqual(all.principalRecovered);
      expect(all.orders).toBe(all.failedBuys + all.pendingBuys + all.open + all.closed);
      expect(units(all.deltaXor)).toBe(units(after.totalCashXor) - units(before.totalCashXor));
      expect(units(all.deltaXor)).toBe(
        units(all.lotXor) + units(all.sameWalletOtherXor) + units(all.peersXor) + units(all.spilloverXor)
      );
      const dropped = arm.starts.filter((s) => s.startMs !== arm.bestStartMs);
      expect(dropped).toHaveLength(13);
      expect(units(arm.meanDeltaWithoutBestXor)).toBe(dropped.reduce((n, d) => n + units(d.deltaXor), 0n) / 2340n);
      if (arm.decisions) {
        const { proposals, ...reasons } = arm.decisions;
        expect(Object.values(reasons).reduce((a, b) => a + b, 0)).toBe(proposals);
        expect(reasons.enter).toBe(all.orders);
      }
    }
    const s = book.scores;
    expect(s.accepted.proposals + s.rejected.proposals).toBe(s.all.proposals);
    expect(s.all.proposals).toBe(book.wait.attribution.all.orders);
    expect(s.all.positiveLots).toBe(book.wait.attribution.all.positive);
    expect(s.all.blockedWatches).toBeLessThanOrEqual(s.all.proposals);
    expect(s.all.blockedAfterForecast).toBeLessThanOrEqual(s.all.blockedWatches);
    expect(book.diagnostics).toHaveLength(8);
    for (const d of book.diagnostics) {
      for (const arm of [d.wait, d.fee, d.model, d.exploratory]) {
        expect(arm.cash.grants).toBe(d.kind === 'rolling' ? 163 : 14);
        expect(units(arm.delta.totalCashXor)).toBe(units(arm.lotXor) + units(arm.otherXor) + units(arm.spilloverXor));
      }
    }
  }
}, 180000);

it('counts an eligible peer watch only on an identical later proposal, without changing the mechanical policy', () => {
  const control = firstControls()[0];
  const { wait }: ReturnType<typeof timingTrial> = JSON.parse(
    gunzipSync(readFileSync('docs/reports/smart-idle-timing/replay.ndjson.gz')).toString().split('\n', 1)[0]
  );
  const scores = displacementScores([{ control, wait }]);
  const p = wait.probes.find((p) => p.added && slotConflict(control, wait.trial, p))!;
  const conflict = slotConflict(control, wait.trial, p)!;
  expect(conflict.peer).toBe(true);
  expect(conflict.gapMs).toBeGreaterThan(0);
  expect(scores.all.peerWatches).toBe(1);
  const copy = structuredClone(wait);
  const changed = copy.trial.checks.find((c) => c.startMs === p.startMs && c.at === p.at + conflict.gapMs)!;
  changed.minimum = String(BigInt(changed.minimum) + 1n);
  expect(slotConflict(control, copy.trial, p)).toBeNull();
  expect(displacementScores([{ control, wait: copy }]).all.blockedWatches).toBe(0);
  expect(displacementScores([{ control, wait }])).toEqual(scores);
  expect(displacementScores([]).all).toMatchObject({
    proposals: 0,
    deltaXor: '0',
    realizedBusyMs: null,
    meanGapMs: null,
  });
}, 30000);
