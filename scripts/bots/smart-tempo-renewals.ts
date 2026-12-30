/** Secondary paper replay. Run node --import tsx scripts/bots/smart-tempo-renewals.ts > NEW_FILE */
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import type { TempoEvent, TempoOffer, TempoReceipt } from './smart-tempo-rule';
import type { QuantFill, QuantProductionClock } from '@/features/bot-trading/quant-loop';

const HOUR = 3_600_000;
const GRANT = 336 * HOUR;
const scenarios = ['direct', 'delay', 'delayHalf'] as const;
type Scenario = (typeof scenarios)[number];
type Start = { panel: string; phase: number; scenario: Scenario; startMs: number };
type Receipt = Readonly<TempoReceipt>;
type Order = Pick<QuantFill, 'side' | 'quotedAt' | 'timestamp'>;
type Opening = Pick<TempoOffer, 'samples' | 'estimateMs' | 'at'>;
type Observations = { first?: Opening; admitted?: Opening; latest?: Receipt };

/**
 * The only state crossing a 336-hour boundary is the timing of settled purchases.
 * A sale or a still pending submission cannot supply a buy receipt. Each report
 * takes one hour to become available. The caller always receives a fresh snapshot.
 */
export function renewalChains<G extends Start, T>(
  grants: readonly G[],
  simulate: (
    grant: G,
    receipts: readonly Receipt[]
  ) => {
    row: T;
    fills: readonly Order[];
    failedFills?: readonly Order[];
  }
) {
  const chains = new Map<string, { end: number; history: Receipt[] }>();
  return grants.map((grant) => {
    const { panel, phase, scenario, startMs } = grant;
    const key = JSON.stringify([panel, phase, scenario]);
    const chain = chains.get(key) ?? { end: 0, history: [] as Receipt[] };
    assert(Number.isSafeInteger(startMs + GRANT) && startMs >= chain.end, 'Overlapping or reversed renewal');
    const snapshot = Object.freeze(chain.history.filter((r) => r.knownAt <= startMs));
    const { row, fills, failedFills = [] } = simulate(grant, snapshot);
    const buys = [...fills, ...failedFills].filter((f) => f.side === 'buy').sort((a, b) => a.timestamp - b.timestamp);
    chain.end = startMs + GRANT;
    let last = startMs - 1;
    for (const { quotedAt, timestamp: includedAt } of buys) {
      assert(quotedAt !== undefined && Number.isSafeInteger(quotedAt) && Number.isSafeInteger(includedAt));
      assert(quotedAt > last && quotedAt <= includedAt && includedAt < chain.end, 'Invalid purchase receipt');
      chain.history.push(Object.freeze({ quotedAt, includedAt, knownAt: includedAt + HOUR }));
      last = includedAt;
    }
    chains.set(key, chain);
    return row;
  });
}

/** Distinguish the first offer evaluated from the first bid actually admitted in each grant. */
export function renewalCoverage(rows: readonly Observations[]) {
  const first = rows.flatMap((r) => (r.first ? [r.first] : []));
  const admitted = rows.flatMap((r) => (r.admitted ? [r.admitted] : []));
  const estimates = first.filter((e) => e.samples > 0).map((e) => e.estimateMs);
  const ages = rows.flatMap(({ first, latest }) => (first && latest ? [first.at - latest.includedAt] : []));
  return {
    decisions: first.length,
    decisionsWithPriorReceipts: ages.length,
    youngestReceiptAgeMs: ages.length ? Math.min(...ages) : null,
    decisionsWithSamples: estimates.length,
    admitted: admitted.length,
    admittedWithSamples: admitted.filter((e) => e.samples > 0).length,
    minEstimateMs: estimates.length ? Math.min(...estimates) : null,
    maxEstimateMs: estimates.length ? Math.max(...estimates) : null,
  };
}

/** Compare cold and receipt-informed Tempo on the same independently funded launches. */
export async function tempoRenewals() {
  // Load the study and its archived inputs only for the CLI, never for synthetic chain tests.
  const { comparisonPanels, smartTenForwardObservation } = await import('./super-smart-compare');
  const { boundedMarket, calendar, CASH, panelDigest, PRIOR, HOURS, validationCandidate } =
    await import('./smart-validation-replay');
  const { QUANT_CAPITAL_XOR, QUANT_FEE_BUDGET_XOR } = await import('@/features/bot-trading/quant-loop');
  const { launchReview } = await import('./super-smart-forward');
  const { executionResult } = await import('./smart-execution');
  const { executionMetrics } = await import('./smart-execution-metrics');
  const { withTempoLedger } = await import('./smart-tempo-ledger');
  const { older, recent } = comparisonPanels('smart-ten-forward');
  assert.equal(panelDigest(older), '25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9');
  assert.equal(panelDigest(recent), '15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd');
  assert.equal(HOURS * HOUR, GRANT);
  assert.equal(QUANT_CAPITAL_XOR, '10');
  assert.equal(QUANT_FEE_BUDGET_XOR, '2');
  const rates = { ...smartTenForwardObservation().fees, slippagePercent: '0.5' };
  const strategy = validationCandidate('smart-v22');
  const grants = Object.entries({ older, recent }).flatMap(([panel, market]) =>
    calendar(market).map(({ index, phase }) => ({
      panel,
      phase,
      startMs: market.timestamps[index],
      check: launchReview(boundedMarket(market, index - PRIOR, index + 1), strategy, rates),
      window: boundedMarket(market, index - PRIOR, index + HOURS),
    }))
  );
  assert.equal(grants.length, 177);
  assert.equal(grants.filter((g) => !g.phase).length, 14);
  return withTempoLedger((run) => {
    const rows = renewalChains(
      grants.flatMap((g) => scenarios.map((scenario) => ({ ...g, scenario }))),
      (g, receipts) => {
        const { panel, phase, startMs, check, window, scenario } = g;
        const launch = { panel, phase, scenario, startMs, review: check.rejection ?? 'accepted' };
        const openings: Observations = { latest: receipts.at(-1) };
        if (check.rejection !== undefined) {
          return { row: { ...launch, baseline: CASH, candidate: CASH, openings }, fills: [] };
        }
        const production: QuantProductionClock = {
          grantHours: HOURS,
          quoteMinute: 0,
          inclusionMinutes: scenario === 'direct' ? 0 : 60,
        };
        const options = {
          production,
          opportunity: true,
          conservativeMarks: true,
          fillSlippageBps: 50n,
          exitDepthPercent: scenario === 'delayHalf' ? 50n : 100n,
          impactLimit: BigInt(check.impactLimit),
        };
        const baseline = executionResult(run(window, strategy, PRIOR, PRIOR + HOURS, rates, undefined, options));
        const renewal = {
          ...options,
          tempoReceipts: receipts,
          observePatience: (gate: TempoEvent) => {
            if (gate.action !== 'opening') return;
            assert(Number.isSafeInteger(gate.samples) && gate.samples >= 0 && gate.samples <= receipts.length);
            assert(Number.isSafeInteger(gate.estimateMs) && gate.estimateMs >= 0 && gate.estimateMs <= HOUR);
            openings.first ??= gate;
            if (gate.admitted) openings.admitted ??= gate;
          },
        };
        const replay = run(window, strategy, PRIOR, PRIOR + HOURS, rates, undefined, renewal);
        const candidate = executionResult(replay);
        if (!receipts.length) assert.deepEqual(candidate, baseline, 'Cold start diverged');
        return {
          row: { ...launch, baseline, candidate, openings },
          fills: replay.fills,
          failedFills: replay.failedFills,
        };
      }
    );
    const summarize = (group: typeof rows) => ({
      ...executionMetrics(group),
      coverage: renewalCoverage(group.map((r) => r.openings)),
    });
    const report = (name: Scenario) => {
      const daily = rows.filter((r) => r.scenario === name);
      const alignments = Array.from({ length: 14 }, (_, phase) => summarize(daily.filter((r) => r.phase === phase)));
      return { primary: alignments[0], daily: summarize(daily), alignments };
    };
    return {
      grantHours: HOURS,
      capitalXor: QUANT_CAPITAL_XOR,
      reportingLagMs: HOUR,
      scenarios: { direct: report('direct'), delay: report('delay'), delayHalf: report('delayHalf') },
    };
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 2);
  void tempoRenewals().then((report) => process.stdout.write(JSON.stringify(report, null, 2) + '\n'));
}
