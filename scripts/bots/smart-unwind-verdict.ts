/** Combine the locked scorecards and the extra completed-round requirement.
 * Run after comparison and attribution with the scored development directory.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { attributeUnwind } from './smart-unwind-attribution';

const required = [
  'directFills',
  'directCash',
  'directIdle',
  'moreFills',
  'moreCash',
  'moreMarked',
  'fewerFailures',
  'feeOnly',
  'drawdown',
  'unsold',
  'fewerIdle',
  'fewerFailedFirst',
  'lowerDrawdown',
  'directFailures',
];
const sources = {
  wait: ['smart-wait', '276da2251147c15bcf10819c00c4b89db7161699be2ff62cece8890025d6f85c'],
  margin: ['smart-margin', '2662317daa9c2761ae690a2f0db64c9c6c894d575da5182b1dafee72a73fd9a3'],
  recheck: ['smart-recheck/recheck', 'afc3a2d4a48899861df3eb9400080aeb3ffcac711793b10de949ae6de57a0971'],
} as const;

/** Match the accepted positions before comparing losing exits and time in DAI after a paid sale failure. */
export function exposureChecks(reference: string, prior: string, current: string) {
  const parse = (csv: string, arm: string) => {
    const [header, ...entries] = csv.trimEnd().split('\n');
    const fields = header.split(',');
    assert.deepEqual(fields.slice(0, 4), ['startUtc', 'phase', 'scenario', 'arm']);
    const selected = new Map<string, { scenario: string; phase: string; soldAtLoss: number; exposedMs: number }>();
    for (const entry of entries) {
      const row = entry.split(',');
      const [start, phase, scenario, policy] = row;
      if (policy !== arm || !['direct', 'delay', 'delayHalf'].includes(scenario)) continue;
      const id = [start, phase, scenario].join();
      assert(!selected.has(id), 'Duplicate accepted start');
      const metric = (key: string) => {
        const n = row[fields.indexOf(key)];
        assert(/^(0|[1-9]\d*)$/.test(n) && Number.isSafeInteger(Number(n)), 'Invalid ' + key);
        return Number(n);
      };
      selected.set(id, { scenario, phase, soldAtLoss: metric('soldAtLoss'), exposedMs: metric('exposedMs') });
    }
    return selected;
  };
  const baseline = parse(prior, reference),
    candidate = parse(current, 'unwind');
  assert.deepEqual([...baseline.keys()].sort(), [...candidate.keys()].sort(), 'Unpaired inventory');
  return ['direct', 'delay', 'delayHalf'].flatMap((scenario) =>
    [false, true].map((daily) => {
      const sum = (source: typeof candidate) => {
        const selected = [...source.values()].filter((r) => r.scenario === scenario && (daily || r.phase === '0'));
        assert.equal(selected.length, daily ? 117 : 10);
        const total = (key: 'soldAtLoss' | 'exposedMs') => selected.reduce((s, r) => s + r[key], 0);
        return { soldAtLoss: total('soldAtLoss'), exposedMs: total('exposedMs') };
      };
      const a = sum(baseline),
        b = sum(candidate);
      return {
        reference,
        scenario,
        daily,
        baseline: a,
        candidate: b,
        passed: b.soldAtLoss <= a.soldAtLoss && b.exposedMs <= a.exposedMs,
      };
    })
  );
}

type Score = { passed: boolean; criteria: Record<string, boolean> };
type Outcome = { scenario: string; daily: boolean; recheck: number; unwind: number };

/** More sale legs cannot count as more closed positions. Require every calendar
 * and both sale depths under delay.
 */
export function unwindVerdict(scores: Record<string, Score>, rows: Outcome[]) {
  assert.deepEqual(Object.keys(scores).sort(), ['margin', 'recheck', 'wait']);
  const benchmarks = Object.fromEntries(
    Object.entries(scores).map(([name, score]) => {
      const keys = Object.keys(score.criteria);
      assert.deepEqual([...keys].sort(), [...required].sort(), 'Incomplete scorecard');
      assert(keys.every((k) => typeof score.criteria[k] === 'boolean'));
      const failed = keys.filter((k) => !score.criteria[k]);
      assert.equal(score.passed, failed.length === 0);
      return [name, failed];
    })
  );
  assert.equal(rows.length, 4);
  const rounds = ['delay', 'delayHalf'].flatMap((scenario) =>
    [false, true].map((daily) => {
      const matches = rows.filter((r) => r.scenario === scenario && r.daily === daily);
      assert.equal(matches.length, 1);
      const [r] = matches;
      assert([r.recheck, r.unwind].every((n) => Number.isSafeInteger(n) && n >= 0));
      return { ...r, passed: r.unwind > r.recheck };
    })
  );
  return {
    benchmarks,
    rounds,
    passed: Object.values(benchmarks).every((f) => !f.length) && rounds.every((r) => r.passed),
  };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2]);
  const read = (file: string) => JSON.parse(readFileSync(join(process.argv[2], file), 'utf8'));
  const results: ReturnType<typeof attributeUnwind> = read('attribution.json');
  const rounds = results
    .filter((r) => r.scenario !== 'direct')
    .map(({ scenario, daily, summary }) => ({
      scenario,
      daily,
      recheck: summary.recheck.completedCycles,
      unwind: summary.unwind.completedCycles,
    }));
  const scores = read('unwind/scorecard.json');
  const result = unwindVerdict(scores, rounds);
  const current = readFileSync(join(process.argv[2], 'unwind/inventory.csv'), 'utf8');
  const risk = Object.entries(sources).flatMap(([arm, [folder, digest]]) => {
    const prior = readFileSync(join('docs/reports', folder, 'inventory.csv'), 'utf8');
    assert.equal(createHash('sha256').update(prior).digest('hex'), digest, 'Changed inventory ' + arm);
    return exposureChecks(arm, prior, current);
  });
  process.stdout.write(
    JSON.stringify({ ...result, risk, passed: result.passed && risk.every((row) => row.passed) }, null, 2) + '\n'
  );
}
