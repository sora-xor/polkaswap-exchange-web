// @vitest-environment node
/** Fixed-receipt isolation for partial exits, losses and subsequent trades. */
import { expect, it } from 'vitest';
import { feeLots, lotSummary, realizedLot } from '../../../../scripts/bots/smart-affordable-lots';
import type { Arm, Offer } from '../../../../scripts/bots/smart-affordable-study';
import { NETWORK } from '../../../../scripts/bots/smart-dual-margin-model';
import { CAPITAL, units, xor } from '../../../../scripts/bots/smart-validation-replay';

const startMs = 99;
const offer: Offer = {
  wallet: 0,
  startMs,
  at: startMs,
  source: 'ordinary',
  cash: String(CAPITAL),
  available: String(units('2')),
  gross: String(units('1')),
  held: '100',
  x: '1',
  t: '1',
  signed: true,
  forecast: { reason: 'expiry', enter: false, horizon: 3 },
};
const buy = {
  side: 'buy' as const,
  input: String(units('0.994')),
  output: '100',
  minimum: '100',
  fee: String(NETWORK),
  sold: '0',
  wallet: 0,
  quotedAt: startMs,
  due: 100,
  quoteX: '1',
  quoteT: '1',
  inclusionX: '1',
  inclusionT: '1',
  status: 'filled' as const,
  collision: false,
  collisionMiss: false,
};
const sale = { ...buy, side: 'sell' as const, input: '50', output: String(units('0.75')) };
const spot = { startMs, initial: { x: '1', t: '1' }, end: { x: '1', t: '1' } };
const row = {
  startMs,
  rows: [],
  traces: [buy, { ...sale, status: 'failed' as const, output: null }, sale, sale, { ...buy, quotedAt: 112 }],
};

it('charges the partial fills and failed sale, isolates the next buy, and floors the strict fee maximum', () => {
  const lot = realizedLot(offer, row, spot);
  expect(lot).toMatchObject({
    first: true,
    closed: true,
    failures: 1,
    paid: 4,
    cash: units('0.5') - 4n * NETWORK,
    base: units('0.125') - 1n,
    retry: units('0.1') - 1n,
  });
  const second = realizedLot({ ...offer, at: 112 }, row, spot);
  expect(second).toMatchObject({ first: false, closed: false, paid: 1, cash: -units('1') - NETWORK, base: null });
  const total = lotSummary([lot, second]);
  expect(total.base.coverAllXor).toBeNull();
  expect(lotSummary([lot]).retry.coverAllXor).toBe(xor(lot.retry!));
  expect(total.base).toMatchObject({ impossible: 1, atActual: 1, coverHalfXor: xor(lot.base!) });
  expect(total.retry.atActual).toBe(0);
  expect(realizedLot(offer, row, { ...spot, end: { x: '2', t: '1' } }).base).toBeNull();
  expect(realizedLot({ ...offer, cash: String(CAPITAL - NETWORK) }, row, spot).base).toBe(
    (units('0.5') - NETWORK - 1n) / 4n
  );
  expect(realizedLot({ ...offer, available: String(4n * NETWORK) }, row, spot).base).toBe(NETWORK);
  expect(() => realizedLot({ ...offer, signed: false }, row, spot)).toThrow();
});

it('reconciles a pending bid and a paid miss without crediting either as a sale', () => {
  const missed = { ...buy, status: 'failed' as const, output: null };
  const pending = { ...buy, quotedAt: 112, status: 'pending' as const, output: null };
  const g = { ...row, traces: [missed, pending], rows: [{ cycles: 0, cashXor: xor(-NETWORK) }] };
  const arms = [{ trial: { replay: { outcomes: [g] } }, decisions: [offer, { ...offer, at: 112 }] }] as Arm[];
  const rates = new Map([[startMs, spot]]);
  const result = feeLots(arms, rates);
  expect(result.all).toMatchObject({
    orders: 2,
    closed: 0,
    failedBuys: 1,
    failures: 1,
    base: { impossible: 2, coverHalfXor: null },
  });
  expect(result.first.orders).toBe(1);
  expect(result.extra.orders).toBe(0);
  g.rows[0].cashXor = '0';
  expect(() => feeLots(arms, rates)).toThrow();
});
