// @vitest-environment node
/** Seals, windows and row handling, then the patched engine in a private snapshot. */
import { AssertionError } from 'node:assert';
import { execFile } from 'node:child_process';
import { readFileSync, rmSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { gunzipSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  causalityTable,
  changed,
  CHECKS,
  decisions,
  judge,
  judgeRedraw,
  laterCut,
  lifetimeCausality,
  redrawn,
  samePast,
  silentReserves,
  type CausalityRow,
} from '../../../../scripts/bots/smart-lifetime-causality';
import {
  digest,
  lifetimeManifest,
  runLifetime,
  separate,
  WINDOWS,
  type LifeTrial,
} from '../../../../scripts/bots/smart-lifetime-study';
import { regimeOdds, type Label } from '../../../../scripts/bots/smart-regime-odds-model';
import { entryCases, entryReferences } from '../../../../scripts/bots/smart-second-entry-study';
import { createViabilitySnapshot } from '../../../../scripts/bots/smart-viability-snapshot';

type Trial = LifeTrial['trial'];
const HOUR = 3_600_000;

it('uses the two windows of the protocol and pins every changed file', () => {
  expect(WINDOWS).toEqual({ life414: 414, life126: 126 });
  const manifest = lifetimeManifest();
  expect(manifest).toBe(readFileSync('docs/reports/smart-lifetime/protocol.sha256', 'utf8'));
  for (const name of ['study', 'ledger', 'family', 'validation'])
    expect(manifest).toContain(`  scripts/bots/smart-lifetime-${name}.patch\n`);
  expect(digest('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
});

it('rejects an unknown partition before reading or writing anything', () => {
  for (const part of [-1, 0.5, 64, NaN]) expect(() => runLifetime('unused', part, 64)).toThrow(AssertionError);
});

it('restricts a single-window replay to one first-round case', () => {
  const done = vi.fn();
  expect(() => lifetimeCausality([38, 46], done, undefined, 'life414')).toThrow('Expected one first-round case');
  expect(() => lifetimeCausality([34], done, [], 'life126')).toThrow('Expected one first-round case');
  expect(done).not.toHaveBeenCalled();
});

/** A settled and an expired row of one wallet group. */
const settled = {
  wallet: 0,
  quotedAt: HOUR,
  due: HOUR + 12_000,
  side: 'buy',
  input: '5',
  minimum: '4',
  fee: '1',
  sold: '0',
  quoteX: '9',
  quoteT: '9',
  inclusionX: '9',
  inclusionT: '9',
  output: '4',
  status: 'filled',
  collision: false,
  collisionMiss: false,
};
const expired = {
  ...settled,
  wallet: 1,
  quotedAt: 2 * HOUR,
  due: 2 * HOUR + 414_000,
  inclusionX: '',
  inclusionT: '',
  output: null,
  status: 'expired',
  delayMs: 600_000,
};
const trialOf = (...traces: object[]) =>
  ({ replay: { outcomes: [{ startMs: HOUR, rows: [], traces }] }, denials: [], checks: [] }) as unknown as Trial;

it('moves expired signatures out of the receipts and refuses one with any receipt field', () => {
  const { trial, expired: list } = separate(trialOf(settled, expired));
  expect(trial.replay.outcomes[0].traces).toEqual([settled]);
  const { inclusionX, inclusionT, output, status, collision, collisionMiss, ...terms } = expired;
  expect(list).toEqual([{ startMs: HOUR, ...terms }]);
  for (const change of [
    { output: '1' },
    { inclusionX: '1' },
    { inclusionT: '1' },
    { collision: true },
    { collisionMiss: true },
    { delayMs: undefined },
  ])
    expect(() => separate(trialOf({ ...expired, ...change }))).toThrow(AssertionError);
  expect(() => separate(trialOf({ ...settled, delayMs: 1 }))).toThrow(AssertionError);
});

it('compares only decisions before the cutoff', () => {
  const a = separate(trialOf(settled, expired));
  const b = separate(trialOf(settled, { ...expired, minimum: '3' }));
  expect(decisions(a, HOUR).map((d) => d.at)).toEqual([HOUR, 2 * HOUR]);
  expect(samePast(a, b, HOUR, 2 * HOUR)).toEqual({ compared: 1, same: true });
  expect(samePast(a, b, HOUR, 2 * HOUR + 1)).toEqual({ compared: 2, same: false });
  // The order's fate is not part of the decision.
  const filled = separate(trialOf(settled, { ...settled, wallet: 1, quotedAt: 2 * HOUR }));
  expect(samePast(a, filled, HOUR, 3 * HOUR)).toEqual({ compared: 2, same: true });
});

it('passes a check only if earlier decisions match and the change did something', () => {
  const a = separate(trialOf(settled, expired));
  const later = separate(trialOf(settled, { ...expired, minimum: '3' }));
  expect(changed(a, later, HOUR)).toBe(true);
  expect(judge(a, later, HOUR, 2 * HOUR)).toEqual({ compared: 1, status: 'passed' });
  expect(judge(a, later, HOUR, 2 * HOUR + 1)).toEqual({
    compared: 2,
    status: 'failed',
    reason: 'an earlier decision changed',
  });
  // Nothing happened, nothing to compare, or nothing for the change to act on.
  expect(judge(a, a, HOUR, 2 * HOUR)).toEqual({
    compared: 1,
    status: 'inconclusive',
    reason: 'no effect on this start',
  });
  expect(judge(a, later, HOUR, HOUR)).toEqual({ compared: 0, status: 'inconclusive', reason: 'no earlier decision' });
  expect(judge(a, a, HOUR, Infinity, 'no order settled')).toMatchObject({ compared: 2, status: 'inconclusive' });
  expect(judge(a, later, HOUR, Infinity, 'no order settled')).toMatchObject({ status: 'failed' });
  // Another error is not a verdict.
  expect(() => judge(a, a, 5 * HOUR, HOUR)).toThrow('Unknown start');
});

it('does not take a changed input or a recorded delay for an effect', () => {
  const a = separate(trialOf(settled, expired));
  const redrew = separate(trialOf(settled, { ...expired, delayMs: 900_000 }));
  const schedule = { ...a, trial: { ...a.trial, replay: { ...a.trial.replay, schedule: { haircut: 25 } } } };
  expect(changed(a, redrew, HOUR)).toBe(false);
  expect(changed(a, schedule as unknown as LifeTrial, HOUR)).toBe(false);
  expect(changed(a, separate(trialOf({ ...settled, output: '3' }, expired)), HOUR)).toBe(true);
  expect(judgeRedraw(a, redrew)).toEqual({ compared: 1, status: 'passed' });
  expect(judgeRedraw(a, a)).toMatchObject({ status: 'failed', reason: 'a late delay was not redrawn' });
  expect(judgeRedraw(a, separate(trialOf(settled, { ...expired, minimum: '3', delayMs: 900_000 })))).toMatchObject({
    status: 'failed',
    reason: 'a late delay changed the replay',
  });
  const none = separate(trialOf(settled));
  expect(judgeRedraw(none, none)).toEqual({ compared: 0, status: 'inconclusive', reason: 'nothing expired' });
});

it('cuts again at the last order of a start that has an earlier decision', () => {
  const day = 24 * HOUR;
  const at = (startMs: number, ...hours: number[]) => ({
    startMs,
    rows: [],
    traces: hours.map((h) => ({ ...settled, quotedAt: startMs + h * HOUR + 60_000, due: startMs + h * HOUR + 72_000 })),
  });
  const trial = (...outcomes: object[]) =>
    separate({ replay: { outcomes }, denials: [], checks: [] } as unknown as Trial);
  // Two hours with orders: change the second one. The first is the past.
  expect(laterCut(trial(at(day, 3, 9)), day)).toEqual({ startMs: day, cutoff: day + 9 * HOUR });
  // Nothing earlier in the first start, and nothing at all in the second.
  const several = trial(at(day, 5), at(2 * day), at(3 * day, 1, 4), at(4 * day, 2, 6));
  expect(laterCut(several, day)).toEqual({ startMs: 3 * day, cutoff: 3 * day + 4 * HOUR });
  expect(laterCut(several, 4 * day)).toEqual({ startMs: 4 * day, cutoff: 4 * day + 6 * HOUR });
  // After the last start the search continues at the first one.
  expect(laterCut(trial(at(day, 1, 2), at(4 * day, 7)), 4 * day)).toEqual({ startMs: day, cutoff: day + 2 * HOUR });
  expect(laterCut(trial(at(day, 5)), day)).toBeUndefined();
});

it('repeats only the reserve checks that were inconclusive', () => {
  const row = { case: 1, arm: 'life414', check: 'reserves', compared: 8, status: 'inconclusive' } as const;
  expect(
    silentReserves([
      row,
      { ...row, case: 2, status: 'passed' },
      { ...row, case: 3, check: 'redraw' },
      { ...row, case: 1, arm: 'life126' },
      { ...row, case: 4, check: 'reserves2', round: 2 },
    ])
  ).toEqual([
    { i: 1, arm: 'life414' },
    { i: 1, arm: 'life126' },
  ]);
});

it('ignores an early-entry label one hour before its 336 hours are over and counts it exactly then', () => {
  const now = 2000 * 24 * HOUR;
  const label = (ageHours: number): Label => ({
    startMs: now - ageHours * HOUR,
    panel: 'older',
    phase: 0,
    wallet: 0,
    regime: 'rising',
    signed: true,
    filled: true,
    positive: true,
  });
  const odds = (...rows: Label[]) => regimeOdds(rows, 'older', now, 'rising');
  const none = odds();
  expect(none).toMatchObject({ days: 0, matches: 0, latestEnd: null, model: { signed: 0.5 } });
  expect(odds(label(335))).toEqual(none);
  const mature = odds(label(336));
  expect(mature).toMatchObject({ days: 1, matches: 1, latestEnd: now });
  expect(mature.model.signed).toBeGreaterThan(0.5);
  // The young label adds nothing next to a mature one either.
  expect(odds(label(336), label(335))).toEqual(mature);
});

it('used exactly the finished labels in every published forecast', { timeout: 60_000 }, () => {
  const lines = gunzipSync(readFileSync('docs/reports/smart-lifetime/replay.ndjson.gz'))
    .toString()
    .trimEnd()
    .split('\n');
  const references = entryReferences(),
    cases = entryCases();
  let forecasts = 0,
    justFinished = 0;
  for (const [i, line] of lines.entries()) {
    const record = JSON.parse(line) as Record<keyof typeof WINDOWS, LifeTrial>;
    const { labels } = references[cases[i].base];
    for (const arm of Object.keys(WINDOWS) as (keyof typeof WINDOWS)[])
      for (const { panel, startMs, forecast } of record[arm].trial.checks) {
        const ends = labels.filter((r) => r.panel === panel).map((r) => r.startMs + 336 * HOUR);
        const over = new Set(ends.filter((end) => end <= startMs));
        const used = { days: forecast.days, latestEnd: forecast.latestEnd };
        expect(used).toEqual({ days: over.size, latestEnd: over.size ? Math.max(...over) : null });
        forecasts++;
        if (over.has(startMs)) justFinished++;
      }
  }
  expect([forecasts, justFinished]).toEqual([10_205, 5_603]);
});

it('prints one complete row per case and refuses a missing or repeated check', () => {
  const rows = (Object.keys(WINDOWS) as (keyof typeof WINDOWS)[]).flatMap((arm) =>
    CHECKS.map((check): CausalityRow => ({
      case: 46,
      arm,
      check,
      compared: 7,
      status: check !== 'haircut' ? 'passed' : arm === 'life126' ? 'inconclusive' : 'failed',
    }))
  );
  const [head, , line, passed, inconclusive, failed, end] = causalityTable(rows).split('\n');
  expect(head).toContain('| 414 redraw | 414 reserves | 414 delays | 414 haircut | 126 redraw |');
  expect(line).toBe(
    '| 46 | slow | hourly | 5 | pass 7 | pass 7 | pass 7 | FAIL 7 | pass 7 | pass 7 | pass 7 | inc 7 |'
  );
  expect(passed).toBe('| **passed** |  |  |  | 1 | 1 | 1 | 0 | 1 | 1 | 1 | 0 |');
  expect(inconclusive).toBe('| **inconclusive** |  |  |  | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 1 |');
  expect(failed).toBe('| **failed** |  |  |  | 0 | 0 | 0 | 1 | 0 | 0 | 0 | 0 |');
  expect(end).toBe('');
  expect(() => causalityTable(rows.slice(1))).toThrow('Expected one redraw check for case 46, life414');
  expect(() => causalityTable([...rows, rows[0]])).toThrow('Expected one redraw check');
});

it('replaces every late delay with a different late delay', () => {
  for (const life of Object.values(WINDOWS)) {
    const map = Object.entries(redrawn(life * 1000)).map(([from, to]) => [Number(from), to]);
    expect(map.every(([from, to]) => from !== to && from > life * 1000 && to > life * 1000)).toBe(true);
    expect(new Set(map.map(([, to]) => to)).size).toBe(map.length);
  }
  expect(Object.keys(redrawn(414_000))).toEqual(['600000', '900000', '1800000', '2700000', '3600000']);
});

// Only the verified inputs are shared. Each guarded process owns its clock, patches and ledger.
vi.setConfig({ maxConcurrency: Math.max(1, Math.min(3, Math.floor(availableParallelism() / 4))) });
describe.concurrent('patched engine', () => {
  let cwd: string;
  const guard = resolve('scripts/bots/smart-viability-guard.mjs');
  const execute = promisify(execFile);
  /** Run a complete guarded experiment. The test's own signal also stops its subprocess on timeout. */
  const run = async (signal: AbortSignal, script: string, ...args: string[]) => {
    const { stdout } = await execute(
      process.execPath,
      ['--import', guard, '--import', 'tsx', 'scripts/bots/' + script, ...args],
      {
        cwd,
        signal,
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024,
      }
    );
    return stdout;
  };
  beforeAll(() => {
    // The app's order code has changed since the studies: restore every pinned source, not only the first six.
    cwd = createViabilitySnapshot();
  }, 60_000);
  afterAll(() => rmSync(cwd, { recursive: true, force: true }));

  it('treats an expiry as an unsigned refusal that took longer', { timeout: 300_000 }, async ({ signal }) => {
    const { purchases, sales, budget } = JSON.parse(await run(signal, 'smart-lifetime-mechanics.ts'));
    expect(purchases.length).toBeGreaterThan(1);
    for (const p of purchases)
      expect(p).toMatchObject({ sameLaterProposals: true, sameTradesAndFees: true, failed: 0, pending: false });
    expect(sales.length).toBeGreaterThan(1);
    for (const s of sales) expect(s).toMatchObject({ neverSooner: true, sameFeesPerTrade: true });
    // 19 charges fit in 2 XOR. Five sales expire with one charge left, and the next one still settles.
    expect(budget.paidAttempts).toBe(19);
    const [lapse, refuse] = budget.runs;
    expect(lapse).toMatchObject({ waited: 5, failed: 17, trades: 2, networkXor: budget.exhaustedXor });
    expect(lapse.hoursBetween).toEqual([1, 1, 1, 1]);
    expect({ ...lapse, outcome: 'refuse' }).toEqual(refuse);
  });

  it(
    'keeps every earlier decision when a late delay, reserves or the haircut change',
    { timeout: 900_000 },
    async ({ signal }) => {
      // Keep case and window order even when the isolated child processes finish out of order.
      const cases = [38, 46];
      const commands = cases.flatMap((i) =>
        availableParallelism() >= 12 ? Object.keys(WINDOWS).map((arm) => ['--arm', arm, String(i)]) : [[String(i)]]
      );
      const results = await Promise.allSettled(
        commands.map((args) => run(signal, 'smart-lifetime-causality.ts', ...args))
      );
      const output = results
        .map((result) => {
          if (result.status === 'rejected') throw result.reason;
          return result.value;
        })
        .join('');
      const published = readFileSync('docs/reports/smart-lifetime/causality.ndjson', 'utf8')
        .trimEnd()
        .split('\n')
        .filter((line) => cases.includes(JSON.parse(line).case));
      expect(output).toBe(published.join('\n') + '\n');
      const rows: CausalityRow[] = output
        .trimEnd()
        .split('\n')
        .map((line) => JSON.parse(line));
      expect(rows.map((r) => [r.case, r.arm, r.check])).toEqual(
        [38, 46].flatMap((i) => Object.keys(WINDOWS).flatMap((arm) => CHECKS.map((c) => [i, arm, c])))
      );
      // Case 46 draws 180 to 900 s for every order. At 126 s none settles, which
      // once crashed the haircut check. It must say that it could show nothing.
      const [silent, ...others] = rows.filter((r) => r.status !== 'passed');
      expect(silent).toMatchObject({
        case: 46,
        arm: 'life126',
        check: 'haircut',
        status: 'inconclusive',
        reason: 'no order settled',
      });
      expect(others).toEqual([]);
      for (const r of rows) expect(r.compared).toBeGreaterThan(0);
    }
  );

  it(
    'gives a silent reserve check something to react to in the second round',
    { timeout: 300_000 },
    async ({ signal }) => {
      const rows = 'docs/reports/smart-lifetime/causality.ndjson';
      expect(JSON.parse(await run(signal, 'smart-lifetime-causality.ts', '--again', rows, '34'))).toEqual({
        case: 34,
        arm: 'life414',
        check: 'reserves2',
        round: 2,
        start: '2026-07-26',
        hour: 207,
        compared: 4,
        status: 'passed',
      });
    }
  );
});
