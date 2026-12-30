/** Post-score concentration diagnostic. Group paired forks by their common initial quote hour.
 * Run with node --import tsx scripts/bots/smart-recheck-hours.ts STUDY_DIRECTORY.
 */
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { recheckForks } from './smart-recheck-forks';
import { HOUR, units, xor } from './smart-validation-replay';

type Study = ReturnType<typeof recheckForks>;
type Pair = Study['trials'][number];
type Observation = { at: number; now: string; hour: string };

/** Give each distinct initial hour equal weight. Delete entire groups even when
 * smaller accounts or different expiry dates produce opposite outcomes within a group.
 */
export function quoteEffect(pairs: readonly Observation[]) {
  const hours = new Map<number, { count: number; delta: bigint }>();
  let both = 0,
    onlyNow = 0,
    onlyHour = 0,
    total = 0n;
  for (const { at, now, hour } of pairs) {
    assert(Number.isSafeInteger(at) && at > 0 && at % HOUR === 0);
    const a = units(now),
      b = units(hour);
    if (a > 0n && b > 0n) both++;
    else if (a > 0n) onlyNow++;
    else if (b > 0n) onlyHour++;
    const bucket = hours.get(at) ?? { count: 0, delta: 0n };
    bucket.count++;
    bucket.delta += b - a;
    hours.set(at, bucket);
    total += b - a;
  }
  // Retain exact fractions for unequal cohort sizes until final signed division.
  let numerator = 0n,
    denominator = 1n;
  const groups = [...hours.values()];
  for (const { count, delta } of groups) {
    numerator = numerator * BigInt(count) + denominator * delta;
    denominator *= BigInt(count);
  }
  const deltas = groups.map((g) => g.delta);
  const ordered = deltas.toSorted((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return {
    pairs: pairs.length,
    bothPositive: both,
    onlyNowPositive: onlyNow,
    onlyHourPositive: onlyHour,
    neitherPositive: pairs.length - both - onlyNow - onlyHour,
    hours: hours.size,
    nowBetterHours: deltas.filter((x) => x < 0n).length,
    hourBetterHours: deltas.filter((x) => x > 0n).length,
    sumDeltaXor: xor(total),
    equalHourMeanDeltaXor: hours.size ? xor(numerator / (denominator * BigInt(hours.size))) : null,
    omitOneHourRangeXor: hours.size > 1 ? [xor(total - ordered.at(-1)!), xor(total - ordered[0])] : null,
  };
}

/** Keep approval and first opportunity fixed. A later submission is not a confirmation
 * of the first price. These outcome groups are explanatory and cannot select entries.
 */
export function timingEffects({ summary, trials }: Study) {
  return summary.map(({ scenario, daily, eligible }) => {
    const rows = trials.filter((r) => r.timing && r.scenario === scenario && (daily || r.phase === 0));
    assert(new Set(rows.map((r) => r.startMs)).size === rows.length && rows.length === eligible.accounts);
    const effect = (group: Pair[]) =>
      quoteEffect(group.map((r) => ({ at: r.timing!.at, now: r.now.cashXor, hour: r.hour.cashXor })));
    const all = effect(rows);
    assert.equal(all.hours, eligible.decisionHours);
    assert.equal(all.sumDeltaXor, eligible.cashDeltaXor);
    const byState = Object.fromEntries(
      [...new Set(rows.map((r) => r.timing!.state))]
        .sort()
        .map((state) => [state, effect(rows.filter((r) => r.timing!.state === state))])
    );
    const confirmed = effect(rows.filter((r) => r.hour.firstAt === r.timing!.at + HOUR));
    const later = effect(rows.filter((r) => r.hour.firstAt !== null && r.hour.firstAt > r.timing!.at + HOUR));
    const abandoned = effect(rows.filter((r) => r.hour.firstAt === null));
    assert.equal(confirmed.pairs + later.pairs + abandoned.pairs, all.pairs);
    return { scenario, daily, all, byState, confirmed, later, abandoned };
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2]);
  const root = process.argv[2];
  const results = timingEffects(JSON.parse(readFileSync(join(root, 'forks.json'), 'utf8')));
  writeFileSync(join(root, 'hours.json'), JSON.stringify(results, null, 2) + '\n', { flag: 'wx' });
}
