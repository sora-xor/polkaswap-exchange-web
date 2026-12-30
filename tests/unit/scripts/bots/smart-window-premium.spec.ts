// @vitest-environment node
/** Synthetic receipts only. The study entry point is never called on a market. */
import { expect, it } from 'vitest';
import { toCodec } from '@/features/bot-trading/amounts';
import {
  premiumOffer,
  premiumPair,
  premiumSource,
  premiumSummary,
  windowPremium,
} from '../../../../scripts/bots/smart-window-premium';

const hour = 3600000;
const unit = (v: string) => BigInt(toCodec(v, 18));
const quote = {
  at: 4 * hour,
  trades: 1,
  input: unit('10'),
  tokens: unit('10'),
  basis: unit('1.1'),
  fee: unit('0.1'),
  minimum: unit('1.25'),
  protectedExit: false,
  remainingMs: 333 * hour,
};

it('requires one more fee after the cost basis, paid failures and next fee, with exact integer boundaries', () => {
  expect(premiumOffer(quote)).toMatchObject({ netXor: '0.05', marginal: true });
  expect(premiumOffer({ ...quote, minimum: unit('1.3') })).toMatchObject({ netXor: '0.1', marginal: false });
  expect(premiumOffer({ ...quote, minimum: unit('1.3') - 1n })?.marginal).toBe(true);
  expect(premiumOffer({ ...quote, basis: unit('1.2'), minimum: unit('1.35') })?.marginal).toBe(true);
  for (const change of [
    { protectedExit: true },
    { remainingMs: 6 * hour },
    { trades: 3 },
    { input: 1n },
    { minimum: unit('1.2') },
    { minimum: unit('1.1') },
  ])
    expect(premiumOffer({ ...quote, ...change })).toBeUndefined();
});

it('changes one specific diagnostic hook and rejects ambiguous engine versions', () => {
  const anchor = 'const wait = !scenario?.windowMode && !!score && scenario?.auditFlipAt === at;';
  expect(premiumSource(anchor)).toContain("side === 'sell' && scenario?.premium");
  expect(() => premiumSource('')).toThrow(/Unexpected/);
  expect(() => premiumSource(anchor + anchor)).toThrow(/Unexpected/);
  expect(typeof windowPremium).toBe('function');
});

/** Waiting through two marginal quotes produces one later receipt. The buy never changes. */
function fixture() {
  type Trace = Parameters<typeof premiumPair>[0];
  const run: Parameters<typeof premiumPair>[1] = (check) => {
    const events: Trace['events'] = [
      {
        at: 2 * hour,
        action: 'submit',
        side: 'buy',
        input: String(unit('1')),
        minimum: String(quote.input),
        fee: String(quote.fee),
        lagMs: 0,
      },
    ];
    const terms = { fee: '0.1', swapFeeXor: '0.01', price: '0.1', impactPercent: '0.1', pnlPercent: '0' };
    const fills: Trace['fills'] = [
      { ...terms, side: 'buy', input: '1', output: '10', quotedAt: 2 * hour, timestamp: 3 * hour },
    ];
    for (const i of [4, 5, 6]) {
      const at = i * hour,
        output = i === 6 ? '1.3' : '1.25';
      const wait = check({ ...quote, at, minimum: unit(output) });
      events.push({
        at,
        action: wait ? 'wait' : 'submit',
        side: 'sell',
        input: String(quote.input),
        minimum: String(unit(output)),
        fee: String(quote.fee),
        lagMs: hour,
      });
      if (wait) continue;
      fills.push({
        ...terms,
        side: 'sell',
        input: '10',
        output,
        quotedAt: at,
        timestamp: at + hour,
        roundTripNetXor: i === 6 ? '0.1' : '0.05',
      });
      break;
    }
    return {
      events,
      replay: {
        fills,
        trades: 2,
        equity: [{ timestamp: 336 * hour, value: fills[1].output === '1.3' ? '10.1' : '10.05' }],
        drawdownPercent: '1',
        returnPercent: '0.5',
        maxImpactPercent: '0.1',
      },
    };
  };
  const base = run(() => false);
  const trace: Trace = {
    panel: 'older',
    startMs: hour,
    phase: 0,
    arm: 'screen',
    scenario: 'delay',
    events: base.events,
    decisions: [],
    history: [],
    fills: base.replay.fills,
    failed: [],
  };
  return { trace, run };
}

it('defers every marginal quote until the premium is met and counts shared hours once', () => {
  const { trace, run } = fixture();
  const pair = premiumPair(trace, run);
  expect(pair.deferred).toEqual([4 * hour, 5 * hour]);
  expect(pair.cashDeltaXor).toBe('0.05');
  expect(pair.original).toMatchObject({ firstHours: 2, firstCashXor: '0.05', feesXor: '0.22' });
  expect(pair.premium).toMatchObject({
    firstHours: 4,
    firstCashXor: '0.1',
    feesXor: '0.22',
    completed: 1,
    open: false,
  });
  expect(premiumSummary([pair, { ...pair, phase: 1 }])).toMatchObject({
    accounts: 2,
    better: 2,
    skippedQuotes: 4,
    quoteHours: 2,
    cashDeltaXor: '0.1',
  });
  expect(premiumSummary([])).toMatchObject({ accounts: 0, cashDeltaXor: '0' });
});

it('rejects any changed original fill, event, or failure', () => {
  const { trace, run } = fixture();
  trace.fills[1].output = '1.5';
  expect(() => premiumPair(trace, run)).toThrow(/original fills/);
  trace.events[0].at++;
  expect(() => premiumPair(trace, run)).toThrow(/original submissions/);
});
