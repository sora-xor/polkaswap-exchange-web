// @vitest-environment node
/** Distinguish never signing, paying for a failed bid, and holding unsold DAI. */
import { expect, it } from 'vitest';
import { afterWait, waitOutcomes } from '../../../../scripts/bots/smart-requote-outcomes';
import { HOUR } from '../../../../scripts/bots/smart-validation-replay';

type Grant = Parameters<typeof afterWait>[0];
type Trace = Grant['traces'][number];
const event = { startMs: HOUR, wallet: 0, at: 2 * HOUR, net: 9940n };

/** Synthetic logs use tiny base units so every change in charges is observable. */
function grant(...traces: Trace[]): Grant {
  return { startMs: HOUR, rows: [{ accepted: true }], traces } as Grant;
}
function order(
  side: 'buy' | 'sell',
  h: number,
  status: Trace['status'],
  input: string,
  output: string | null = null
): Trace {
  return { side, wallet: 0, quotedAt: h * HOUR, due: h * HOUR + 60000, status, input, output, fee: '100' } as Trace;
}
const buy = order('buy', 3, 'filled', '9940', '50');
it('keeps a missing signature at zero and charges a failed replacement exactly once', () => {
  expect(afterWait(grant(), event)).toMatchObject({
    outcome: 'unsigned',
    cash: 0n,
    input: null,
    signMs: null,
    deadline: 334 * HOUR,
  });
  expect(afterWait(grant(order('buy', 3, 'failed', '9941'), { ...buy, quotedAt: 6 * HOUR }), event)).toMatchObject({
    outcome: 'failed',
    cash: -100n,
    charges: 1,
    signMs: HOUR,
    fillMs: null,
    size: 'larger',
  });
  expect(afterWait(grant(order('buy', 3, 'pending', '9939')), event)).toMatchObject({
    outcome: 'pending',
    charges: 0,
    cash: 0n,
    size: 'smaller',
  });
});
it('attributes partial proceeds and retry fees to the first cycle only', () => {
  const miss = order('sell', 5, 'failed', '50'),
    part = order('sell', 6, 'filled', '25', '4900');
  const result = (last: Trace) => afterWait(grant(buy, miss, part, last, order('buy', 9, 'failed', '10000')), event);
  // Both 10000 and 10001 map to 9940 net. Report the higher debit.
  expect(result(order('sell', 8, 'pending', '25'))).toMatchObject({ cash: -5401n, charges: 3, outcome: 'open' });
  expect(result(order('sell', 8, 'filled', '25', '5501'))).toMatchObject({
    cash: 0n,
    charges: 4,
    outcome: 'nonpositive',
  });
  expect(result(order('sell', 8, 'filled', '25', '5502'))).toMatchObject({
    cash: 1n,
    charges: 4,
    outcome: 'positive',
    size: 'same',
    fillMs: HOUR + 60000,
  });
});
it('scores both forecasts on the same purchases while retaining idle sessions in signing risk', () => {
  const trial = {
    mode: 'shadow',
    policy: 'guard',
    replay: { outcomes: [grant(buy)] },
    checks: [],
    denials: [],
  } as unknown as Parameters<typeof waitOutcomes>[0][number];
  const depth = { delta: '9' };
  const forecast = {
    paths: 2,
    advance: false,
    variable: {
      sizes: { unsigned: 1, larger: 0, smaller: 0, same: 1, meanInput: '10000', meanSignMs: HOUR },
      full: depth,
      half: depth,
    },
    fixed: {
      sizes: { unsigned: 0, larger: 0, smaller: 0, same: 2, meanInput: '10000', meanSignMs: 2 * HOUR },
      full: depth,
      half: depth,
    },
  };
  trial.checks.push({
    ...event,
    advanced: false,
    input: '10000',
    forecast,
  } as unknown as (typeof trial.checks)[number]);
  const idle = structuredClone(trial);
  idle.replay.outcomes[0].traces = [];
  const scored = waitOutcomes([trial, idle]);
  expect(scored.variable).toMatchObject({ signed: 1, comparable: 1, signBrier: 0.25, meanAbsoluteSignHoursError: 0 });
  expect(scored.fixed).toMatchObject({ signBrier: 0.5, meanAbsoluteSignHoursError: 1 });
  expect(scored.watches.all).toMatchObject({ unsigned: 1, signed: 1, filled: 1, open: 1 });
  expect(() => waitOutcomes([{ ...trial, mode: 'active' }])).toThrow();
  expect(() => afterWait(grant(buy), { ...event, at: buy.quotedAt })).toThrow();
});
