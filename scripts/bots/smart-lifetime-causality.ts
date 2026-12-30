/** Show that no decision can see a late order's fate.
 *
 * Inside a private calibration snapshot, with the guard preloaded:
 *   smart-lifetime-causality.ts [--out DIR] CASE...
 * prints one line per perturbed replay. With --out, each finished case is also
 * saved as DIR/CASE.ndjson and skipped next time, so the same command resumes.
 * --arm life414|life126 CASE runs one first-round window on stdout only. A
 * partial case must never be stored as a completed case in an output folder.
 * smart-lifetime-causality.ts --again FILE [--out DIR] [CASE...] repeats the
 * reserve checks that had no effect in FILE, with a cut that leaves an order to
 * react (`reserves2`, round 2).
 * smart-lifetime-causality.ts --table FILE turns saved lines into a table.
 *
 *   redraw    every delay beyond the window becomes another delay beyond it.
 *             Nothing may change except the recorded delay.
 *   reserves  hourly reserves after a cutoff are changed for one start.
 *   delays    from the cutoff hour onward, settling orders expire and late ones settle.
 *   haircut   the other execution haircut is used. It first matters at a receipt.
 *             The last three may not change anything decided before the cutoff.
 *
 * A check passes only if earlier decisions were compared, all are equal and the
 * change altered the same start afterwards. Without such an effect, or without
 * anything to compare, it is inconclusive: a leak could not have been seen. */
import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { gunzipSync } from 'node:zlib';
import { cohortPanels } from './smart-cohort-panels';
import { separate, WINDOWS, withLifetime, type LifeArm, type LifeTrial } from './smart-lifetime-study';
import { entryCases, entryReferences } from './smart-second-entry-study';
import { HOUR, PRIOR } from './smart-validation-replay';

type Decision = { at: number; text: string };
export const CHECKS = ['redraw', 'reserves', 'delays', 'haircut'] as const;
type Verdict = { status: 'passed' | 'inconclusive' | 'failed'; reason?: string };
/** `compared` counts expired orders for `redraw` and earlier decisions otherwise.
 * Second-round rows also name the start and the first changed hour in it. */
export type CausalityRow = {
  case: number;
  arm: LifeArm;
  check: (typeof CHECKS)[number] | 'reserves2';
  compared: number;
  round?: 2;
  start?: string;
  hour?: number;
} & Verdict;

const asked = ({ trial }: LifeTrial, startMs: number) =>
  ([trial.denials, trial.checks] as { startMs: number; at: number }[][]).map((rows) =>
    rows.filter((r) => r.startMs === startMs)
  );

/** Everything the wallets of one start decided, in time order. Expired and
 * settled signatures look alike here because only signed terms are listed. */
export function decisions(run: LifeTrial, startMs: number): Decision[] {
  const signed = orders(run, startMs).map((o) => ({
    at: o.quotedAt,
    text: JSON.stringify(['signed', o.wallet, o.side, o.input, o.minimum, o.fee, o.sold, o.quoteX, o.quoteT]),
  }));
  const refused = asked(run, startMs).flatMap((rows) => rows.map((r) => ({ at: r.at, text: JSON.stringify(r) })));
  return [...signed, ...refused].sort((a, b) => a.at - b.at || (a.text < b.text ? -1 : 1));
}

/** Every signed order of one start, whatever became of it. */
function orders({ trial, expired }: LifeTrial, startMs: number) {
  const g = trial.replay.outcomes.find((o) => o.startMs === startMs);
  assert(g, 'Unknown start');
  return [...g.traces, ...expired.filter((e) => e.startMs === startMs)];
}

/** Compare all decisions made before a cutoff. */
export function samePast(a: LifeTrial, b: LifeTrial, startMs: number, cutoff: number) {
  const past = (t: LifeTrial) => decisions(t, startMs).filter((d) => d.at < cutoff);
  const before = past(a);
  return { compared: before.length, same: isDeepStrictEqual(past(b), before) };
}

/** Did the change alter anything the wallets of this start did or received?
 * Schedules, end-of-run marks and recorded delays are inputs, not effects. */
export function changed(a: LifeTrial, b: LifeTrial, startMs: number) {
  const record = (t: LifeTrial) =>
    JSON.stringify([orders(t, startMs).map((o) => ({ ...o, delayMs: undefined })), asked(t, startMs)]);
  return record(a) !== record(b);
}

/** Judge one change. `none` says why it could not act at all. A changed earlier
 * decision always fails, also when there was nothing for the change to act on. */
export function judge(
  base: LifeTrial,
  other: LifeTrial,
  startMs: number,
  cutoff: number,
  none?: string
): Verdict & { compared: number } {
  const { compared, same } = samePast(base, other, startMs, cutoff);
  if (!same) return { compared, status: 'failed', reason: 'an earlier decision changed' };
  const reason =
    none ??
    (compared ? (changed(base, other, startMs) ? undefined : 'no effect on this start') : 'no earlier decision');
  return reason ? { compared, status: 'inconclusive', reason } : { compared, status: 'passed' };
}

/** Another late delay may alter nothing at all except the recorded delay. */
export function judgeRedraw(base: LifeTrial, other: LifeTrial): Verdict & { compared: number } {
  const plain = (t: LifeTrial) => JSON.stringify({ ...t, expired: t.expired.map((e) => ({ ...e, delayMs: 0 })) });
  const compared = base.expired.length;
  if (plain(base) !== plain(other)) return { compared, status: 'failed', reason: 'a late delay changed the replay' };
  if (!compared) return { compared, status: 'inconclusive', reason: 'nothing expired' };
  // Every late delay maps to a different one, so an equal one was never redrawn.
  const redrew = other.expired.every((e, n) => e.delayMs !== base.expired[n].delayMs);
  return redrew
    ? { compared, status: 'passed' }
    : { compared, status: 'failed', reason: 'a late delay was not redrawn' };
}

type Delay = (delayMs: number, close: number) => number;
const DELAY = 'smart-lifetime-delay';
const drawn: Delay = (delayMs) => delayMs;

/** Clock whose delay passes through a function set by this script. One load of
 * the patched engine then serves every check. All other draws are the original's. */
const clockSource =
  () => `import { cohortTime as original } from ${JSON.stringify(resolve('scripts/bots/smart-cohort-clock.ts'))};
export * from ${JSON.stringify(resolve('scripts/bots/smart-cohort-clock.ts'))};
export function cohortTime(...args) {
  const time = original(...args);
  return { ...time, delayMs: globalThis[Symbol.for('${DELAY}')](time.delayMs, args[4]) };
}
`;

/** Published result of one window for every case. */
function published() {
  const bytes = readFileSync('docs/reports/smart-lifetime/replay.ndjson.gz');
  const lines = gunzipSync(bytes, { maxOutputLength: 512 * 1024 * 1024 })
    .toString()
    .trimEnd()
    .split('\n');
  assert.equal(lines.length, 64);
  return (i: number, arm: LifeArm) => JSON.stringify(JSON.parse(lines[i])[arm]);
}

/** Every delay beyond the window, mapped to a different one beyond it. */
export function redrawn(lifeMs: number) {
  const late = [180, 300, 600, 900, 1800, 2700, 3600].map((s) => s * 1000).filter((d) => d > lifeMs);
  return Object.fromEntries(late.map((d, i) => [d, late[(i + 1) % late.length]]));
}

/** Five percent more XOR in the pool of one start from the cutoff onward. */
function repriced(data: Market, startMs: number, cutoff: number): Market {
  const grants = data.grants.map((g) => {
    if (g.startMs !== startMs) return g;
    const from = PRIOR + (cutoff - startMs) / HOUR;
    const xorReserves = g.market.xorReserves.map((v, n) => (n >= from ? (v * 21n) / 20n : v));
    const closeUnits = xorReserves.map((x, n) => (x * 10n ** 36n) / g.market.tokenReserves[n]);
    assert.deepEqual(closeUnits.slice(0, from), g.market.closeUnits.slice(0, from), 'Changed the past');
    const closes = Float64Array.from(closeUnits, (v, n) => (n < from ? g.market.closes[n] : Number(v) / 1e36));
    return { ...g, market: { ...g.market, xorReserves, closeUnits, closes } };
  });
  return { ...data, grants } as Market;
}

/** Cut in the middle of an expired order's life, so its own fate is part of the
 * future. Where nothing expires, any signed order serves. */
function middleOrder(base: LifeTrial) {
  const signed = base.trial.replay.outcomes.flatMap((g) => g.traces.map((t) => ({ ...t, startMs: g.startMs })));
  const pool = base.expired.length ? base.expired : signed;
  return pool.at(Math.floor(pool.length / 2));
}

const hourOf = (at: number) => Math.floor(at / HOUR) * HOUR;

/** Second round: change reserves from the hour of a start's last signed order,
 * so that at least this order can react. Take the start of the first cut, or the
 * next one in time in which anything was decided before that hour. The choice
 * sees only the unperturbed replay. */
export function laterCut(base: LifeTrial, firstStart: number) {
  const starts = base.trial.replay.outcomes.map((g) => g.startMs).sort((a, b) => a - b);
  for (const startMs of [...starts.filter((s) => s >= firstStart), ...starts.filter((s) => s < firstStart)]) {
    const cutoff = hourOf(Math.max(...orders(base, startMs).map((o) => o.quotedAt)));
    if (decisions(base, startMs).some((d) => d.at < cutoff)) return { startMs, cutoff };
  }
  return undefined;
}

type Replay = (options?: { delay?: Delay; market?: Market; haircut?: 25 | 50 }) => LifeTrial;
type Market = ReturnType<typeof cohortPanels>;

/** Four perturbed replays of one case and window against the unperturbed one. */
function causality(i: number, arm: LifeArm, run: Replay, base: LifeTrial, data: Market, haircut: number) {
  const rows: CausalityRow[] = [];
  const add = (check: CausalityRow['check'], verdict: Verdict & { compared: number }) =>
    rows.push({ case: i, arm, check, ...verdict });
  const late = redrawn(WINDOWS[arm] * 1000);
  add('redraw', judgeRedraw(base, run({ delay: (ms) => late[ms] ?? ms })));

  const cut = middleOrder(base);
  if (!cut) {
    for (const check of CHECKS.slice(1))
      add(check, { compared: 0, status: 'inconclusive', reason: 'no order was signed' });
    return rows;
  }
  const { startMs, quotedAt } = cut,
    close = hourOf(quotedAt),
    cutoff = close + HOUR;
  add('reserves', judge(base, run({ market: repriced(data, startMs, cutoff) }), startMs, cutoff));

  // Up to and including the first signature whose delay was changed.
  const first = Math.min(
    ...orders(base, startMs)
      .map((o) => o.quotedAt)
      .filter((at) => at >= close && at <= quotedAt)
  );
  // From there on, every order that would settle expires and the reverse.
  const delay: Delay = (ms, at) => (at < close ? ms : ms > WINDOWS[arm] * 1000 ? 12_000 : HOUR);
  add('delays', judge(base, run({ delay }), startMs, first + 1));

  const swapped = run({ haircut: haircut === 50 ? 25 : 50 });
  const settled = base.trial.replay.outcomes.find((g) => g.traces.length);
  add(
    'haircut',
    settled
      ? judge(base, swapped, settled.startMs, Math.min(...settled.traces.map((t) => t.due)))
      : // Without a receipt the haircut may not matter to anyone, ever.
        judge(base, swapped, startMs, Infinity, 'no order settled')
  );
  return rows;
}

/** The reserve check once more, at a cut after which the start's last order can react. */
function secondReserves(i: number, arm: LifeArm, run: Replay, base: LifeTrial, data: Market): CausalityRow[] {
  const cut = laterCut(base, middleOrder(base)!.startMs);
  assert(cut, 'No start has a decision before its last order');
  const { startMs, cutoff } = cut;
  const verdict = judge(base, run({ market: repriced(data, startMs, cutoff) }), startMs, cutoff);
  const start = new Date(startMs).toISOString().slice(0, 10);
  return [{ case: i, arm, check: 'reserves2', round: 2, start, hour: (cutoff - startMs) / HOUR, ...verdict }];
}

/** First-round reserve checks that could not show anything. */
export const silentReserves = (rows: readonly CausalityRow[]) =>
  rows.filter((r) => r.check === 'reserves' && r.status === 'inconclusive').map((r) => ({ i: r.case, arm: r.arm }));

/** Replay the selected cases in protocol order. A first-round worker can own a single window. */
export function lifetimeCausality(
  indices: readonly number[],
  done: (rows: CausalityRow[], i: number) => void,
  again?: ReturnType<typeof silentReserves>,
  selectedArm?: LifeArm
) {
  if (selectedArm !== undefined) {
    assert(Object.hasOwn(WINDOWS, selectedArm), 'Unknown lifetime window');
    assert(!again && indices.length === 1, 'Expected one first-round case');
  }
  const cases = entryCases(),
    references = entryReferences(),
    data = cohortPanels(),
    expected = published(),
    dir = realpathSync(mkdtempSync(join(tmpdir(), 'smart-lifetime-clock-'))),
    slot = globalThis as Record<symbol, Delay | undefined>;
  try {
    const clock = join(dir, 'clock.ts');
    writeFileSync(clock, clockSource(), { flag: 'wx' });
    slot[Symbol.for(DELAY)] = drawn;
    withLifetime(
      (simulate) => {
        for (const i of indices) {
          const item = cases[i],
            { schedule } = item.design;
          const arms = selectedArm
            ? [selectedArm]
            : (Object.keys(WINDOWS) as LifeArm[]).filter(
                (arm) => !again || again.some((r) => r.i === i && r.arm === arm)
              );
          const rows = arms.flatMap((arm) => {
            const run: Replay = ({ delay = drawn, market = data, haircut = schedule.haircut } = {}) => {
              slot[Symbol.for(DELAY)] = delay;
              const design = { ...item.design, schedule: { ...schedule, haircut } };
              return separate(simulate({ ...item, design }, market, references[item.base].labels, WINDOWS[arm] * 1000));
            };
            const base = run();
            assert(JSON.stringify(base) === expected(i, arm), 'The unperturbed replay is not the published one');
            return again
              ? secondReserves(i, arm, run, base, data)
              : causality(i, arm, run, base, data, schedule.haircut);
          });
          done(rows, i);
        }
      },
      { clock }
    );
  } finally {
    delete slot[Symbol.for(DELAY)];
    rmSync(dir, { recursive: true, force: true });
  }
}

/** One Markdown row per case, then totals. Refuses missing or repeated checks. */
export function causalityTable(rows: readonly CausalityRow[]) {
  const arms = Object.keys(WINDOWS) as LifeArm[],
    short = { passed: 'pass', inconclusive: 'inc', failed: 'FAIL' } as const;
  const cell = (i: number, arm: LifeArm, check: string) => {
    const found = rows.filter((r) => r.case === i && r.arm === arm && r.check === check);
    assert.equal(found.length, 1, `Expected one ${check} check for case ${i}, ${arm}`);
    return `${short[found[0].status]} ${found[0].compared}`;
  };
  const cases = entryCases();
  const line = (cells: (string | number)[]) => '| ' + cells.join(' | ') + ' |\n';
  const indices = [...new Set(rows.map((r) => r.case))].sort((a, b) => a - b);
  const head = ['Case', 'Kind', 'Book', 'Wallets', ...arms.flatMap((a) => CHECKS.map((c) => `${WINDOWS[a]} ${c}`))];
  const count = (status: Verdict['status'], arm: LifeArm, check: string) =>
    rows.filter((r) => r.status === status && r.arm === arm && r.check === check).length;
  return (
    line(head) +
    line(head.map(() => '---')) +
    indices
      .map((i) => {
        const { kind, design } = cases[i];
        const name = [i, kind, design.carry ? 'persistent' : 'hourly', design.schedule.users];
        return line([...name, ...arms.flatMap((a) => CHECKS.map((c) => cell(i, a, c)))]);
      })
      .join('') +
    (Object.keys(short) as Verdict['status'][])
      .map((s) => line([`**${s}**`, '', '', '', ...arms.flatMap((a) => CHECKS.map((c) => count(s, a, c)))]))
      .join('')
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const rowsOf = (file: string): CausalityRow[] =>
    readFileSync(file, 'utf8')
      .trimEnd()
      .split('\n')
      .map((line) => JSON.parse(line));
  if (args[0] === '--table') {
    assert.equal(args.length, 2, 'Expected --table FILE');
    process.stdout.write(causalityTable(rowsOf(args[1])));
  } else {
    let selectedArm: LifeArm | undefined;
    if (args[0] === '--arm') {
      assert(args.length === 3 && /^\d+$/.test(args[2]), 'Expected --arm WINDOW CASE');
      const name = args[1];
      assert(name === 'life414' || name === 'life126', 'Unknown lifetime window');
      selectedArm = name;
      args.splice(0, 2);
    }
    const again = args[0] === '--again' ? silentReserves(rowsOf(args.splice(0, 2)[1])) : undefined;
    const out = args[0] === '--out' ? args.splice(0, 2)[1] : undefined;
    const indices = again && !args.length ? [...new Set(again.map((r) => r.i))] : args.map(Number);
    assert(indices.length && indices.every((i) => Number.isInteger(i) && i >= 0 && i < 64), 'Expected CASE...');
    const file = (i: number) => join(out!, i + '.ndjson');
    if (out) mkdirSync(out, { recursive: true });
    let began = performance.now();
    lifetimeCausality(
      indices.filter((i) => !out || !existsSync(file(i))),
      (rows, i) => {
        const text = rows.map((r) => JSON.stringify(r) + '\n').join('');
        if (out) {
          writeFileSync(file(i) + '.part', text);
          renameSync(file(i) + '.part', file(i));
        }
        process.stdout.write(text);
        console.error(`timing\t${i}\t${((performance.now() - began) / 1000).toFixed(0)}`);
        began = performance.now();
        if (rows.some((r) => r.status === 'failed')) process.exitCode = 1;
      },
      again,
      selectedArm
    );
  }
}
