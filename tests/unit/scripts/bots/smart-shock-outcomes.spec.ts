// @vitest-environment node
/** Marker translation must not change signed offers or fee-only accounting. */
import { it, expect } from 'vitest';
import { shockAccount } from '../../../../scripts/bots/smart-shock-outcomes';
type Trace = Parameters<typeof shockAccount>[1];

it('preserves the original shock order and rejects incorrect comparison labels', () => {
  const h = 3600000,
    terms = { at: h, fee: '100000000000000000', input: '1000000000000000000', minimum: '10000000000000000000' };
  const t: Trace = {
    arm: 'shockEntry',
    startMs: 0,
    panel: 'older',
    phase: 0,
    scenario: 'delay',
    heldDai: '0',
    history: [],
    events: [{ ...terms, action: 'submit', side: 'buy' }],
    decisions: [
      {
        ...terms,
        action: 'opening',
        admitted: true,
        timing: { state: 'shock' },
        shock: { mode: 'shockEntry', add: true, veto: false },
      },
    ],
    fills: [],
    failed: [{ timestamp: h * 2, quotedAt: h, side: 'buy', fee: '0.1', reason: 'slippage' }],
  };
  const original = structuredClone(t);
  expect(shockAccount('shockEntry', t, '-0.1')).toMatchObject({
    t: { arm: 'shockEntry' },
    grant: { cashXor: '-0.1', feesXor: '0.1' },
    first: { added: true, round: { firstBid: 'failed' } },
  });
  expect(t).toEqual(original);
  expect(() => shockAccount('screen', t, '-0.1')).toThrow();
  expect(() => shockAccount('shock', { ...t, arm: 'shock' }, '-0.1')).toThrow();
  t.decisions[0].shock!.mode = 'shockRisk';
  expect(() => shockAccount('shockRisk', { ...t, arm: 'shockRisk' }, '-0.1')).toThrow();
});
