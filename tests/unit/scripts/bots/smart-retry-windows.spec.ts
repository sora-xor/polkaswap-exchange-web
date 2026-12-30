// @vitest-environment node
/** Verify paid-failure windows independently of the timing model. */
import { readFileSync } from 'node:fs';
import { it, expect } from 'vitest';
import { saleWindows, windowAudit } from '../../../../scripts/bots/smart-retry-windows';
import { toCodec } from '@/features/bot-trading/amounts';

const hour = 3600000;
const u = (v: string) => BigInt(toCodec(v, 18));

/** One failed sale, one payment for each leg, and a successful later retry. */
function sample(): Parameters<typeof saleWindows>[0] {
  const buy = {
    side: 'buy' as const,
    timestamp: hour,
    quotedAt: 0,
    fee: '0.1',
    input: '1',
    output: '10',
    swapFeeXor: '0',
  };
  const sale = { ...buy, side: 'sell' as const, timestamp: 10 * hour, quotedAt: 9 * hour, input: '10', output: '1.5' };
  return {
    arm: 'retry',
    panel: 'older',
    scenario: 'delayHalf',
    startMs: 0,
    phase: 0,
    heldDai: '0',
    fills: [buy, sale],
    failed: [{ timestamp: 3 * hour, quotedAt: 2 * hour, side: 'sell', fee: '0.1', reason: 'slippage' }],
    decisions: [{ at: 9 * hour, minimum: String(u('1.4')), projection: { action: 'advance', failures: 1 } }],
    events: [2, 9].map((h) => ({
      at: h * hour,
      action: 'submit',
      side: 'sell',
      fee: String(u('0.1')),
      minimum: String(u('1.4')),
      input: String(u('10')),
    })),
  };
}
const quote = (at: number) => {
  const h = at / hour;
  const out = ['0', '0', '1.4', '1.3', '1.2', '1.9', '1.3', '1.6', '1.4', '1.4', '1.5'][h] ?? '1';
  return { out: u(out), legal: h !== 5 };
};

it('assigns each held hour once and separates a paid fee from an unavailable quote', () => {
  const r = saleWindows(sample(), quote, u('0.1'));
  expect(r.tally).toEqual({
    exposed: 7,
    blocked: 1,
    unavailable: 1,
    unfunded: 0,
    belowCost: 1,
    feeBurden: 1,
    stale: 1,
    clearing: 2,
    taken: 1,
  });
  expect(r.actions.map((a) => [a.action, a.wouldClear])).toEqual([
    ['unchanged', false],
    ['advance', true],
  ]);
});

it('excludes the failure receipt and the final unobservable inclusion from a censored position', () => {
  const s = sample();
  s.fills.pop();
  s.events.pop();
  s.decisions = [];
  s.heldDai = '10';
  expect(saleWindows(s, quote, u('0.1')).tally).toMatchObject({ exposed: 333, unavailable: 2, taken: 0 });
});

it('rejects infeasible or inconsistent projected signatures and non-whole positions', () => {
  const s = sample();
  s.decisions[0].minimum = String(u('1.39'));
  expect(() => saleWindows(s, quote, u('0.1'))).toThrow();
  const split = sample();
  split.fills[1].partial = true;
  expect(() => saleWindows(split, quote, u('0.1'))).toThrow();
});

it('reconstructs observed exposure and action labels for every delayed development cohort', () => {
  const rows = windowAudit();
  expect(rows).toHaveLength(8);
  expect(rows).toEqual(JSON.parse(readFileSync('docs/reports/smart-retry/windows.json', 'utf8')));
});
