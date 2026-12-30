/** Exploratory only. Run smart-balance-skip.ts FORKS_JSON > skip.json.
 * Skip exactly the first submitted retry following a missed first balance
 * receipt on a separate copy of the original policy. Never select on outcome. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { balanceReceipts, type balanceForks } from './smart-balance-forks';
import { quotedCredit } from './smart-cadence-audit';
import { GrantHistory } from './smart-latency-history';
import type { OpportunityEvent } from './smart-opportunity-rule';
import { withReplacementLedger } from './smart-replacement-ledger';
import {
  boundedMarket,
  calendar,
  HOUR,
  HOURS,
  panelDigest,
  PRIOR,
  units,
  validationCandidate,
  xor,
} from './smart-validation-replay';
import { comparisonPanels, smartTenForwardObservation } from './super-smart-compare';
import { launchReview } from './super-smart-forward';

type Outcome = ReturnType<typeof balanceReceipts>;
/** A pending final submission has no paid receipt but still counts as an
 * attempted retry. An account with no later signature has no intervention. */
export function firstRetry(out: Outcome) {
  if (!out.firstBalanceMiss) return null;
  const first = out.firstBalance;
  assert(first !== null);
  const retry = out.attempts.find((q) => q.balance && q.hour > first);
  return retry?.hour ?? null;
}

/** Reuse only the baseline receipt history, including on the forced-miss
 * branch. The first skipped order's receipt must be absent. */
export function balanceSkip(data: ReturnType<typeof balanceForks>) {
  const { older, recent } = comparisonPanels('smart-ten-forward');
  assert.equal(panelDigest(older), '25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9');
  assert.equal(panelDigest(recent), '15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd');
  assert.equal(recent.timestamps.at(-1), Date.UTC(2026, 11, 16, 6));
  assert.deepEqual(
    data.map((d) => d.depth),
    [25, 33]
  );
  const strategy = validationCandidate('smart-v22');
  const rates = { ...smartTenForwardObservation().fees, slippagePercent: '0.5' };
  const launches = Object.entries({ older, recent })
    .flatMap(([panel, m]) =>
      calendar(m).map(({ index, phase }) => ({
        panel,
        phase,
        startMs: m.timestamps[index],
        market: boundedMarket(m, index - PRIOR, index + HOURS),
        check: launchReview(boundedMarket(m, index - PRIOR, index + 1), strategy, rates),
      }))
    )
    .filter((x) => x.check.rejection === undefined);
  assert.equal(launches.length, 117);
  return withReplacementLedger(
    (run) =>
      data.map(({ depth, rows }) => {
        const history = new GrantHistory();
        const results = launches.flatMap(({ panel, phase, startMs, market, check }) => {
          assert(check.rejection === undefined);
          const chain = history.open(panel, phase, 'depth' + depth, startMs);
          const play = (forced?: number, skip?: number) => {
            const orders: OpportunityEvent[] = [];
            const byClose = new Map<number, { failed?: boolean; skip?: boolean }>();
            if (forced !== undefined) byClose.set(forced, { failed: true });
            if (skip !== undefined) byClose.set(skip, { skip: true });
            const account = run(market, strategy, PRIOR, PRIOR + HOURS, rates, undefined, {
              production: { grantHours: HOURS, quoteMinute: 0, inclusionMinutes: 60, byClose },
              fillSlippageBps: 50n,
              exitDepthPercent: BigInt(depth),
              impactLimit: BigInt(check.impactLimit),
              opportunity: true,
              conservativeMarks: true,
              bidObservations: chain.history,
              observeOpportunity: (o) => orders.push(o),
            });
            const receipts = [...account.fills, ...(account.failedFills ?? [])].sort(
              (a, b) => a.timestamp - b.timestamp
            );
            return { orders, account, receipts };
          };
          const observed = play();
          chain.close(observed.account);
          const row = rows.find((r) => r.startMs === startMs && r.panel === panel && r.phase === phase);
          if (!row) return [];
          const { at, remainingMs } = row;
          const buy = observed.receipts.find((r) => r.side === 'buy' && 'input' in r);
          assert(buy && 'input' in buy);
          const fee = units(rates.sellNetworkFeeXor ?? rates.networkFeeXor);
          const terms = {
            at,
            remainingMs,
            basis: String(units(row.basisXor)),
            failed: String(units(row.priorFailedXor)),
            held: String(units(row.heldDai)),
            fee: String(fee),
          };
          return (['ordinary', 'stress'] as const).flatMap((mode) => {
            const before = row.base[mode];
            const hour = firstRetry(before);
            if (hour === null) return [];
            const skip = at + hour * HOUR;
            const forced = mode === 'stress' ? at + before.firstBalance! * HOUR : undefined;
            const original = forced === undefined ? observed : play(forced);
            const after = play(forced, skip);
            const checkLot = (s: typeof observed) =>
              balanceReceipts(
                terms,
                units(buy.fee),
                s.orders,
                s.receipts,
                (time, sold, amount, signing) => {
                  const i = market.timestamps.indexOf(time);
                  assert(i >= PRIOR);
                  const x = (market.xorReserves[i] * BigInt(depth)) / 100n,
                    t = (market.tokenReserves[i] * BigInt(depth)) / 100n;
                  if (signing) assert(19n * amount <= t + sold);
                  return quotedCredit(
                    'sell',
                    amount,
                    (x * t) / (t + sold),
                    t + sold,
                    units(rates.sellSwapFeePercent),
                    50n
                  );
                },
                forced
              );
            assert.deepEqual(checkLot(original), before);
            assert.deepEqual(
              original.orders.filter((r) => r.at < skip),
              after.orders.filter((r) => r.at < skip)
            );
            assert.deepEqual(
              original.receipts.filter((r) => r.timestamp < skip),
              after.receipts.filter((r) => r.timestamp < skip)
            );
            assert(!after.orders.some((r) => r.at === skip) && !after.receipts.some((r) => r.quotedAt === skip));
            const outcome = checkLot(after);
            return [
              {
                panel,
                phase,
                startMs,
                at,
                mode,
                skip,
                before,
                after: outcome,
                deltaXor: xor(units(outcome.cashXor) - units(before.cashXor)),
              },
            ];
          });
        });
        for (const mode of ['ordinary', 'stress'] as const)
          assert.equal(
            results.filter((r) => r.mode === mode).length,
            rows.filter((r) => firstRetry(r.base[mode]) !== null).length
          );
        return { depth, results };
      }),
    'replacement'
  );
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 3);
  console.log(JSON.stringify(balanceSkip(JSON.parse(readFileSync(process.argv[2], 'utf8'))), null, 2));
}
