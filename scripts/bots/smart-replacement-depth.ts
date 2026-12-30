/** Compare replacement execution risks on the same five development depths.
 * Run smart-replacement-depth.ts > depth.json inside the pinned replay directory.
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
import { withReplacementLedger } from './smart-replacement-ledger';
import type { replacementSale } from './smart-replacement-rule';
import { withRetargetLedger } from './smart-retarget-ledger';
import type { retargetSale } from './smart-retarget-rule';
import { revisitWaits } from './smart-revisit-depth';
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
  xor,
} from './smart-validation-replay';
import { comparisonPanels, smartTenForwardObservation } from './super-smart-compare';
import { launchReview } from './super-smart-forward';

type Arm = 'next' | 'relapse' | 'retarget' | 'replacement';
type Run = Parameters<Parameters<typeof withReplacementLedger>[0]>[0];
type Quote = OpportunityEvent & {
  calibration?: ReturnType<typeof relapseSale | typeof retargetSale | typeof replacementSale>;
};

type Submission = {
  waitAt: number;
  signedAt: number | null;
  status: 'unquoted' | 'pending' | 'miss' | 'partial' | 'profit' | 'other';
  missedFee: bigint;
};

/** Score the first signed sale after waiting once. A later recovery cannot
 * turn a paid miss into a fill or a partial sale into a profitable exit.
 */
export function firstReplacement(
  waitAt: number,
  recovery: ReturnType<typeof saleAfterWait>,
  next?: Pick<ReturnType<typeof depthAttempts>[number], 'at' | 'side' | 'status'>,
  fee = 0n
): Submission {
  if (!next) {
    assert(!recovery.failures && recovery.close === null && !fee);
    return { waitAt, signedAt: null, status: 'unquoted', missedFee: 0n };
  }
  assert(next.at > waitAt && next.side === 'sell' && next.status !== 'wait');
  const order = { waitAt, signedAt: next.at, missedFee: 0n };
  if (next.status === 'pending') {
    assert(!recovery.failures && recovery.close === null && !fee);
    return { ...order, status: 'pending' };
  }
  assert(fee > 0n);
  if (next.status === 'failed') {
    assert(recovery.failures > 0 && units(recovery.failedFeesXor) >= fee);
    return { ...order, status: 'miss', missedFee: fee };
  }
  if (recovery.close !== next.at + HOUR) return { ...order, status: 'partial' };
  assert(!recovery.failures);
  return { ...order, status: units(recovery.cashXor) > 0n ? 'profit' : 'other' };
}

/** Count one first attempt per wait, including positions without another signed sale. */
function summarizeFirst(orders: readonly Submission[]) {
  const quoted = orders.filter((x) => x.signedAt !== null);
  const count = (status: Submission['status']) => orders.filter((x) => x.status === status).length;
  return {
    waits: orders.length,
    quoted: quoted.length,
    withinHour: quoted.filter((x) => x.signedAt === x.waitAt + HOUR).length,
    distinctHours: new Set(quoted.map((x) => x.signedAt)).size,
    unquoted: count('unquoted'),
    pending: count('pending'),
    misses: count('miss'),
    missFeesXor: xor(orders.reduce((n, x) => n + x.missedFee, 0n)),
    partialFills: count('partial'),
    profitableFills: count('profit'),
    otherFills: count('other'),
  };
}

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
    if (c.mode === 'replacement' || c.mode === 'retarget') {
      assert.equal(c.forecast.remainingMs, startMs + HOURS * HOUR - e.at);
      assert.equal(c.signal, c.value && (c.mode === 'replacement' ? c.replacement.worthwhile : c.forecast.robust));
      assert.equal(c.wait, c.signal && !c.previousWait);
    }
    return { ...e, calibration: { ...c, mode: 'relapse' as const } };
  });
  const trace = { startMs, fills: result.fills, failed: result.failedFills ?? [] };
  const receipts = [...trace.fills, ...trace.failed];
  const attempts = depthAttempts(quotes, receipts, startMs, phase);
  const submissions: Submission[] = [];
  const decisions = quotes.flatMap((e, j) => {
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
    if (recovery) {
      const next = attempts[j + 1];
      const receipt = next && receipts.find((r) => r.quotedAt === next.at);
      if (receipt) assert.equal(units(receipt.fee), BigInt(quotes[j + 1].fee));
      submissions.push(firstReplacement(e.at, recovery, next, receipt ? units(receipt.fee) : 0n));
    }
    return [{ at: e.at, survived, veto, recovery }];
  });
  return { attempts, decisions, submissions, result: executionResult(result) };
}

type Row = {
  meta: { panel: string; phase: number; startMs: number; review: string };
} & Record<Arm, ReturnType<typeof audit>>;

/** Pair every account against the same calendar and reconcile each failure
 * and skipped sale with its receipt. Next has no forecast eligibility labels.
 */
export function replacementDepthSummary(rows: readonly Row[]) {
  const pair = (arm: Exclude<Arm, 'replacement'>) =>
    executionMetrics(rows.map((r) => ({ ...r.meta, baseline: r[arm].result, candidate: r.replacement.result })));
  const n = pair('next'),
    r = pair('relapse'),
    v = pair('retarget');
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
  const first = (arm: Arm) => summarizeFirst(rows.flatMap((s) => s[arm].submissions));
  return {
    next: metrics('next', n.baseline),
    relapse: metrics('relapse', r.baseline),
    retarget: metrics('retarget', v.baseline),
    replacement: metrics('replacement', n.candidate),
    vsNext: n.delta,
    vsRelapse: r.delta,
    vsRetarget: v.delta,
    firstReplacements: { relapse: first('relapse'), retarget: first('retarget'), replacement: first('replacement') },
  };
}

/** Keep the one-hour clock fixed. Start a separate grant history for every
 * policy and depth so that later decisions see only their own receipts.
 */
export function replacementDepth() {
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
      retarget: new GrantHistory(),
      replacement: new GrantHistory(),
    };
    const rows = launches.map(({ panel, phase, startMs, market, check }) => {
      const replay = (arm: Arm): ReturnType<typeof audit> => {
        if (check.rejection !== undefined) return { result: CASH, attempts: [], decisions: [], submissions: [] };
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
        retarget: replay('retarget'),
        replacement: replay('replacement'),
      };
    });
    const primary = replacementDepthSummary(rows.filter((r) => !r.meta.phase));
    const daily = replacementDepthSummary(rows);
    assert.deepEqual(
      [primary.replacement.grants, primary.replacement.accepted, daily.replacement.accepted],
      [14, 10, 117]
    );
    const detail = rows
      .filter((r) => r.relapse.decisions.length || r.retarget.decisions.length || r.replacement.decisions.length)
      .map((r) => ({
        ...r.meta,
        relapse: r.relapse.decisions,
        retarget: r.retarget.decisions,
        replacement: r.replacement.decisions,
      }));
    return { depth, primary, daily, detail };
  };
  return withNextLedger(
    (next) =>
      withRelapseLedger(
        (relapse) =>
          withRetargetLedger(
            (retarget) =>
              withReplacementLedger(
                (replacement) =>
                  [25, 33, 50, 75, 100].map((depth) => compare({ next, relapse, retarget, replacement }, depth)),
                'replacement'
              ),
            'retarget'
          ),
        'relapse'
      ),
    'next'
  );
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 2);
  console.log(JSON.stringify(replacementDepth(), null, 2));
}
