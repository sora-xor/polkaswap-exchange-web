/** Prequential first-proposal calibration for development replays only. The two
 * delayed depths are separate outcomes of the same decision, never two votes.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { toCodec } from '@/features/bot-trading/amounts';
import type { splitAudit } from './smart-split-forecast';
import type { splitForecast } from './smart-split-model';
import { HOUR } from './smart-window-model';

type Source = ReturnType<typeof splitAudit>['rows'][number];
export type Example = Pick<Source, 'start' | 'at' | 'kind' | 'scenario' | 'split' | 'now' | 'later'>;
type Raw = ReturnType<typeof splitForecast>;
const GRANT = 336 * HOUR;
const BPS = 10000n;
const clock = BigInt(HOUR);
let archive: Example[] | undefined;

/** Only the fixed delayed Screen forks are observation candidates. The time
 * gate in trainingBlocks runs before examining decision state or outcomes.
 */
export function screenExamples(): readonly Example[] {
  if (!archive) {
    const bytes = readFileSync('docs/reports/smart-split/forecast.json');
    assert.equal(
      createHash('sha256').update(bytes).digest('hex'),
      '0f546c96944fd72ad4d85deab6655e0ddc5875d8eaba02e41620695fc0cbed58'
    );
    const saved: ReturnType<typeof splitAudit> = JSON.parse(bytes.toString());
    const starts = Map.groupBy(saved.rows, (r) => [r.start, r.scenario].join());
    assert.equal(starts.size, 232);
    archive = Array.from(starts.values(), (rows) => rows.reduce((a, b) => (a.at < b.at ? a : b)));
  }
  return archive;
}

/** Match the admission decision and which side of even odds the uncalibrated
 * replacement sits on. Average duplicate hours inside fixed grant-length blocks.
 * No training outcome overlaps the 502-hour lookback or the additional embargo.
 */
export function trainingBlocks(
  rows: readonly Example[],
  start: number,
  admitted: boolean,
  likely: boolean,
  depth: Example['scenario']
) {
  assert(Number.isSafeInteger(start) && start > 0);
  const cutoff = start - (502 + 24) * HOUR;
  const eligible = rows.filter(
    (r) =>
      r.start + GRANT <= cutoff &&
      r.scenario === depth &&
      (r.kind === 'signed') === admitted &&
      r.split.fillBps >= 5000 === likely
  );
  for (const r of eligible) assert(r.at >= r.start && r.at < r.start + GRANT);
  const blocks = Map.groupBy(eligible, (r) => Math.floor((cutoff - r.at) / GRANT));
  return {
    cutoff,
    through: eligible.length ? Math.max(...eligible.map((r) => r.start + GRANT)) : null,
    blocks: Array.from(blocks.values(), (group) => Array.from(Map.groupBy(group, (r) => r.at).values())),
  };
}

/** Combine one vote for the current estimate with one per earlier time block.
 * Scale historical votes by the delayed share of the current inclusion forecast.
 * Cap historical positive cash contributions at a sale fee, retaining full losses.
 */
export function calibratedDepth(
  raw: Raw,
  depth: 'full' | 'half',
  history: ReturnType<typeof trainingBlocks>,
  lagMs: number,
  fee: bigint
) {
  assert(Number.isSafeInteger(lagMs) && lagMs > 0 && lagMs <= HOUR && fee > 0n);
  const { blocks, cutoff, through } = history;
  assert(through === null || through <= cutoff);
  const c = raw[depth],
    lag = BigInt(lagMs);
  const mass = clock + lag * BigInt(blocks.length);
  const mean = (initial: bigint, field: (r: Example) => bigint) => {
    const votes = blocks.map(
      (group) =>
        group.reduce((s, hour) => s + hour.reduce((n, r) => n + field(r), 0n) / BigInt(hour.length), 0n) /
        BigInt(group.length)
    );
    const total = initial * clock + votes.reduce((sum, v) => sum + lag * v, 0n);
    const best = votes.reduce((a, b) => (a > b ? a : b), 0n);
    return { estimate: total / mass, trimmed: (total - lag * best) / mass };
  };
  const probability = (initial: number, test: (r: Example) => boolean) =>
    Number(mean(BigInt(initial), (r) => (test(r) ? BPS : 0n)).estimate);
  const fill = (field: 'now' | 'later', p: number) =>
    probability(p, (r) => !['idle', 'stale'].includes(r[field].outcome));
  const win = (field: 'now' | 'later', p: number) => probability(p, (r) => r[field].outcome === 'won');
  const cash = (s: string) => (s.startsWith('-') ? -BigInt(toCodec(s.slice(1), 18)) : BigInt(toCodec(s, 18)));
  const capped = (n: bigint) => (n > fee ? fee : n);
  const net = (r: Example) => cash(r.now.actualXor);
  const edge = (r: Example) => net(r) - cash(r.later.actualXor);
  const now = mean(BigInt(c.now.cash), (r) => capped(net(r)));
  const delta = mean(BigInt(c.delta), (r) => capped(edge(r)));
  const robustNow = mean(BigInt(c.now.trimmed), (r) => capped(net(r))).trimmed;
  const robustDelta = mean(BigInt(c.robustNow), (r) => capped(edge(r))).trimmed;
  const nowFill = fill('now', raw.now.fillBps),
    laterFill = fill('later', raw.later.fillBps);
  const nowWin = win('now', c.now.winBps),
    laterWin = win('later', c.later.winBps);
  const sign = probability(10000 - raw.later.unsignedBps, (r) => r.later.outcome !== 'idle');
  const safe = BigInt(c.risk) <= fee && BigInt(c.pairedRisk) <= fee;
  return {
    cutoff,
    through,
    blocks: blocks.length,
    hours: blocks.reduce((n, b) => n + b.length, 0),
    sign,
    nowFill,
    laterFill,
    nowWin,
    laterWin,
    cash: String(now.estimate),
    delta: String(delta.estimate),
    robustNow: String(robustNow),
    robustDelta: String(robustDelta),
    enter:
      safe &&
      nowFill > 5000 &&
      nowWin > 5000 &&
      nowWin >= laterWin &&
      nowFill > laterFill &&
      robustNow > 0n &&
      robustDelta > 0n &&
      BigInt(c.pairedDelta) > 0n,
    wait: c.wait && laterFill > 5000 && laterFill >= nowFill && laterWin >= nowWin && delta.estimate < 0n,
  };
}
