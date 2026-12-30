/**
 * Post-score only. Call nextContinuations() from the Next forecast grader.
 * Keep the first later signature distinct from the first paid purchase receipt.
 * A bid can fail and another bid can succeed before the same grant expires.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { openingCap } from './smart-bid-access';
import { quotedCredit } from './smart-cadence-audit';
import { flipDeferSource, type auditDefer } from './smart-defer-forecast';
import { jointSources } from './smart-joint-ledger';
import { bidRisk } from './smart-latency-rule';
import { nextFiles } from './smart-next-attribution';
import type { OpportunityReplay } from './smart-opportunity-ledger';
import type { OpportunityEvent } from './smart-opportunity-rule';
import { addedReceipt } from './smart-rebound-entry';
import { applyStudyPatch } from './smart-sizing-validation';
import { boundedMarket, HOUR, HOURS, panelDigest, PRIOR, units, validationCandidate } from './smart-validation-replay';
import { comparisonPanels, smartTenForwardObservation } from './super-smart-compare';
import { launchReview } from './super-smart-forward';

type Label = Pick<
  ReturnType<typeof auditDefer>['rows'][number],
  'scenario' | 'panel' | 'phase' | 'start' | 'at' | 'kind' | 'fee' | 'now' | 'later'
>;
type Quote = Parameters<typeof addedReceipt>[0];
type Offer = Quote & { action: string; admitted: boolean; elapsedMs?: number; estimateMs?: number };
type Branch = Parameters<typeof addedReceipt>[1] & { events: OpportunityEvent[]; decisions: Offer[] };
type Trace = Branch & {
  arm: string;
  panel: 'older' | 'recent';
  startMs: number;
  phase: number;
  scenario: string;
  history: NonNullable<Parameters<typeof bidRisk>[1]>;
};
type Prices = { fee: bigint; cap: bigint; quote: (at: number, input: bigint) => bigint };
type Continuation = { scenario: string; start: number; at: number; bidAt: number | null; fillAt: number | null };
const clocks = ['delay', 'delayHalf'];

/** Restore only the pinned TypeScript engine and apply the diagnostic in a disposable copy. */
function withEngine<T>(work: (run: OpportunityReplay) => T) {
  const pins = jointSources();
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'next-continuations-')));
  try {
    for (const path of Object.keys(pins)) {
      if (dirname(path) === 'src/features/bot-trading' && path.endsWith('.ts'))
        copyFileSync(path, join(dir, basename(path)));
    }
    copyFileSync('scripts/bots/smart-cadence-study.ts', join(dir, 'smart-cadence-study.ts'));
    const layers = [
      'opportunity-study',
      'opportunity-ledger',
      'continuation-ledger',
      'speed-ledger',
      'opening-ledger',
      'trapped-ledger',
      'trapped-study',
      'recovery-ledger',
      'recovery-study',
      'anchor-ledger',
      'timing-ledger',
      'patience-ledger',
      'resilience-ledger',
      'arrival-ledger',
      'tempo-ledger',
      'latency-ledger',
      'margin-ledger',
      'confirm-ledger',
      'wait-ledger',
      'recheck-ledger',
      'unwind-ledger',
      'sizing-ledger',
      'qualified-ledger',
      'survival-ledger',
      'passage-ledger',
      'window-ledger',
      'joint-ledger',
    ];
    for (const layer of layers) applyStudyPatch(dir, layer, pins);
    const file = join(dir, 'quant-loop.ts');
    const original = readFileSync(file, 'utf8');
    assert.equal(
      createHash('sha256').update(original).digest('hex'),
      '426fb70eca6a01625172175217a21c4d35cb3193517093eec5826d03d3c7c865'
    );
    writeFileSync(file, flipDeferSource(original));
    const result = work(createRequire(import.meta.url)(file).replayQuantCandidate);
    assert.deepEqual(jointSources(), pins);
    return result;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Match the first signed buy to the old label, then follow later bids only until a
 * successful purchase. A paid failure stays stale even if the retry eventually fills.
 */
function purchase(path: Branch, label: Label['later'], end: number, prices: Prices) {
  const bid = path.events[0];
  const signed = path.decisions.filter((d) => d.action === 'opening' && d.admitted);
  assert.equal(signed.length, Number(!!bid), 'Wrong number of first signatures');
  assert.equal(bid?.at ?? null, label.at, 'Wrong signature time');
  if (!bid) {
    assert.equal(path.fills.length + path.failed.length, 0, 'Receipt without a signature');
    assert.deepEqual(label, { at: null, outcome: 'idle', actualXor: '0', failedSales: 0 });
    return { bidAt: null, fillAt: null };
  }
  for (const key of ['at', 'fee', 'input', 'minimum'] as const)
    assert.equal(bid[key], signed[0][key], 'Changed signed terms');
  const records = [...path.fills, ...path.failed].sort((a, b) => a.timestamp - b.timestamp);
  const first = addedReceipt(bid, path);
  assert.deepEqual(
    label,
    { at: bid.at, outcome: first.outcome, actualXor: first.actualXor, failedSales: first.failedSales },
    'Wrong first bid label'
  );
  let previous = bid.at - HOUR;
  for (const [i, e] of path.events.entries()) {
    assert(e.side === 'buy' && e.action === 'submit' && e.at >= previous + HOUR && e.at % HOUR === 0 && e.at < end);
    previous = e.at;
    const input = BigInt(e.input),
      minimum = BigInt(e.minimum);
    assert.equal(prices.quote(e.at, input), minimum, 'Wrong bid price');
    assert.equal(BigInt(e.fee), prices.fee);
    const at = e.at + HOUR;
    if (at === end) {
      assert(i === path.events.length - 1 && records.length === i, 'Unexpected pending bid');
      break;
    }
    const paid = records[i];
    assert(paid?.side === 'buy' && paid.quotedAt === e.at && paid.timestamp === at, 'Wrong purchase clock');
    assert.equal(units(paid.fee), prices.fee);
    const credited = prices.quote(at, input);
    if ('reason' in paid) {
      assert(paid.reason === 'slippage' && credited < minimum, 'Unexplained stale purchase');
      continue;
    }
    assert(
      units(paid.input) === input && units(paid.output) === credited && credited >= minimum,
      'Wrong purchase credit'
    );
    return { bidAt: bid.at, fillAt: at };
  }
  assert(!path.fills.length && records.length <= path.events.length, 'Unmatched purchase');
  return { bidAt: bid.at, fillAt: null };
}

/** Reuse original waiting paths for idle and earlier proposals. Reproduce the
 * control before flipping just the admitted proposal, with the same pregrant history.
 */
export function continuationGrant(
  t: Trace,
  labels: readonly Label[],
  prices: Prices,
  replay: (at?: number) => Branch
): Continuation[] {
  const { scenario, startMs: start, events, decisions, fills, failed } = t;
  assert(t.arm === 'screen' && clocks.includes(scenario));
  const end = start + HOURS * HOUR;
  const first = events[0];
  const byAt = new Map(labels.map((r) => [r.at, r]));
  assert.equal(byAt.size, labels.length, 'Duplicate label');
  const serial = (v: unknown) => JSON.parse(JSON.stringify(v));
  if (first) assert.deepEqual(serial(replay()), { events, decisions, fills, failed }, 'Changed Screen control');
  let flipped = false;
  const rows = decisions.flatMap((d, index) => {
    if (d.action !== 'opening' || (first && d.at > first.at)) return [];
    const { at } = d;
    const label = byAt.get(at);
    assert(
      label &&
        label.scenario === scenario &&
        label.panel === t.panel &&
        label.phase === t.phase &&
        label.start === start,
      'Missing or mismatched label'
    );
    byAt.delete(at);
    assert(at >= start && at < end - 24 * HOUR && at % HOUR === 0 && d.elapsedMs === HOUR, 'Invalid proposal clock');
    assert.equal(d.estimateMs, bidRisk(at, t.history).estimateMs, 'Wrong lag estimate');
    assert.equal(d.admitted, first?.at === at, 'Wrong Screen admission');
    assert.equal(label.kind, !first ? 'idle' : d.admitted ? 'signed' : 'earlier');
    const input = BigInt(d.input),
      minimum = BigInt(d.minimum);
    assert(label.now.at === at && label.fee === d.fee && BigInt(d.fee) === prices.fee && prices.fee > 0n);
    assert(
      input > 0n && minimum > 0n && minimum <= prices.cap && prices.quote(at, input) === minimum,
      'Wrong proposal price'
    );
    const next = prices.quote(at + HOUR, input);
    assert.equal(label.now.outcome === 'stale', next < minimum, 'Wrong immediate stale flag');
    let path: Branch = t;
    if (d.admitted) {
      purchase(t, label.now, end, prices);
      path = replay(at);
      assert.deepEqual(
        serial(path.decisions.slice(0, index + 1)),
        [...decisions.slice(0, index), { ...d, admitted: false }],
        'Changed decision prefix or skipped price'
      );
      flipped = true;
    }
    const { bidAt, fillAt } = purchase(path, label.later, end, prices);
    assert(bidAt === null || bidAt > at, 'Wait did not defer');
    return [{ scenario, start, at, bidAt, fillAt }];
  });
  assert.equal(flipped, !!first, 'Missing admitted proposal');
  assert.equal(byAt.size, 0, 'Unused label');
  return rows;
}

/** Rebuild the continuation clock on the two pinned development panels only. */
export function nextContinuations(): Continuation[] {
  const bytes = readFileSync('docs/reports/smart-defer/forecast.json');
  assert.equal(
    createHash('sha256').update(bytes).digest('hex'),
    '508ec64aefe6c1122c3b5f2cda0e7e24809488151cba448ebbcad9c4aae35f30'
  );
  const { rows }: { rows: Label[] } = JSON.parse(bytes.toString('utf8'));
  const group = (scenario: string, start: number) => [scenario, start].join();
  const labels = Map.groupBy(rows, (r) => group(r.scenario, r.start));
  const source: Trace[] = JSON.parse(nextFiles('', 'screen').fills);
  assert(source.length === 441 && source.every((t) => t.arm === 'screen'));
  const delayed = source.filter((t) => clocks.includes(t.scenario));
  assert.equal(rows.length, 2872);
  for (const clock of clocks) {
    assert.equal(rows.filter((r) => r.scenario === clock).length, 1436);
    assert.equal(delayed.filter((t) => t.scenario === clock).length, 117);
  }
  const panels = comparisonPanels('smart-ten-forward');
  assert.equal(panelDigest(panels.older), '25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9');
  assert.equal(panelDigest(panels.recent), '15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd');
  const rates = { ...smartTenForwardObservation().fees, slippagePercent: '0.5' };
  const buyRate = units(rates.swapFeePercent),
    fee = units(rates.networkFeeXor);
  const strategy = validationCandidate('smart-v22');
  const seen = new Set<string>();
  const result = withEngine((run) =>
    delayed.flatMap((t) => {
      const { panel, scenario, startMs: start } = t;
      const key = group(scenario, start);
      assert(!seen.has(key), 'Duplicate Screen trace');
      seen.add(key);
      const sample = labels.get(key) ?? [];
      labels.delete(key);
      const m = panels[panel],
        j = m.timestamps.indexOf(start);
      assert(j >= PRIOR && j + HOURS <= m.timestamps.length);
      const market = boundedMarket(m, j - PRIOR, j + HOURS);
      const prices: Prices = {
        fee,
        cap: openingCap(m.closeUnits[j]),
        quote(at, input) {
          const i = PRIOR + (at - start) / HOUR;
          assert(i >= PRIOR && i < PRIOR + HOURS && market.timestamps[i] === at);
          return quotedCredit('buy', input, market.xorReserves[i], market.tokenReserves[i], buyRate, 50n);
        },
      };
      return continuationGrant(t, sample, prices, (flipOpening) => {
        const review = launchReview(boundedMarket(m, j - PRIOR, j + 1), strategy, rates);
        assert.equal(review.rejection, undefined);
        const events: OpportunityEvent[] = [],
          decisions: Offer[] = [];
        const flags = {
          patience: true,
          entryMode: 'recheck',
          unwindMode: 'screen',
          flipOpening,
          production: { grantHours: HOURS, quoteMinute: 0, inclusionMinutes: 60 },
          fillSlippageBps: 50n,
          exitDepthPercent: scenario === 'delay' ? 100n : 50n,
          impactLimit: BigInt(review.impactLimit),
          opportunity: true,
          conservativeMarks: true,
          bidObservations: t.history,
          observeOpportunity: (e: OpportunityEvent) => events.push(e),
          observePatience: (d: Offer) => decisions.push(d),
        } as const;
        const r = run(market, strategy, PRIOR, PRIOR + HOURS, rates, undefined, flags);
        return { events, decisions, fills: r.fills, failed: r.failedFills ?? [] };
      });
    })
  );
  assert.equal(labels.size, 0, 'Unpaired original proposals');
  assert.deepEqual(
    result.map(({ scenario, start, at }) => [scenario, start, at]),
    rows.map(({ scenario, start, at }) => [scenario, start, at])
  );
  return result;
}
