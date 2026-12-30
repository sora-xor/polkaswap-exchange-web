/** Check the first partial sale and its remaining inventory on both development calendars. The known
 * grant length stays fixed as the market suffix is removed at a decision.
 */
import assert from 'node:assert/strict';
import { impactBps } from '@/features/bot-trading/guarded-order';
import {
  minimumExitOutput,
  salePortion,
  smartPartialMinimum,
  stagedSaleFees,
  stagedSaleInput,
  stressedExitFloor,
  superSmartExitTrend,
} from '@/features/bot-trading/quote-target';
import { quotedCredit } from '../../../../../scripts/bots/smart-cadence-audit';
import { GrantHistory } from '../../../../../scripts/bots/smart-latency-history';
import type { OpportunityEvent } from '../../../../../scripts/bots/smart-opportunity-rule';
import { withBalanceLedger } from '../../../../../scripts/bots/smart-balance-ledger';
import type { BalanceEvent } from '../../../../../scripts/bots/smart-balance-rule';
import { MODES } from '../../../../../scripts/bots/smart-balance-validation';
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

const policy = 'smart-v22';
type SaleTarget = { at: number; raw: bigint; hurdle: bigint; credit: bigint; blocked: boolean; partial: boolean };
const mode = MODES.find((m) => m === process.argv[2]);
assert(mode);
withBalanceLedger((run) => {
  const { older, recent } = comparisonPanels('smart-ten-forward');
  assert.equal(recent.timestamps.at(-1), Date.UTC(2026, 11, 16, 6));
  assert.equal(panelDigest(older), '25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9');
  assert.equal(panelDigest(recent), '15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd');
  const strategy = validationCandidate(policy);
  const maximum = units(strategy.amount);
  const rates = { ...smartTenForwardObservation().fees, slippagePercent: '0.5' };
  const covered = new Set<bigint>();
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
      for (const depth of [25n, 33n]) {
        const chain = history.open(panel, phase, 'depth' + depth, start);
        const prefix = (through: number, change = false, silent = false) => {
          const orders: (OpportunityEvent & { balance?: BalanceEvent })[] = [];
          const sizes: BalanceEvent[] = [];
          const targets: SaleTarget[] = [];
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
                observeBalance: (decision: BalanceEvent) => sizes.push(decision),
                observeReplacement: (target: SaleTarget) => targets.push(target),
              }),
            }
          );
          return { orders, sizes, targets, result };
        };
        const whole = prefix(expiresAt - HOUR);
        chain.close(whole.result);
        assert.deepEqual(
          whole.orders.flatMap((order) => (order.balance ? [order.balance] : [])),
          whole.sizes
        );
        if (!whole.sizes.length) continue;
        covered.add(depth);
        assert.deepEqual(prefix(expiresAt - HOUR, false, true).result, whole.result, 'Observer affected the ledger');
        const receipts = [...whole.result.fills, ...(whole.result.failedFills ?? [])];
        /** Remove every successfully sold amount from the new pool before repricing the remainder. */
        const book = (i: number, sold = 0n) => {
          const x = (market.xorReserves[i] * depth) / 100n;
          const t = (market.tokenReserves[i] * depth) / 100n;
          return { x: (x * t) / (t + sold), t: t + sold };
        };
        const credit = (i: number, input: bigint, sold = 0n) => {
          const pool = book(i, sold);
          return quotedCredit('sell', input, pool.x, pool.t, rate, 50n);
        };
        for (const e of whole.sizes) {
          assert.equal(e.mode, mode);
          assert.equal(e.selected, mode === 'balanceFees' || e.forecast.robust ? e.forecast.proposed : e.first);
          assert.equal(e.forecast.changed, e.forecast.proposed !== e.first);
          assert.equal(e.remainingMs, expiresAt - e.at);
          assert(e.remainingMs > 6 * HOUR);
          assert(e.lagMs > 0 && e.lagMs <= HOUR);
          const i = market.timestamps.indexOf(e.at);
          assert(i >= index && i < index + HOURS);
          const orders = whole.orders.filter((x) => x.at <= e.at);
          const targets = whole.targets.filter((x) => x.at <= e.at);
          const sizes = whole.sizes.filter((x) => x.at <= e.at);
          for (const change of [false, true]) {
            const cut = prefix(e.at, change);
            assert.deepEqual(cut.targets, targets, 'Target admission depended on later books or hidden receipts');
            assert.deepEqual(cut.sizes, sizes, 'Partial sizing depended on later books or hidden receipts');
            assert.deepEqual(cut.orders, orders, 'Order terms depended on later books or hidden receipts');
          }
          const filled = whole.result.fills.filter((r) => r.timestamp < e.at);
          assert.equal(filled.length, 1, 'Resizing is limited to the initial sale of the first position');
          const [buy] = filled;
          assert(buy.side === 'buy' && buy.quotedAt !== undefined && buy.timestamp === buy.quotedAt + HOUR);
          const held = units(buy.output),
            principal = units(buy.input),
            buyFee = units(buy.fee);
          const fee = BigInt(e.fee),
            failed = BigInt(e.failed);
          assert.equal(fee, units(rates.sellNetworkFeeXor ?? rates.networkFeeXor));
          assert.equal(held, BigInt(e.held));
          assert(held <= lotCap);
          assert.equal(principal + buyFee, BigInt(e.basis));
          const prior = receipts.filter((r) => r.timestamp < e.at);
          const paid = prior.reduce((sum, r) => sum + units(r.fee), 0n);
          const saleMisses = prior.filter((r) => r.side === 'sell').reduce((sum, r) => sum + units(r.fee), 0n);
          assert(failed >= saleMisses && failed <= paid - buyFee);
          const t = book(i).t;
          assert(19n * held > t, 'Whole lot must exceed the 5% sale limit');
          const first = stagedSaleInput(policy, held, impactBps(held, held + t), 0);
          assert.equal(first, BigInt(e.first));
          const age = e.at - buy.timestamp;
          const trend = superSmartExitTrend(market.closeUnits.slice(i - 24, i + 1), true, policy);
          const wholeMinimum = minimumExitOutput(
            principal,
            buyFee,
            fee,
            policy,
            e.remainingMs,
            age,
            true,
            0n,
            trend,
            maximum
          );
          const selected = BigInt(e.selected),
            proposed = BigInt(e.forecast.proposed);
          assert(first <= proposed && proposed < held && 19n * proposed <= t);
          assert(stagedSaleFees(policy, held, proposed) <= stagedSaleFees(policy, held, first));
          for (const [input, hurdle, out] of [
            [first, e.minimum, e.credit],
            [selected, e.selectedMinimum, e.selectedCredit],
          ] as const) {
            assert(input > 0n && input < held && 19n * input <= t, 'Invalid partial sale impact');
            const count = stagedSaleFees(policy, held, input);
            assert(paid + count * fee <= units('2') && count * BigInt(HOUR) <= BigInt(e.remainingMs));
            const minimum =
              smartPartialMinimum(wholeMinimum, principal, maximum, buyFee, fee, input, held, age, policy) + failed;
            const floor = salePortion(stressedExitFloor(principal, buyFee), input, held) + fee + failed;
            const proceeds = credit(i, input);
            assert.equal(minimum, BigInt(hurdle));
            assert.equal(proceeds, BigInt(out));
            assert(proceeds >= minimum && proceeds >= floor, 'Sizing cannot bypass the original sale checks');
          }
          const target = targets.at(-1);
          assert(target && target.at === e.at && target.partial && !target.blocked);
          assert.equal(target.credit, BigInt(e.selectedCredit));
          assert.equal(target.hurdle, BigInt(e.selectedMinimum));
          const order = orders.at(-1);
          assert(order && order.at === e.at && order.side === 'sell' && order.action === 'submit');
          assert.deepEqual(order.balance, e, 'Observer and signed sale disagree');
          assert(!('sizing' in order), 'Remainder must stay inactive');
          assert.equal(order.input, e.selected);
          assert.equal(order.minimum, e.selectedCredit);
          assert.equal(order.fee, e.fee);
        }

        // Only actual fills deplete subsequent quotes. Keep the signed input fixed for the delayed receipt.
        const initial = whole.sizes[0];
        const held = BigInt(initial.held);
        let sold = 0n;
        for (const order of whole.orders) {
          if (order.at < initial.at || order.action === 'wait') continue;
          if (sold === held) break;
          assert.equal(order.side, 'sell');
          const i = market.timestamps.indexOf(order.at);
          const input = BigInt(order.input);
          assert(input > 0n && input <= held - sold && 19n * input <= book(i, sold).t);
          const minimum = credit(i, input, sold);
          assert.equal(BigInt(order.minimum), minimum);
          const settled = receipts.filter((r) => r.quotedAt === order.at);
          if (order.at + HOUR >= expiresAt) {
            assert.equal(settled.length, 0);
            continue;
          }
          assert.equal(settled.length, 1);
          const [receipt] = settled;
          assert.equal(receipt.timestamp, order.at + HOUR);
          assert.equal(units(receipt.fee), BigInt(order.fee));
          const received = credit(i + 1, input, sold);
          assert.equal('reason' in receipt, received < minimum);
          if ('reason' in receipt) {
            assert.equal(receipt.reason, 'slippage');
          } else {
            assert.equal(units(receipt.input), input);
            assert.equal(units(receipt.output), received);
            sold += input;
            assert.equal(!!receipt.partial, sold < held);
          }
        }
      }
    }
  }
  assert.equal(accepted, 117);
  assert.deepEqual(covered, new Set([25n, 33n]));
}, mode);
