/** Check every eligible delayed retry on both development calendars. The known
 * grant length stays fixed as the market suffix is removed at a decision.
 */
import assert from 'node:assert/strict';
import { quotedCredit } from '../../../../../scripts/bots/smart-cadence-audit';
import { GrantHistory } from '../../../../../scripts/bots/smart-latency-history';
import type { OpportunityEvent } from '../../../../../scripts/bots/smart-opportunity-rule';
import { withReplacementLedger } from '../../../../../scripts/bots/smart-replacement-ledger';
import type { replacementSale } from '../../../../../scripts/bots/smart-replacement-rule';
import { MODES } from '../../../../../scripts/bots/smart-replacement-validation';
import {
  boundedMarket,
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

type Decision = OpportunityEvent & { calibration?: ReturnType<typeof replacementSale> };
type SaleTarget = { at: number; raw: bigint; hurdle: bigint; credit: bigint; blocked: boolean; partial: boolean };
const mode = MODES.find((m) => m === process.argv[2]);
assert(mode);
withReplacementLedger((run) => {
  const { older, recent } = comparisonPanels('smart-ten-forward');
  assert.equal(recent.timestamps.at(-1), Date.UTC(2026, 11, 16, 6));
  assert.equal(panelDigest(older), '25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9');
  assert.equal(panelDigest(recent), '15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd');
  const strategy = validationCandidate('smart-v22');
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
      for (const depth of [50n, 100n]) {
        const chain = history.open(panel, phase, depth === 50n ? 'delayHalf' : 'delay', start);
        const prefix = (through: number, change = false, silent = false) => {
          const orders: Decision[] = [];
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
                observeReplacement: (target: SaleTarget) => targets.push(target),
              }),
            }
          );
          return { orders, targets, result };
        };
        const whole = prefix(expiresAt - HOUR);
        chain.close(whole.result);
        const eligible = whole.orders.filter((e) => e.calibration);
        if (!eligible.length) continue;
        covered.add(depth);
        assert.deepEqual(prefix(expiresAt - HOUR, false, true).result, whole.result, 'Observer affected the ledger');
        /** Reprice the actual lot on each book. Only evaluate receipt labels after checking the decision prefix. */
        const creditAt = (i: number, input: string) =>
          quotedCredit(
            'sell',
            BigInt(input),
            (market.xorReserves[i] * depth) / 100n,
            (market.tokenReserves[i] * depth) / 100n,
            rate,
            50n
          );
        const receipts = [...whole.result.fills, ...(whole.result.failedFills ?? [])];
        for (const e of eligible) {
          assert.equal(e.side, 'sell');
          const i = market.timestamps.indexOf(e.at);
          assert(i >= index && i < index + HOURS);
          const credit = creditAt(i, e.input);
          assert.equal(credit, BigInt(e.minimum), 'Decision must use the visible whole-lot quote');
          assert(e.originalTarget && credit >= BigInt(e.originalTarget));
          const target = whole.targets.find((o) => o.at === e.at);
          assert(target && !target.blocked && !target.partial && target.raw >= target.hurdle);
          assert.equal(target.hurdle, BigInt(e.originalTarget));
          assert.equal(target.credit, credit);
          assert(credit > BigInt(e.calibration!.feeBasis) + BigInt(e.fee));
          assert(whole.result.failedFills?.some((r) => r.side === 'sell' && r.timestamp < e.at));
          const decision = e.calibration!;
          assert.equal(decision.forecast.remainingMs, expiresAt - e.at);
          assert.equal(BigInt(decision.forecast.current), target.hurdle);
          assert.equal(BigInt(decision.forecast.scheduled), target.raw);
          assert.equal(
            e.action === 'wait',
            decision.value &&
              !decision.previousWait &&
              (mode === 'replacementRisk' ? decision.replacement.safer : decision.replacement.worthwhile)
          );
          const orders = whole.orders.filter((order) => order.at <= e.at);
          const targets = whole.targets.filter((quote) => quote.at <= e.at);
          for (const change of [false, true]) {
            const cut = prefix(e.at, change);
            assert.deepEqual(cut.targets, targets, 'Target admission depended on later books or hidden receipts');
            assert.deepEqual(cut.orders, orders, 'Replacement forecast depended on later books or hidden receipts');
          }
          if (e.action === 'wait') assert(!receipts.some((r) => r.quotedAt === e.at));
          const signed = e.action === 'wait' ? whole.orders.find((o) => o.at > e.at) : e;
          if (!signed) continue;
          assert(signed.side === 'sell' && signed.action === 'submit' && BigInt(signed.input) <= BigInt(e.input));
          const j = market.timestamps.indexOf(signed.at);
          assert(j >= i && j < index + HOURS);
          const minimum = creditAt(j, signed.input);
          assert.equal(minimum, BigInt(signed.minimum), 'Each replacement must sign its own quote');
          const settled = receipts.filter((r) => r.quotedAt === signed.at);
          if (signed.at + HOUR >= expiresAt) {
            assert.equal(settled.length, 0);
            continue;
          }
          assert.equal(settled.length, 1);
          const [receipt] = settled;
          assert.equal(receipt.timestamp, signed.at + HOUR);
          assert.equal(units(receipt.fee), BigInt(signed.fee));
          const received = creditAt(j + 1, signed.input);
          assert.equal('reason' in receipt, received < minimum, 'Receipt tested against the wrong minimum');
          if ('reason' in receipt) assert.equal(receipt.reason, 'slippage');
          else assert.equal(units(receipt.output), received);
        }
      }
    }
  }
  assert.equal(accepted, 117);
  assert.deepEqual(covered, new Set([50n, 100n]));
}, mode);
