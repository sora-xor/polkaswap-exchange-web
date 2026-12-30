/** Post-score, development only. Run inside the private replay tree with
 * node --import tsx scripts/bots/smart-revisit-depth.ts > depth.json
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
  xor,
} from './smart-validation-replay';
import { comparisonPanels, smartTenForwardObservation } from './super-smart-compare';
import { launchReview } from './super-smart-forward';

type Arm = 'next' | 'relapse' | 'revisit';
type Run = Parameters<Parameters<typeof withRevisitLedger>[0]>[0];
type Quote = OpportunityEvent & { calibration?: ReturnType<typeof relapseSale> | ReturnType<typeof revisitSale> };
type Disposition = ReturnType<typeof saleAfterWait>;
type Decision = { at: number; survived: boolean; veto: boolean; recovery: Disposition | null };

/** Count one disposition per skipped retry, including unsold principal and later failure fees.
 * A veto means the old rule would have waited at this exact decision on the current path.
 */
export function revisitWaits(decisions: readonly Decision[]) {
  const vetoed = decisions.filter((r) => r.veto);
  const waits = decisions.filter((r) => r.recovery !== null);
  const lots = waits.map((r) => r.recovery!);
  const closed = lots.filter((l) => l.close !== null);
  assert(vetoed.every((r) => r.recovery === null));
  return {
    vetoed: vetoed.length,
    vetoedFills: vetoed.filter((r) => r.survived).length,
    vetoedMisses: vetoed.filter((r) => !r.survived).length,
    lots: lots.length,
    quoteHours: new Set(waits.map((r) => r.at)).size,
    skippedFills: waits.filter((r) => r.survived).length,
    skippedMisses: waits.filter((r) => !r.survived).length,
    profitable: closed.filter((l) => units(l.cashXor) > 0n).length,
    flat: closed.filter((l) => units(l.cashXor) === 0n).length,
    losing: closed.filter((l) => units(l.cashXor) < 0n).length,
    open: lots.length - closed.length,
    laterMisses: lots.reduce((s, l) => s + l.failures, 0),
    laterMissFeesXor: xor(lots.reduce((s, l) => s + units(l.failedFeesXor), 0n)),
    cashXor: xor(lots.reduce((s, l) => s + units(l.cashXor), 0n)),
    meanHoursToCloseOrExpiry: lots.length ? lots.reduce((s, l) => s + l.hoursToCloseOrExpiry, 0) / lots.length : null,
  };
}

/** Reuse the original quote and failure auditors after checking policy identity.
 * The compatibility label is local to those auditors. Never modify the actual trace.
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
  const quotes: Parameters<typeof depthAttempts>[0] = events.map(({ calibration, ...e }) => {
    if (!calibration) {
      assert.equal(e.action, 'submit');
      return e;
    }
    assert.equal(calibration.mode, arm);
    return { ...e, calibration: { ...calibration, mode: 'relapse' as const } };
  });
  const trace = { startMs, fills: result.fills, failed: result.failedFills ?? [] };
  const receipts = [...trace.fills, ...trace.failed];
  const attempts = depthAttempts(quotes, receipts, startMs, phase);
  const decisions: Decision[] = [];
  for (const e of quotes) {
    if (!e.calibration) continue;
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
    decisions.push({ at: e.at, survived, veto, recovery });
  }
  return { attempts, decisions, result: executionResult(result) };
}

/** Every policy gets its own sequence of observed buy receipts per panel, phase and depth. */
export function revisitDepth() {
  const { older, recent } = comparisonPanels('smart-ten-forward');
  assert.equal(panelDigest(older), '25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9');
  assert.equal(panelDigest(recent), '15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd');
  const rates = { ...smartTenForwardObservation().fees, slippagePercent: '0.5' };
  const rate = units(rates.sellSwapFeePercent);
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
  const compare = (next: Run, relapse: Run, revisit: Run, depth: number) => {
    const ledgers = { next, relapse, revisit };
    const histories = { next: new GrantHistory(), relapse: new GrantHistory(), revisit: new GrantHistory() };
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
      return { meta, next: replay('next'), relapse: replay('relapse'), revisit: replay('revisit') };
    });
    const summary = (sample: typeof rows) => {
      const pair = (arm: 'next' | 'relapse') =>
        executionMetrics(sample.map((r) => ({ ...r.meta, baseline: r[arm].result, candidate: r.revisit.result })));
      const n = pair('next'),
        r = pair('relapse');
      assert.equal(n.candidate.accepted, sample.length === 177 ? 117 : 10);
      const metrics = (arm: Arm, account: typeof n.baseline) => {
        const { failed, buys, firstSales, repeated, repeatHours, ...gates } = depthFailures(
          sample.flatMap((s) => s[arm].attempts)
        );
        assert.equal(failed, account.failed);
        const decisions = sample.flatMap((s) => s[arm].decisions);
        assert.equal(decisions.length, gates.eligible.quotes);
        // Next never ran an eligibility test, so its gate breakdown is unknown.
        const failures = { failed, buys, firstSales, repeated, repeatHours, gates: arm === 'next' ? null : gates };
        return { ...account, failures, waits: revisitWaits(decisions) };
      };
      return {
        next: metrics('next', n.baseline),
        relapse: metrics('relapse', r.baseline),
        revisit: metrics('revisit', n.candidate),
        vsNext: n.delta,
        vsRelapse: r.delta,
      };
    };
    const detail = rows
      .filter((r) => r.relapse.decisions.length || r.revisit.decisions.length)
      .map((r) => ({
        ...r.meta,
        relapse: r.relapse.decisions,
        revisit: r.revisit.decisions,
      }));
    return { depth, primary: summary(rows.filter((r) => !r.meta.phase)), daily: summary(rows), detail };
  };
  return withNextLedger(
    (next) =>
      withRelapseLedger(
        (relapse) =>
          withRevisitLedger(
            (revisit) => [25, 33, 50, 75, 100].map((depth) => compare(next, relapse, revisit, depth)),
            'revisit'
          ),
        'relapse'
      ),
    'next'
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 2);
  process.stdout.write(JSON.stringify(revisitDepth(), null, 2) + '\n');
}
