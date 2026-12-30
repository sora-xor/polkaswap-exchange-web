/** Independently test the retrospective receipt and opportunity-cost accounting. */
import { readFileSync } from 'node:fs';
import { describe, it, expect, vi } from 'vitest';
import { cadenceAudit, cashFlows, quotedCredit } from '../../../../scripts/bots/smart-cadence-audit';
import { units } from '../../../../scripts/bots/smart-validation-replay';

vi.unmock('@/lib/substrate/sdk/assets/consts');

describe('Smart timing receipt audit', () => {
  it('charges on the input leg for a purchase and the output leg for a sale, then floors the haircut', () => {
    const rate = 10n ** 19n;
    // Buy pays 90 net, yielding 90. Sale grosses 100 then pays 10. Both finish at 89.
    expect(quotedCredit('buy', 100n, 10n, 100n, rate, 50n)).toBe(89n);
    expect(quotedCredit('sell', 100n, 200n, 100n, rate, 50n)).toBe(89n);
    expect(quotedCredit('buy', 1n, 10n, 100n, rate, 50n)).toBe(0n);
    expect(() => quotedCredit('sell', 10n, 0n, 100n, rate, 50n)).toThrow();
  });
  it('reconciles cash and DAI exactly with paid failures and no imaginary sale', () => {
    const common = { timestamp: 0, fee: '0.1', price: '1', pnlPercent: '0', impactPercent: '1', swapFeeXor: '0.01' };
    const sample: Parameters<typeof cashFlows>[0] = {
      fills: [
        { ...common, side: 'buy', input: '1.2', output: '4.2' },
        { ...common, side: 'sell', input: '3', output: '1' },
      ],
      failed: [{ timestamp: 0, decisionAt: 0, quotedAt: 0, fee: '0.1', side: 'sell', reason: 'slippage' }],
      heldDai: '1.2',
    };
    expect(cashFlows(sample)).toEqual({
      buys: units('1.2'),
      sales: units('1'),
      fees: units('0.2'),
      failedFees: units('0.1'),
      cash: units('-0.5'),
    });
    expect(() => cashFlows({ ...sample, heldDai: '0' })).toThrow();
  });
  it('checks every signed minimum, paid failure and wait against exact hourly reserves', () => {
    const audit = cadenceAudit();
    expect(audit).toEqual(JSON.parse(readFileSync('docs/reports/smart-cadence/audit.json', 'utf8')));
    const delayed = audit.find((a) => a.scenario === 'delay')!;
    const waits = delayed.observations.filter((e) => e.action === 'wait');
    expect(waits.filter((e) => e.status === 'failed')).toHaveLength(9);
    expect(waits.filter((e) => e.status === 'filled')).toHaveLength(6);
    const active = audit.find((a) => a.scenario === 'delayHalf')!.observations;
    expect(active.filter((e) => e.status === 'pending')).toHaveLength(1);
    expect(active.filter((e) => e.resized && e.action === 'submit')).toHaveLength(1);
  });
});
