// @vitest-environment node
/** Marker translation must not change signed offers or fee-only accounting. */
import { it, expect } from 'vitest';
import { refreshAccount } from '../../../../scripts/bots/smart-refresh-outcomes';
type Trace = Parameters<typeof refreshAccount>[1];

it('preserves the original refresh order and rejects incorrect comparison labels', () => {
  const h = 3600000,
    terms = { at: h, fee: '100000000000000000', input: '1000000000000000000', minimum: '10000000000000000000' };
  const t: Trace = {
    arm: 'refreshEntry',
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
        refresh: { mode: 'refreshEntry', add: true, veto: false },
      },
    ],
    fills: [],
    failed: [{ timestamp: h * 2, quotedAt: h, side: 'buy', fee: '0.1', reason: 'slippage' }],
  };
  const original = structuredClone(t);
  expect(refreshAccount('refreshEntry', t, '-0.1')).toMatchObject({
    t: { arm: 'refreshEntry' },
    grant: { cashXor: '-0.1', feesXor: '0.1' },
    first: { added: true, round: { firstBid: 'failed' } },
  });
  expect(t).toEqual(original);
  expect(() => refreshAccount('screen', t, '-0.1')).toThrow();
  expect(() => refreshAccount('refresh', { ...t, arm: 'refresh' }, '-0.1')).toThrow();
  t.decisions[0].refresh!.mode = 'refreshRisk';
  expect(() => refreshAccount('refreshRisk', { ...t, arm: 'refreshRisk' }, '-0.1')).toThrow();
});
