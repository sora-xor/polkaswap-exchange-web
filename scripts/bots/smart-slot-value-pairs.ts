/** Development-only counterfactuals. Replay each exercised early slot with
 * the group's original wallet histories, then disable early signatures. */
import assert from 'node:assert/strict';
import { observedBid } from '@/features/bot-trading/latency/observation';
import type { WalletLedger } from './smart-cohort-ledger';
import { firstTrial } from './smart-first-group-study';
import { auditQueue } from './smart-queue-audit';
import { queueStudy } from './smart-queue-study';
import { HOUR, HOURS } from './smart-validation-replay';

type Inputs = Parameters<typeof firstTrial>;
type Control = ReturnType<typeof firstTrial>['trial'];
type Grant = Control['replay']['outcomes'][number];
type Blocked = ReturnType<typeof queueStudy>;

/** Reproduce GrantHistory.open from included buys in the previous approved
 * grant. A failed buy is informative. A pending submission has no receipt. */
export function priorBids(
  grants: readonly Grant[],
  current: Pick<Grant['rows'][number], 'panel' | 'phase' | 'startMs'>,
  wallet: number
) {
  const { panel, phase, startMs } = current;
  const duration = HOURS * HOUR;
  const previous = grants.findLast((g) => {
    if (g.startMs + duration > startMs) return false;
    const first = g.rows[0];
    return first.panel === panel && first.phase === phase && first.accepted;
  });
  const orders = (previous?.traces ?? [])
    .filter((o) => o.wallet === wallet && o.side === 'buy' && o.status !== 'pending' && startMs - o.due < duration)
    .sort((a, b) => a.quotedAt - b.quotedAt);
  return Object.freeze(
    orders.map((o, i) => {
      assert(previous && o.quotedAt >= previous.startMs && o.due <= previous.startMs + duration - HOUR);
      assert(!i || orders[i - 1].due < o.quotedAt);
      const sample = observedBid(o.quotedAt, o.due, o.due + HOUR, o.status === 'failed');
      assert(sample);
      return Object.freeze(sample);
    })
  );
}

/** Match exactly the exercised grants. Before the first differing signature
 * both simulations must have identical orders, including unresolved buys. */
export function verifyPairs(control: Control, blocked: Blocked) {
  const { replay } = blocked;
  assert.equal(blocked.policy, 'guard');
  assert.deepEqual(replay.schedule, control.replay.schedule);
  assert.equal(replay.carry, control.replay.carry);
  assert.equal(replay.mode, control.replay.mode);
  auditQueue(replay, blocked.denials);
  const slots = control.checks.filter((c) => c.advanced);
  assert.equal(new Set(slots.map((c) => c.startMs)).size, slots.length);
  assert.equal(replay.outcomes.length, slots.length);
  for (const [index, { startMs, at, wallet, panel, phase }] of slots.entries()) {
    const original = control.replay.outcomes.find((g) => g.startMs === startMs);
    const paired = replay.outcomes[index];
    assert(original && paired.startMs === startMs);
    for (const g of [original, paired])
      assert(g.rows.every((w) => w.accepted && w.panel === panel && w.phase === phase));
    // An earlier pending sale can settle against a different book after the slot.
    const earlier = (g: Grant) =>
      g.traces
        .filter((o) => o.quotedAt < at)
        .map((o) => {
          if (o.due <= at) return o;
          const { wallet, quotedAt, due, side, input, minimum, fee, sold, quoteX, quoteT } = o;
          return { wallet, quotedAt, due, side, input, minimum, fee, sold, quoteX, quoteT };
        });
    assert.equal(JSON.stringify(earlier(paired)), JSON.stringify(earlier(original)));
    const atSlot = (g: Grant) => g.traces.find((o) => o.quotedAt === at && o.wallet === wallet);
    assert.equal(atSlot(original)?.side, 'buy');
    assert(!atSlot(paired), 'Disabled watch still signed');
  }
}

/** Replay the original first-watch policy on the subset as a positive
 * control. The ordinary queue alone then reproduces the no-slot alternative.
 * Each grant starts from the reference's prior receipts in both passes. */
export function matchedReplay(
  play: Inputs[0],
  run: WalletLedger,
  market: Inputs[2],
  design: Inputs[3],
  labels: Inputs[4],
  control: Control
) {
  const starts = new Set(control.checks.filter((c) => c.advanced).map((c) => c.startMs));
  const grants = market.grants.filter((g) => starts.has(g.startMs));
  assert.equal(grants.length, starts.size);
  const subset = { ...market, grants };
  const history = new Map(
    grants.map((g) => [
      g.startMs,
      Array.from({ length: design.schedule.users }, (_, w) => priorBids(control.replay.outcomes, g, w)),
    ])
  );
  const pairedLedger = (): WalletLedger => {
    const next = new Map<number, number>();
    return (m, c, from, to, r, p, v, opts) => {
      const start = m.timestamps[from];
      const wallet = next.get(start) ?? 0;
      next.set(start, wallet + 1);
      const bidObservations = history.get(start)?.[wallet];
      assert(bidObservations);
      const options = { ...opts, bidObservations };
      return run(m, c, from, to, r, p, v, options);
    };
  };
  const { trial } = firstTrial(play, pairedLedger(), subset, design, labels, 'observe');
  const expected = control.replay.outcomes.filter((g) => starts.has(g.startMs));
  const checks = control.checks.filter((c) => starts.has(c.startMs));
  assert.equal(JSON.stringify(trial.replay.outcomes), JSON.stringify(expected));
  assert.equal(JSON.stringify(trial.checks), JSON.stringify(checks));
  const blocked = queueStudy(play, pairedLedger(), subset, design);
  verifyPairs(control, blocked);
  return blocked;
}
