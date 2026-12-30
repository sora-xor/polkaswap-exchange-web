/**
 * Post-score only. Pair each original proposal with its alternative, holding the visible
 * history fixed. Run node --import tsx scripts/bots/smart-defer-forecast.ts STUDY > forecast.json.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { openingCap } from './smart-bid-access';
import { deferFiles } from './smart-defer-attribution';
import { nextBid, settleBid } from './smart-defer-model';
import { deferOpening } from './smart-defer-rule';
import { jointSources } from './smart-joint-ledger';
import { bidRisk } from './smart-latency-rule';
import type { OpportunityReplay } from './smart-opportunity-ledger';
import type { OpportunityEvent } from './smart-opportunity-rule';
import { addedReceipt, type reboundEntry } from './smart-rebound-entry';
import { applyStudyPatch } from './smart-sizing-validation';
import {
  boundedMarket,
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

type Offer = Parameters<typeof deferOpening>[1];
type Trace = Parameters<typeof addedReceipt>[1] & {
  arm: string;
  panel: 'older' | 'recent';
  startMs: number;
  phase: number;
  scenario: 'delay' | 'delayHalf';
  decisions: Offer[];
  events: OpportunityEvent[];
  history: NonNullable<Parameters<typeof bidRisk>[1]>;
};
type Outcome = ReturnType<typeof addedReceipt>;
type Label = { at: number | null; outcome: Outcome['outcome'] | 'idle'; actualXor: string; failedSales: number };
const serial = (value: unknown) => JSON.parse(JSON.stringify(value));

/** This change exists only in the disposable, digest-checked diagnostic engine.
 * Switch one Screen choice, preserving its price, subsequent guards, and watch semantics. */
export function flipDeferSource(source: string) {
  const anchor = 'watch = opening.admitted ? undefined : choice.watch;';
  assert.equal(source.split(anchor).length, 2, 'Expected exactly one first-order watch');
  return source.replace(
    anchor,
    `if (scenario?.flipOpening === decision.at) {
                if (!screen || scenario.jointMode || history || fees !== 0n || trades)
                  throw new Error('Not a first Screen bid');
                opening = { ...decision, admitted: !decision.admitted };
              }
              ${anchor}`
  );
}

/** Restore only the pinned TypeScript engine and apply the diagnostic in a disposable copy. */
function withEngine<T>(work: (run: OpportunityReplay) => T) {
  const pins = jointSources();
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'defer-forks-')));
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

type Pair = {
  at: number;
  start: number;
  predicted: string;
  beforeFees: string;
  now: Label;
  later: Label;
  proxyNow: string;
  proxyLater: string;
  fee: string;
};

/** Grade actual alternatives once per proposal and once per distinct quote hour.
 * The add-back holds every observed signature fixed. It cannot change sale timing. */
export function gradeDefer(rows: readonly Pair[]) {
  const difference = (r: Pair) => units(r.now.actualXor) - units(r.later.actualXor);
  const restored = (r: Pair) => difference(r) + BigInt(r.now.failedSales - r.later.failedSales) * BigInt(r.fee);
  const proxy = (r: Pair) => units(r.proxyNow) - units(r.proxyLater);
  const direction = (a: bigint, b: bigint) => Number((a > 0n && b > 0n) || (a < 0n && b < 0n));
  const bins = [...Map.groupBy(rows, (r) => r.at).values()];
  const score = (groups: Pair[][]) => {
    if (!groups.length) return null;
    const mean = (f: (r: Pair) => bigint) =>
      xor(groups.reduce((s, g) => s + g.reduce((n, r) => n + f(r), 0n) / BigInt(g.length), 0n) / BigInt(groups.length));
    const better = (f: (r: Pair) => bigint) =>
      groups.reduce((s, g) => s + g.filter((r) => f(r) > 0n).length / g.length, 0) / groups.length;
    return {
      estimatedXor: mean((r) => units(r.predicted)),
      actualXor: mean(difference),
      beforeFailedFeesXor: mean(restored),
      proxyXor: mean(proxy),
      absoluteErrorXor: mean((r) => {
        const d = units(r.predicted) - difference(r);
        return d > 0n ? d : -d;
      }),
      actualNowBetter: better(difference),
      predictedNowBetter: better((r) => units(r.predicted)),
      proxyNowBetter: better(proxy),
    };
  };
  for (const r of rows) {
    assert(r.now.at === r.at && r.now.outcome !== 'idle' && (r.later.at === null || r.later.at > r.at));
    assert(BigInt(r.fee) > 0n);
    for (const k of [r.now, r.later]) {
      assert(Number.isSafeInteger(k.failedSales) && k.failedSales >= 0);
      assert.equal(k.at === null, k.outcome === 'idle');
      if (k.outcome === 'idle') assert(!units(k.actualXor) && !k.failedSales);
      if (k.outcome === 'stale') assert(units(k.actualXor) === -BigInt(r.fee) && !k.failedSales);
    }
  }
  const count = (sample: readonly Pair[]) => sample.length;
  const side = (k: 'now' | 'later') => ({
    won: count(rows.filter((r) => r[k].outcome === 'won')),
    stale: count(rows.filter((r) => r[k].outcome === 'stale')),
    open: count(rows.filter((r) => r[k].outcome === 'open')),
    idle: count(rows.filter((r) => r[k].outcome === 'idle')),
    failedSales: rows.reduce((n, r) => n + r[k].failedSales, 0),
  });
  return {
    bids: rows.length,
    starts: new Set(rows.map((r) => r.start)).size,
    hours: bins.length,
    now: side('now'),
    later: side('later'),
    nowBetter: count(rows.filter((r) => difference(r) > 0n)),
    waitBetter: count(rows.filter((r) => difference(r) < 0n)),
    predictedRight: rows.reduce((n, r) => n + direction(units(r.predicted), difference(r)), 0),
    predictedSignChanges: count(rows.filter((r) => units(r.predicted) > 0n !== units(r.beforeFees) > 0n)),
    actualSignChanges: count(rows.filter((r) => difference(r) > 0n !== restored(r) > 0n)),
    perBid: score(rows.map((r) => [r])),
    perHour: score(bins),
  };
}

/** Use the frozen idle forks when waiting would sign nothing. For active approvals,
 * replay the opposite choice, then allow Screen to make every subsequent decision. */
export function auditDefer(root: string) {
  const panels = comparisonPanels('smart-ten-forward');
  assert.equal(panelDigest(panels.older), '25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9');
  assert.equal(panelDigest(panels.recent), '15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd');
  const rates = { ...smartTenForwardObservation().fees, slippagePercent: '0.5' };
  const costs = {
    buyFee: units(rates.networkFeeXor),
    sellFee: units(rates.sellNetworkFeeXor),
    buyRate: units(rates.swapFeePercent),
    sellRate: units(rates.sellSwapFeePercent),
    slip: 5n * 10n ** 17n,
  };
  assert.equal(costs.buyFee, costs.sellFee);
  const strategy = validationCandidate('smart-v22');
  const key = (scenario: string, start: number, at: number) => [scenario, start, at].join();
  const bytes = readFileSync('docs/reports/smart-rebound/entry.json');
  assert.equal(
    createHash('sha256').update(bytes).digest('hex'),
    '78735ed580b147914f0c36f23d68289abef0d616d4e5105ef0a1f500507e2d2c'
  );
  const archive: ReturnType<typeof reboundEntry> = JSON.parse(bytes.toString('utf8'));
  const labels = new Map(archive.rows.map((r) => [key(r.scenario, r.start, r.at), r]));
  assert.equal(labels.size, archive.rows.length);
  const delayed = ['delay', 'delayHalf'];
  const traces = (arm: 'screen' | 'shock' | 'defer') => {
    const all: Trace[] = JSON.parse(deferFiles(root, arm).fills);
    assert(all.length === 441 && all.every((t) => t.arm === arm));
    const sample = all.filter((t) => delayed.includes(t.scenario));
    for (const scenario of delayed) assert.equal(sample.filter((t) => t.scenario === scenario).length, 117);
    return sample;
  };
  const shock = new Set(
    traces('shock').flatMap((t) =>
      t.decisions
        .filter((d) => d.action === 'opening' && 'shock' in d && (d.shock as { add: boolean }).add)
        .map((d) => key(t.scenario, t.startMs, d.at))
    )
  );
  const candidates = traces('defer');
  const none: Label = { at: null, outcome: 'idle', actualXor: '0', failedSales: 0 };
  const receipt = (e: OpportunityEvent | undefined, settled: Parameters<typeof addedReceipt>[1]): Label => {
    if (!e) return none;
    assert(e.side === 'buy' && e.action === 'submit');
    const { outcome, actualXor, failedSales } = addedReceipt(e, settled);
    return { at: e.at, outcome, actualXor, failedSales };
  };
  let matched = 0;
  const rows = withEngine((run) =>
    traces('screen').flatMap((t) => {
      const { scenario, panel, phase, startMs: start } = t;
      const source = panels[panel],
        j = source.timestamps.indexOf(start);
      assert(j >= PRIOR && j + HOURS <= source.timestamps.length);
      const market = boundedMarket(source, j - PRIOR, j + HOURS);
      const review = launchReview(boundedMarket(source, j - PRIOR, j + 1), strategy, rates);
      assert.equal(review.rejection, undefined);
      const depth = scenario === 'delay' ? 1n : 2n;
      const candidate = candidates.find((c) => c.scenario === scenario && c.startMs === start)!;
      assert(candidate.panel === panel && candidate.phase === phase);
      const branch = (flipOpening?: number) => {
        const decisions: Offer[] = [],
          events: OpportunityEvent[] = [];
        const flags = {
          patience: true,
          entryMode: 'recheck',
          unwindMode: 'screen',
          flipOpening,
          production: { grantHours: HOURS, quoteMinute: 0, inclusionMinutes: 60 },
          fillSlippageBps: 50n,
          exitDepthPercent: depth === 1n ? 100n : 50n,
          impactLimit: BigInt(review.impactLimit),
          opportunity: true,
          conservativeMarks: true,
          bidObservations: t.history,
          observeOpportunity: (e: OpportunityEvent) => events.push(e),
          observePatience: (d: Offer) => decisions.push(d),
        } as const;
        const r = run(market, strategy, PRIOR, PRIOR + HOURS, rates, undefined, flags);
        return { events, decisions, fills: r.fills, failed: r.failedFills ?? [] };
      };
      const first = t.events[0];
      if (first) {
        const control = branch();
        assert.deepEqual(serial(control), {
          events: t.events,
          decisions: t.decisions,
          fills: t.fills,
          failed: t.failed,
        });
      }
      return t.decisions.flatMap((d, index) => {
        if (d.action !== 'opening' || (first && d.at > first.at)) return [];
        const { at, elapsedMs, estimateMs } = d;
        assert.equal(d.admitted, first?.at === at);
        assert.equal(elapsedMs, HOUR);
        assert.equal(estimateMs, bidRisk(at, t.history).estimateMs);
        const i = source.timestamps.indexOf(at);
        assert(i >= j && i < j + HOURS - 24);
        const xs = source.xorReserves.slice(i - PRIOR, i + 1),
          ts = source.tokenReserves.slice(i - PRIOR, i + 1);
        const input = BigInt(d.input);
        const terms = {
          costs,
          x: xs[PRIOR],
          t: ts[PRIOR],
          remainingMs: start + HOURS * HOUR - at,
          available: units('2'),
          ceiling: input,
          maximum: input,
          lotCap: openingCap(source.closeUnits[j]),
          opening: true,
          gain: 0n,
          limitBps: 100n * BigInt(review.impactLimit),
        };
        const decision = deferOpening('defer', d, xs, ts, terms);
        assert('defer' in decision);
        const { add, veto, active, supported, paths, full, half } = decision.defer;
        const estimate = depth === 1n ? full : half;
        const check = candidate.decisions.find((e) => e.action === 'opening' && e.at === at);
        if (
          check &&
          'defer' in check &&
          JSON.stringify(candidate.history) === JSON.stringify(t.history) &&
          check.input === d.input &&
          check.minimum === d.minimum &&
          (check.defer as { original: boolean }).original === d.admitted
        ) {
          assert.deepEqual(check.defer, decision.defer);
          matched++;
        }
        // From here on future books and receipts are labels only.
        const id = key(scenario, start, at),
          saved = labels.get(id);
        let now: Label, later: Label;
        if (!first) {
          assert(saved && saved.gate !== 'signed' && saved.phase === phase && saved.panel === panel);
          now = { at, outcome: saved.outcome, actualXor: saved.actualXor, failedSales: saved.failedSales };
          later = none;
        } else {
          const fork = branch(at);
          assert.deepEqual(serial(fork.decisions.slice(0, index + 1)), [
            ...t.decisions.slice(0, index),
            { ...d, admitted: !d.admitted },
          ]);
          const replacement = receipt(fork.events[0], fork);
          const original = receipt(first, t);
          now = d.admitted ? original : replacement;
          later = d.admitted ? replacement : original;
          if (d.admitted) {
            assert(saved && saved.gate === 'signed');
            assert.deepEqual(
              [now.outcome, now.actualXor, now.failedSales],
              [saved.outcome, saved.actualXor, saved.failedSales]
            );
          } else assert(!saved);
        }
        if (saved) assert(labels.delete(id));
        const q = { input, minimum: BigInt(d.minimum), floor: BigInt(d.floor), estimateMs, elapsedMs };
        const book = (h: number) => {
          assert(i + h < j + HOURS);
          return { x: source.xorReserves[i + h], t: source.tokenReserves[i + h] };
        };
        const proxySign = nextBid(q, terms, book);
        const proxyNow = settleBid(q, terms, book, 0, 1, depth);
        const proxyLater = settleBid(q, terms, book, proxySign, 1, depth);
        assert.equal(proxyNow.stale, now.outcome === 'stale');
        return [
          {
            scenario,
            panel,
            start,
            phase,
            at,
            kind: !first ? 'idle' : d.admitted ? 'signed' : 'earlier',
            priorAdd: shock.has(id),
            add,
            veto,
            active,
            supported,
            paths,
            fullEnter: full.enter,
            halfEnter: half.enter,
            fullWait: full.wait,
            halfWait: half.wait,
            predicted: xor(BigInt(estimate.delta)),
            beforeFees: xor(BigInt(estimate.beforeFailedSaleFees)),
            estimatedWaitMs: estimate.later.meanWaitMs,
            now,
            later,
            fee: d.fee,
            proxySign,
            proxyNow: xor(proxyNow.cash),
            proxyLater: xor(proxyLater.cash),
          },
        ];
      });
    })
  );
  assert.equal(labels.size, 0);
  assert(matched > 0);
  const summary = delayed.flatMap((scenario) =>
    [false, true].map((daily) => {
      const sample = rows.filter((r) => r.scenario === scenario && (daily || !r.phase));
      return {
        scenario,
        daily,
        all: gradeDefer(sample),
        idle: gradeDefer(sample.filter((r) => r.kind === 'idle')),
        earlier: gradeDefer(sample.filter((r) => r.kind === 'earlier')),
        signed: gradeDefer(sample.filter((r) => r.kind === 'signed')),
        add: gradeDefer(sample.filter((r) => r.add)),
        veto: gradeDefer(sample.filter((r) => r.veto)),
        prior: gradeDefer(sample.filter((r) => r.priorAdd)),
        cashPositive: gradeDefer(sample.filter((r) => units(r.predicted) > 0n)),
      };
    })
  );
  return { matched, summary, rows };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2], 'Expected scored directory');
  console.log(JSON.stringify(auditDefer(process.argv[2]), null, 2));
}
