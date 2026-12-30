/**
 * Additional descriptive comparison with the immediate predecessor, using only completed development ledgers.
 * Run node --import tsx scripts/bots/smart-anchor-contrast.ts NEW_GRANTS_CSV > NEW_JSON.
 * The frozen selection analysis and acceptance tests never see this output.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { executionMetrics, executionBootstrap, type ExecutionRow } from './smart-execution-metrics';
import { units, type Result } from './smart-validation-replay';

/** Parse the approved CSV format exactly, preserving signs and sub-XOR fee units. */
function outcome(r: string[]): Result {
  assert(r.length === 15);
  for (const i of [9, 10, 11, 13]) assert(/^\d+$/.test(r[i]) && Number.isSafeInteger(Number(r[i])));
  for (const i of [12, 14]) assert(['true', 'false'].includes(r[i]));
  return {
    cash: units(r[6]),
    marked: units(r[7]),
    fees: units(r[8]),
    drawdown: BigInt(r[9]),
    fills: Number(r[10]),
    losses: Number(r[11]),
    unsold: r[12] === 'true',
    failures: Number(r[13]),
    pending: r[14] === 'true',
  };
}

/**
 * Reuse the same panel-preserving draws for cash and marks. Only the disjoint primary
 * calendar enters the bootstrap. Alternative phases are correlated sensitivity checks.
 */
export function anchorContrast(current: string, prior: string) {
  const [header, ...a] = current.trimEnd().split('\n'),
    [before, ...b] = prior.trimEnd().split('\n');
  assert.equal(header, before);
  assert.equal(
    header,
    'startUtc,panel,phase,scenario,arm,review,cashXor,markedXor,feesXor,drawdownBps,fills,losingTrips,unsold,failures,pending'
  );
  assert(a.length === b.length && a.length % 2 === 0);
  const groups = new Map<string, ExecutionRow[]>();
  for (let i = 0; i < a.length; i += 2) {
    assert.equal(a[i], b[i], 'Different control');
    const key = a[i].split(',').slice(0, 6);
    const [utc, panel, phase, name, arm, review] = key;
    assert.equal(arm, 'control');
    const now = a[i + 1].split(','),
      old = b[i + 1].split(',');
    key[4] = 'anchor';
    assert.deepEqual(now.slice(0, 6), key);
    key[4] = 'recovery';
    assert.deepEqual(old.slice(0, 6), key);
    if (name.startsWith('quote') || name.startsWith('depth')) continue;
    const rows = groups.get(name) ?? [];
    rows.push({
      panel,
      phase: Number(phase),
      startMs: Date.parse(utc),
      review,
      baseline: outcome(old),
      candidate: outcome(now),
    });
    groups.set(name, rows);
  }
  assert.equal(groups.size, 10);
  return Array.from(groups, ([scenario, rows]) => {
    const primary = rows.filter((r) => !r.phase);
    assert(rows.length === 177 && new Set(rows.map((r) => r.startMs)).size === 177 && primary.length === 14);
    const phases = Array.from({ length: 14 }, (_, phase) => {
      const { baseline: b, candidate: c, delta: d } = executionMetrics(rows.filter((r) => r.phase === phase));
      return {
        phase,
        grants: b.grants,
        meanCashXor: d.meanCashXor,
        meanMarkedXor: d.meanMarkedXor,
        idle: c.idle - b.idle,
        fills: c.fills - b.fills,
        failures: c.failed - b.failed,
        worstBps: c.worstDrawdownBps - b.worstDrawdownBps,
      };
    });
    const band = (field: 'cash' | 'marked') => {
      const withMetric = (r: Result) => ({ ...r, marked: r[field] });
      const sample = primary.map((r) => ({
        ...r,
        baseline: withMetric(r.baseline),
        candidate: withMetric(r.candidate),
      }));
      const { sensitivity } = executionBootstrap(sample);
      return sensitivity.map(({ blockLength, draws, improvement }) => ({
        blockLength,
        draws,
        meanReturn: improvement.meanNetReturn,
        worstDrawdown: improvement.maxDrawdown,
      }));
    };
    return {
      scenario,
      primary: executionMetrics(primary),
      lastFour: executionMetrics(primary.slice(-4)),
      phases,
      cash: band('cash'),
      marked: band('marked'),
    };
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3);
  const report = anchorContrast(
    readFileSync(process.argv[2], 'utf8'),
    readFileSync('docs/reports/smart-recovery/grants.csv', 'utf8')
  );
  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
}
