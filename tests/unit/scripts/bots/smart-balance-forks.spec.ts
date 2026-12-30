// @vitest-environment node
/** Independent paired labels, including failed receipts with no sale proceeds. */
import { readFileSync } from 'node:fs';
import { it, expect } from 'vitest';
import { balanceReceipts, gradeBalances, type balanceForks } from '../../../../scripts/bots/smart-balance-forks';
import type { remainderForks } from '../../../../scripts/bots/smart-remainder-forks';
import { HOUR, units } from '../../../../scripts/bots/smart-validation-replay';

const at = 600 * HOUR;
const state = {
  at,
  remainingMs: 12 * HOUR,
  held: String(units('4')),
  basis: String(units('3')),
  fee: String(units('0.1')),
  failed: String(units('0.1')),
};
const quote = (h: number) => ({
  side: 'sell' as const,
  action: 'submit' as const,
  at: at + h * HOUR,
  fee: state.fee,
  input: String(units('2')),
  minimum: String(units('2')),
  originalTarget: String(units('1.2')),
});
const receipt = (h: number) => ({
  quotedAt: at + h * HOUR,
  timestamp: at + (h + 1) * HOUR,
  fee: '0.1',
  side: 'sell' as const,
});
const fill = (h: number) => ({ ...receipt(h), input: '2', output: '2', partial: h === 0 });
const miss = (h: number, reason = 'slippage') => ({ ...receipt(h), reason });
const price = (time: number) => units(time === at + 3 * HOUR ? '1.9' : '2');
const label = (hours: number[], receipts: Parameters<typeof balanceReceipts>[3], forced?: number) =>
  balanceReceipts(state, units('0.1'), hours.map(quote), receipts, price, forced);

it('charges the initial fee, sale fees and forced or natural balance failure exactly once', () => {
  const actual = label([0, 2, 4], [fill(0), miss(2), fill(4)]);
  const forced = label([0, 2, 4], [fill(0), miss(2, 'failed'), fill(4)], at + 2 * HOUR);
  for (const result of [actual, forced]) {
    expect(result).toMatchObject({
      closed: true,
      profit: true,
      recovered: true,
      firstFill: true,
      firstBalance: 2,
      firstBalanceMiss: true,
      misses: 1,
      balanceMisses: 1,
      balanceFeesXor: '0.1',
      cashXor: '0.6',
      heldDai: '0',
      msToCloseOrLimit: 5 * HOUR,
    });
    expect(result.attempts.map((r) => r.cashXor)).toEqual(['-1.2', '-1.3', '0.6']);
  }
  expect(forced.attempts[1].state).toBe('forced miss');
  expect(actual.attempts[1].state).toBe('paid miss');
});
it('keeps an unobserved final order separate from a forced miss and rejects a mismatched price or clock', () => {
  const pending = label([0, 11], [fill(0)]);
  expect(pending).toMatchObject({
    firstBalance: null,
    misses: 0,
    firstBalanceMiss: false,
    staged: true,
    heldDai: '2',
    cashXor: '-1.2',
    closed: false,
  });
  expect(pending.attempts[1]).toMatchObject({ state: 'pending', inclusionXor: null });
  expect(() => label([0, 11], [fill(0), fill(11)])).toThrow();
  expect(() => label([0, 2], [fill(0), fill(2)])).toThrow();
  expect(() => label([0, 2], [fill(0), miss(2, 'failed')])).toThrow();
  expect(() => label([0, 1], [fill(0), fill(1)])).toThrow();
  expect(() => label([0, 2], [fill(0), miss(2)], at + 4 * HOUR)).toThrow();
});
it('separates profitable recovery after the first miss from eventual closure after a later failure', () => {
  const result = balanceReceipts(
    state,
    units('0.1'),
    [quote(0), quote(4), quote(6)],
    [fill(0), miss(4, 'failed'), fill(6)],
    price,
    at + 4 * HOUR
  );
  expect(result).toMatchObject({ recovered: true, misses: 1, profit: true });
  const unpaid = balanceReceipts(
    state,
    units('0.1'),
    [quote(0), quote(4)],
    [fill(0), miss(4, 'failed')],
    price,
    at + 4 * HOUR
  );
  expect(unpaid).toMatchObject({
    firstBalanceMiss: true,
    recovered: false,
    profit: false,
    heldDai: '2',
    cashXor: '-1.3',
  });
  expect(gradeBalances([]).ordinary.byHour.base).toBeNull();
});

it('reproduces Replacement lot outcomes and recomputes grades, including conditional denominators and unseen hours', () => {
  const read = (study: string) => JSON.parse(readFileSync('docs/reports/smart-' + study + '/forks.json', 'utf8'));
  const old: ReturnType<typeof remainderForks> = read('remainder'),
    data: ReturnType<typeof balanceForks> = read('balance');
  expect(data.map((d) => d.depth)).toEqual([25, 33]);
  for (const [i, d] of data.entries()) {
    expect(d.rows.length).toBeGreaterThan(0);
    const originals = old[i].rows;
    expect(d.rows.map((r) => [r.startMs, r.at])).toEqual(originals.map((r) => [r.startMs, r.at]));
    expect(d.all).toEqual(gradeBalances(d.rows));
    expect(d.changed).toEqual(gradeBalances(d.rows.filter((r) => r.forecast.changed)));
    expect(d.robust).toEqual(gradeBalances(d.rows.filter((r) => r.forecast.robust)));
    for (const [j, r] of d.rows.entries()) {
      expect(r.base.ordinary).toMatchObject(originals[j].base.expiry);
      expect(r.selected).toEqual(r.forecast.robust ? r.alternative : r.base);
      expect(r.forecast.robust).toBe(r.forecast.ordinary.pass && r.forecast.stress.pass);
      expect(r.forecast.indices.length).toBeGreaterThan(0);
      for (const arm of [r.base, r.alternative, r.selected]) {
        const ord = arm.ordinary,
          stress = arm.stress;
        expect(stress.firstBalance).toBe(ord.firstBalance);
        expect(stress.firstFill).toBe(ord.firstFill);
        if (ord.firstBalance === null) expect(stress).toEqual(ord);
        else expect(stress.attempts.filter((o) => o.state === 'forced miss')).toHaveLength(1);
        for (const out of [ord, stress]) {
          expect(out.recovered).toBe(out.profit && out.firstBalanceMiss);
          expect(out.profit).toBe(out.closed && units(out.cashXor) > 0n);
          expect(out.balanceMisses).toBeLessThanOrEqual(out.misses);
          expect(out.attempts.at(-1)?.cashXor).toBe(out.cashXor);
        }
      }
    }
    for (const mode of ['ordinary', 'stress'] as const) {
      const supported = d.rows.filter(
        (r) => r.base[mode].firstBalanceMiss && r.forecast[mode].base?.recoveryGivenMissBps !== null
      );
      const conditional = d.all[mode].byOrder.base?.recoveryGivenMiss;
      expect(conditional?.orders ?? 0).toBe(supported.length);
      if (supported.length)
        expect(conditional?.observedBps).toBe(
          Math.floor((10000 * supported.filter((r) => r.base[mode].profit).length) / supported.length)
        );
      expect(d.all[mode].omitHour).toHaveLength(new Set(d.rows.map((r) => r.at)).size);
    }
  }
});
