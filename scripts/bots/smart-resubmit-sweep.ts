/** Exploratory fixed one-hour delay across every integer sale depth from
 * 10% to 100%. Run smart-resubmit-sweep.ts [FIRST LAST] > sweep.json. */
import { executionMetrics } from './smart-execution-metrics';
import { resubmitDecisions } from './smart-resubmit-depth';
import type { ResubmitEvent } from './smart-resubmit-rule';
import type { OpportunityEvent } from './smart-opportunity-rule';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';

import { executionResult } from './smart-execution';
import { GrantHistory } from './smart-latency-history';

import { withReplacementLedger } from './smart-replacement-ledger';
import { withResubmitLedger } from './smart-resubmit-ledger';
import {
  boundedMarket,
  calendar,
  CASH,
  HOUR,
  HOURS,
  PRIOR,
  panelDigest,
  validationCandidate,
  xor,
} from './smart-validation-replay';
import { comparisonPanels, smartTenForwardObservation } from './super-smart-compare';
import { launchReview } from './super-smart-forward';

type Run = Parameters<Parameters<typeof withResubmitLedger>[0]>[0];
type Offer = OpportunityEvent & { resubmit?: ResubmitEvent };

/** Expand both choices on the same purchase. A forced partial fill prevents
 * further buys. Assert identical buy receipts before reusing that history. */
export function resubmitSweep(first = 10, last = 100) {
  assert(
    Number.isInteger(first) && Number.isInteger(last) && first >= 10 && last <= 100 && first <= last,
    'Invalid depth range'
  );
  const { older, recent } = comparisonPanels('smart-ten-forward');
  assert.equal(panelDigest(older), '25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9');
  assert.equal(panelDigest(recent), '15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd');
  assert.equal(recent.timestamps.at(-1), Date.UTC(2026, 11, 16, 6));
  const rates = { ...smartTenForwardObservation().fees, slippagePercent: '0.5' };
  const strategy = validationCandidate('smart-v22');
  const launches = Object.entries({ older, recent }).flatMap(([panel, m]) =>
    calendar(m).map(({ index, phase }) => ({
      panel,
      phase,
      startMs: m.timestamps[index],
      market: boundedMarket(m, index - PRIOR, index + HOURS),
      check: launchReview(boundedMarket(m, index - PRIOR, index + 1), strategy, rates),
    }))
  );
  assert.equal(launches.length, 177);

  const evaluate = (base: Run, wait: Run, policy: Run, depth: number) => {
    const history = new GrantHistory();
    const rows = launches.map(({ panel, phase, startMs, market, check }) => {
      const meta = { panel, phase, startMs, review: check.rejection ?? 'accepted' };
      if (check.rejection !== undefined) return { ...meta, baseline: CASH, later: CASH, candidate: CASH };
      const chain = history.open(panel, phase, 'depth' + depth, startMs);
      const play = (run: Run) => {
        const orders: Offer[] = [];
        const account = run(market, strategy, PRIOR, PRIOR + HOURS, rates, undefined, {
          production: { grantHours: HOURS, quoteMinute: 0, inclusionMinutes: 60 },
          fillSlippageBps: 50n,
          exitDepthPercent: BigInt(depth),
          impactLimit: BigInt(check.impactLimit),
          opportunity: true,
          conservativeMarks: true,
          bidObservations: chain.history,
          observeOpportunity: (o) => orders.push(o),
        });
        const receipts = [...account.fills, ...(account.failedFills ?? [])].sort((a, b) => a.timestamp - b.timestamp);
        return { account, orders, receipts, result: executionResult(account) };
      };
      const selected = play(policy);
      const decisions = resubmitDecisions(
        'resubmit',
        startMs,
        selected.orders,
        selected.account.fills,
        selected.account.failedFills ?? []
      );
      assert(decisions.length <= 1);
      const candidate = selected.result;
      const e = selected.orders.find((o) => o.resubmit)?.resubmit;
      if (!e) {
        chain.close(selected.account);
        return { ...meta, baseline: candidate, later: candidate, candidate };
      }
      const original = play(base),
        deferred = play(wait);
      chain.close(original.account);
      assert.deepEqual(
        resubmitDecisions(
          'resubmitWait',
          startMs,
          deferred.orders,
          deferred.account.fills,
          deferred.account.failedFills ?? []
        ),
        [{ at: e.at, action: 'wait' }]
      );
      assert.deepEqual(deferred.orders.find((o) => o.resubmit)?.resubmit, { ...e, mode: 'resubmitWait', wait: true });
      for (const other of [selected, deferred]) {
        assert.deepEqual(
          other.receipts.filter((r) => r.side === 'buy' || r.timestamp < e.at),
          original.receipts.filter((r) => r.side === 'buy' || r.timestamp < e.at)
        );
        assert.deepEqual(
          other.orders.filter((o) => o.at < e.at),
          original.orders.filter((o) => o.at < e.at)
        );
      }
      assert(
        original.orders.some(
          (o) => o.at === e.at && o.action === 'submit' && o.minimum === e.credit && o.input === e.held
        )
      );
      assert.deepEqual(selected.receipts, e.wait ? deferred.receipts : original.receipts);
      assert.deepEqual(candidate, e.wait ? deferred.result : original.result);
      const snapshot = (r: typeof selected) => {
        const { cash, marked, drawdown, fees, failures, unsold, fills } = r.result;
        const next = r.orders.find((o) => o.action === 'submit' && o.at >= e.at);
        const fill = r.account.fills.find((f) => f.side === 'sell' && f.timestamp > e.at && !f.partial);
        return {
          signedAt: next?.at ?? null,
          closedAt: fill?.timestamp ?? null,
          netXor: fill?.roundTripNetXor ?? null,
          cashXor: xor(cash),
          markedXor: xor(marked),
          drawdownBps: Number(drawdown),
          feesXor: xor(fees),
          failures,
          unsold,
          fills,
        };
      };
      return {
        ...meta,
        baseline: original.result,
        later: deferred.result,
        candidate,
        event: { panel, phase, startMs, decision: e, now: snapshot(original), later: snapshot(deferred) },
      };
    });
    const summary = (sample: typeof rows) => {
      const { baseline: now, candidate: selected } = executionMetrics(sample);
      const later = executionMetrics(sample.map((r) => ({ ...r, candidate: r.later }))).candidate;
      return { now, later, selected };
    };
    return {
      depth,
      primary: summary(rows.filter((r) => !r.phase)),
      daily: summary(rows),
      events: rows.flatMap((r) => ('event' in r ? [r.event] : [])),
    };
  };
  return withReplacementLedger(
    (base) =>
      withResubmitLedger(
        (wait) =>
          withResubmitLedger(
            (policy) => Array.from({ length: last - first + 1 }, (_, i) => evaluate(base, wait, policy, first + i)),
            'resubmit'
          ),
        'resubmitWait'
      ),
    'replacement'
  );
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 2 || process.argv.length === 4);
  const args = process.argv.slice(2).map(Number);
  console.log(JSON.stringify(resubmitSweep(args[0], args[1]), null, 2));
}
