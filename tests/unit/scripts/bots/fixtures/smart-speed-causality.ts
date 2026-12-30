/** Replay at the receipt boundary in an isolated TSX process, on both fixed development panels. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { latencySchedule, stressClocks } from '../../../../../scripts/bots/smart-continuation-clocks';
import type { switchDiagnostic } from '../../../../../scripts/bots/smart-continuation-diagnostic';
import { withSpeedLedger } from '../../../../../scripts/bots/smart-speed-ledger';
import type { OpportunityEvent } from '../../../../../scripts/bots/smart-opportunity-rule';
import {
  boundedMarket,
  calendar,
  HOUR,
  HOURS,
  PRIOR,
  units,
  validationCandidate,
} from '../../../../../scripts/bots/smart-validation-replay';
import { comparisonPanels, smartTenForwardObservation } from '../../../../../scripts/bots/super-smart-compare';
import { launchReview } from '../../../../../scripts/bots/super-smart-forward';

const { older, recent } = comparisonPanels('smart-ten-forward');
const strategy = validationCandidate('smart-v22');
const rates = { ...smartTenForwardObservation().fees, slippagePercent: '0.5' };

withSpeedLedger((run) => {
  let protectedSales = 0,
    switched = 0,
    repeats = 0;
  for (const market of [older, recent]) {
    const { index } = calendar(market).find((r) => !r.phase)!;
    const start = market.timestamps[index];
    const review = launchReview(boundedMarket(market, index - PRIOR, index + 1), strategy, rates);
    assert(review.impactLimit);
    const impactLimit = BigInt(review.impactLimit);
    /** Change only the hidden outcome of the current order and all books strictly after its quote. */
    const replay = (
      hours: number,
      accelerateAt?: number,
      trace = true,
      auditFlipAt?: number,
      exitDepthPercent = 100n
    ) => {
      const panel = boundedMarket(market, index - PRIOR, index + hours);
      const events: OpportunityEvent[] = [];
      if (accelerateAt !== undefined) {
        panel.xorReserves = panel.xorReserves.slice();
        panel.closeUnits = panel.closeUnits.slice();
        for (let i = PRIOR; i < panel.timestamps.length; i++) {
          if (panel.timestamps[i] <= accelerateAt) continue;
          panel.xorReserves[i] *= 2n;
          panel.closeUnits[i] = (panel.xorReserves[i] * 10n ** 36n) / panel.tokenReserves[i];
        }
      }
      const receipt = run(panel, strategy, PRIOR, PRIOR + hours, rates, undefined, {
        production: {
          grantHours: HOURS,
          quoteMinute: 0,
          inclusionMinutes: 60,
          ...(accelerateAt !== undefined && { byClose: new Map([[accelerateAt, { inclusionMinutes: 0 as const }]]) }),
        },
        impactLimit,
        exitDepthPercent,
        conservativeMarks: true,
        fillSlippageBps: 50n,
        opportunity: true,
        auditFlipAt,
        ...(trace && { observeOpportunity: (event: OpportunityEvent) => events.push(event) }),
      });
      return { receipt, events };
    };
    const full = replay(HOURS);
    assert.deepEqual(replay(HOURS, undefined, false).receipt, full.receipt);
    for (const event of full.events) {
      assert.equal(event.action, 'submit');
      const { at } = event;
      const prefix = full.events.filter((e) => e.at <= at);
      const short = replay(1 + (at - start) / HOUR);
      assert.deepEqual(short.events, prefix);
      assert.equal(short.receipt.pendingSwap, true);
      const fast = replay(HOURS, at);
      assert.deepEqual(
        fast.events.filter((e) => e.at <= at),
        prefix
      );
      assert.deepEqual(
        fast.receipt.fills.filter((f) => f.timestamp < at),
        short.receipt.fills
      );
      const fill = fast.receipt.fills.find((f) => f.quotedAt === at);
      assert.equal(fill?.timestamp, at);
      if (event.side === 'buy' && event.lagMs > 0) repeats++;
      if (event.score) {
        switched++;
        if (event.score.wait) protectedSales++;
        const flip = replay(HOURS, at, true, at);
        assert.deepEqual(
          flip.events.filter((e) => e.at <= at),
          [...prefix.slice(0, -1), { ...event, action: 'wait' }]
        );
        assert(!flip.receipt.fills.some((f) => f.quotedAt === at));
      }
    }
    // Post-score attribution. Verify the original position and bound all smaller same-quote sales.
    if (market === older) {
      for (const depth of [100n, 50n]) {
        const { receipt, events } = replay(HOURS, undefined, true, undefined, depth);
        assert.deepEqual(
          events.map((e) => [(e.at - start) / HOUR, e.side]),
          [
            [97, 'buy'],
            [108, 'sell'],
            [161, 'sell'],
          ]
        );
        assert.equal(receipt.fills.length, 1);
        assert.equal(receipt.failedFills?.length, 2);
        const held = units(receipt.fills[0].output);
        const peak = receipt.equity.find((v) => v.timestamp === start + 108 * HOUR)!;
        const trough = receipt.equity.find((v) => v.timestamp === start + (depth === 50n ? 239 : 216) * HOUR)!;
        const loss = (units(peak.value) - units(trough.value)) * 10000n;
        const bps = (loss + units(peak.value) - 1n) / units(peak.value);
        assert.equal(bps, units(receipt.drawdownPercent) / 10n ** 16n);
        assert.equal(bps, depth === 50n ? 1514n : 683n);
        if (depth === 50n) {
          assert.equal(trough.liquidation?.status, 'blocked');
          assert.equal(trough.liquidation?.creditedXorCodec, '0');
        }
        for (const e of events.slice(1)) {
          const i = market.timestamps.indexOf(e.at);
          assert.equal(BigInt(e.input), held);
          const [x, y, nextX, nextY] = [
            market.xorReserves[i],
            market.tokenReserves[i],
            market.xorReserves[i + 1],
            market.tokenReserves[i + 1],
          ].map((r) => (r * depth) / 100n);
          // Cancel the lot from the two constant-product outputs. The cross-product
          // difference is affine in the lot, so both endpoints certify the whole interval.
          for (const lot of [0n, held]) assert(100n * nextX * (y + lot) < 85n * x * (nextY + lot));
          // Each haircut keeps >=99%. Even three floors cannot bridge the gap for a fee-covering quote.
          assert(units(rates.sellSwapFeePercent) <= units('1') && units(rates.slippagePercent) <= units('1'));
          assert(13n * BigInt(e.fee) > 300n);
        }
      }
    }
    assert.deepEqual(full, replay(HOURS));
  }
  assert(protectedSales > 0 && switched > protectedSales && repeats > 0);
});

// Revisit each previous discretionary wait under its actual clock and match the settled result.
withSpeedLedger((run) => {
  const prior: ReturnType<typeof switchDiagnostic> = JSON.parse(
    readFileSync('docs/reports/smart-continuation/switches.json', 'utf8')
  );
  const archived: ReturnType<typeof stressClocks> = JSON.parse(
    readFileSync('docs/reports/smart-speed/clocks.json', 'utf8')
  );
  const waits = prior.filter((row) => row.action === 'wait');
  assert.equal(waits.length, 4);
  let matches = 0;
  const actual = stressClocks((market, strategy, from, to, fees, cache, options) => {
    const times = options.production?.byClose;
    assert(times);
    const events: OpportunityEvent[] = [];
    const receipt = run(market, strategy, from, to, fees, cache, {
      ...options,
      observeOpportunity: (e) => events.push(e),
    });
    const start = market.timestamps[from];
    for (const w of waits) {
      if (Date.parse(w.start) !== start) continue;
      const { period, invert } = archived.find((c) => c.period === w.period && c.invert === w.invert)!;
      const clock = latencySchedule(market.timestamps.slice(from, to), period, invert);
      if (!isDeepStrictEqual(clock, times)) continue;
      const at = start + w.hour * HOUR;
      const e = events.find((event) => event.at === at);
      assert(e?.score?.wait && e.action === 'submit' && e.side === 'sell');
      assert.equal(times.get(at)?.inclusionMinutes, w.lag);
      const fill = receipt.fills.find((f) => f.quotedAt === at);
      const failed = receipt.failedFills?.find((f) => f.quotedAt === at);
      assert.equal(fill ? 'filled' : failed ? 'failed' : 'none', w.submitReceipt);
      assert.equal((fill ?? failed)?.timestamp, at + w.lag * 60000);
      matches++;
    }
    return receipt;
  });
  assert.equal(matches, waits.length);
  assert.deepEqual(actual, archived);
});
