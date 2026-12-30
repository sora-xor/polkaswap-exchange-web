/** Post-score only. Count shared profitable receipt hours across the two execution depths.
 * Run smart-joint-concentration.ts STUDY > STUDY/concentration.json after the single-bid forks.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { jointForks } from './smart-joint-forks';
type Fork = ReturnType<typeof jointForks>['rows'][number];
type Item = Pick<
  Fork,
  | 'scenario'
  | 'start'
  | 'phase'
  | 'panel'
  | 'at'
  | 'input'
  | 'minimum'
  | 'fee'
  | 'signal'
  | 'barrier'
  | 'outcome'
  | 'closeAt'
>;

/** A different start or quote can still be relying on the same exit. Do not aggregate
 * the cash across mutually exclusive openings. Join only identical proposal terms.
 */
export function jointConcentration(rows: readonly Item[]) {
  const key = (r: Item) => [r.panel, r.start, r.at].join();
  const half = new Map(rows.filter((r) => r.scenario === 'delayHalf').map((r) => [key(r), r]));
  assert.equal(half.size * 2, rows.length, 'Missing or duplicate fork');
  const pairs = rows
    .filter((r) => r.scenario === 'delay')
    .map((full) => {
      const thin = half.get(key(full));
      assert(thin && half.delete(key(full)), 'Unpaired bid');
      for (const k of ['input', 'minimum', 'fee', 'phase', 'signal', 'barrier'] as const)
        assert.equal(full[k], thin[k], 'Changed ' + k);
      return { full, thin };
    });
  assert(!half.size);
  const group = (sample: typeof pairs) => {
    const wins = sample.filter((r) => r.full.outcome === 'won' && r.thin.outcome === 'won');
    const receipts = (depth: 'full' | 'thin') => {
      const buckets = Map.groupBy(wins, (r) => {
        const close = r[depth].closeAt;
        assert(close !== null && close > r.full.at);
        return close;
      });
      return [...buckets]
        .sort(([a], [b]) => a - b)
        .map(([at, v]) => ({
          hourUtc: new Date(at).toISOString(),
          wins: v.length,
          starts: new Set(v.map((r) => r.full.start)).size,
          bidHours: new Set(v.map((r) => r.full.at)).size,
          remainingWins: wins.length - v.length,
        }));
    };
    return {
      quotes: sample.length,
      starts: new Set(sample.map((r) => r.full.start)).size,
      fullWins: sample.filter((r) => r.full.outcome === 'won').length,
      halfWins: sample.filter((r) => r.thin.outcome === 'won').length,
      both: wins.length,
      wonStarts: new Set(wins.map((r) => r.full.start)).size,
      wonBidHours: new Set(wins.map((r) => r.full.at)).size,
      fullReceipts: receipts('full'),
      halfReceipts: receipts('thin'),
    };
  };
  return [false, true].map((daily) => {
    const selected = pairs.filter((r) => daily || !r.full.phase);
    return {
      daily,
      all: group(selected),
      byBarrier: Object.fromEntries([...Map.groupBy(selected, (r) => r.full.barrier)].map(([k, v]) => [k, group(v)])),
    };
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2]);
  const evidence: ReturnType<typeof jointForks> = JSON.parse(readFileSync(join(process.argv[2], 'forks.json'), 'utf8'));
  process.stdout.write(JSON.stringify(jointConcentration(evidence.rows), null, 2) + '\n');
}
