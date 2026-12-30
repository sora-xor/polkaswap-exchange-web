/**
 * Scores the frozen Smart pair rule once on the sealed period, 8 November to 16 December 2026.
 *
 * The protocol (`docs/reports/smart-pairs/protocol.md`) was written and hashed before anything here read a sealed
 * price. This script enforces it:
 *
 * 1. It refuses to run unless the protocol, the rule, the replay and this file match `protocol.lock.json`.
 * 2. `--hours` lists the last block of every sealed hour that is not read yet, found from block times alone.
 * 3. `--blocks` lists the quote and fill blocks that the sessions still need. Both write their list to a file and
 *    print only how many there are. `pairs-collect.ts --sealed` fetches them. Repeat each until the count is 0.
 * 4. `--score` prints and saves the results. It refuses while blocks or sessions are missing, and it never
 *    overwrites a result.
 *
 *     node --import tsx scripts/bots/pairs-score.ts --hours=LIST.json
 *     node --import tsx scripts/bots/pairs-score.ts --blocks=LIST.json
 *     node --import tsx scripts/bots/pairs-score.ts --score
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { PAIR_WINDOW } from '@/features/bot-trading/pair-rule';
import type { PairRow } from './pairs-collect';
import { oldSmartSessions } from './pairs-old-smart';
import {
  HOUR,
  RULE,
  SESSION_HOURS,
  buildSeries,
  loadRows,
  runSession,
  summarize,
  xor,
  type Series,
  type Session,
} from './pairs-study';

const FOLDER = 'docs/reports/smart-pairs';
export const LOCK = `${FOLDER}/protocol.lock.json`;
export const RESULT = `${FOLDER}/result.json`;
/** Every file whose change after the freeze would change the test. */
export const LOCKED = [
  `${FOLDER}/protocol.md`,
  'src/features/bot-trading/pair-rule.ts',
  'scripts/bots/pairs-study.ts',
  'scripts/bots/pairs-old-smart.ts',
  'scripts/bots/pairs-score.ts',
  'scripts/bots/pairs-collect.ts',
  // The engine of the previous rule, for the comparison.
  'src/features/bot-trading/quant-loop.ts',
  'src/features/bot-trading/quant-studio.ts',
  'src/features/bot-trading/quote-target.ts',
  // The data that existed at the freeze.
  `${FOLDER}/data/development-after.ndjson`,
  `${FOLDER}/data/validation.ndjson`,
];
/** Development rows supply the first average; the sealed files supply every scored hour. */
export const FILES = ['development-after', 'validation', 'validation-hours', 'validation-trades'];
export const PAIRS = ['XOR/DAI', 'XOR/KUSD', 'XOR/VAL', 'XOR/ETH'] as const;
export const SEALED_FROM = Date.UTC(2026, 10, 8);
/** One more day of start hours each time, as long as 14 full days fit before the cutoff. */
export const DAILY = 24;
/** What the sealed period must hold. Fewer sessions mean that data are missing, which is no result. */
export const EXPECTED = { daily: 25, separate: 2 };
/** A close may be this much older than its hour. Blocks come about every 6 to 7 seconds. */
const CLOSE_AGE = 60_000;
/** One session with a larger loss than this fails a pair. In XOR, of a 10 XOR budget. */
export const WORST_ALLOWED = -2;

export const digest = (text: string) => createHash('sha256').update(text).digest('hex');

/** The files that no longer match the lock. */
export function changedFiles(lock: Record<string, string>, read = (path: string) => readFileSync(path, 'utf8')) {
  return LOCKED.filter((path) => lock[path] !== digest(read(path)));
}

/** Sessions that start `step` hours apart, all inside the sealed period, each with a full average before it. */
export function sealedSessions(series: Series, step: number, from = SEALED_FROM): Session[] {
  const first = Math.round((from - series.start) / HOUR);
  if (first < PAIR_WINDOW - 1) throw new Error('Not enough closes before the sealed period.');
  const sessions: Session[] = [];
  for (let i = first; i + SESSION_HOURS <= series.hours.length; i += step) sessions.push(runSession(series, i));
  return sessions;
}

type BlockTime = Pick<PairRow, 'height' | 'timestamp'>;

/** The last block at or before `at`, estimated from the known blocks on both sides. */
export function heightAt(rows: readonly BlockTime[], at: number): number | undefined {
  const next = rows.findIndex(({ timestamp }) => timestamp > at);
  if (next < 1) return undefined;
  const [before, after] = [rows[next - 1], rows[next]];
  const share = (at - before.timestamp) / (after.timestamp - before.timestamp);
  return before.height + Math.floor(share * (after.height - before.height));
}

/** Blocks for the sealed hours whose last known state is too old. It looks at heights and times, never at a price. */
export function hourBlocks(rows: readonly BlockTime[], from: number, to: number): number[] {
  const known = new Set(rows.map(({ height }) => height));
  const heights = new Set<number>();
  for (let at = from; at <= to; at += HOUR) {
    const last = rows.findLast(({ timestamp }) => timestamp <= at + 15_000);
    const height = heightAt(rows, at);
    if (height !== undefined && !known.has(height) && (!last || at - last.timestamp > CLOSE_AGE)) heights.add(height);
  }
  return [...heights].sort((a, b) => a - b);
}

/** Blocks that hold closer quotes and fills: about one, two, three and four minutes after each slow hour. */
export function missingBlocks(
  rows: readonly PairRow[],
  series: Series,
  sessions: ReadonlyArray<Pick<Session, 'slow'>>
): number[] {
  const known = new Set(rows.map(({ height }) => height));
  const heights = new Set<number>();
  for (const hour of new Set(sessions.flatMap(({ slow }) => slow))) {
    const at = series.start + hour * HOUR;
    for (const minutes of [1, 2, 3, 4]) {
      // One block later than estimated, because a quote may not come before its minute.
      const height = heightAt(rows, at + minutes * 60_000);
      if (height !== undefined && !known.has(height + 1)) heights.add(height + 1);
    }
  }
  return [...heights].sort((a, b) => a - b);
}

/** Refuse a result from incomplete data. */
export function assertComplete(counts: { daily: number; separate: number }): void {
  if (counts.daily !== EXPECTED.daily || counts.separate !== EXPECTED.separate)
    throw new Error(`Found ${counts.daily} daily and ${counts.separate} separate sessions. Data are missing.`);
}

export type Verdict = 'pass' | 'fail' | 'untested';

/** The protocol's rule for one pair. Without a purchase nothing was tested, so that is never a pass. */
export function verdict({ mean, worst, buys }: { mean: number; worst: number; buys: number }): Verdict {
  if (!buys) return 'untested';
  return mean > 0 && worst >= WORST_ALLOWED ? 'pass' : 'fail';
}

/** The complete result of one pair. */
export function scorePair(rows: readonly PairRow[], pool: string) {
  const series = buildSeries(rows, pool);
  const daily = sealedSessions(series, DAILY);
  const separate = sealedSessions(series, SESSION_HOURS);
  const first = Math.round((SEALED_FROM - series.start) / HOUR);
  const trades = new Map(
    daily
      .flatMap((session) => session.trades)
      .map((trade) => [`${trade.side}-${trade.hour}-${trade.order}`, trade] as const)
  );
  const table = summarize(daily);
  return {
    pool,
    verdict: verdict(table),
    daily: table,
    separate: summarize(separate),
    results: daily.map(({ result }) => Number(xor(result).toFixed(4))),
    /** Hours with a purchase. Overlapping sessions repeat the same one. */
    purchases: new Set([...trades.values()].filter(({ side }) => side === 'buy').map(({ hour }) => hour)).size,
    trades: [...trades.values()]
      .sort((a, b) => a.at - b.at)
      .map(({ side, at, order }) => ({ side, at: new Date(at).toISOString(), xor: Number(xor(order).toFixed(4)) })),
    missingHours: series.hours.slice(first).filter((hour) => !hour).length,
    late: daily.flatMap(({ late }) => late).length + separate.flatMap(({ late }) => late).length,
    missing: missingBlocks(rows, series, [...daily, ...separate]),
  };
}

/** The Smart rule that the pair rule replaces, on XOR/DAI, for the same sessions and delays. A comparison only. */
export function scoreOldSmart(rows: readonly PairRow[]) {
  const series = buildSeries(rows, 'XOR/DAI');
  const first = Math.round((SEALED_FROM - series.start) / HOUR);
  const daily = oldSmartSessions(series, first, DAILY);
  const separate = oldSmartSessions(series, first, SESSION_HOURS);
  return {
    daily: daily.table,
    separate: separate.table,
    late: daily.late.length,
    missing: missingBlocks(rows, series, [daily, separate]),
  };
}

/** Hashes of the blocks that the test itself fetched. A file is absent when no block was needed. */
export function fetchedFiles(has = existsSync, read = (path: string) => readFileSync(path, 'utf8')) {
  const paths = ['validation-hours', 'validation-trades'].map((name) => `${FOLDER}/data/${name}.ndjson`);
  return Object.fromEntries(paths.map((path) => [path, has(path) ? digest(read(path)) : null]));
}

function main(args: string[]): void {
  const lock = JSON.parse(readFileSync(LOCK, 'utf8')) as Record<string, string>;
  const changed = changedFiles(lock);
  if (changed.length) throw new Error(`Changed after the freeze: ${changed.join(', ')}`);
  if (existsSync(RESULT)) throw new Error('The sealed period has been scored. A second run is not a test.');
  const option = (name: string) => args.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
  const rows = loadRows(FILES);
  const hours = option('hours');
  if (hours) {
    const wanted = hourBlocks(rows, SEALED_FROM, rows.at(-1)!.timestamp);
    writeFileSync(hours, JSON.stringify(wanted));
    console.log(`${wanted.length} hours without a recent block`);
    return;
  }
  const scores = PAIRS.map((pool) => scorePair(rows, pool));
  const oldSmart = scoreOldSmart(rows);
  const missing = [...new Set([oldSmart, ...scores].flatMap((score) => score.missing))].sort((a, b) => a - b);
  const list = option('blocks');
  if (list) {
    writeFileSync(list, JSON.stringify(missing));
    console.log(`${missing.length} blocks missing`);
    return;
  }
  if (!args.includes('--score')) throw new Error('Use --hours=LIST.json, --blocks=LIST.json or --score.');
  if (missing.length) throw new Error(`${missing.length} blocks missing. Fetch them first.`);
  for (const { daily, separate } of [...scores, oldSmart])
    assertComplete({ daily: daily.sessions, separate: separate.sessions });
  const report = {
    scoredAt: new Date().toISOString(),
    lock,
    fetched: fetchedFiles(),
    rule: { ...RULE, rivalBps: RULE.rivalBps.toString() },
    scores,
    oldSmart,
  };
  writeFileSync(RESULT, `${JSON.stringify(report, null, 2)}\n`, { flag: 'wx' });
  for (const { missing: _none, results: _all, ...score } of scores) console.log(JSON.stringify(score));
  console.log(JSON.stringify({ oldSmart }));
}

if (process.argv[1]?.endsWith('pairs-score.ts')) main(process.argv.slice(2));
