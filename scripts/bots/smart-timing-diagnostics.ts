/**
 * Supplementary attribution. Replay only the fixed rule and reconcile every terminal
 * value with the study. No alternative trades are simulated. Run after scoring with
 * node --import tsx scripts/bots/smart-timing-diagnostics.ts NEW_STUDY_DIRECTORY > NEW_JSON
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { slippageAudit } from './smart-anchor-slippage';
import { pathToFileURL } from 'node:url';
import { executionResult } from './smart-execution';
import { withTimingLedger } from './smart-timing-ledger';
import type { timingOrder } from './smart-timing-rule';
import { boundedMarket, calendar, HOURS, PRIOR, validationCandidate, xor } from './smart-validation-replay';
import { comparisonPanels, smartTenForwardObservation } from './super-smart-compare';
import { launchReview } from './super-smart-forward';

type Forecast = ReturnType<typeof timingOrder>['forecast'];
type Assessment = Forecast['assessments'][number];

/** Sequential attribution. The first step with no surviving amount determines the reason. */
export function quoteReason(options: readonly Assessment[]) {
  assert(options.length > 0);
  const safe = options.filter((s) => s.capacity);
  if (!safe.length) return 'capacity';
  const supported = safe.filter((s) => s.supported);
  if (!supported.length) return 'cost';
  return supported.some((s) => !s.wait) ? 'submit' : 'wait';
}

/** Rebuild the accepted direct and delayed calendars with full observation of every buy decision. */
export function timingDiagnostics(grants: string) {
  const scenarios = ['direct', 'delay', 'delayHalf'];
  const expected = new Map<string, string>();
  for (const line of grants.trimEnd().split('\n').slice(1)) {
    const [utc, , phase, name, arm, review, ...values] = line.split(',');
    if (arm !== 'timing' || review !== 'accepted' || !scenarios.includes(name)) continue;
    const key = [utc, phase, name].join();
    assert(!expected.has(key));
    expected.set(key, values.join());
  }
  assert.equal(expected.size, 117 * scenarios.length);
  return withTimingLedger((run) => {
    const { older, recent } = comparisonPanels('smart-ten-forward');
    const strategy = validationCandidate('smart-v22');
    const rates = { ...smartTenForwardObservation().fees, slippagePercent: '0.5' };
    const rows: Array<{
      startUtc: string;
      phase: number;
      scenario: string;
      counts: Record<'capacity' | 'cost' | 'wait' | 'submit' | 'downsize' | 'aboveCap', number>;
      decisions?: { at: string; reason: string; cap: string; ceiling: string; minimum: string; input: string | null }[];
    }> = [];
    for (const market of [older, recent]) {
      for (const { index, phase } of calendar(market)) {
        const review = launchReview(boundedMarket(market, index - PRIOR, index + 1), strategy, rates);
        if (review.rejection !== undefined) continue;
        const window = boundedMarket(market, index - PRIOR, index + HOURS);
        const startUtc = new Date(market.timestamps[index]).toISOString();
        for (const scenario of scenarios) {
          const key = [startUtc, phase, scenario].join();
          const quotes: { at: number; forecast: Forecast }[] = [];
          const observer = { observeRecovery: (at: number, forecast: Forecast) => quotes.push({ at, forecast }) };
          const submitted = new Map<number, string>();
          const result = run(window, strategy, PRIOR, PRIOR + HOURS, rates, undefined, {
            impactLimit: BigInt(review.impactLimit),
            conservativeMarks: true,
            exitDepthPercent: scenario === 'delayHalf' ? 50n : 100n,
            fillSlippageBps: 50n,
            production: { grantHours: HOURS, quoteMinute: 0, inclusionMinutes: scenario === 'direct' ? 0 : 60 },
            opportunity: true,
            ...observer,
            observeOpportunity(e) {
              if (e.side === 'buy') {
                assert(e.action === 'submit' && !submitted.has(e.at));
                submitted.set(e.at, e.input);
              }
            },
          });
          const z = executionResult(result);
          assert.equal(
            [
              xor(z.cash),
              xor(z.marked),
              xor(z.fees),
              z.drawdown,
              z.fills,
              z.losses,
              z.unsold,
              z.failures,
              z.pending,
            ].join(),
            expected.get(key)
          );
          expected.delete(key);
          const counts = { capacity: 0, cost: 0, wait: 0, submit: 0, downsize: 0, aboveCap: 0 };
          const decisions = quotes.map(({ at, forecast: f }) => {
            const reason = quoteReason(f.assessments);
            const input = submitted.get(at);
            assert.equal(!input, f.veto);
            assert.equal(!input, reason !== 'submit');
            const ceiling = f.alternatives[0].input;
            counts[reason]++;
            if (input) {
              submitted.delete(at);
              assert(f.eligible.includes(input) && BigInt(input) <= BigInt(f.cap));
              if (input !== ceiling) counts.downsize++;
              if (BigInt(ceiling) > BigInt(f.cap)) counts.aboveCap++;
            }
            return {
              at: new Date(at).toISOString(),
              reason,
              cap: f.cap,
              ceiling,
              minimum: f.alternatives.at(-1)!.input,
              input: input ?? null,
            };
          });
          assert(!submitted.size);
          rows.push({ startUtc, phase, scenario, counts, ...(!phase && { decisions }) });
        }
      }
    }
    assert(!expected.size);
    return rows;
  });
}

/** Use the same adverse-move bound on the new delayed submissions, without simulating replacements. */
export function timingSlippage(traces: Parameters<typeof slippageAudit>[0]) {
  assert(traces.every((t) => t.arm === 'control' || t.arm === 'timing'));
  const delayed = traces.filter((t) => t.arm === 'timing' && (t.scenario === 'delay' || t.scenario === 'delayHalf'));
  // The earlier proof applies only to whole-sale paths with no partial depletion.
  if (delayed.some((t) => t.fills.some((f) => f.partial))) return null;
  return slippageAudit(delayed.map((t) => ({ ...t, arm: 'anchor' })));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3);
  const read = (name: string) => readFileSync(join(process.argv[2], name), 'utf8');
  const rows = timingDiagnostics(read('grants.csv'));
  const failures = timingSlippage(JSON.parse(read('fills.json')));
  process.stdout.write(JSON.stringify({ rows, failures }, null, 2) + '\n');
}
