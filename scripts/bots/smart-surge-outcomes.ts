/**
 * Post-score only. Run node --import tsx scripts/bots/smart-surge-outcomes.ts STUDY > STUDY/outcomes.json.
 * Group signed bids by their own timing state. A veto and a later purchase can have different
 * states. Only the first exact divergence in a grant is used for paired cash differences.
 */
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { fromCodec, toCodec } from '@/features/bot-trading/amounts';
import { horizonAccount, horizonChanges, horizonImpact, riskSummary } from './smart-horizon-outcomes';
import { firstRound } from './smart-joint-outcomes';
import type { entryState } from './smart-recheck-rule';
import { surgeFiles } from './smart-surge-attribution';

const arms = ['screen', 'surgeEntry', 'surgeRisk', 'surge'] as const;
const clocks = ['direct', 'delay', 'delayHalf'];
const states = ['quiet', 'pause', 'reversal', 'continuation', 'shock'] as const;
const utc = (at: number) => new Date(at).toISOString();
const units = (s: string) => (s.startsWith('-') ? -BigInt(toCodec(s.slice(1), 18)) : BigInt(toCodec(s, 18)));
const xor = (n: bigint) => (n < 0n ? '-' : '') + fromCodec(String(n < 0n ? -n : n), 18);
type Base = Parameters<typeof firstRound>[0];
type Trace = Omit<Base, 'decisions'> & {
  decisions: (Base['decisions'][number] & {
    timing?: { state: ReturnType<typeof entryState> };
    surge?: { mode?: string; add: boolean; veto: boolean };
  })[];
};

/** Reuse Horizon's reconciliation and Joint's first round. The annotation is the only
 * translated field. Preserve rejected proposals, signed terms and the actual history.
 */
export function surgeAccount(t: Trace, markedXor: string) {
  assert(arms.some((a) => a === t.arm));
  const decisions = t.decisions.map(({ surge, ...d }) => {
    if (d.action === 'opening') assert(d.timing && states.includes(d.timing.state), 'Invalid timing state');
    if (!surge) return d;
    assert(d.action === 'opening' && t.arm !== 'screen' && (!surge.mode || surge.mode === t.arm), 'Wrong Surge marker');
    const { add, veto } = surge;
    assert(typeof add === 'boolean' && typeof veto === 'boolean' && !(add && veto));
    assert(
      (!add || (t.arm !== 'surgeRisk' && d.admitted)) && (!veto || (t.arm !== 'surgeEntry' && !d.admitted)),
      'Wrong action for arm'
    );
    return { ...d, horizon: { add, veto } };
  });
  const account = horizonAccount({ ...t, decisions }, markedXor);
  const round = firstRound(t);
  const signed = t.decisions.filter((d) => d.action === 'opening' && d.admitted);
  assert.equal(signed.length, Number(!!t.events.length), 'Unmatched first bid');
  if (signed.length) {
    assert.equal(t.events[0].side, 'buy');
    for (const key of ['at', 'input', 'fee', 'minimum'] as const)
      assert.equal(signed[0][key], t.events[0][key], 'Changed opening order');
  }
  // A failed first bid can be followed by another signed bid for the same initial cycle.
  const buys = t.events
    .filter((e) => e.side === 'buy' && (round.closeAt === null || e.at < round.closeAt))
    .map((e) => {
      const fill = t.fills.find((r) => r.quotedAt === e.at),
        failure = t.failed.find((r) => r.quotedAt === e.at);
      const paid = fill ?? failure;
      const pool = fill?.swapFeeXor ?? '0',
        network = paid?.fee ?? '0';
      return {
        at: e.at,
        quoteUtc: utc(e.at),
        receiptAt: paid?.timestamp ?? null,
        outcome: fill ? 'filled' : failure ? 'failed' : 'pending',
        inputXor: fill?.input ?? '0',
        networkFeesXor: network,
        poolFeesXor: pool,
        feesXor: xor(units(network) + units(pool)),
      };
    });
  assert.equal(buys[0]?.outcome ?? 'idle', round.firstBid);
  assert.equal(buys.filter((r) => r.outcome === 'filled').length, Number(round.buyAt !== null));
  const first = { state: signed[0]?.timing?.state ?? null, added: !!signed[0]?.surge?.add, buys, round };
  return { ...account, first, openings: t.decisions.filter((d) => d.action === 'opening') };
}
type Account = ReturnType<typeof surgeAccount>;
type First = Account['first'];

/** Separate a stale purchase with no later acquisition from paid failures on an unprofitable
 * or unclosed first lot. Network and pool fees are included once in spendable change.
 */
export function firstOrders(rows: First[]) {
  const attempts = rows.flatMap((r) => r.buys),
    retries = rows.flatMap((r) => r.buys.slice(1));
  const sum = (
    k: 'cashXor' | 'feesXor' | 'networkFeesXor' | 'poolFeesXor' | 'failedBuyFeesXor' | 'failedSaleFeesXor'
  ) => xor(rows.reduce((s, r) => s + units(r.round[k]), 0n));
  const count = (status: string) => rows.filter((r) => r.round.outcome === status).length;
  const stale = rows.filter((r) => r.round.firstBid === 'failed'),
    missed = rows.filter((r) => r.round.failedSales);
  const hours = new Set(rows.flatMap((r) => r.buys.slice(0, 1).map((b) => b.at)));
  const unrecovered = rows.filter(
    (r) => r.round.failedBuys + r.round.failedSales > 0 && (r.round.closeAt === null || units(r.round.cashXor) < 0n)
  );
  return {
    starts: rows.length,
    idle: count('idle'),
    firstFilled: rows.filter((r) => r.round.firstBid === 'filled').length,
    added: rows.filter((r) => r.added).length,
    quoteHours: hours.size,
    repeats: rows.length - count('idle') - hours.size,
    firstFailed: stale.length,
    failedThenBought: stale.filter((r) => r.round.buyAt !== null).length,
    failedNeverBought: stale.filter((r) => r.round.buyAt === null).length,
    failedHours: new Set(stale.map((r) => r.round.bidAt)).size,
    exitHours: new Set(rows.flatMap((r) => (r.round.closeAt === null ? [] : [r.round.closeAt]))).size,
    retryAttempts: retries.length,
    retryFeesXor: xor(retries.reduce((s, r) => s + units(r.feesXor), 0n)),
    buyFeesXor: xor(attempts.reduce((s, r) => s + units(r.feesXor), 0n)),
    failedBuys: rows.reduce((s, r) => s + r.round.failedBuys, 0),
    failedSales: rows.reduce((s, r) => s + r.round.failedSales, 0),
    failedSaleThenRecovered: missed.filter((r) => r.round.failedSaleThenRecovered).length,
    failedSaleUnrecovered: missed.filter((r) => !r.round.failedSaleThenRecovered).length,
    unrecovered: unrecovered.length,
    unrecoveredFailedFeesXor: xor(
      unrecovered.reduce((s, r) => s + units(r.round.failedBuyFeesXor) + units(r.round.failedSaleFeesXor), 0n)
    ),
    completed: rows.filter((r) => r.round.closeAt !== null).length,
    profitable: count('profit'),
    losses: count('loss'),
    flat: count('flat'),
    open: count('open'),
    pending: rows.filter((r) => r.round.pending).length,
    cashXor: sum('cashXor'),
    feesXor: sum('feesXor'),
    networkFeesXor: sum('networkFeesXor'),
    poolFeesXor: sum('poolFeesXor'),
    failedBuyFeesXor: sum('failedBuyFeesXor'),
    failedSaleFeesXor: sum('failedSaleFeesXor'),
  };
}

/** A veto is unsigned. Its actual later bid may itself fail or be pending. Count any later
 * purchase once, on the first veto only. For additions report the delayed Screen alternative.
 */
export function surgeChanges(before: Account, after: Account) {
  const changes = horizonChanges(before, { ...after, t: { ...after.t, arm: 'horizon' } });
  const seen = new Set<string>();
  return changes.map((c) => {
    const d = after.openings.find((d) => d.at === c.at);
    assert(d?.timing && (c.kind === 'veto' ? d.surge?.veto : d.surge?.add));
    const first = !seen.has(c.kind);
    seen.add(c.kind);
    const side = c.kind === 'veto' ? after : c.match === 'matched' ? before : null;
    const later = side?.first;
    if (later?.round.bidAt != null) assert(later.round.bidAt > c.at);
    const replacement =
      first && later && later.round.bidAt !== null
        ? {
            side: c.kind === 'veto' ? 'candidate' : 'screen',
            hours: (later.round.bidAt - c.at) / 3_600_000,
            ...later,
          }
        : null;
    return {
      ...c,
      arm: after.t.arm,
      state: d.timing.state,
      firstForKind: first,
      signedState: after.first.state,
      screenState: c.match === 'matched' ? before.first.state : null,
      replacement,
    };
  });
}
type Change = ReturnType<typeof surgeChanges>[number];

/** Count only matched grants for comparative effects. A changed history is a distinct
 * observation and never contributes to the delta of a matched quote.
 */
export function surgeImpact(rows: Change[]) {
  const paired = rows.filter((r) => r.match === 'matched');
  const impact = horizonImpact(rows);
  const later = (group: Change[]) => group.flatMap((r) => (r.replacement ? [r.replacement] : []));
  const firstDelta = (k: 'cashXor' | 'feesXor') =>
    xor(paired.reduce((s, r) => s + units(r.candidateFirst![k]) - units(r.screenFirst![k]), 0n));
  const profit = (r: First['round']) => (r.outcome === 'profit' ? units(r.cashXor) : 0n);
  const lost = paired.map((r) => profit(r.screenFirst!) - profit(r.candidateFirst!));
  const concentration = [...Map.groupBy(paired, (r) => r.at)]
    .sort(([a], [b]) => a - b)
    .map(([at, group]) => {
      const delta = group.reduce((s, r) => s + units(r.cashDeltaXor!), 0n);
      return {
        quoteUtc: utc(at),
        starts: group.length,
        cashDeltaXor: xor(delta),
        withoutHourXor: xor(units(impact.cashDeltaXor) - delta),
      };
    });
  return {
    ...impact,
    firstCashDeltaXor: firstDelta('cashXor'),
    firstFeesDeltaXor: firstDelta('feesXor'),
    firstLostProfitXor: xor(lost.reduce((s, v) => (v > 0n ? s + v : s), 0n)),
    firstGainedProfitXor: xor(lost.reduce((s, v) => (v < 0n ? s - v : s), 0n)),
    unmatched: {
      history: rows.filter((r) => r.match === 'history').length,
      prefix: rows.filter((r) => r.match === 'prefix').length,
      proposal: rows.filter((r) => r.match === 'proposal').length,
    },
    matchedLater: firstOrders(later(paired)),
    observedLater: firstOrders(later(rows)),
    concentration,
  };
}

/** Check accepted receipts against the cash ledger. Retain rejected grants with zero change. */
function ledger(root: string, arm: (typeof arms)[number]) {
  const { csv, fills } = surgeFiles(root, arm);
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
    const a = surgeAccount(t, row[7]),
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
export function surgeOutcomes(root: string) {
  const screen = ledger(root, 'screen');
  const changes: Change[] = [],
    risks: Account['risks'] = [];
  const summary = arms.flatMap((arm) => {
    const { accounts, controls } = arm === 'screen' ? screen : ledger(root, arm);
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
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2], 'Expected scored study directory');
  process.stdout.write(JSON.stringify(surgeOutcomes(process.argv[2]), null, 2) + '\n');
}
