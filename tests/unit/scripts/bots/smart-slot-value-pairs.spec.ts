// @vitest-environment node
/** Synthetic paired replays. No market or archived policy data are loaded. */
import { expect, it, vi } from 'vitest';
import { firstTrial } from '../../../../scripts/bots/smart-first-group-study';
import { auditQueue } from '../../../../scripts/bots/smart-queue-audit';
import { queueStudy } from '../../../../scripts/bots/smart-queue-study';
import { matchedReplay, priorBids, verifyPairs } from '../../../../scripts/bots/smart-slot-value-pairs';

vi.mock('../../../../scripts/bots/smart-validation-replay', () => ({ HOUR: 3600000, HOURS: 336 }));
vi.mock('../../../../scripts/bots/smart-first-group-study', () => ({ firstTrial: vi.fn() }));
vi.mock('../../../../scripts/bots/smart-queue-audit', () => ({ auditQueue: vi.fn() }));
vi.mock('../../../../scripts/bots/smart-queue-study', () => ({ queueStudy: vi.fn() }));

const hour = 3600000,
  duration = 336 * hour;
const current = { startMs: 2 * duration, panel: 'older', phase: 0 };
const startMs = current.startMs;
const at = startMs + hour;
type Inputs = Parameters<typeof matchedReplay>;
type Grant = Inputs[5]['replay']['outcomes'][number];

/** An earlier wallet has one failed purchase and one fill in reverse array order. */
function previous(): Grant {
  return {
    startMs: duration,
    rows: [{ ...current, startMs: duration, accepted: true }],
    traces: [
      { wallet: 0, quotedAt: duration + 30, due: duration + 40, side: 'buy', status: 'filled' },
      { wallet: 0, quotedAt: duration + 10, due: duration + 20, side: 'buy', status: 'failed' },
      { wallet: 0, quotedAt: duration + 50, due: duration + 60, side: 'sell', status: 'filled' },
      { wallet: 0, quotedAt: startMs - hour - 1, due: startMs - 1, side: 'buy', status: 'pending' },
    ],
  } as Grant;
}

/** A sale signed before the slot settles after it at a different price. */
function pair() {
  const header = { schedule: { users: 5 }, carry: false, mode: 'spaced' };
  const sale = { wallet: 0, side: 'sell', quotedAt: at - 10, due: at + 20, minimum: '1', output: '4' };
  const rows = [{ ...current, accepted: true }];
  const check = { ...current, advanced: true, wallet: 1, at };
  const grant = { startMs, rows, traces: [sale, { wallet: 1, side: 'buy', quotedAt: at, due: at + 30 }] };
  const control = { checks: [check], replay: { ...header, outcomes: [previous(), grant] } } as Inputs[5];
  const blocked = {
    policy: 'guard',
    denials: [],
    replay: { ...header, outcomes: [{ startMs, rows, traces: [{ ...sale, output: '5' }] }] },
  } as unknown as ReturnType<typeof queueStudy>;
  return { control, blocked };
}

it('uses only reconciled previous buys in the same panel, phase and wallet', () => {
  const prior = previous();
  const later: Grant = {
    startMs: duration + 1,
    traces: [],
    get rows(): never {
      throw Error('unexpired');
    },
  };
  const history = priorBids([prior, later], current, 0);
  expect(history).toEqual([
    { headAt: duration + 10, includedAt: duration + 20, knownAt: duration + 20 + hour, failed: true },
    { headAt: duration + 30, includedAt: duration + 40, knownAt: duration + 40 + hour, failed: false },
  ]);
  expect(Object.isFrozen(history)).toBe(true);
  expect(priorBids([prior], current, 1)).toEqual([]);
  expect(priorBids([prior], { ...current, phase: 1 }, 0)).toEqual([]);
  expect(priorBids([prior], { ...current, panel: 'recent' }, 0)).toEqual([]);
  expect(priorBids([prior], { ...current, startMs: startMs + 40 }, 0)).toEqual([]);
  expect(priorBids([prior], { ...current, startMs: startMs - 1 }, 0)).toEqual([]);
});

it('rejects overlapping bids and receipts beyond the final close', () => {
  const prior = previous();
  prior.traces[0].quotedAt = duration + 20;
  expect(() => priorBids([prior], current, 0)).toThrow();
  prior.traces[0].quotedAt = duration + 30;
  prior.traces[0].due = startMs - hour + 1;
  expect(() => priorBids([prior], current, 0)).toThrow();
});

it('compares prior commitments and permits their later outcomes to differ', () => {
  const { control, blocked } = pair();
  verifyPairs(control, blocked);
  expect(auditQueue).toHaveBeenCalledWith(blocked.replay, blocked.denials);
  const paired = blocked.replay.outcomes[0];
  paired.traces[0].minimum = '2';
  expect(() => verifyPairs(control, blocked)).toThrow();
  paired.traces[0].minimum = '1';
  paired.traces.push(control.replay.outcomes[1].traces[1]);
  expect(() => verifyPairs(control, blocked)).toThrow('Disabled watch still signed');
});

it('requires a single matched grant per early order and the identical delay schedule', () => {
  const { control, blocked } = pair();
  blocked.replay.schedule = { ...blocked.replay.schedule, seed: 1 };
  expect(() => verifyPairs(control, blocked)).toThrow();
  blocked.replay.schedule = control.replay.schedule;
  control.checks.push(control.checks[0]);
  expect(() => verifyPairs(control, blocked)).toThrow();
  control.checks.pop();
  blocked.replay.outcomes = [];
  expect(() => verifyPairs(control, blocked)).toThrow();
});

it('restores original wallet histories for both arms and skips unexercised grants', () => {
  const { control, blocked } = pair();
  const restricted = { ...control, replay: { ...control.replay, outcomes: control.replay.outcomes.slice(1) } };
  vi.mocked(firstTrial).mockReturnValueOnce({ trial: restricted, probes: [] });
  vi.mocked(queueStudy).mockReturnValueOnce(blocked);
  const run = vi.fn();
  const market = { grants: [{ ...current, startMs: duration }, current] } as Inputs[2];
  const design = { ...blocked.replay, policy: blocked.policy };
  expect(matchedReplay(vi.fn(), run, market, design, [], control)).toBe(blocked);
  for (const [, ledger, subset] of [vi.mocked(firstTrial).mock.calls[0], vi.mocked(queueStudy).mock.calls[0]]) {
    expect(subset.grants).toEqual([current]);
    const args = [
      { timestamps: [startMs] },
      {},
      0,
      1,
      {},
      undefined,
      undefined,
      { patience: true, bidObservations: ['stale'] },
    ] as unknown as Parameters<typeof ledger>;
    ledger(...args);
    ledger(...args);
  }
  expect(run.mock.calls.map((args) => args[7])).toEqual(
    [0, 1, 0, 1].map((w) => ({ patience: true, bidObservations: priorBids([previous()], current, w) }))
  );
});
