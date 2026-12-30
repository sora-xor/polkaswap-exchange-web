/** Post-score sensitivity only. Replay each actual reduction at one-hour settlement
 * with the same observed history and 91 different sale depths. No depth enters selection.
 * Run smart-qualified-depth.ts STUDY from a pinned private replay root.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { BidObservation } from '@/features/bot-trading/latency/observation';
import { executionResult } from './smart-execution';
import type { qualifiedAudit } from './smart-qualified-audit';
import { withQualifiedLedger } from './smart-qualified-ledger';
import { withUnwindLedger } from './smart-unwind-ledger';
import { boundedMarket, HOURS, panelDigest, PRIOR, validationCandidate, xor } from './smart-validation-replay';
import { comparisonPanels, smartTenForwardObservation } from './super-smart-compare';
import { launchReview } from './super-smart-forward';

type Runner = Parameters<Parameters<typeof withQualifiedLedger>[0]>[0];
type RecordRow = { startMs: number; panel: 'older' | 'recent'; scenario: string; history: BidObservation[] };
type Audit = ReturnType<typeof qualifiedAudit>;

/** Require the ordinary 50% and 100% replay outputs to agree with both scored accounts. */
function endpoint(dir: string, arm: 'screen' | 'qualified') {
  const grants = readFileSync(join(dir, 'grants.csv'), 'utf8')
    .trimEnd()
    .split('\n')
    .slice(1)
    .map((row) => row.split(','));
  const records = new Map(grants.filter((g) => g[4] === arm).map((g) => [[g[0], g[3]].join(), g.slice(6)]));
  assert.equal(records.size, 3064);
  return (start: string, depth: number, values: string[]) => {
    if (depth === 50 || depth === 100)
      assert.deepEqual(
        values,
        records.get([start, depth === 50 ? 'delayHalf' : 'delay'].join()),
        'Endpoint does not match ' + arm
      );
  };
}

/** Each depth is the same historical episode, so only count the signs of the differences.
 * Do not pool observations over depths for statistical inference.
 */
export function qualifiedDepthStress(dir: string) {
  const screen = 'docs/reports/smart-unwind/screen';
  const candidate = join(dir, 'qualified');
  const audit: Audit = JSON.parse(readFileSync(join(dir, 'audit.json'), 'utf8'));
  const treatment = audit.admissions.find((r) => r.arm === 'qualified');
  assert(treatment && !treatment.differentHistory.length);
  const changes = treatment.changes.filter((r) => r.scenario === 'delay');
  assert.deepEqual(
    changes.map((r) => ({ ...r, scenario: 'delayHalf' })),
    treatment.changes.filter((r) => r.scenario === 'delayHalf')
  );
  const traces: RecordRow[] = JSON.parse(readFileSync(join(candidate, 'fills.json'), 'utf8'));
  const { older, recent } = comparisonPanels('smart-ten-forward');
  assert.equal(panelDigest(older), '25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9');
  assert.equal(panelDigest(recent), '15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd');
  const rates = { ...smartTenForwardObservation().fees, slippagePercent: '0.5' };
  const strategy = validationCandidate('smart-v22');
  const checkScreen = endpoint(screen, 'screen'),
    checkQualified = endpoint(candidate, 'qualified');
  return withUnwindLedger(
    (prior) =>
      withQualifiedLedger(
        (run) =>
          changes.map(({ startUtc, quoteUtc, originalXor, selectedXor }) => {
            const record = traces.find((t) => t.scenario === 'delay' && t.startMs === Date.parse(startUtc));
            assert(record);
            const half = traces.find((t) => t.scenario === 'delayHalf' && t.startMs === record.startMs);
            assert(half);
            assert.deepEqual(half.history, record.history);
            const market = { older, recent }[record.panel];
            const index = market.timestamps.indexOf(record.startMs);
            assert(index >= PRIOR && index + HOURS <= market.timestamps.length);
            const review = launchReview(boundedMarket(market, index - PRIOR, index + 1), strategy, rates);
            assert.equal(review.rejection, undefined);
            const window = boundedMarket(market, index - PRIOR, index + HOURS);
            const measure = (runner: Runner, depth: number, expected: string, verify: ReturnType<typeof endpoint>) => {
              let first = false;
              const result = runner(window, strategy, PRIOR, PRIOR + HOURS, rates, undefined, {
                production: { grantHours: HOURS, quoteMinute: 0, inclusionMinutes: 60 },
                fillSlippageBps: 50n,
                exitDepthPercent: BigInt(depth),
                impactLimit: BigInt(review.impactLimit),
                opportunity: true,
                conservativeMarks: true,
                bidObservations: record.history,
                observeOpportunity: (event) => {
                  if (!first && event.action === 'submit') {
                    assert.equal(event.side, 'buy');
                    assert.equal(event.at, Date.parse(quoteUtc));
                    assert.equal(xor(BigInt(event.input)), expected);
                    first = true;
                  }
                },
              });
              assert(first);
              const r = executionResult(result);
              verify(startUtc, depth, [
                xor(r.cash),
                xor(r.marked),
                xor(r.fees),
                String(r.drawdown),
                String(r.fills),
                String(r.losses),
                String(r.unsold),
                String(r.failures),
                String(r.pending),
              ]);
              return r;
            };
            const describe = (r: ReturnType<typeof executionResult>) => ({
              cashXor: xor(r.cash),
              markedXor: xor(r.marked),
              feesXor: xor(r.fees),
              drawdownBps: Number(r.drawdown),
              fills: r.fills,
              failures: r.failures,
              open: r.unsold,
              losses: r.losses,
            });
            const rows = Array.from({ length: 91 }, (_, i) => {
              const depth = i + 10;
              const a = measure(prior, depth, originalXor, checkScreen);
              const b = measure(run, depth, selectedXor, checkQualified);
              return {
                depth,
                screen: describe(a),
                qualified: describe(b),
                cashDeltaXor: xor(b.cash - a.cash),
                markedDeltaXor: xor(b.marked - a.marked),
              };
            });
            return { startUtc, quoteUtc, originalXor, selectedXor, rows };
          }),
        'qualified'
      ),
    'screen'
  );
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2], 'Expected development replay with admission audit');
  process.stdout.write(JSON.stringify(qualifiedDepthStress(process.argv[2]), null, 2) + '\n');
}
