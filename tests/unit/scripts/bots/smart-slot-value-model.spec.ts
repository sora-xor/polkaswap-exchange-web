// @vitest-environment node
/** Synthetic slot exposures and exact integer cash transfers. */
import { expect, it } from 'vitest';
import {
  continuationValue,
  slotBenefit,
  slotForecast,
  slotHistory,
} from '../../../../scripts/bots/smart-slot-value-model';
import { HOUR, HOURS } from '../../../../scripts/bots/smart-validation-replay';

type Sample = Parameters<typeof slotForecast>[1];
type Pair = Sample['pairs'][number];
type Grant = Parameters<typeof slotBenefit>[0];
const q = { elapsedMs: HOUR, estimateMs: 5000, input: 100n, minimum: 50n, x: 2000n, t: 1000n, fee: 2n };

/** A wallet uses its watch many hours after the proposed lot has closed. */
function pair(startMs: number, difference: bigint, checks = [0, 40 * HOUR]): Pair {
  return {
    ordinary: { users: 5, startMs, wallets: [] },
    checks,
    use: { regime: 'falling', elapsedMs: 40 * HOUR, difference },
  };
}

/** Two signers on separate dates. Each earns ten base units after both
 * fees. Their underlying purchases disappear in the disabled replay. */
function history(gain: bigint): Sample {
  const pairs = [pair(HOUR, gain), pair(HOUR + HOURS * HOUR, gain)];
  const buy = {
    side: 'buy' as const,
    wallet: 1,
    quotedAt: 40 * HOUR,
    due: 40 * HOUR + 5000,
    status: 'filled' as const,
    input: '100',
    minimum: '50',
    output: '50',
    fee: '2',
    sold: '0',
    quoteX: '2000',
    quoteT: '1000',
    inclusionX: '2000',
    inclusionT: '1000',
    collision: false,
    collisionMiss: false,
  };
  const sale = {
    ...buy,
    side: 'sell' as const,
    quotedAt: 41 * HOUR,
    due: 41 * HOUR + 5000,
    input: '50',
    minimum: '1',
    output: '114',
  };
  const history = pairs.map(({ ordinary }) => ({
    ...ordinary,
    wallets: [{ buy, sales: [sale], at: 40 * HOUR, value: gain }],
  }));
  return { history, pairs, users: 5, regimes: ['falling'] };
}

it('prices a slot through expiry after temporary contention has ended and rejects an exact tie', () => {
  expect(slotForecast(q, history(10n), 4)).toMatchObject({
    baseline: { reason: 'enter', cash: '10', displaced: '0' },
    temporary: '0',
    value: '10',
    increment: '0',
    reason: 'reserve',
  });
  expect(slotForecast(q, history(9n), 4)).toMatchObject({ increment: '1', reason: 'enter' });
  expect(slotForecast(q, history(11n), 4)).toMatchObject({ increment: '-1', reason: 'reserve' });
});

it('caps the chance at one slot and keeps fractions through the strict cash comparison', () => {
  expect(slotForecast(q, history(13n), 3)).toMatchObject({
    chanceBps: 7500,
    value: '9',
    increment: '0',
    reason: 'enter',
  });
  expect(slotForecast(q, history(13n), 5)).toMatchObject({ chanceBps: 10000, value: '13', reason: 'reserve' });
  expect(slotForecast(q, history(13n), 0)).toMatchObject({ value: '0', reason: 'enter' });
});

it('keeps zero-use groups, excludes ineligible directions and retains negative paired cash', () => {
  const rows = [pair(1, 100n), pair(2, -20n), pair(3, 90n), pair(4, 0n)];
  rows[2].use!.regime = 'range';
  delete rows[3].use;
  expect(continuationValue(rows, ['falling'], HOUR, 2).stats).toMatchObject({
    uses: 2,
    exposed: 16,
    positive: 1,
    chanceBps: 2500,
    value: '10',
    conditionalCash: '40',
    waitMs: 39 * HOUR,
  });
  expect(continuationValue([rows[1]], ['falling'], HOUR, 4).stats).toMatchObject({
    value: '0',
    conditionalCash: '-20',
  });
  expect(continuationValue(rows, [], HOUR, 2).stats).toMatchObject({ value: '0', uses: 0, chanceBps: 0 });
});

it('declines when comparable wallets are exhausted, apart from structurally unavailable slots', () => {
  const sample = history(10n);
  for (const p of sample.pairs) {
    delete p.use;
    p.checks = [1, 2, 3, 4, 5];
  }
  expect(slotForecast(q, sample, 3)).toMatchObject({ reason: 'unpriced', value: null });
  expect(slotForecast(q, sample, 0)).toMatchObject({ reason: 'enter', value: '0' });
  expect(slotForecast(q, { ...sample, regimes: [] }, 3)).toMatchObject({ reason: 'enter', value: '0' });
});

it('uses signed-free groups only, with a tie at the quote still eligible', () => {
  const sample = history(21n);
  sample.history[0].wallets[0].at = HOUR - 1;
  sample.pairs[1].checks[0] = HOUR;
  expect(slotForecast(q, sample, 1)).toMatchObject({ exposed: 5, uses: 1, value: '4' });
  sample.history[1].wallets[0].at = HOUR - 1;
  expect(slotForecast(q, sample, 1)).toMatchObject({ reason: 'unsupported', increment: null });
});

it('charges pending-buy contention on the disabled path and never double counts slot cash', () => {
  const sample = history(4n);
  sample.pairs[0].ordinary.wallets.push({ ...sample.history[0].wallets[0], at: HOUR + 5000, value: 10n });
  expect(slotForecast(q, sample, 4)).toMatchObject({ value: '4', temporary: '1', increment: '5', reason: 'enter' });
  expect(slotForecast({ ...q, estimateMs: HOUR }, sample, 4)).toMatchObject({
    value: '4',
    temporary: '5',
    increment: '1',
  });
  sample.pairs[0].ordinary.wallets[0].value = 12n;
  expect(slotForecast({ ...q, estimateMs: HOUR }, sample, 4)).toMatchObject({ reason: 'reserve', increment: '0' });
});

it('retains fee recovery and displacement prerequisites even with zero option cost', () => {
  const sample = history(1000n);
  for (const h of sample.history) h.wallets[0].at = HOUR;
  expect(slotForecast(q, sample, 0).reason).toBe('displaced');
  sample.history[0].wallets[0].sales = [];
  expect(slotForecast(q, sample, 0).reason).toBe('recovery');
  sample.history.pop();
  sample.pairs.pop();
  expect(slotForecast(q, sample, 0).reason).toBe('history');
});

it('rejects inconsistent watch counts, impossible exercise times and mismatched grants', () => {
  const x = pair(1, 0n);
  expect(() => continuationValue([x], ['falling'], HOUR, 6)).toThrow();
  expect(() => continuationValue([x], ['falling'], 41 * HOUR, 2)).toThrow();
  const sample = history(10n);
  sample.pairs.reverse();
  expect(() => slotForecast(q, sample, 1)).toThrow();
});

it('does not read overlapping, other-phase or other-panel outcome payloads', () => {
  const startMs = HOURS * HOUR;
  const scope = { startMs: 2 * startMs, panel: 'older', phase: 0 };
  const row = { ...scope, startMs, accepted: true, cashXor: '0' };
  const rows = Array.from({ length: 5 }, (_, wallet) => ({ ...row, wallet }));
  const enabled = { startMs, rows, traces: [] } as unknown as Grant;
  const disabled = structuredClone(enabled);
  disabled.rows[1].cashXor = '-0.000000000000000001';
  const other = {
    startMs: startMs - 2,
    rows: [{ ...row, startMs: startMs - 2, phase: 1 }],
    get traces(): never {
      throw Error('other phase');
    },
  };
  const later = {
    startMs: startMs + 1,
    get rows(): never {
      throw Error('overlap');
    },
  };
  const control = {
    replay: {
      schedule: { users: 5 },
      outcomes: [
        other,
        {
          startMs: startMs - 1,
          rows: [{ ...row, startMs: startMs - 1, panel: 'recent' }],
          get traces(): never {
            throw Error('other panel');
          },
        },
        enabled,
        later,
      ],
    },
    checks: [
      { startMs, at: startMs + HOUR, advanced: true, state: { regime: 'range' } },
      {
        startMs: startMs + 1,
        get at(): never {
          throw Error('future watch');
        },
      },
    ],
  } as unknown as Parameters<typeof slotHistory>[0];
  const blocked = { replay: { outcomes: [later, disabled] } } as unknown as Parameters<typeof slotHistory>[1];
  expect(slotHistory(control, blocked, [], scope).pairs).toMatchObject([{ use: { difference: 1n } }]);
  expect(slotHistory(control, blocked, [], { ...scope, startMs: scope.startMs - 1 }).pairs).toEqual([]);
  disabled.rows[0].wallet = 1;
  expect(() => slotBenefit(enabled, disabled)).toThrow();
});
