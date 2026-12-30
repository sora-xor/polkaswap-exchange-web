// @vitest-environment node
/** Synthetic early purchases. Keep both historical fixture loaders out of this suite. */
import { expect, it, vi } from 'vitest';
import { secondOutcomes } from '../../../../scripts/bots/smart-second-entry-outcomes';
import { HOUR, units } from '../../../../scripts/bots/smart-validation-replay';

vi.mock('../../../../scripts/bots/super-smart-compare', () => ({}));
vi.mock('../../../../scripts/bots/super-smart-forward', () => ({}));

type Pair = Parameters<typeof secondOutcomes>[0][number];
type Grant = Pair['active']['replay']['outcomes'][number];
type Trace = Grant['traces'][number];
const start = 12 * HOUR;
const fee = String(units('0.01'));

/** Each buy spends exactly one XOR before the pool fee. */
function buy(wallet: number, at: number, status: Trace['status'] = 'filled'): Trace {
  return {
    side: 'buy',
    wallet,
    quotedAt: at,
    due: at + 5000,
    fee,
    input: String(units('0.994')),
    output: status === 'filled' ? '50' : null,
    status,
  } as Trace;
}

/** Use small integer DAI amounts for unambiguous split sales. */
function sell(at: number, status: Trace['status'], amount: number, output = '0', wallet = 1): Trace {
  return {
    side: 'sell',
    wallet,
    quotedAt: at,
    due: at + 5000,
    fee,
    input: String(amount),
    output: status === 'filled' ? String(units(output)) : null,
    status,
  } as Trace;
}

/** Build two grants whose second wallet was idle in the baseline by default. */
function pair(traces: Trace[], startMs = start): Pair {
  const checks = traces
    .filter((o) => o.side === 'buy')
    .slice(0, 2)
    .map((o) => ({
      startMs,
      wallet: o.wallet,
      at: o.quotedAt,
      advanced: true,
      input: String(units('1')),
      fee,
    }));
  const rows = [0, 1].map((wallet) => ({ wallet, cashXor: '0', fills: 1 - wallet, failures: 0, pending: false }));
  return {
    control: { replay: { outcomes: [{ startMs, rows }] } },
    active: { checks, replay: { outcomes: [{ startMs, rows: structuredClone(rows), traces }] } },
  } as unknown as Pair;
}

it('attributes exact gross principal, partial proceeds and retry charges only through the first liquidation', () => {
  const p = pair([
    buy(0, start),
    buy(1, start + 60_000),
    { ...sell(start + HOUR, 'failed', 50), fee: String(units('0.02')) },
    sell(start + 2 * HOUR, 'filled', 25, '0.5'),
    sell(start + 3 * HOUR, 'filled', 25, '0.550000000000000001'),
    buy(1, start + 4 * HOUR, 'failed'),
  ]);
  // Both 1 XOR and 1 XOR plus one base unit give the same rounded pool input.
  p.active.replay.outcomes[0].rows[1].cashXor = '-0.009999999999999999';
  expect(secondOutcomes([p])).toMatchObject({
    seconds: 1,
    included: 1,
    filled: 1,
    positive: 1,
    failedSales: 1,
    firstCycleCashXor: '0.000000000000000001',
    networkFeesXor: '0.05',
    secondWalletDeltaXor: '-0.009999999999999999',
    sameQuoteHour: 1,
    firstStillHeld: 1,
    meanGapMs: 60_000,
    meanReceiptLagMs: 5000,
    controlIdle: 1,
    controlTrading: 0,
  });
  p.active.checks[1].input = String(units('1') + 1n);
  expect(secondOutcomes([p])).toMatchObject({ positive: 0, nonpositive: 1, firstCycleCashXor: '0' });
  p.active.checks[1].input = String(units('2'));
  expect(() => secondOutcomes([p])).toThrow();
});

it('keeps pending receipts separate from paid misses and unsold lots', () => {
  const missed = pair([buy(0, start), buy(1, start + HOUR, 'failed'), buy(1, start + 2 * HOUR)]);
  missed.control.replay.outcomes[0].rows[1].failures = 1;
  const pending = pair([buy(0, start, 'failed'), buy(1, start + HOUR, 'pending')]);
  pending.active.replay.outcomes[0].traces[1].due += HOUR;
  const open = pair([buy(0, start), buy(1, start + HOUR), sell(start + 2 * HOUR, 'failed', 50)]);
  const selling = pair([buy(0, start), buy(1, start + HOUR), sell(start + 2 * HOUR, 'pending', 50)]);
  expect(secondOutcomes([missed, pending, open, selling])).toMatchObject({
    seconds: 4,
    included: 3,
    filled: 2,
    positive: 0,
    nonpositive: 0,
    failed: 1,
    pendingBuy: 1,
    pendingSale: 1,
    open: 1,
    failedSales: 1,
    networkFeesXor: '0.04',
    firstCycleCashXor: '-2.04',
    meanReceiptLagMs: 5000,
    sameQuoteHour: 0,
    firstStillHeld: 3,
    controlIdle: 3,
    controlTrading: 1,
    byStart: [{ startMs: start, seconds: 4 }],
  });
  expect(secondOutcomes([pending]).meanReceiptLagMs).toBeNull();
});

it('uses receipt order at the second quote, even when the first wallet buys again', () => {
  const at = start + 4 * HOUR;
  const sale = sell(at - 5000, 'filled', 50, '1.1', 0);
  const result = (event: Trace) => secondOutcomes([pair([buy(0, start), event, buy(1, at), buy(0, at + HOUR)])]);
  expect(result(sale).firstStillHeld).toBe(0);
  expect(result({ ...sale, due: at + 1 }).firstStillHeld).toBe(1);
  expect(result({ ...sale, quotedAt: at }).firstStillHeld).toBe(1);
  const partial = pair([buy(0, start), { ...sale, input: '25' }, buy(1, at)]);
  expect(secondOutcomes([partial]).firstStillHeld).toBe(1);
});

it('includes all peer changes, including starts without a second order, in the paired session totals', () => {
  const p = pair([buy(0, start), buy(1, start + HOUR)]);
  p.control.replay.outcomes[0].rows[1].cashXor = '0.3';
  p.control.replay.outcomes[0].rows[1].fills = 2;
  p.active.replay.outcomes[0].rows[1].cashXor = '-1.01';
  p.active.replay.outcomes[0].rows[0].cashXor = '0.1';
  const next = start + 336 * HOUR;
  const single = pair([buy(0, next)], next);
  single.active.replay.outcomes[0].rows[0].cashXor = '-0.15';
  expect(secondOutcomes([p, single])).toMatchObject({
    seconds: 1,
    controlTrading: 1,
    secondWalletDeltaXor: '-1.31',
    otherWalletDeltaXor: '-0.05',
    byStart: [
      { startMs: start, seconds: 1, otherWalletDeltaXor: '0.1' },
      { startMs: next, seconds: 0, meanGapMs: null, otherWalletDeltaXor: '-0.15' },
    ],
  });
  expect(secondOutcomes([])).toMatchObject({ seconds: 0, meanGapMs: null, meanReceiptLagMs: null, byStart: [] });
});
