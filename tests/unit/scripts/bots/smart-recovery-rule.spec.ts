/** Synthetic size and utility comparisons using integer units only. */
import { describe, it, expect } from 'vitest';
import { recoveryDecision, recoveryOrder, recoverySizes } from '../../../../scripts/bots/smart-recovery-rule';
import type { RecoveryTerms } from '../../../../scripts/bots/smart-recovery-model';

const u = 10n ** 18n;
const fee = u / 10n;
const terms: RecoveryTerms = {
  x: 99n * u,
  t: 100n * u,
  available: 2n * u,
  maximum: 3n * u,
  ceiling: (1175n * u) / 1000n,
  lotCap: 10n * u,
  opening: true,
  gain: 0n,
  limitBps: 400n,
  remainingMs: 24 * 3600000,
  costs: { buyFee: fee, sellFee: fee, buyRate: 0n, sellRate: 0n, slip: 0n },
};
const options = (q: bigint, returns: bigint[], delayed = returns, shortfall = 0n, area = 0n) => ({
  q,
  paths: returns.map((v, i) =>
    [v, v, delayed[i], delayed[i]].map((net) => ({
      net,
      area,
      shortfall,
      hours: 1,
      open: 0,
      recovered: Number(net > 0n),
      failedBuys: 0,
      failedSells: 0,
    }))
  ),
});
describe('Smart projected buy decisions', () => {
  it('floors retry cash and rounds economic minimum upward on both approved grids', () => {
    const largerFee = { ...terms, costs: { ...terms.costs, buyFee: fee + 1n } };
    const sizes = recoverySizes(largerFee, 2n * u, 0n, false, 10n * u, 10n * u);
    const unit = (2n * u) / 25600n;
    expect(sizes).toEqual([terms.ceiling, (1079999999999999999n / unit) * unit, u + unit]);
    expect(recoverySizes(largerFee, 2n * u, 1600n, false, 10n * u, 10n * u)).toEqual([
      terms.ceiling,
      1075000000000000000n,
      1012500000000000000n,
    ]);
    expect(recoverySizes({ ...terms, ceiling: u }, 2n * u, 0n, false, 10n * u, 10n * u)).toEqual([u]);
  });
  it('preserves the ceiling when an advantage disappears on removal of one path', () => {
    const top = options(10n, [10n, 10n, 10n]);
    expect(recoveryDecision([top, options(9n, [10n, 10n, 11n])], 1n, 2n, 1n, 100n).amount).toBe(10n);
    expect(recoveryDecision([top, options(9n, [11n, 10n, 11n])], 1n, 2n, 1n, 100n).amount).toBe(9n);
  });
  it('values realized delay and the accumulated deficit, keeping the larger alternative on a tie', () => {
    const top = options(10n, [10n, 10n], [1n, 1n]);
    const safer = options(9n, [9n, 9n], [3n, 3n]);
    expect(recoveryDecision([top, safer], 1n, 4n, 1n, 100n).amount).toBe(10n);
    expect(recoveryDecision([top, safer], 3n, 4n, 1n, 100n).amount).toBe(9n);
    const loss = options(10n, [10n, 10n], [10n, 10n], 10n, 337n);
    expect(recoveryDecision([loss, options(9n, [8n, 8n]), options(8n, [8n, 8n])], 1n, 2n, 1n, 100n).amount).toBe(9n);
  });
  it('vetoes only when every branch and lot is unprofitable after removing its worst origin', () => {
    const lose = options(10n, [-1n, 0n, -1n]);
    expect(recoveryDecision([lose], 1n, 2n, 1n, 100n).amount).toBe(0n);
    expect(recoveryDecision([lose, options(9n, [-2n, -2n, -2n], [1n, 1n, -20n])], 1n, 2n, 1n, 100n).forecast.veto).toBe(
      false
    );
    expect(() => recoveryDecision([options(10n, [1n])], 1n, 2n, 1n, 100n)).toThrow();
  });
  it('does not reuse clock weights or decision history when memoizing the path simulation', () => {
    const x = Array<bigint>(503).fill(terms.x),
      y = Array<bigint>(503).fill(terms.t);
    const choose = () => recoveryOrder(terms, [terms.ceiling], x, y, 0, 0, 10n * u);
    const flat = choose();
    expect(flat.amount).toBe(0n);
    expect(recoveryOrder(terms, [terms.ceiling], x, y, 1, 3600000, 10n * u).forecast.lagMass).toBe('5400000');
    x[501] *= 3n;
    expect(choose().forecast.alternatives).not.toEqual(flat.forecast.alternatives);
    x[501] /= 3n;
    expect(choose()).toEqual(flat);
  });
});
