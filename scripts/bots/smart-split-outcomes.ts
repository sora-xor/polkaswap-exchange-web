/**
 * Post-score only. Run node --import tsx scripts/bots/smart-split-outcomes.ts STUDY > STUDY/outcomes.json.
 * Reuse Defer's signed order, recovery, concentration and inventory accounting without changing quotes.
 */
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { deferAccount, deferOutcomeRows } from './smart-defer-outcomes';
import { type SplitMarker, splitArms, splitDecisions, splitFiles, splitSlot } from './smart-split-attribution';

type Slot = Parameters<typeof deferAccount>[0];
type Arm = (typeof splitArms)[Slot];
type Prior = Parameters<typeof deferAccount>[1];
type Decision = Omit<Prior['decisions'][number], 'defer'> & { split?: SplitMarker };
type Trace = Omit<Prior, 'decisions'> & { decisions: Decision[] };
const slots = {
  screen: 'screen',
  splitEntry: 'deferEntry',
  splitRisk: 'deferRisk',
  splitBoth: 'defer',
} as const satisfies Record<Arm, Slot>;

/** Reconcile one signed trace and restore the actual arm on the account and each risk. */
export function splitAccount(arm: Arm, trace: Trace, mark: string) {
  assert.equal(trace.arm, arm);
  const slot = slots[arm];
  const account = deferAccount(slot, { ...trace, arm: slot, decisions: splitDecisions(slot, trace.decisions) }, mark);
  return { ...account, t: { ...account.t, arm }, risks: account.risks.map((r) => ({ ...r, arm })) };
}

/** Each grant contributes once per applicable calendar. Only the arm and marker names change. */
export function splitOutcomeRows(load: (arm: Arm) => ReturnType<typeof splitFiles>) {
  const result = deferOutcomeRows((slot) => {
    const { csv, fills } = load(splitArms[slot]);
    const source = splitSlot<Trace>(slot, { csv, traces: JSON.parse(fills) });
    const traces = source.traces.map((t) => ({ ...t, decisions: splitDecisions(slot, t.decisions) }));
    return { csv: source.csv, fills: JSON.stringify(traces) };
  });
  const restore = <T extends { arm: string }>({ arm, ...row }: T) => {
    const slot = arm as Slot;
    assert(Object.hasOwn(splitArms, slot) && Object.hasOwn(slots, splitArms[slot]), 'Unexpected outcome arm');
    return { ...row, arm: splitArms[slot] };
  };
  return {
    summary: result.summary.map(restore),
    changes: result.changes.map(restore),
    risks: result.risks.map(restore),
  };
}

/** Use the pinned Screen reference and three scored treatments. */
export function splitOutcomes(root: string, read?: Parameters<typeof splitFiles>[2]) {
  return splitOutcomeRows((arm) => splitFiles(root, arm, read));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2], 'Expected scored study directory');
  process.stdout.write(JSON.stringify(splitOutcomes(process.argv[2]), null, 2) + '\n');
}
