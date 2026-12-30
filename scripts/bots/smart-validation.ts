/**
 * Reproduce the historical v22 anti-overfitting study. From the repository root:
 * node --import tsx scripts/bots/smart-validation.ts NEW_OUTPUT_DIRECTORY
 * No quote fetching, signing, parameter mutations or access to forward prices.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { pairedGrantBootstrap } from './smart-validation-bootstrap';
import {
  combinatorial,
  decision,
  EMBARGO_HOURS,
  HOLD,
  OBJECTIVES,
  policyName,
  walkForward,
} from './smart-validation-folds';
import {
  CAPITAL,
  fraction,
  historicalStudy,
  HOURS,
  POLICIES,
  PRIOR,
  SCENARIOS,
  xor,
  type Grant,
  type Scenario,
} from './smart-validation-replay';
import { cscvDiagnostics, sharpeDiagnostics } from './smart-validation-statistics';

const CURRENT = POLICIES.indexOf('smart-v22');
const PREVIOUS = POLICIES.indexOf('smart-v21');
const protocol = 'docs/reports/smart-validation-v22/protocol.md';
const manifest = 'docs/reports/bots-smart-v22-forward-manifest.json';

/** Check the code and configuration used by the original Smart v22 experiment. */
export function validateInputs() {
  const digest = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex');
  const manifestSha256 = digest(manifest);
  const protocolSha256 = digest(protocol);
  assert.equal(manifestSha256, 'deaf5be29fdd61a534c090a11f10100c21e1789e3b4ee3b4ef0617f3cf9b6942');
  assert.equal(protocolSha256, '99994176c4b4ed6f11e28be9652e54962f9f3fca0006ef0921c01417b4f7f4e4');
  const files: Record<string, string> = JSON.parse(readFileSync(manifest, 'utf8')).files;
  for (const [name, hash] of Object.entries(files))
    assert.equal(digest(name), hash, 'Restore frozen v22 input ' + name);
  const scripts = [
    'super-smart-compare',
    'smart-validation',
    'smart-validation-replay',
    'smart-validation-folds',
    'smart-validation-bootstrap',
    'smart-validation-statistics',
  ].map((name) => 'scripts/bots/' + name + '.ts');
  return {
    manifestSha256,
    protocolSha256,
    inputs: Object.keys(files).length,
    analysisSha256: Object.fromEntries(scripts.map((path) => [path, digest(path)])),
  };
}

/** Summarize wallet deltas on the fixed calendar. No compounding across independent resets. */
export function aggregate(grants: readonly Grant[], policies: readonly number[], scenario: Scenario) {
  assert(grants.length > 0 && grants.length === policies.length);
  let cash = 0n,
    marked = 0n,
    fees = 0n,
    worst = 0n,
    totalDD = 0n;
  let accepted = 0,
    refused = 0,
    hold = 0,
    idle = 0,
    fills = 0,
    losses = 0,
    open = 0,
    negative = 0,
    failed = 0,
    pending = 0;
  for (const [i, row] of grants.entries()) {
    const { review, result: r } = decision(row, policies[i], scenario);
    if (review === 'hold') hold++;
    else if (review !== 'accepted') refused++;
    else {
      accepted++;
      if (!r.fills && !r.pending && !r.failures) idle++;
    }
    cash += r.cash;
    marked += r.marked;
    fees += r.fees;
    fills += r.fills;
    losses += r.losses;
    open += Number(r.unsold);
    negative += Number(r.marked < 0n);
    failed += r.failures;
    pending += Number(r.pending);
    totalDD += r.drawdown;
    if (r.drawdown > worst) worst = r.drawdown;
  }
  const count = BigInt(grants.length);
  return {
    grants: grants.length,
    accepted,
    refused,
    hold,
    idle,
    fills,
    losingTrips: losses,
    open,
    markedLoss: negative,
    failed,
    pending,
    totalFeesXor: xor(fees),
    meanCashXor: xor(cash / count),
    meanMarkedXor: xor(marked / count),
    meanMarkedPerAcceptedXor: accepted ? xor(marked / BigInt(accepted)) : null,
    averageDrawdown: fraction(totalDD, 10000n * count),
    worstDrawdown: fraction(worst, 10000n),
  };
}

/** Standard comparisons for a set of test grants and their previously trained choices. */
function comparisons(grants: Grant[], chosen?: number[]) {
  const fixed = (p: number) => Array<number>(grants.length).fill(p);
  const choices: Record<string, number[]> = { v22: fixed(CURRENT), v21: fixed(PREVIOUS), hold: fixed(HOLD) };
  if (chosen) choices.selected = chosen;
  return Object.fromEntries(
    SCENARIOS.map((name) => [
      name,
      Object.fromEntries(Object.entries(choices).map(([key, path]) => [key, aggregate(grants, path, name)])),
    ])
  );
}

/** Bootstrap keeps a whole cash-only, refused or open grant in its calendar position. */
function diagnostics(primary: Grant[], scenario: Scenario) {
  const matrix = primary.map((grant) => grant.reviews.map((r) => fraction(r.results[scenario].marked)));
  const paired = primary.map(({ startMs, panel, reviews }) => {
    const data = (index: number) => {
      const r = reviews[index].results[scenario];
      return { netReturn: fraction(r.marked), maxDrawdown: fraction(r.drawdown, 10000n) };
    };
    return { startMs, panel, candidate: data(CURRENT), baseline: data(PREVIOUS) };
  });
  return {
    cscv: cscvDiagnostics(matrix),
    sharpe: sharpeDiagnostics(matrix, CURRENT, [21, 100, 1000, 10000]),
    bootstrap: pairedGrantBootstrap(paired),
  };
}

/** Emit one exact observation per primary grant, version and execution scenario. */
export function calendarCsv(primary: Grant[]) {
  const lines = [
    'startUtc,panel,policy,scenario,review,cashChangeXor,markedChangeXor,feesXor,drawdownBps,fills,losingTrips,unsold,failed,pending',
  ];
  for (const row of primary)
    for (const [p, review] of row.reviews.entries())
      for (const name of SCENARIOS) {
        const r = review.results[name];
        lines.push(
          [
            new Date(row.startMs).toISOString(),
            row.panel,
            policyName(p),
            name,
            review.review,
            xor(r.cash),
            xor(r.marked),
            xor(r.fees),
            r.drawdown,
            r.fills,
            r.losses,
            r.unsold,
            r.failures,
            r.pending,
          ].join(',')
        );
      }
  return lines.join('\n') + '\n';
}

/** The primary calendar is separate from the other thirteen alignment checks. */
export function evaluate(grants: Grant[]) {
  const primary = grants.filter((g) => g.phase === 0);
  const outer = walkForward(grants);
  const { splits, paths } = combinatorial(primary);
  const alignment = Array.from({ length: 14 }, (_, phase) => {
    const rows = grants.filter((g) => g.phase === phase);
    const summarize = (index: number) =>
      aggregate(
        rows,
        rows.map(() => index),
        'direct'
      );
    return { phase, v22: summarize(CURRENT), v21: summarize(PREVIOUS) };
  });
  const calendar = primary.map((g) => ({ panel: g.panel, start: new Date(g.startMs).toISOString() }));
  const results = outer.map((fold) => fold.test);
  const choices = outer.map((fold) => fold.policy);
  return {
    calendar,
    policies: POLICIES,
    capitalXor: xor(CAPITAL),
    priorHours: PRIOR,
    grantHours: HOURS,
    embargoHours: EMBARGO_HOURS,
    dailyStarts: grants.length,
    alignment,
    fixed: comparisons(primary),
    nested: {
      objectives: OBJECTIVES,
      folds: outer.map(({ audit, test, policy }) => ({ ...audit, direct: comparisons([test], [policy]).direct })),
      combined: comparisons(results, choices),
    },
    combinatorial: {
      splits,
      paths: paths.map((path) => ({
        choices: path.map(policyName),
        results: Object.fromEntries(SCENARIOS.map((name) => [name, aggregate(primary, path, name)])),
      })),
    },
    diagnostics: {
      direct: diagnostics(primary, 'direct'),
      delay: diagnostics(primary, 'delay'),
      half: diagnostics(primary, 'half'),
    },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dir = process.argv[2];
  assert(dir && process.argv.length === 3, 'Expected a new output directory');
  const source = validateInputs();
  mkdirSync(dir);
  const { grants, panels, rates } = historicalStudy();
  const study = evaluate(grants);
  assert.deepEqual(validateInputs(), source, 'Inputs changed during validation');
  writeFileSync(join(dir, 'summary.json'), JSON.stringify({ source, panels, rates, study }, null, 2) + '\n', {
    flag: 'wx',
  });
  writeFileSync(join(dir, 'grants.csv'), calendarCsv(grants.filter((row) => row.phase === 0)), { flag: 'wx' });
}
