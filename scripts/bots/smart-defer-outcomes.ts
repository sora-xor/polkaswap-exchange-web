/** Post-score first order, inventory and subsequent fee accounting.
 * Run node --import tsx scripts/bots/smart-defer-outcomes.ts STUDY > STUDY/outcomes.json after the three replays. */
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { riskSummary } from './smart-horizon-outcomes';
import { surgeAccount, surgeChanges, surgeImpact, firstOrders } from './smart-surge-outcomes';
import { deferFiles } from './smart-defer-attribution';
import { units, xor } from './smart-validation-replay';

const slots = { screen: 'screen', deferEntry: 'surgeEntry', deferRisk: 'surgeRisk', defer: 'surge' } as const;
type Arm = keyof typeof slots;
const arms = Object.keys(slots) as Arm[];
const clocks = ['direct', 'delay', 'delayHalf'];
const utc = (at: number) => new Date(at).toISOString();
type Base = Parameters<typeof surgeAccount>[0];
type Decision = Base['decisions'][number];
type Marker = { mode: string; add: boolean; veto: boolean; original: boolean; rapid: boolean; hourBps: number };
type Trace = Omit<Base, 'decisions'> & { decisions: (Omit<Decision, 'surge'> & { defer?: Marker })[] };
type Account = ReturnType<typeof surgeAccount>;
type Change = ReturnType<typeof surgeChanges>[number];

/** Translate the opening marker for the existing receipt reconciler. All
 * signed orders and paid outcomes retain their original values. */
export function deferAccount(arm: Arm, t: Trace, mark: string) {
  assert.equal(arm, t.arm);
  const decisions = t.decisions.map(({ defer, ...d }) => {
    assert(!('shock' in d || 'surge' in d), 'Unexpected archived marker');
    if (!defer) return d;
    assert(arm !== 'screen' && defer.mode === arm && d.action === 'opening');
    const { original, add, veto } = defer;
    assert(typeof original === 'boolean' && !(add && original) && !(veto && !original), 'Wrong original admission');
    assert.equal(d.admitted, add || (original && !veto), 'Admission disagrees with Defer marker');
    return { ...d, surge: { ...defer, mode: slots[arm] } };
  });
  const result = surgeAccount({ ...t, arm: slots[arm], decisions }, mark);
  return { ...result, t: { ...result.t, arm }, risks: result.risks.map((r) => ({ ...r, arm })) };
}

/** Check accepted receipts against the cash ledger. Retain rejected grants with zero change. */
function ledger(arm: Arm, { csv, fills }: ReturnType<typeof deferFiles>) {
  const traces: Trace[] = JSON.parse(fills);
  const keyed = new Map<string, Trace>();
  for (const t of traces) {
    assert.equal(t.arm, arm);
    if (!clocks.includes(t.scenario)) continue;
    const key = [utc(t.startMs), t.scenario].join();
    assert(!keyed.has(key), 'Duplicate trace');
    keyed.set(key, t);
  }
  const [, ...lines] = csv.trimEnd().split('\n');
  assert.equal(lines.length % 2, 0);
  const accounts = new Map<string, Account>(),
    controls = new Map<string, string>();
  for (let i = 0; i < lines.length; i += 2) {
    const control = lines[i].split(','),
      row = lines[i + 1].split(',');
    const [start, panel, phase, scenario, label, review] = control;
    if (!clocks.includes(scenario)) continue;
    const key = [start, scenario].join();
    assert(label === 'control' && !controls.has(key));
    assert.deepEqual(row.slice(0, 6), [start, panel, phase, scenario, arm, review]);
    controls.set(key, lines[i]);
    if (review !== 'accepted') {
      assert.equal(row.slice(6).join(), '0,0,0,0,0,0,false,0,false');
      continue;
    }
    const t = keyed.get(key);
    assert(t && t.panel === panel && String(t.phase) === phase, 'Missing paired trace');
    keyed.delete(key);
    const a = deferAccount(arm, t, row[7]),
      g = a.grant;
    assert.equal(row[6], g.cashXor, 'Grant cash mismatch');
    assert.equal(row[8], g.feesXor, 'Grant fees mismatch');
    assert.deepEqual(row.slice(10), [t.fills.length, g.losses, g.unsold, t.failed.length, g.pending].map(String));
    accounts.set(key, a);
  }
  assert.equal(keyed.size, 0, 'Orphaned trace');
  return { accounts, controls };
}

/** State breakdowns use the first signed quote for orders and the changed proposal for
 * interventions. Daily results include the disjoint grants. Summaries are not additive.
 */
export function deferOutcomeRows(load: (arm: Arm) => ReturnType<typeof deferFiles>) {
  const screen = ledger('screen', load('screen'));
  const changes: Change[] = [],
    risks: Account['risks'] = [];
  const summary = arms.flatMap((arm) => {
    const { accounts, controls } = arm === 'screen' ? screen : ledger(arm, load(arm));
    assert.deepEqual(controls, screen.controls, 'Different controls');
    const pairs = [...accounts].map(([key, a]) => {
      const before = screen.accounts.get(key)!;
      risks.push(...a.risks);
      if (arm !== 'screen') changes.push(...surgeChanges(before, a));
      return { a, changedHistory: !isDeepStrictEqual(before.t.history, a.t.history) };
    });
    return clocks.flatMap((scenario) =>
      [false, true].map((daily) => {
        const selected = pairs.filter(({ a }) => a.t.scenario === scenario && (daily || !a.t.phase));
        const scheduled = [...controls.values()].filter((line) => {
          const f = line.split(',');
          return f[3] === scenario && (daily || f[2] === '0');
        }).length;
        assert.equal(scheduled, daily ? 177 : 14);
        assert.equal(selected.length, daily ? 117 : 10);
        const first = selected.map(({ a }) => a.first),
          lots = selected.flatMap(({ a }) => a.risks);
        const total = (key: 'cashXor' | 'markedXor' | 'feesXor' | 'unattachedFeesXor') =>
          xor(selected.reduce((s, { a }) => s + units(a.grant[key]), 0n));
        const impact = (kind: string) => {
          const rows = changes.filter(
            (r) => r.arm === arm && r.scenario === scenario && (daily || !r.phase) && r.kind === kind
          );
          return {
            ...surgeImpact(rows),
            byState: Object.fromEntries(
              [...Map.groupBy(rows, (r) => r.state)].map(([state, group]) => [state, surgeImpact(group)])
            ),
          };
        };
        return {
          arm,
          scenario,
          daily,
          scheduled,
          accepted: selected.length,
          cashXor: total('cashXor'),
          markedXor: total('markedXor'),
          feesXor: total('feesXor'),
          unattachedFeesXor: total('unattachedFeesXor'),
          changedHistory: selected.filter((r) => r.changedHistory).length,
          firstChangedHistory: firstOrders(selected.filter((r) => r.changedHistory).map((r) => r.a.first)),
          firstSameHistory: firstOrders(selected.filter((r) => !r.changedHistory).map((r) => r.a.first)),
          first: firstOrders(first),
          firstByState: Object.fromEntries(
            [
              ...Map.groupBy(
                first.filter((r) => r.state !== null),
                (r) => r.state!
              ),
            ].map(([state, group]) => [state, firstOrders(group)])
          ),
          loss: riskSummary(lots.filter((r) => r.status === 'loss')),
          unsold: riskSummary(lots.filter((r) => r.status === 'unsold')),
          add: impact('add'),
          veto: impact('veto'),
        };
      })
    );
  });
  return { summary, changes, risks };
}

/** Resolve the pinned Screen reference and the three scored treatment ledgers. */
export function deferOutcomes(root: string, read?: Parameters<typeof deferFiles>[2]) {
  return deferOutcomeRows((arm) => deferFiles(root, arm, read));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2], 'Expected scored study directory');
  process.stdout.write(JSON.stringify(deferOutcomes(process.argv[2]), null, 2) + '\n');
}
