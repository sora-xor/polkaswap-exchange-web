// @vitest-environment node
/** Tiny base-unit books keep every XYK floor and fee independently checkable. */
import assert from 'node:assert/strict';
import { it } from 'vitest';
import { fromCodec } from '@/features/bot-trading/amounts';
import {
  auditSlices,
  checkSliceGrants,
  partialAudit,
  sliceSummary,
} from '../../../../scripts/bots/smart-unwind-partials';

const HOUR = 3_600_000;
const start = 48 * HOUR;
const costs = { buyRate: 0n, sellRate: 10n ** 18n, buyFee: 10n, sellFee: 20n };
type Trace = Parameters<typeof auditSlices>[0];
type Decision = Trace['events'][number];
const decimal = (n: number) => fromCodec(String(n), 18);
const book = { x: 120000n, t: 20000n };

/** A purchase of 1,000 units returns 995 DAI units at the signed haircut. */
function fixture(scenario = 'direct', minute = 0, lag = 0) {
  const t: Trace = {
    startMs: start,
    panel: 'older',
    arm: 'unwind',
    phase: 0,
    scenario,
    decisions: [],
    heldDai: decimal(995),
    events: [],
    fills: [],
    failed: [],
  };
  const offset = minute * 60000;
  const delay = lag * 60000;
  const prices = new Map<number, typeof book>();
  const read = (at: number) => {
    const value = prices.get(at);
    assert(value, 'Unexpected book');
    return value;
  };
  const order = (
    side: Decision['side'],
    h: number,
    input: number,
    minimum: number,
    quote: typeof book,
    receipt = quote
  ) => {
    const at = start + h * HOUR + offset;
    const e: Decision = {
      action: 'submit',
      at,
      side,
      input: String(input),
      minimum: String(minimum),
      fee: side === 'buy' ? '10' : '20',
    };
    t.events.push(e);
    prices.set(at, quote);
    prices.set(at + delay, receipt);
    const common = { side, quotedAt: at, timestamp: at + delay, fee: decimal(Number(e.fee)) };
    return {
      filled: (output: number, poolFee: number, partial = false) => {
        t.fills.push({
          ...common,
          input: decimal(input),
          output: decimal(output),
          swapFeeXor: decimal(poolFee),
          ...(partial && { partial: true as const }),
        });
        if (side === 'sell') t.heldDai = partial ? decimal(995 - input) : '0';
      },
      failed: (reason: 'failed' | 'slippage') => t.failed.push({ ...common, reason }),
    };
  };
  order('buy', 0, 1000, 995, { x: 99000n, t: 100000n }).filled(995, 0);
  const sell = (h: number, input: number, minimum: number, quote = book, receipt = quote) =>
    order('sell', h, input, minimum, quote, receipt);
  return { t, sell, read, audit: () => auditSlices(t, costs, read) };
}

it('uses distinct signed and inclusion prices, debiting both sale fees and depleting prior inventory', () => {
  const { sell, audit } = fixture();
  sell(2, 500, 2881).filled(2881, 30, true);
  sell(4, 495, 2718).filled(2718, 28);
  const report = audit();
  assert.equal(report.cash, 4549n);
  assert.equal(report.network, 50n);
  assert.equal(report.poolFees, 58n);
  const [p] = report.attempts;
  assert.equal(p.closedAt, start + 4 * HOUR);
  assert.equal(p.actual.cashXor, decimal(2861));
  assert.equal(p.whole.cashXor, decimal(5581));
  assert.equal(p.netThroughCloseOrExpiryXor, decimal(5559));
  assert.equal(p.deltaVsWholeFillXor, '-' + decimal(22));
  assert.equal(p.lotCashXor, decimal(4549));
});

it('finds an unsuccessful slice from inventory, charging no pool fee and leaving full size for the retry', () => {
  const { sell, audit } = fixture('delay', 0, 60);
  sell(2, 500, 2881, book, { x: 236000n, t: 40000n }).failed('slippage');
  sell(4, 995, 5601).filled(5601, 57);
  const r = audit(),
    summary = sliceSummary([r]);
  assert.equal(r.cash, 4551n);
  assert.equal(summary.onlyWholeFills, 1);
  assert.equal(summary.stale, 1);
  assert.equal(summary.poolFeesXor, '0');
  assert.equal(summary.paidNetworkXor, decimal(20));
  assert.equal(r.attempts[0].whole.receiptQuoteXor, decimal(5641));
  assert.equal(r.attempts[0].deltaVsWholeFillXor, '-' + decimal(60));
});

it('separates a settled slice from a stale whole quote under half sale depth', () => {
  const { sell, audit } = fixture('delayHalf', 0, 60);
  const twice = { x: 240001n, t: 40001n };
  sell(2, 500, 2881, twice, { x: 124001n, t: 20001n }).filled(2907, 30, true);
  sell(4, 495, 2718, twice).failed('slippage');
  assert.throws(audit, /classified as stale/);
  const q = fixture('delayHalf', 0, 60);
  q.sell(2, 500, 2881, twice, { x: 124001n, t: 20001n }).filled(2907, 30, true);
  q.sell(4, 495, 2718, twice, { ...twice, x: 180000n }).failed('slippage');
  const r = q.audit();
  assert.equal(r.cash, 1857n);
  assert.equal(r.held, 495n);
  assert.equal(r.attempts[0].deltaVsWholeFillXor, null);
  assert.equal(r.attempts[0].whole.cashXor, '-' + decimal(20));
  assert.equal(sliceSummary([r]).onlySliceFills, 1);
  assert.equal(sliceSummary([r]).endsOpen, 1);
});

it('never counts an impact-blocked whole quote and checks the 5% boundary to one unit', () => {
  for (const t of [9500n, 9499n]) {
    const { sell, audit } = fixture();
    sell(2, 500, 5910, { x: 120000n, t }).filled(5910, 60, true);
    if (t === 9499n) assert.throws(audit, /impact/);
    else {
      const r = audit();
      assert.equal(sliceSummary([r]).blockedWhole, 1);
      assert.equal(r.attempts[0].whole.cashXor, null);
    }
  }
});

it('distinguishes forced failures from missing receipts and rejects a missing in-window receipt', () => {
  const f = fixture('failure');
  f.sell(2, 500, 2881).failed('failed');
  assert.equal(sliceSummary([f.audit()]).forced, 1);
  const p = fixture('delay', 0, 60);
  p.sell(335, 500, 2881);
  const r = p.audit();
  assert.equal(r.pending, true);
  assert.equal(r.network, 10n);
  assert.equal(sliceSummary([r]).pending, 1);
  assert.equal(r.attempts[0].paidFeeXor, '0');
  const missing = fixture('direct');
  missing.sell(2, 500, 2881);
  assert.throws(missing.audit, /Missing receipt/);
});

it('requires the correct intrahour quote, receipt, pool fee and haircut', () => {
  const { t, sell, audit } = fixture('quote45lag30', 45, 30);
  sell(2, 500, 2881).filled(2881, 30, true);
  assert.equal(audit().attempts[0].receiptAt, start + 3 * HOUR + 900000);
  t.fills[1].swapFeeXor = '0';
  assert.throws(audit, /Pool fee mismatch/);
  t.events[1].minimum = '2880';
  assert.throws(audit, /Signed minimum changed/);
  t.scenario = 'quote30lag30';
  assert.throws(audit, /signing minute/);
});

it('retains reasons for no split, rejects missing or duplicate grants and reconciles cash after fees', () => {
  const { t, sell, read } = fixture();
  sell(2, 995, 5601).filled(5601, 57);
  t.decisions.push({ at: start + 2 * HOUR, action: 'advance', unwind: { reason: 'whole' } });
  const row = [
    new Date(start).toISOString(),
    'older',
    0,
    'direct',
    'unwind',
    'accepted',
    decimal(4571),
    decimal(4571),
    decimal(87),
    0,
    2,
    0,
    false,
    0,
    false,
  ].join();
  const csv = 'header\n' + row;
  const check = (data: string, items: Trace[]) => checkSliceGrants('unwind', data, items, costs, read);
  const report = sliceSummary(check(csv, [t]));
  assert.equal(report.attempted, 0);
  assert.equal(report.salesSubmitted, 1);
  assert.deepEqual(report.reasons, { whole: 1 });
  assert.throws(() => check(csv, []), /Missing signed/);
  assert.throws(() => check(csv, [t, t]), /duplicate trace/);
  assert.throws(() => check(csv + '\n' + row, [t]), /Duplicate grant/);
  assert.throws(() => check(csv.replace(decimal(4571), '0'), [t]), /Spendable XOR/);
  assert.throws(() => check(csv.replace(decimal(87), '0'), [t]), /Fee mismatch/);
});

it('requires a completed development study', () => {
  assert.throws(() => partialAudit('tests/unit/scripts/bots'), /screen[/\\\\]grants\.csv/);
});

it('verifies both projected slices and isolates the extra fee from delayed execution losses', () => {
  const { t, sell, audit } = fixture('delay', 0, 60);
  const unwind = { reason: 'split', input: '547', first: '3146', last: '2454', surplus: '4550' };
  t.decisions.push({ at: start + 2 * HOUR, action: 'advance', admitted: true, unwind });
  sell(2, 547, 3146, book, { ...book, x: 115000n }).failed('slippage');
  const result = audit();
  assert.equal(result.attempts[0].sameBookSplitCashXor, decimal(5560));
  assert.equal(result.attempts[0].sameBookDeltaXor, '-' + decimal(21));
  assert.equal(sliceSummary([result]).bothStale, 1);
  unwind.last = '2453';
  assert.throws(audit, /Inconsistent split projection/);
});
