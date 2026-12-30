/** Extra development diagnostic, never used for selecting a trading rule.
 * Run smart-relapse-depth.ts > depth.json inside the private replay tree.
 */
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { quotedCredit } from './smart-cadence-audit';
import { executionResult } from './smart-execution';
import { executionMetrics } from './smart-execution-metrics';
import { GrantHistory } from './smart-latency-history';
import { withNextLedger } from './smart-next-ledger';
import type { OpportunityEvent } from './smart-opportunity-rule';
import { withRelapseLedger } from './smart-relapse-ledger';
import { retryScores } from './smart-relapse-exits';
import type { relapseSale } from './smart-relapse-rule';
import {
  boundedMarket,
  calendar,
  CASH,
  HOUR,
  HOURS,
  PRIOR,
  panelDigest,
  units,
  xor,
  validationCandidate,
} from './smart-validation-replay';
import { comparisonPanels, smartTenForwardObservation } from './super-smart-compare';
import { launchReview } from './super-smart-forward';

type Run = Parameters<Parameters<typeof withRelapseLedger>[0]>[0];
type Quote = OpportunityEvent & { calibration?: ReturnType<typeof relapseSale> };
type Label = Parameters<typeof retryScores>[0][number] & { misses: number; impactBps: number; paths: number };

/** Label the same signed or held lot at the next book, using the depth at both
 * timestamps. Work only after the entire account path has been sealed.
 */
export function depthReceipt(
  e: Quote,
  depth: number,
  rate: bigint,
  xs: readonly bigint[],
  ts: readonly bigint[]
): Label {
  assert(Number.isInteger(depth) && depth > 0 && depth <= 100);
  assert(e.side === 'sell' && e.calibration && e.calibration.wait === (e.action === 'wait'));
  assert(xs.length === 2 && ts.length === 2);
  const d = BigInt(depth),
    credit = (i: number) => quotedCredit('sell', BigInt(e.input), (xs[i] * d) / 100n, (ts[i] * d) / 100n, rate, 50n);
  const signed = credit(0);
  assert.equal(signed, BigInt(e.minimum));
  const { wait, fillBps, priorBps, misses, pairs } = e.calibration;
  return {
    at: e.at,
    feeXor: xor(BigInt(e.fee)),
    fillBps,
    priorBps,
    wait,
    survived: credit(1) >= signed,
    misses,
    impactBps: pairs.impactBps,
    paths: pairs.indices.length,
  };
}

type Receipt = { quotedAt?: number; timestamp: number; side: 'buy' | 'sell'; reason?: string; partial?: boolean };
type Attempt = {
  phase: number;
  at: number;
  side: 'buy' | 'sell';
  retry: boolean;
  status: 'fill' | 'failed' | 'pending' | 'wait';
  gate: 'buy' | 'initial' | 'expiry' | 'partial' | 'other' | 'eligible';
};

/** Classify every recorded attempt after replay. A partial fill settles the
 * old sale costs. A failed partial attempt can still precede a whole retry.
 */
export function depthAttempts(
  events: readonly Quote[],
  receipts: readonly Receipt[],
  start: number,
  phase: number
): Attempt[] {
  const byQuote = new Map(receipts.map((r) => [r.quotedAt, r]));
  assert.equal(byQuote.size, receipts.length);
  assert.equal(receipts.length, events.filter((v) => byQuote.has(v.at)).length);
  let failed = false;
  return events.map((e, i) => {
    const { side, at } = e;
    assert(!i || at > events[i - 1].at);
    const receipt = byQuote.get(at);
    if (receipt) assert(e.action === 'submit' && receipt.side === side && receipt.timestamp === at + HOUR);
    const status = e.action === 'wait' ? 'wait' : !receipt ? 'pending' : receipt.reason ? 'failed' : 'fill';
    const retry = side === 'sell' && failed;
    if (e.calibration) assert(retry);
    const gate =
      side === 'buy'
        ? 'buy'
        : !retry
          ? 'initial'
          : e.calibration
            ? 'eligible'
            : start + HOURS * HOUR - at <= 6 * HOUR
              ? 'expiry'
              : receipt?.partial
                ? 'partial'
                : 'other';
    if (status !== 'wait') failed = side === 'sell' && status === 'failed';
    return { phase, at, side, retry, status, gate };
  });
}

/** Count repeated failures even on protective orders that cannot be held. */
export function depthFailures(attempts: readonly Attempt[]) {
  const misses = attempts.filter((r) => r.status === 'failed');
  const retries = attempts.filter((r) => r.retry);
  const byGate = (gate: Attempt['gate']) => {
    const selected = retries.filter((r) => r.gate === gate);
    return { quotes: selected.length, failed: selected.filter((r) => r.status === 'failed').length };
  };
  return {
    failed: misses.length,
    buys: misses.filter((r) => r.side === 'buy').length,
    firstSales: misses.filter((r) => r.side === 'sell' && !r.retry).length,
    repeated: misses.filter((r) => r.retry).length,
    repeatHours: new Set(misses.filter((r) => r.retry).map((r) => r.at)).size,
    eligible: byGate('eligible'),
    expiry: byGate('expiry'),
    partial: byGate('partial'),
    other: byGate('other'),
  };
}

/** Use independent causal histories per phase, arm and depth. Never transfer
 * an earlier receipt to an overlapping approval or another policy.
 */
export function relapseDepth() {
  const { older, recent } = comparisonPanels('smart-ten-forward');
  assert.equal(panelDigest(older), '25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9');
  assert.equal(panelDigest(recent), '15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd');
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
  return withNextLedger(
    (next) =>
      withRelapseLedger(
        (relapse) =>
          [25, 33, 50, 75, 100].map((depth) => {
            const baseline = new GrantHistory(),
              candidate = new GrantHistory();
            const attempts: Attempt[] = [];
            const rows = launches.map(({ panel, phase, startMs, market, check }) => {
              const labels: Label[] = [];
              const replay = (run: Run, history: GrantHistory, record: boolean) => {
                if (check.rejection !== undefined) return CASH;
                const chain = history.open(panel, phase, 'depth' + depth, startMs);
                const events: Quote[] = [];
                const result = run(market, strategy, PRIOR, PRIOR + HOURS, rates, undefined, {
                  production: { grantHours: HOURS, quoteMinute: 0, inclusionMinutes: 60 },
                  fillSlippageBps: 50n,
                  exitDepthPercent: BigInt(depth),
                  impactLimit: BigInt(check.impactLimit),
                  opportunity: true,
                  conservativeMarks: true,
                  bidObservations: chain.history,
                  observeOpportunity: (e) => events.push(e),
                });
                chain.close(result);
                if (record)
                  attempts.push(
                    ...depthAttempts(events, [...result.fills, ...(result.failedFills ?? [])], startMs, phase)
                  );
                if (record)
                  for (const e of events) {
                    if (!e.calibration) {
                      assert(e.action === 'submit');
                      continue;
                    }
                    const i = market.timestamps.indexOf(e.at);
                    assert(i >= PRIOR && market.timestamps[i + 1] === e.at + HOUR);
                    const label = depthReceipt(
                      e,
                      depth,
                      units(rates.sellSwapFeePercent),
                      market.xorReserves.slice(i, i + 2),
                      market.tokenReserves.slice(i, i + 2)
                    );
                    const receipts = [...result.fills, ...(result.failedFills ?? [])].filter(
                      (f) => f.quotedAt === e.at
                    );
                    assert.equal(receipts.length, Number(!label.wait));
                    for (const f of receipts)
                      assert(f.side === 'sell' && f.timestamp === e.at + HOUR && 'reason' in f !== label.survived);
                    labels.push(label);
                  }
                return executionResult(result);
              };
              const a = replay(next, baseline, false),
                b = replay(relapse, candidate, true);
              return {
                panel,
                phase,
                startMs,
                review: check.rejection ?? 'accepted',
                baseline: a,
                candidate: b,
                labels,
              };
            });
            const summary = (g: typeof rows) => {
              const labels = g.flatMap((r) => r.labels);
              const metrics = executionMetrics(g);
              assert.equal(metrics.baseline.accepted, g.length === 177 ? 117 : 10);
              return {
                ...metrics,
                retries: retryScores(labels),
                later: retryScores(labels.filter((r) => r.misses > 1)),
              };
            };
            const detail = rows
              .filter(
                (r) =>
                  r.labels.length ||
                  r.baseline.cash !== r.candidate.cash ||
                  r.baseline.failures !== r.candidate.failures
              )
              .map((r) => ({
                panel: r.panel,
                phase: r.phase,
                startMs: r.startMs,
                quotes: r.labels,
                cashDeltaXor: xor(r.candidate.cash - r.baseline.cash),
                markedDeltaXor: xor(r.candidate.marked - r.baseline.marked),
                failureDelta: r.candidate.failures - r.baseline.failures,
                fillDelta: r.candidate.fills - r.baseline.fills,
                nextOpen: r.baseline.unsold,
                relapseOpen: r.candidate.unsold,
              }));
            return {
              depth,
              failures: { primary: depthFailures(attempts.filter((r) => !r.phase)), daily: depthFailures(attempts) },
              primary: summary(rows.filter((r) => !r.phase)),
              daily: summary(rows),
              detail,
            };
          }),
        'relapse'
      ),
    'next'
  );
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 2);
  process.stdout.write(JSON.stringify(relapseDepth(), null, 2) + '\n');
}
