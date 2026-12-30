/** Cut the development history at the first eligible whole-lot or final-balance retry.
 * Keep the grant length fixed when removing later books and changing hidden settlement.
 */
import assert from 'node:assert/strict';
import {
  minimumExitOutput,
  salePortion,
  stagedSaleMinimum,
  stressedExitFloor,
  superSmartExitTrend,
} from '@/features/bot-trading/quote-target';
import { quotedCredit } from '../../../../../scripts/bots/smart-cadence-audit';
import { forecastMs, settledClock } from '../../../../../scripts/bots/smart-continuation-rule';
import { GrantHistory } from '../../../../../scripts/bots/smart-latency-history';
import type { OpportunityEvent } from '../../../../../scripts/bots/smart-opportunity-rule';
import { withFeecoverLedger } from '../../../../../scripts/bots/smart-feecover-ledger';
import type { FeecoverEvent } from '../../../../../scripts/bots/smart-feecover-rule';
import { MODES } from '../../../../../scripts/bots/smart-feecover-validation';
import type { replacementSale } from '../../../../../scripts/bots/smart-replacement-rule';
import {
  boundedMarket,
  CAPITAL,
  calendar,
  HOUR,
  HOURS,
  panelDigest,
  PRIOR,
  units,
  validationCandidate,
} from '../../../../../scripts/bots/smart-validation-replay';
import { comparisonPanels, smartTenForwardObservation } from '../../../../../scripts/bots/super-smart-compare';
import { launchReview } from '../../../../../scripts/bots/super-smart-forward';

type Order = OpportunityEvent & { feecover?: FeecoverEvent; calibration?: ReturnType<typeof replacementSale> };
type Target = { at: number; raw: bigint; hurdle: bigint; credit: bigint; blocked: boolean; partial: boolean };
const policy = 'smart-v22';
const mode = MODES.find((m) => m === process.argv[2]);
assert(mode);
withFeecoverLedger((run) => {
  const { older, recent } = comparisonPanels('smart-ten-forward');
  assert.equal(recent.timestamps.at(-1), Date.UTC(2026, 11, 16, 6));
  assert.equal(panelDigest(older), '25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9');
  assert.equal(panelDigest(recent), '15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd');
  const strategy = validationCandidate(policy);
  const maximum = units(strategy.amount);
  const rates = { ...smartTenForwardObservation().fees, slippagePercent: '0.5' };
  const covered = new Set<bigint>();
  const kinds = new Set<string>();
  const history = new GrantHistory();
  const rate = units(rates.sellSwapFeePercent);
  let accepted = 0;
  for (const [panel, market] of Object.entries({ older, recent })) {
    for (const { index, phase } of calendar(market)) {
      const check = launchReview(boundedMarket(market, index - PRIOR, index + 1), strategy, rates);
      if (check.rejection !== undefined) continue;
      accepted++;
      const start = market.timestamps[index];
      const expiresAt = start + HOURS * HOUR;
      assert.equal(market.asset.decimals, 18);
      const lotScale = 10n ** 18n;
      const lotCap = ((CAPITAL * lotScale * 10n ** 36n) / market.closeUnits[index] + lotScale - 1n) / lotScale;
      for (const depth of [25n, 33n, 50n, 100n]) {
        const scenario = depth === 100n ? 'delay' : depth === 50n ? 'delayHalf' : 'depth' + depth;
        const chain = history.open(panel, phase, scenario, start);
        const prefix = (through: number, change = false, silent = false) => {
          const orders: Order[] = [];
          const targets: Target[] = [];
          const end = index + 1 + (through - start) / HOUR;
          const result = run(
            boundedMarket(market, index - PRIOR, end),
            strategy,
            PRIOR,
            PRIOR + end - index,
            rates,
            undefined,
            {
              production: {
                grantHours: HOURS,
                quoteMinute: 0,
                inclusionMinutes: 60,
                ...(change && {
                  byClose: new Map([[through, { failed: true, inclusionMinutes: 0 as const, fillSlippageBps: 0n }]]),
                }),
              },
              exitDepthPercent: depth,
              fillSlippageBps: 50n,
              impactLimit: BigInt(check.impactLimit),
              conservativeMarks: true,
              opportunity: true,
              bidObservations: chain.history,
              ...(!silent && {
                observeOpportunity: (e: OpportunityEvent) => orders.push(e),
                observeReplacement: (target: Target) => targets.push(target),
              }),
            }
          );
          return { orders, targets, result };
        };
        const whole = prefix(expiresAt - HOUR);
        chain.close(whole.result);

        const receipts = [...whole.result.fills, ...(whole.result.failedFills ?? [])].sort(
          (a, b) => a.timestamp - b.timestamp
        );
        if (whole.orders.some((order) => order.feecover)) {
          covered.add(depth);
          assert.deepEqual(
            prefix(expiresAt - HOUR, false, true).result,
            whole.result,
            'The observer changed settlement'
          );
        }
        /** Deplete a sale pool by the already sold DAI before each quote and receipt. */
        const book = (i: number, sold: bigint) => {
          const x = (market.xorReserves[i] * depth) / 100n;
          const t = (market.tokenReserves[i] * depth) / 100n;
          return { x: (x * t) / (t + sold), t: t + sold };
        };
        const quote = (i: number, input: bigint, sold: bigint) => {
          const pool = book(i, sold);
          return quotedCredit('sell', input, pool.x, pool.t, rate, 50n);
        };
        let clock: ReturnType<typeof settledClock> | undefined;
        let paid = 0n,
          failed = 0n,
          original = 0n,
          held = 0n,
          first = 0n,
          proceeds = 0n;
        let principal = 0n,
          buyFee = 0n,
          openedAt = 0;
        let decided = false,
          waited = false,
          canSplitAgain = false,
          missedSale = false;
        let signed = 0;
        for (const [j, order] of whole.orders.entries()) {
          const { at, feecover: s, calibration: c } = order;
          assert(!('sizing' in order || 'balance' in order || 'resubmit' in order || 'lastchance' in order));
          assert(at >= start && at < expiresAt && (!clock || at > clock.at));
          const i = market.timestamps.indexOf(at);
          assert(i >= index && i < index + HOURS);
          const input = BigInt(order.input),
            fee = BigInt(order.fee),
            sold = original - held;
          const nativeFee = units(rates.sellNetworkFeeXor ?? rates.networkFeeXor);
          const retry =
            order.side === 'sell' &&
            at % HOUR === 0 &&
            (sold ? !canSplitAgain : !!c) &&
            held === input &&
            missedSale &&
            failed > 0n &&
            proceeds + BigInt(order.minimum) > principal + buyFee + failed + fee &&
            expiresAt - at > 6 * HOUR &&
            fee === nativeFee &&
            paid + 2n * fee <= units('2') &&
            !decided &&
            !waited &&
            !!clock?.lastMs;
          assert.equal(!!s, retry, 'Expected a decision only for the first profitable full retry');
          assert.equal(order.action === 'wait', !!s?.wait);
          if (c) {
            assert.equal(c.signal, !!s?.wait);
            assert.equal(c.wait, !!s?.wait);
            assert.equal(c.previousWait, waited);
          }
          if (order.side === 'sell') {
            assert(input > 0n && input <= held && held <= lotCap && 19n * input <= book(i, sold).t);
            assert.equal(BigInt(order.minimum), quote(i, input, sold));
          } else assert.equal(held, 0n);
          if (s) {
            assert(clock && clock.lastMs === HOUR && clock.count === signed);
            kinds.add(s.kind);
            assert.equal(s.kind, sold ? 'balance' : 'whole');
            assert.equal(!!c, s.kind === 'whole');
            assert.equal(s.at, at);
            assert.equal(s.mode, mode);
            assert.equal(typeof s.value, 'boolean');
            assert.equal(typeof s.robust, 'boolean');
            assert.equal(s.wait, mode === 'feecoverValue' ? s.value : s.robust);
            assert.equal(s.lagMs, forecastMs(clock, at));
            assert.equal(s.remainingMs, expiresAt - at);
            assert.deepEqual(
              [s.held, s.credit, s.target, s.fee],
              [order.input, order.minimum, order.originalTarget, order.fee]
            );
            assert.deepEqual([s.original, s.held, s.basis, s.proceeds, s.failed].map(BigInt), [
              original,
              held,
              principal + buyFee,
              proceeds,
              failed,
            ]);
            const target = whole.targets.find((t) => t.at === at);
            assert(target && !target.blocked && !target.partial);
            assert.equal(target.hurdle, BigInt(s.target));
            assert.equal(target.credit, BigInt(s.credit));
            assert(target.credit >= target.hurdle);
            if (c) {
              assert.equal(BigInt(c.feeBasis), principal + buyFee + failed);
              assert.equal(BigInt(c.forecast.scheduled), target.raw);
              assert.equal(BigInt(c.forecast.current), target.hurdle);
              assert.equal(c.forecast.remainingMs, expiresAt - at);
            } else {
              const age = at - openedAt;
              const trend = superSmartExitTrend(market.closeUnits.slice(i - 24, i + 1), true, policy);
              const timed = minimumExitOutput(
                principal,
                buyFee,
                fee,
                policy,
                expiresAt - at,
                age,
                true,
                0n,
                trend,
                maximum
              );
              const minimum =
                stagedSaleMinimum(timed - fee, held, held, original, proceeds, principal + buyFee, policy, {
                  first,
                  buyFee,
                  ageMs: age,
                }) +
                fee +
                failed;
              const floor = salePortion(stressedExitFloor(principal, buyFee), held, original) + fee + failed;
              assert.equal(BigInt(s.target), minimum);
              assert(BigInt(s.credit) >= minimum && BigInt(s.credit) >= floor);
            }
            for (const change of [false, true]) {
              const cut = prefix(at, change);
              assert.deepEqual(
                cut.targets,
                whole.targets.filter((t) => t.at <= at),
                'Target changed at the cut'
              );
              assert.deepEqual(
                cut.orders,
                whole.orders.slice(0, j + 1),
                'Retry decision depends on later books or hidden settlement'
              );
            }
            decided = true;
          }
          if (order.action === 'wait') {
            assert(!waited && !receipts.some((r) => r.quotedAt === at));
            waited = true;
            continue;
          }
          if (at + HOUR >= expiresAt) {
            assert(!receipts.some((r) => r.quotedAt === at));
            continue;
          }
          const r = receipts[signed++];
          assert(r && r.quotedAt === at && r.timestamp === at + HOUR && r.side === order.side);
          clock = settledClock(clock, at, r.timestamp);
          assert.equal(units(r.fee), fee);
          paid += fee;
          assert(paid <= units('2'));
          if (order.side === 'sell') {
            const received = quote(i + 1, input, sold);
            assert.equal('reason' in r, received < BigInt(order.minimum));
            if ('reason' in r) assert.equal(r.reason, 'slippage');
            else assert.equal(units(r.output), received);
          }
          if ('reason' in r) {
            failed += fee;
            if (r.side === 'sell') missedSale = true;
            continue;
          }
          assert.equal(input, units(r.input));
          missedSale = false;
          if (r.side === 'buy') {
            principal = input;
            buyFee = fee;
            openedAt = r.timestamp;
            held = original = units(r.output);
            first = proceeds = 0n;
            decided = waited = canSplitAgain = false;
          } else {
            if (!sold) first = input;
            canSplitAgain = !!r.partial && !sold && input < held / 2n;
            held -= input;
            assert.equal(!!r.partial, held > 0n);
            proceeds += units(r.output) - fee - failed;
            failed = 0n;
          }
        }
        assert.equal(signed, receipts.length);
      }
    }
  }
  assert.equal(accepted, 117);
  assert.deepEqual(covered, new Set([25n, 33n, 50n, 100n]));
  assert.deepEqual(kinds, new Set(['whole', 'balance']));
}, mode);
