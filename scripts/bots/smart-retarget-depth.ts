/** Compare fixed and changing sale targets on the same five development depths.
 * Run smart-retarget-depth.ts > depth.json inside the pinned replay directory.
 */
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { saleAfterWait } from './smart-calibrate-exits';
import { executionResult } from './smart-execution';
import { executionMetrics } from './smart-execution-metrics';
import { GrantHistory } from './smart-latency-history';
import { withNextLedger } from './smart-next-ledger';
import type { OpportunityEvent } from './smart-opportunity-rule';
import { depthAttempts, depthFailures, depthReceipt } from './smart-relapse-depth';
import { withRelapseLedger } from './smart-relapse-ledger';
import type { relapseSale } from './smart-relapse-rule';
import { withRetargetLedger } from './smart-retarget-ledger';
import type { retargetSale } from './smart-retarget-rule';
import { revisitWaits } from './smart-revisit-depth';
import { withRevisitLedger } from './smart-revisit-ledger';
import type { revisitSale } from './smart-revisit-rule';
import {
  boundedMarket,
  calendar,
  CASH,
  HOUR,
  HOURS,
  PRIOR,
  panelDigest,
  units,
  validationCandidate,
} from './smart-validation-replay';
import { comparisonPanels, smartTenForwardObservation } from './super-smart-compare';
import { launchReview } from './super-smart-forward';

type Arm = 'next' | 'relapse' | 'revisit' | 'retarget';
type Run = Parameters<Parameters<typeof withRetargetLedger>[0]>[0];
type Quote = OpportunityEvent & {
  calibration?: ReturnType<typeof relapseSale | typeof revisitSale | typeof retargetSale>;
};

/** Reprice all eligible quotes at the next close only once the account is final.
 * The veto count compares a decision with Relapse's proposal on the same path.
 */
function audit(
  arm: Arm,
  events: Quote[],
  result: ReturnType<Run>,
  market: Parameters<Run>[0],
  startMs: number,
  phase: number,
  depth: number,
  rate: bigint
) {
  const quotes: Parameters<typeof depthAttempts>[0] = events.map(({ calibration: c, ...e }) => {
    if (!c) {
      assert.equal(e.action, 'submit');
      return e;
    }
    assert.equal(c.mode, arm);
    if (c.mode === 'retarget' || c.mode === 'revisit') {
      assert.equal(c.forecast.remainingMs, startMs + HOURS * HOUR - e.at);
      assert.equal(c.signal, c.value && c.forecast.robust);
      assert.equal(c.wait, c.signal && !c.previousWait);
    }
    return { ...e, calibration: { ...c, mode: 'relapse' as const } };
  });
  const trace = { startMs, fills: result.fills, failed: result.failedFills ?? [] };
  const receipts = [...trace.fills, ...trace.failed];
  const attempts = depthAttempts(quotes, receipts, startMs, phase);
  const decisions = quotes.flatMap((e) => {
    if (!e.calibration) return [];
    const i = market.timestamps.indexOf(e.at);
    assert(i >= PRIOR && market.timestamps[i + 1] === e.at + HOUR);
    const { wait, survived } = depthReceipt(
      e,
      depth,
      rate,
      market.xorReserves.slice(i, i + 2),
      market.tokenReserves.slice(i, i + 2)
    );
    const matches = receipts.filter((r) => r.quotedAt === e.at);
    assert.equal(matches.length, Number(!wait));
    if (!wait) assert.equal('reason' in matches[0], !survived);
    const { value, previousWait, feeBasis } = e.calibration;
    const veto = value && !previousWait && !wait;
    const recovery = wait ? saleAfterWait(trace, e.at, BigInt(feeBasis), BigInt(e.input)) : null;
    return [{ at: e.at, survived, veto, recovery }];
  });
  return { attempts, decisions, result: executionResult(result) };
}

type Row = {
  meta: { panel: string; phase: number; startMs: number; review: string };
} & Record<Arm, ReturnType<typeof audit>>;

/** Pair every account against the same calendar and reconcile each failure
 * and skipped sale with its receipt. Next has no forecast eligibility labels.
 */
export function retargetDepthSummary(rows: readonly Row[]) {
  const pair = (arm: Exclude<Arm, 'retarget'>) =>
    executionMetrics(rows.map((r) => ({ ...r.meta, baseline: r[arm].result, candidate: r.retarget.result })));
  const n = pair('next'),
    r = pair('relapse'),
    v = pair('revisit');
  const metrics = (arm: Arm, account: typeof n.baseline) => {
    const { failed, buys, firstSales, repeated, repeatHours, ...gates } = depthFailures(
      rows.flatMap((s) => s[arm].attempts)
    );
    const decisions = rows.flatMap((s) => s[arm].decisions);
    assert.equal(failed, account.failed);
    assert.equal(decisions.length, gates.eligible.quotes);
    assert.equal(gates.eligible.failed, decisions.filter((d) => !d.recovery && !d.survived).length);
    const failures = { failed, buys, firstSales, repeated, repeatHours, gates: arm === 'next' ? null : gates };
    return { ...account, failures, waits: revisitWaits(decisions) };
  };
  return {
    next: metrics('next', n.baseline),
    relapse: metrics('relapse', r.baseline),
    revisit: metrics('revisit', v.baseline),
    retarget: metrics('retarget', n.candidate),
    vsNext: n.delta,
    vsRelapse: r.delta,
    vsRevisit: v.delta,
  };
}

/** Keep the one-hour clock fixed. Start a separate grant history for every
 * policy and depth so that later decisions see only their own receipts.
 */
export function retargetDepth() {
  const { older, recent } = comparisonPanels('smart-ten-forward');
  assert.equal(panelDigest(older), '25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9');
  assert.equal(panelDigest(recent), '15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd');
  const rates = { ...smartTenForwardObservation().fees, slippagePercent: '0.5' };
  const rate = units(rates.sellSwapFeePercent),
    strategy = validationCandidate('smart-v22');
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
  const compare = (ledgers: Record<Arm, Run>, depth: number) => {
    const histories = {
      next: new GrantHistory(),
      relapse: new GrantHistory(),
      revisit: new GrantHistory(),
      retarget: new GrantHistory(),
    };
    const rows = launches.map(({ panel, phase, startMs, market, check }) => {
      const replay = (arm: Arm): ReturnType<typeof audit> => {
        if (check.rejection !== undefined) return { result: CASH, attempts: [], decisions: [] };
        const chain = histories[arm].open(panel, phase, 'depth' + depth, startMs);
        const events: Quote[] = [];
        const result = ledgers[arm](market, strategy, PRIOR, PRIOR + HOURS, rates, undefined, {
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
        return audit(arm, events, result, market, startMs, phase, depth, rate);
      };
      const meta = { panel, phase, startMs, review: check.rejection ?? 'accepted' };
      return {
        meta,
        next: replay('next'),
        relapse: replay('relapse'),
        revisit: replay('revisit'),
        retarget: replay('retarget'),
      };
    });
    const primary = retargetDepthSummary(rows.filter((r) => !r.meta.phase));
    const daily = retargetDepthSummary(rows);
    assert.deepEqual([primary.retarget.grants, primary.retarget.accepted, daily.retarget.accepted], [14, 10, 117]);
    const detail = rows
      .filter((r) => r.relapse.decisions.length || r.revisit.decisions.length || r.retarget.decisions.length)
      .map((r) => ({
        ...r.meta,
        relapse: r.relapse.decisions,
        revisit: r.revisit.decisions,
        retarget: r.retarget.decisions,
      }));
    return { depth, primary, daily, detail };
  };
  return withNextLedger(
    (next) =>
      withRelapseLedger(
        (relapse) =>
          withRevisitLedger(
            (revisit) =>
              withRetargetLedger(
                (retarget) =>
                  [25, 33, 50, 75, 100].map((depth) => compare({ next, relapse, revisit, retarget }, depth)),
                'retarget'
              ),
            'revisit'
          ),
        'relapse'
      ),
    'next'
  );
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 2);
  console.log(JSON.stringify(retargetDepth(), null, 2));
}
