/** Dispatch long replays before short checks. File size mostly measures fixture text in these suites. */
import { basename } from 'node:path';

const chronologicalValidators = new Set(
  [
    'anchor',
    'arrival',
    'bid',
    'confirm',
    'expiry',
    'latency',
    'margin',
    'patience',
    'regime',
    'resilience',
    'retry',
    'tempo',
    'timing',
    'wait',
  ].map((family) => `smart-${family}-validation`)
);

/** Identify CLI validators that apply the historical patch chain to a private module. */
export function isChronologicalValidator(name) {
  return chronologicalValidators.has(name);
}

// These files run one replay process at a time. Keep the larger pools separate.
const companions = new Map([
  ['smart-recheck-causality', 'archive'],
  ['smart-unwind-causality', 'archive'],
  ['smart-next-causality', 'standard'],
  ['smart-defer-causality', 'standard'],
  ['smart-horizon-legs', 'standard'],
  ['smart-requote-replay', 'standard'],
]);

// These comparisons use synthetic evidence and an in-memory filesystem, with no replay children.
const syntheticComparisons = new Set([
  'smart-balance-comparison',
  'smart-calibrate-comparison',
  'smart-defer-comparison',
  'smart-feecover-comparison',
  'smart-horizon-comparison',
  'smart-lastchance-comparison',
  'smart-next-comparison',
  'smart-refresh-comparison',
  'smart-relapse-comparison',
  'smart-remainder-comparison',
  'smart-replacement-comparison',
  'smart-resubmit-comparison',
  'smart-retarget-comparison',
  'smart-revisit-comparison',
  'smart-shock-comparison',
  'smart-split-comparison',
  'smart-surge-comparison',
]);

/** Return the queue that has spare capacity for this replay on a large host. */
export function replayPhase(file) {
  if (!file.startsWith('tests/unit/scripts/bots/')) return;
  const name = basename(file, '.spec.ts');
  return syntheticComparisons.has(name) ? 'causality' : companions.get(name);
}

// Approximate cost bands only. No timings or test results are persisted.
const priorities = new Map([
  // Start the three durable writes and the longest replays before filling freed archive slots.
  ['goal-qualification-archive-evaluator', 7],
  ['goal-qualification-archive-evaluator-v2', 7],
  ['goal-qualification-archive-evaluator-v3', 7],
  ['smart-prospect-report', 7],
  ['smart-unwind-ledger', 7],
  ['super-smart-forward', 7],
  ['smart-grants', 6],
  ['smart-depth-sweep', 6],
  ['accumulation-first-admission', 7],
  ['accumulation-native-journal', 7],
  ['smart-execution', 6],
  ['smart-calibrate-causality', 6],
  ['smart-regime-switch', 5],
  ['smart-feecover-causality', 5],
  ['smart-lastchance-causality', 5],
  ['smart-remainder-causality', 4],
  ['smart-replacement-causality', 4],
  ['smart-balance-causality', 4],
  ['smart-relapse-causality', 6],
  ['smart-hazard-report', 5],
  ['goal-catalog-target-bundle-episode', 5],
  ['goal-target-bundle-episode', 5],
  ['goal-study-bundle-export-v3', 5],
  ['goal-bundle-study', 5],
  ['goal-bundle-validation-episode', 4],
  ['goal-bundle-catalog-metadata', 4],
  ['goal-target-runtime-replay', 4],
  ['goal-runtime131-signatures', 4],
  ['goal-catalog-target-runtime-acquisition-replay', 4],
  ['goal-target-bundle-quote', 4],
  ['goal-study-bundle-export-continuation', 4],
  ['goal-qualification-study-store', 5],
  ['goal-qualification', 5],
  ['useQuantStudio', 5],
  ['goal-bundle-episode', 5],
  ['quant-studio', 4],
  ['autopilot', 4],
  ['smart-lifetime-study', 4],
  ['smart-displacement-study', 4.5],
  ['smart-idle-timing-study', 4.5],
  ['smart-dual-margin-study', 4],
  ['smart-first-group-study', 4],
  ['smart-second-entry-study', 4],
  ['smart-backlog-replay', 4],
  ['smart-resilience-opportunities', 4],
  ['smart-wallet-earnings-study', 4],
  ['smart-slot-value-study', 4],
  ['smart-survival-forks', 2],
  ['smart-viability-guard', 2],
  ['smart-idle-bound', 2],
  ['smart-first-group-report', 2],
]);

// Start the slower ledger and report commands early in their own batch. Moving
// them across batches would add work to the already full first study queue.
const earlyWithinBatch = new Set([
  'smart-opening-ledger',
  'smart-continuation-ledger',
  'smart-recheck-ledger',
  'smart-recovery-ledger',
  'smart-execution-research-report',
  'smart-qualified-depth',
  'smart-timing',
  'smart-v12-windows',
  'smart-sizing-ledger',
  'smart-wallet-earnings-report',
  'smart-slot-value-report',
  'smart-rotate-report',
  'smart-validation-stability',
  'super-smart-compare',
]);

/** Preserve the base order for equal costs. Apply local priorities only after partitioning. */
export function suitePriority(file, partitioning = false) {
  const name = basename(file, '.spec.ts');
  if (companions.has(name)) return 6;
  if (syntheticComparisons.has(name)) return 0.5;
  if (priorities.has(name)) return priorities.get(name);
  if (/^smart-(arrival|bid|patience|queue|resilience|rotate|tempo)-causality$/.test(name)) return 1;
  if (/^smart-.*-causality$/.test(name)) return 3;
  if (/^smart-.*-(forecast|switch|validation|comparison|replay|study)$/.test(name)) return 2;
  if (!partitioning && earlyWithinBatch.has(name)) return 0.25;
  return 0;
}
