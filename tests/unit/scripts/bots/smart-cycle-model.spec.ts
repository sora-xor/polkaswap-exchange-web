// @vitest-environment node
/** Exact unit checks on synthetic paired paths. */
import { expect, it } from 'vitest';
import { cycleAction, cycleEvidence, cycleForecast, surplus } from '../../../../scripts/bots/smart-cycle-model';
import { NETWORK, type Bid } from '../../../../scripts/bots/smart-dual-margin-model';
import { CAPITAL, PRIOR, HOUR, units } from '../../../../scripts/bots/smart-validation-replay';

const one = units('1'),
  reserve = units('100'),
  net = units('0.994');
const bid: Bid = {
  cash: CAPITAL,
  available: units('2'),
  capitalX: reserve,
  capitalT: reserve,
  gross: one,
  held: (((net * reserve) / (reserve + net)) * 199n) / 200n,
  timeLeftMs: 8 * HOUR,
};
const flat = Array<bigint>(PRIOR + 1).fill(reserve);
const lot = { origin: 0, filled: true, sale: { cash: one, hours: 3, failures: 0, sold: true } };

it('caps surplus at lot proceeds and rounds the required balance up to a whole base unit', () => {
  expect(surplus({ ...bid, cash: 2n * CAPITAL }, one, 1n, 1n)).toBe(one);
  expect(surplus(bid, one, 11n, 10n)).toBe(0n);
  expect(surplus(bid, one, 10n, 9n)).toBe(-111111111111111112n);
  expect(surplus({ ...bid, cash: CAPITAL - NETWORK }, one, 1n, 2n)).toBe(one - NETWORK);
  expect(() => surplus(bid, one, 0n, 1n)).toThrow();
});

it('separates immediate wins, terminal recoveries, reversals and unconfirmed spikes', () => {
  const score = (xs: bigint[]) => cycleEvidence(bid, xs, flat, [lot]);
  expect(score(flat)).toMatchObject({
    atSale: 1,
    direct: 1,
    recovered: 0,
    confirmed: 1,
    buffered: 1,
    score: String(one),
  });
  const dip = flat.with(3, 2n * reserve);
  expect(score(dip)).toMatchObject({ atSale: 0, direct: 0, recovered: 1, confirmed: 1 });
  expect(score(dip.with(7, 2n * reserve))).toMatchObject({ recovered: 1, confirmed: 0, score: '0' });
  expect(score(flat.with(8, 2n * reserve))).toMatchObject({ atSale: 1, direct: 0, recovered: 0, score: '0' });
  expect(score(flat.with(8, units('110'))).direct).toBe(0);
  expect(score(flat.with(8, units('109.5')))).toMatchObject({ direct: 1, buffered: 0, score: String(units('0.05')) });
});

it('removes a common sale event even when buy origins are separated by a day', () => {
  const q = { ...bid, timeLeftMs: 30 * HOUR };
  const first = { ...lot, sale: { ...lot.sale, hours: 27 } },
    second = { ...lot, origin: 24 };
  const same = cycleEvidence(q, flat, flat, [first, second]);
  expect(same).toMatchObject({ score: String(2n * one), withoutDay: String(one), withoutSale: '0', add: false });
  expect(cycleEvidence(q, flat, flat, [lot, second]).add).toBe(true);
  expect(cycleEvidence(q, flat, flat, [lot, { ...second, origin: 23 }]).add).toBe(false);
  expect(() => cycleEvidence(q, flat, flat, [second, first])).toThrow();
});

it('charges misses once, penalizes an unsold lot and includes 24-hour windows ending inside gaps', () => {
  const miss = { ...lot, filled: false },
    loss = {
      origin: 30,
      filled: true,
      sale: { ...lot.sale, failures: 2, hours: 8, sold: false, cash: -one - 3n * NETWORK },
    };
  const s = cycleEvidence(bid, flat, flat, [miss, { ...lot, origin: 10 }, loss]);
  expect(s).toMatchObject({
    misses: 1,
    open: 1,
    retries: 2,
    cash: String(-4n * NETWORK),
    withoutDay: String(-one - 4n * NETWORK),
    add: false,
  });
  expect(cycleEvidence(bid, flat, flat, [miss, { ...miss, origin: 24 }]).avoid).toBe(true);
  expect(cycleEvidence(bid, flat, flat, [miss, { ...miss, origin: 23 }]).avoid).toBe(false);
});

it('requires historical coverage, omits the forming hour and collapses repeated observations', () => {
  const f = cycleForecast(bid, flat, flat);
  expect(f.full).toMatchObject({ paths: 1, open: 1 });
  expect(cycleForecast(bid, flat.with(PRIOR, 1n), flat.with(PRIOR, 1n))).toEqual(f);
  expect(cycleForecast({ ...bid, held: bid.held + 1n }, flat, flat).reason).toBe('unmatched');
  expect(cycleForecast({ ...bid, held: bid.held / 2n }, flat, flat).reason).toBe('unmatched');
  expect(cycleForecast({ ...bid, timeLeftMs: 5 * HOUR - 1 }, flat, flat).reason).toBe('expiry');
  expect(() => cycleForecast({ ...bid, available: 2n * NETWORK - 1n }, flat, flat)).toThrow();
});

it('admits distinct troughs followed by recovery only if both depths can settle', () => {
  const xs = flat.map((x, i) => (i % 30 >= 4 ? (x * 4n) / 5n : i % 30 >= 2 ? 2n * x : x));
  const result = cycleForecast(bid, xs, flat);
  expect(result.add).toBe(true);
  expect(result.half?.recovered).toBeGreaterThan(1);
  const ts = flat.map((_, i) => (i % 30 === 2 || i % 30 === 3 ? units('30') : reserve));
  const thin = cycleForecast(bid, xs, ts);
  expect(thin.full?.add).toBe(true);
  expect(thin.half?.open).toBeGreaterThan(0);
  expect(thin.add).toBe(false);
});

it('requires a deteriorating live minimum and adverse evidence on separate days for a veto', () => {
  const xs = flat.map((x, i) => (i % 30 === 0 ? x : 2n * x));
  const f = cycleForecast(bid, xs, flat);
  expect(f.full?.avoid).toBe(true);
  expect(f.avoid).toBe(false);
  expect(cycleForecast(bid, xs.with(PRIOR - 1, reserve - 1n * one), flat).avoid).toBe(true);
});

it('prices actual delayed retry costs, requires fresh confirmations and respects the fee budget', () => {
  const xs = flat.map((x, i) =>
    i % 30 >= 7 ? (x * 4n) / 5n : i % 30 === 3 ? (x * 5n) / 4n : i % 30 >= 2 ? 2n * x : x
  );
  const risk = cycleForecast(bid, xs, flat);
  const limited = cycleForecast({ ...bid, available: 2n * NETWORK }, xs, flat);
  expect(risk.full?.retries).toBeGreaterThan(1);
  expect(risk.full!.recovered).toBeGreaterThan(limited.full!.recovered);
  expect(limited.full!.open).toBeGreaterThan(0);
});

it('leaves ordinary orders alone absent a veto and never expands a shadow replay', () => {
  const yes = { add: true, avoid: false },
    no = { add: false, avoid: true };
  expect(cycleAction('shadow', 'extra', yes)).toBe(false);
  expect(cycleAction('screen', 'extra', yes)).toBe(true);
  expect(cycleAction('screen', 'extra', no)).toBe(false);
  for (const s of ['ordinary', 'incumbent'] as const) {
    expect(cycleAction('shadow', s, no)).toBe(true);
    expect(cycleAction('screen', s, no)).toBe(false);
    expect(cycleAction('screen', s, { ...yes, add: false })).toBe(true);
  }
});
