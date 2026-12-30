/** Post-score timing diagnostic. Preserve the one-hour confirmation interval
 * by reusing each wallet's first offset throughout the grant. Run with
 * ORIGINAL_DIR NEW_DIR [PART COUNT] in the same private snapshot. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { withCohortLedger, type WalletLedger } from './smart-cohort-ledger';
import { cohortComparison } from './smart-cohort-metrics';
import { cohortPanels } from './smart-cohort-panels';
import { cohortGrant, cohortSchedules, type cohortStudy, type Schedule } from './smart-cohort-study';
import { GrantHistory } from './smart-latency-history';
import { HOUR } from './smart-validation-replay';

const base = 'docs/reports/smart-cohort/';
type Original = ReturnType<typeof cohortStudy>;
type Data = ReturnType<typeof cohortPanels>;
type Mode = 'sync' | 'spread' | 'fixed';
type Observation = { action: string; at: number; admitted: boolean; timing?: { action: string; from?: number } };

/** Seal the extension separately so it cannot replace the frozen comparison. */
export function phaseManifest() {
  return [base + 'protocol.sha256', base + 'phase.md', 'scripts/bots/smart-cohort-phase.ts']
    .map((file) => createHash('sha256').update(readFileSync(file)).digest('hex') + '  ' + file + '\n')
    .join('');
}

/** Record the policy's own watch comparisons and confirmation labels.
 * The wrapped account cannot see the inclusion clock or other accounts. */
export function phaseReplay(run: WalletLedger, data: Data, s: Schedule, mode: Mode) {
  const history = new GrantHistory();
  const grants =
    s.calendar === 'quarter' ? [data.latest] : data.grants.filter((g) => s.calendar === 'daily' || !g.phase);
  const decisions = { offers: 0, watched: 0, compared: 0, confirmed: 0, admittedAfterConfirmation: 0 };
  const outcomes = grants.map((g) => {
    const capture: WalletLedger = (m, c, from, to, r, p, v, opts) => {
      const offset = opts.cohortOffset(g.startMs);
      const observePatience = (event: Observation) => {
        if (event.action !== 'opening' || !event.timing) return;
        decisions.offers++;
        if (event.timing.action === 'watch' && !event.admitted) decisions.watched++;
        if (event.timing.from !== undefined) {
          assert.equal(event.at - event.timing.from, HOUR);
          decisions.compared++;
        }
        if (event.timing.action === 'confirmed') {
          assert(event.timing.from !== undefined);
          decisions.confirmed++;
          if (event.admitted) decisions.admittedAfterConfirmation++;
        }
      };
      const options = { ...opts, cohortOffset: mode === 'fixed' ? () => offset : opts.cohortOffset, observePatience };
      return run(m, c, from, to, r, p, v, options);
    };
    const result = cohortGrant(capture, data, g, s, mode === 'sync' ? 'sync' : 'spread', history);
    if (mode === 'fixed') for (const w of result.rows) w.arm = 'fixed';
    return result;
  });
  return { outcomes, decisions };
}

/** Pair fixed offset against both prior clocks, reproducing their complete
 * wallet and order records when collecting the primary confirmation counts. */
export function phaseComparison(run: WalletLedger, data: Data, s: Schedule, prior: Original) {
  assert.deepEqual(prior.schedule, s);
  const fixed = phaseReplay(run, data, s, 'fixed');
  const compare = (mode: 'sync' | 'spread') => {
    const rows = prior[mode];
    let decisions: typeof fixed.decisions | null = null;
    if (s.primary) {
      const again = phaseReplay(run, data, s, mode);
      assert.deepEqual(again.outcomes, rows);
      decisions = again.decisions;
    }
    return {
      decisions,
      summary: cohortComparison(
        rows.flatMap((g) => g.rows),
        fixed.outcomes.flatMap((g) => g.rows)
      ),
    };
  };
  return { schedule: s, vsSync: compare('sync'), vsSpread: compare('spread'), fixed };
}

/** Each shard replays all dates in a schedule in calendar order. */
export function runPhase(original: string, output: string, part = 0, count = 1) {
  const schedules = cohortSchedules();
  assert(
    Number.isInteger(count) &&
      count >= 1 &&
      count <= schedules.length &&
      Number.isInteger(part) &&
      part >= 0 &&
      part < count
  );
  assert.equal(phaseManifest(), readFileSync(base + 'phase.sha256', 'utf8'));
  mkdirSync(output, { recursive: true });
  const data = cohortPanels();
  withCohortLedger((run) => {
    for (const [i, s] of schedules.entries()) {
      if (i % count !== part) continue;
      const file = s.name + '.json';
      const prior = JSON.parse(readFileSync(join(original, file), 'utf8'));
      const result = phaseComparison(run, data, s, prior);
      writeFileSync(join(output, file), JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
    }
  });
  assert.equal(phaseManifest(), readFileSync(base + 'phase.sha256', 'utf8'));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === '--manifest') process.stdout.write(phaseManifest());
  else {
    assert(args.length === 2 || args.length === 4);
    runPhase(args[0], args[1], ...args.slice(2).map(Number));
  }
}
