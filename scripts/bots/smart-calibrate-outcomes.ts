/**
 * Post-score only. Run node --import tsx scripts/bots/smart-calibrate-outcomes.ts STUDY > STUDY/outcomes.json.
 * Reuse Defer's signed order, recovery, concentration and inventory accounting without changing quotes.
 */
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { deferAccount, deferOutcomeRows } from './smart-defer-outcomes';
import {
  type CalibrateMarker,
  calibrateArms,
  calibrateOrders,
  calibratePass,
  calibrateDecisions,
  calibrateFiles,
  calibrateSlot,
} from './smart-calibrate-attribution';

type Slot = Parameters<typeof deferAccount>[0];
type Arm = (typeof calibrateArms)[Slot];
type Prior = Parameters<typeof deferAccount>[1];
type Decision = Omit<Prior['decisions'][number], 'defer'> & { calibrate?: CalibrateMarker };
type Trace = Omit<Prior, 'decisions' | 'events'> &
  Pick<Parameters<typeof calibrateOrders>[0], 'events'> & { decisions: Decision[] };
const slots = {
  screen: 'screen',
  calibrateEntry: 'defer',
  calibrateSale: 'deferRisk',
  calibrate: 'defer',
} as const satisfies Record<Arm, Slot>;

/** Reconcile one signed trace and restore the actual arm on the account and each risk. */
export function calibrateAccount(arm: Arm, trace: Trace, mark: string) {
  assert.equal(trace.arm, arm);
  const slot = slots[arm];
  const { events, waits } = calibrateOrders(trace);
  const account = deferAccount(
    slot,
    { ...trace, events, arm: slot, decisions: calibrateDecisions(arm, slot, trace.decisions) },
    mark
  );
  return { ...account, waits, t: { ...account.t, arm }, risks: account.risks.map((r) => ({ ...r, arm })) };
}

/** Each grant contributes once per applicable calendar. Only the arm and marker names change. */
export function calibrateOutcomeRows(load: (arm: Arm) => ReturnType<typeof calibrateFiles>) {
  // Load each file only once. Both passes use the same immutable source bytes.
  const files = new Map((Object.keys(slots) as Arm[]).map((arm) => [arm, load(arm)]));
  const pass = (entry: boolean) => {
    const arms = calibratePass(entry);
    const result = deferOutcomeRows((slot) => {
      const arm = arms[slot];
      const { csv, fills } = files.get(arm)!;
      const source = calibrateSlot<Trace>(slot, { csv, traces: JSON.parse(fills) }, arm);
      const traces = source.traces.map((t) => ({ ...t, decisions: calibrateDecisions(arm, slot, t.decisions) }));
      return { csv: source.csv, fills: JSON.stringify(traces) };
    });
    const restore = <T extends { arm: string }>({ arm, ...row }: T) => {
      const slot = arm as Slot;
      assert(Object.hasOwn(arms, slot) && Object.hasOwn(slots, arms[slot]), 'Unexpected outcome arm');
      return { ...row, arm: arms[slot] };
    };
    const selected = (r: { arm: string }) => (entry ? r.arm === 'defer' : r.arm !== 'deferEntry');
    return {
      summary: result.summary.filter(selected).map(restore),
      changes: result.changes.filter(selected).map(restore),
      risks: result.risks.filter(selected).map(restore),
    };
  };
  const opening = pass(true),
    both = pass(false);
  return {
    summary: [
      ...both.summary.filter((r) => r.arm === 'screen'),
      ...opening.summary,
      ...both.summary.filter((r) => r.arm !== 'screen'),
    ],
    changes: [...opening.changes, ...both.changes],
    risks: [...opening.risks, ...both.risks],
  };
}

/** Use the pinned Screen reference and three scored treatments. */
export function calibrateOutcomes(root: string, read?: Parameters<typeof calibrateFiles>[2]) {
  return calibrateOutcomeRows((arm) => calibrateFiles(root, arm, read));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2], 'Expected scored study directory');
  process.stdout.write(JSON.stringify(calibrateOutcomes(process.argv[2]), null, 2) + '\n');
}
