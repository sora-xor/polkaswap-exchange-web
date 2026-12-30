/** Run in the private calibration tree. Independently reproduce a changed
 * schedule and check the peer-free exit projection against Smart Expiry. */
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { backlogCases, runBacklog, type backlogStudy } from '../../../../../scripts/bots/smart-backlog-study';
import { cohortPanels } from '../../../../../scripts/bots/smart-cohort-panels';
import { aggregate, expiryBook, passage } from '../../../../../scripts/bots/smart-expiry-model';
import { HOUR, PRIOR, units } from '../../../../../scripts/bots/smart-validation-replay';

const cases = backlogCases();
const i = cases.findIndex(
  (s) =>
    s.mode === 'spaced' &&
    s.policy === 'guard' &&
    s.modeScreen === 'active' &&
    !s.carry &&
    s.schedule.name === 'primary-10-mixed-100-25-29-shared'
);
assert(i >= 0);
const dir = mkdtempSync(join(tmpdir(), 'backlog-verify-'));
try {
  runBacklog(dir, i, cases.length);
  const raw = readFileSync(join(dir, i + '.json'), 'utf8').trimEnd();
  const archive = gunzipSync(readFileSync('docs/reports/smart-backlog/replay.ndjson.gz')).toString().split('\n');
  assert.equal(raw, archive[i]);
  const trial: ReturnType<typeof backlogStudy> = JSON.parse(raw);
  const { grants } = cohortPanels();
  const checks = trial.checks.filter((c) => c.startMs === Date.UTC(2026, 5, 28, 1) && c.wallet === 2);
  assert.deepEqual(
    checks.map((c) => c.forecast.decision),
    ['expiry', 'expiry', 'allow']
  );
  const opportunities: number[][] = [];
  for (const c of checks) {
    assert.equal(c.owners.length, 0);
    const grant = grants.find((g) => g.startMs === c.startMs)!;
    const close = PRIOR + Math.floor((c.at - c.startMs) / HOUR);
    const xs = grant.market.xorReserves.slice(close - PRIOR, close + 1);
    const ts = grant.market.tokenReserves.slice(close - PRIOR, close + 1);
    const fee = BigInt(c.fee);
    const lot = {
      held: BigInt(c.minimum),
      cost: ((BigInt(c.input) + 1n) * 1000n - 1n) / 994n + fee,
      available: units('2') - fee,
      fee,
      sellRate: 600000000000000018n,
      remainingMs: (c.forecast.hours + 1) * HOUR,
    };
    for (const depth of [1n, 2n] as const) {
      const book = expiryBook(lot, xs, ts, depth);
      const paths = aggregate(passage(book, lot, true).map((r) => r.wait));
      assert.deepEqual(c.forecast[depth === 1n ? 'full' : 'half'].solo, {
        paths: paths.paths,
        exits: paths.recovered,
        failures: paths.failures,
        hours: paths.hours,
        cash: paths.cash,
      });
      if (depth === 1n)
        opportunities.push(
          book.flatMap((p, h) => (p.legal && p.out > lot.cost + fee && book[h + 1]?.out >= p.out ? [h] : []))
        );
    }
  }
  // Multiple overlapping forecasts can rely on the same profitable interval.
  assert.deepEqual(
    opportunities.map((s) => s.length),
    [18, 18, 46]
  );
  assert.deepEqual(
    opportunities.map((s) => s.filter((h, j) => s[j - 1] !== h - 1).length),
    [3, 3, 5]
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
