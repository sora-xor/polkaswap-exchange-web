// @vitest-environment node
/** Every archived receipt must follow from its signed terms and the recorded books. */
import { beforeAll, expect, it, vi } from 'vitest';
import { cohortPanels } from '../../../../scripts/bots/smart-cohort-panels';
import { NETWORK } from '../../../../scripts/bots/smart-dual-margin-model';
import {
  archive,
  grantTapes,
  grossInput,
  ledgerDelay,
  ledgerFailures,
  ledgerLots,
  ledgerTable,
  matchFirstLots,
  receiptCause,
  type Receipt,
  type Trial,
} from '../../../../scripts/bots/smart-hazard-ledger';
import type { Grant } from '../../../../scripts/bots/smart-hazard-outcomes';
import { GRID, netInput, type Tape } from '../../../../scripts/bots/smart-hazard-paths';
import { HOUR, units } from '../../../../scripts/bots/smart-validation-replay';

// The recorded panels load slowly on a busy machine.
vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

let runs: { kind: string; trial: Trial }[], tapes: Map<number, Tape>, grants: Map<number, Grant>;
beforeAll(() => {
  const primary = cohortPanels().grants.filter((g) => !g.phase);
  grants = new Map(primary.map((g) => [g.startMs, g]));
  tapes = grantTapes(primary);
  runs = archive('docs/reports/smart-affordable/replay.ndjson.gz');
});
const pick = (kind: string) => runs.filter((r) => r.kind === kind);

it('reads only named development archives', () => {
  expect(() => archive('output/other/replay.ndjson.gz')).toThrow('development');
  expect(() => archive('docs/reports/smart-affordable/../x/replay.ndjson.gz')).toThrow('development');
});

it('inverts the purchase fee without changing the pool input', () => {
  for (const gross of [units('1.09'), units('1.18'), 1000n, 1_150_000_000_000_000_000n])
    expect(netInput(grossInput(netInput(gross)))).toBe(netInput(gross));
  expect(grossInput(netInput(1_150_000_000_000_000_000n))).toBe(1_150_000_000_000_000_000n);
  expect(() => grossInput(0n)).toThrow();
});

it('reprices receipts, names each failure and rejects altered ones', () => {
  const { replay } = pick('hour')[0].trial;
  const terms = { depth: replay.schedule.depth, haircut: replay.schedule.haircut, carry: replay.carry };
  const all = replay.outcomes.flatMap((g) => g.traces.map((o) => ({ o, tape: tapes.get(g.startMs)! })));
  const causes = all.map(({ o, tape }) => receiptCause(o, tape, terms));
  expect(causes.filter(Boolean)).toHaveLength(all.filter(({ o }) => o.status === 'failed').length);
  const { o, tape } = all.find((r) => r.o.status === 'filled')!;
  const change = (part: Partial<Receipt>) => () => receiptCause({ ...o, ...part }, tape, terms);
  expect(change({ fee: '1' })).toThrow();
  expect(change({ minimum: String(BigInt(o.minimum) + 1n) })).toThrow('Signed minimum');
  expect(change({ status: 'failed' })).toThrow();
  expect(change({ inclusionX: String(BigInt(o.inclusionX) + 1n) })).toThrow();
});

it('balances every wallet from its lots', () => {
  for (const { trial } of [...pick('hour'), ...pick('normal')]) {
    const lots = ledgerLots(trial.replay, tapes);
    const orders = trial.replay.outcomes.flatMap((g) => g.traces);
    const charges = orders.filter((o) => o.status !== 'pending').length;
    const cash = orders.reduce((s, o) => {
      if (o.status !== 'filled') return s;
      return o.side === 'sell' ? s + BigInt(o.output!) : s - grossInput(BigInt(o.input));
    }, 0n);
    expect(lots.reduce((s, l) => s + l.net, 0n)).toBe(cash - BigInt(charges) * NETWORK);
    const table = ledgerTable(lots, [...tapes.keys()]);
    expect(table.table.reduce((s, r) => s + r.lots, 0)).toBe(lots.length);
    expect(lots.every((l) => !l.spare || l.dual)).toBe(true);
  }
});

it('counts causes and conditional attempts consistently', () => {
  const replays = pick('primary').map((r) => r.trial.replay);
  const f = ledgerFailures(replays, tapes);
  const orders = replays.flatMap((r) => r.outcomes.flatMap((g) => g.traces));
  expect(f.orders + f.pending).toBe(orders.length);
  expect(f.buyDelay + f.buyPeer + f.saleDelay + f.salePeer).toBe(orders.filter((o) => o.status === 'failed').length);
  expect(f.attempts.reduce((s, a) => s + a.missed, 0)).toBe(f.saleDelay + f.salePeer);
  expect(f.beyondLife.failed).toBeGreaterThanOrEqual(f.buyDelay + f.saleDelay);
  expect(f.lateOrders).toBe(orders.filter((o) => o.status !== 'pending' && o.due - o.quotedAt === HOUR).length);
});

it('explains every one-hour first lot by the enumerated rule or a queue refusal', () => {
  for (const { trial } of pick('hour')) {
    const m = matchFirstLots(trial, grants, tapes);
    expect(m.lots).toBeGreaterThan(0);
    expect(m.same + m.refused).toBe(m.lots);
  }
  expect(ledgerDelay('hour')).toBe(GRID.hour);
  expect(ledgerDelay('slow')).toBe(GRID.ten);
  expect(ledgerDelay('normal')).toBe(GRID.minute);
  expect(() => ledgerDelay('mixed')).toThrow();
});
