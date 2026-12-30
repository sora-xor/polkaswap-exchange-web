// @vitest-environment node
/** The diagnostic uses isolated, synthetic books only. */
import { expect, it } from 'vitest';
import { NETWORK } from '../../../../scripts/bots/smart-dual-margin-model';
import { idleOpportunities, isolatedCycle } from '../../../../scripts/bots/smart-cycle-opportunity';
import type { CycleDecision } from '../../../../scripts/bots/smart-cycle-study';
import { CAPITAL, HOUR, HOURS, PRIOR, units, xor } from '../../../../scripts/bots/smart-validation-replay';

const t = units('100'),
  net = units('0.994');
const timestamps = Array.from({ length: PRIOR + HOURS }, (_, i) => (i + 1) * HOUR);
const base = Array<bigint>(timestamps.length).fill(t);
const startMs = timestamps[PRIOR],
  at = startMs + 30000;
const d: CycleDecision = {
  startMs,
  at,
  wallet: 0,
  source: 'extra',
  cash: String(CAPITAL),
  available: String(units('2')),
  gross: String(units('1')),
  held: String((((net * t) / (t + net)) * 199n) / 200n),
  x: String(t),
  t: String(t),
  signed: false,
  forecast: { horizon: 4, reason: 'expiry', add: false, avoid: false },
};

/** Each requested hour is an isolated dip to half the initial DAI per XOR. */
function history(...hours: number[]) {
  return { timestamps, xorReserves: base.map((x, i) => (hours.includes(i - PRIOR) ? 2n * x : x)), tokenReserves: base };
}

it('charges a failed purchase, preserves an open lot and respects exact sale expiry', () => {
  expect(isolatedCycle(d, history(1))).toMatchObject({ reason: 'miss', cash: -NETWORK, failures: 1 });
  const late = isolatedCycle(d, history(HOURS - 2, HOURS - 1));
  expect(late).toMatchObject({ reason: 'open', cash: -units('1') - NETWORK });
  expect(isolatedCycle(d, history(HOURS - 3, HOURS - 2))).toMatchObject({
    reason: 'closed',
    dual: true,
    recovered: true,
  });
  expect(() => isolatedCycle({ ...d, signed: true }, history())).toThrow();
});

it('excludes an immediate retry, permits delayed reconfirmation and charges each fee', () => {
  const immediate = isolatedCycle(d, history(2, 3));
  const failed = isolatedCycle(d, history(2, 4, 5));
  const retry = isolatedCycle(d, history(2, 4, 5, 6));
  expect(immediate).toMatchObject({ reason: 'closed', dual: true, buffered: true });
  expect(failed.reason).toBe('open');
  expect(retry).toMatchObject({ reason: 'closed', failures: 1, cash: immediate.cash - NETWORK });
  expect(isolatedCycle({ ...d, available: String(2n * NETWORK) }, history(2, 4, 5, 6))).toMatchObject({
    reason: 'open',
    cash: -units('1') - 2n * NETWORK,
  });
  expect(isolatedCycle(d, history(2, 3, HOURS - 1)).dual).toBe(false);
});

it('counts duplicate clocks by group but distinct opportunities by hour', () => {
  const market = history(2, 3);
  const rows = [
    { startMs, offers: [d], market },
    { startMs, offers: [d], market },
    { startMs, offers: [], market },
  ];
  const [r] = idleOpportunities(rows);
  expect(r).toMatchObject({
    groups: 3,
    withOffer: 2,
    withDual: 2,
    withBuffer: 2,
    hours: 1,
    dualHours: 1,
    firstCashXor: xor(2n * isolatedCycle(d, market).cash),
  });
});
