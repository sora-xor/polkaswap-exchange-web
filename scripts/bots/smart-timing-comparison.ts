/** Paired development results for timing versus anchor. Only completed ledgers enter these checks. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { anchorContrast } from './smart-anchor-contrast';
import { anchorParticipation } from './smart-anchor-participation';
import type { InventoryRow } from './smart-recovery-checks';

type PreviousRow = ReturnType<typeof anchorParticipation>[number];
type Measures = Pick<
  PreviousRow['anchor'],
  'idle' | 'fills' | 'cashCodec' | 'markedCodec' | 'failures' | 'feeOnly' | 'worstBps' | 'open'
>;

/** Adapt just the arm column to the prior paired routines, rejecting accidental use of another trial. */
function adapt(csv: string, policy: 'timing' | 'anchor') {
  return csv
    .trimEnd()
    .split('\n')
    .map((line, i) => {
      if (!i) return line;
      const fields = line.split(',');
      if (fields[4] === 'control') return line;
      assert.equal(fields[4], policy, 'Unexpected policy in grant ledger');
      fields[4] = policy === 'timing' ? 'anchor' : 'recovery';
      return fields.join(',');
    })
    .join('\n');
}

/** Restore the arm names on each conditional cohort while retaining dates and counts. */
function cohort<T extends PreviousRow['formerlyIdle']>({ anchor, recovery, ...rest }: T) {
  return { ...rest, anchor: recovery, timing: anchor };
}

/** Compare idle, fee-only and filled sessions separately, on identical starts including cash refusals. */
export function timingParticipation(
  grants: string,
  inventory: InventoryRow[],
  prior = readFileSync('docs/reports/smart-anchor/grants.csv', 'utf8')
) {
  const paired = inventory
    .filter((row) => row.arm === 'timing' || row.arm === 'anchor')
    .map((row) => ({ ...row, arm: row.arm === 'timing' ? 'anchor' : 'recovery' }));
  return anchorParticipation(adapt(grants, 'timing'), paired, adapt(prior, 'anchor')).map(
    ({ anchor, recovery, formerlyIdle, regained, newlyIdle, sharedFills, ...calendar }) => ({
      ...calendar,
      anchor: recovery,
      timing: anchor,
      formerlyIdle: cohort(formerlyIdle),
      regained: cohort(regained),
      newlyIdle: cohort(newlyIdle),
      sharedFills: cohort(sharedFills),
    })
  );
}

/** Apply every requirement to both calendars. Paired totals compare the same denominators in exact base units. */
export function timingCriteria(
  rows: (Pick<PreviousRow, 'scenario' | 'daily'> & { anchor: Measures; timing: Measures })[]
) {
  const primary = rows.filter((r) => ['direct', 'delay', 'delayHalf'].includes(r.scenario));
  assert(primary.length === 6 && new Set(primary.map((r) => [r.scenario, r.daily].join())).size === 6);
  const direct = primary.filter((r) => r.scenario === 'direct');
  const delayed = primary.filter((r) => r.scenario !== 'direct');
  const combined = delayed.filter((r) => r.scenario === 'delayHalf');
  const criteria = {
    combinedDrawdown: combined.every(({ anchor, timing }) => timing.worstBps < anchor.worstBps),
    drawdown: primary.every(({ anchor, timing }) => timing.worstBps <= anchor.worstBps),
    failures: delayed.every(({ anchor, timing }) => timing.failures < anchor.failures),
    feeOnly: delayed.every(({ anchor, timing }) => timing.feeOnly <= anchor.feeOnly),
    cash: primary.every(({ anchor, timing }) => BigInt(timing.cashCodec) >= BigInt(anchor.cashCodec)),
    marked: primary.every(({ anchor, timing }) => BigInt(timing.markedCodec) >= BigInt(anchor.markedCodec)),
    unsold: primary.every(({ anchor, timing }) => timing.open <= anchor.open),
    moreFills: direct.every(({ anchor, timing }) => timing.fills > anchor.fills),
    moreCash: direct.every(({ anchor, timing }) => BigInt(timing.cashCodec) > BigInt(anchor.cashCodec)),
    idle: direct.every(({ anchor, timing }) => timing.idle <= anchor.idle),
  };
  return { criteria, passed: Object.values(criteria).every(Boolean) };
}

/** Retain the previous panel-preserving resampling for anchor as baseline and timing as candidate. */
export function timingContrast(current: string, prior: string) {
  return anchorContrast(adapt(current, 'timing'), adapt(prior, 'anchor'));
}
