/**
 * Post-score only. Pair time forecasts on the identical original Screen prefixes.
 * Run node --import tsx scripts/bots/smart-next-forecast.ts STUDY > STUDY/forecast.json.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { requiresLowImpact } from '@/features/bot-trading/quote-target';
import { trailingBid } from './smart-patience-rule';
import { openingCap } from './smart-bid-access';
import { type auditDefer, gradeDefer } from './smart-defer-forecast';
import { nextBid, settleBid } from './smart-defer-model';
import { jointOrigins } from './smart-joint-model';
import { bidRisk } from './smart-latency-rule';
import { nextFiles } from './smart-next-attribution';
import { nextContinuations } from './smart-next-continuation';
import { executableBid, nextTiming, saleBounds } from './smart-next-model';
import { nextOpening } from './smart-next-rule';
import {
  boundedMarket,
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

type Prior = ReturnType<typeof auditDefer>['rows'][number];
type Forecast = ReturnType<typeof nextTiming>['summary'];
type Quote = Parameters<typeof executableBid>[0];
type Point = {
  start: number;
  at: number;
  bidAt: number | null;
  fillAt: number | null;
  horizon: number;
  defer: Forecast;
  next: Forecast;
};

/** Reconstruct the old rule's full distribution, including the hours where
 * no bid was forecast. Reuse exactly its origins and conditional clocks.
 */
export function deferTiming(
  q: Quote,
  xs: readonly bigint[],
  ts: readonly bigint[],
  terms: Parameters<typeof executableBid>[1]
) {
  const origins = jointOrigins(q, xs, ts, { ...terms, remainingMs: Math.ceil(terms.remainingMs / HOUR) * HOUR });
  const rows = origins.flatMap((origin) => {
    const book = (h: number) => {
      assert(h >= 0 && origin + h < PRIOR && h * HOUR < terms.remainingMs);
      return { x: (terms.x * xs[origin + h]) / xs[origin], t: (terms.t * ts[origin + h]) / ts[origin] };
    };
    const sign = nextBid(q, terms, book);
    return ([0, 1] as const).flatMap((lag) => {
      const weight = BigInt(lag ? q.estimateMs : HOUR - q.estimateMs);
      if (!weight) return [];
      const { stale } = settleBid(q, terms, book, sign, lag, 1n);
      return [{ sign, stale, weight, lag }];
    });
  });
  return nextTiming(rows, terms.remainingMs).summary;
}

/** Count projected signatures whose simplified limits differ from final order checks.
 * No path is removed or repriced in this audit. Count each origin once under hourly inclusion.
 */
export function nextLimits(
  q: Quote,
  xs: readonly bigint[],
  ts: readonly bigint[],
  terms: Parameters<typeof executableBid>[1]
) {
  const { costs: c, lotCap } = terms;
  const net = (q.input * (10n ** 20n - c.buyRate)) / 10n ** 20n;
  const enlarged = requiresLowImpact('smart-v22', terms.maximum, q.input, true);
  const bounds = saleBounds(q.input, terms);
  const history = xs.slice(0, PRIOR).map((x, i) => bounds({ x, t: ts[i] }));
  const origins = jointOrigins(q, xs, ts, { ...terms, remainingMs: Math.ceil(terms.remainingMs / HOUR) * HOUR });
  let signable = 0,
    overImpact = 0,
    nowExcess = 0,
    laterExcess = 0;
  for (const i of origins) {
    const book = (h: number) => {
      assert(h >= 0 && i + h < PRIOR);
      return { x: (terms.x * xs[i + h]) / xs[i], t: (terms.t * ts[i + h]) / ts[i] };
    };
    const excess = (sign: number) => {
      const { x, t } = book(sign + 1);
      return Number(trailingBid(q.input, x, t, c) > lotCap);
    };
    const sign = executableBid(q, terms, book, history);
    nowExcess += excess(0);
    if (sign === null) continue;
    signable++;
    laterExcess += excess(sign);
    if (enlarged && net * 40n > book(sign).x + net) overImpact++;
  }
  return { paths: origins.length, signable, overImpact, nowExcess, laterExcess };
}

/** Score expiry, paid misses and actual time until a receipt. A buy following a
 * stale first bid is included in the time label. Conditional errors have their own denominators.
 */
export function gradeNext(rows: readonly Point[]) {
  const sign = (r: Point) => (r.bidAt === null ? null : r.bidAt - r.at);
  const fill = (r: Point) => (r.fillAt === null ? null : r.fillAt - r.at);
  const time = (r: Point) => fill(r) ?? r.horizon;
  for (const r of rows) {
    assert(Number.isSafeInteger(r.horizon) && r.horizon > 24 * HOUR && r.horizon <= HOURS * HOUR);
    assert(r.bidAt === null || (r.bidAt > r.at && r.bidAt < r.at + r.horizon));
    assert(r.fillAt === null || (r.bidAt !== null && r.fillAt >= r.bidAt + HOUR && r.fillAt < r.at + r.horizon));
    for (const f of [r.defer, r.next]) {
      assert(f.fillOrExpiryMs > 0 && f.fillOrExpiryMs <= r.horizon);
      assert([f.fillBps, f.unsignedBps, f.staleBps].every((b) => Number.isInteger(b) && b >= 0 && b <= 10000));
      assert(Math.abs(10000 - f.fillBps - f.unsignedBps - f.staleBps) <= 2);
    }
  }
  const score = (eachHour: boolean) => {
    if (!rows.length) return null;
    const groups = eachHour ? [...Map.groupBy(rows, (r) => r.at).values()] : rows.map((r) => [r]);
    const mean = (value: (r: Point) => number) =>
      groups.reduce((sum, g) => sum + g.reduce((s, r) => s + value(r), 0) / g.length, 0) / groups.length;
    const brier = (p: (r: Point) => number, yes: (r: Point) => boolean) =>
      mean((r) => (p(r) / 10000 - Number(yes(r))) ** 2);
    const first = (r: Point) => r.bidAt !== null && r.fillAt === r.bidAt + HOUR;
    const scoreModel = (k: 'defer' | 'next') => {
      const prob = (r: Point) => r[k].fillBps;
      return {
        unsigned: mean((r) => r[k].unsignedBps / 10000),
        fill: mean((r) => prob(r) / 10000),
        unsignedBrier: brier(
          (r) => r[k].unsignedBps,
          (r) => r.bidAt === null
        ),
        firstFillBrier: brier(prob, first),
        eventualFillBrier: brier(prob, (r) => r.fillAt !== null),
        hours: mean((r) => r[k].fillOrExpiryMs / HOUR),
        absoluteHours: mean((r) => Math.abs(time(r) - r[k].fillOrExpiryMs) / HOUR),
        windows: rows[0][k].byHour.map(({ hours }, i) => {
          const by = (r: Point) => {
            const v = r[k].byHour[i];
            assert.equal(v.hours, hours);
            return v;
          };
          const signed = (r: Point) => (sign(r) ?? Infinity) <= hours * HOUR;
          const filled = (r: Point) => (fill(r) ?? Infinity) <= hours * HOUR;
          return {
            hours,
            signed: mean((r) => Number(signed(r))),
            filled: mean((r) => Number(filled(r))),
            signBrier: brier((r) => by(r).signBps, signed),
            fillBrier: brier((r) => by(r).fillBps, filled),
          };
        }),
      };
    };
    return {
      unsigned: mean((r) => Number(r.bidAt === null)),
      fill: mean((r) => Number(r.fillAt !== null)),
      firstFill: mean((r) => Number(first(r))),
      hours: mean((r) => time(r) / HOUR),
      expiryOnlyError: mean((r) => (r.horizon - time(r)) / HOUR),
      defer: scoreModel('defer'),
      next: scoreModel('next'),
    };
  };
  const conditional = (key: 'signMs' | 'fillMs') => {
    const truth = key === 'signMs' ? sign : fill;
    const eligible = rows.filter((r) => truth(r) !== null);
    const shared = eligible.filter((r) => r.defer[key] !== null && r.next[key] !== null);
    const median = (a: number[]) => {
      const v = a.sort((x, y) => x - y);
      return v.length ? (v[Math.floor((v.length - 1) / 2)] + v[Math.floor(v.length / 2)]) / (2 * HOUR) : null;
    };
    const metric = (k: 'defer' | 'next') => ({
      eligible: eligible.filter((r) => r[k][key] !== null).length,
      medianHours: median(shared.map((r) => r[k][key]!)),
      absoluteHours: shared.length
        ? shared.reduce((s, r) => s + Math.abs(truth(r)! - r[k][key]!), 0) / (shared.length * HOUR)
        : null,
    });
    return {
      actual: eligible.length,
      shared: shared.length,
      medianHours: median(eligible.map((r) => truth(r)!)),
      sharedMedianHours: median(shared.map((r) => truth(r)!)),
      defer: metric('defer'),
      next: metric('next'),
    };
  };
  return {
    proposals: rows.length,
    starts: new Set(rows.map((r) => r.start)).size,
    hours: new Set(rows.map((r) => r.at)).size,
    unsigned: rows.filter((r) => r.bidAt === null).length,
    stale: rows.filter((r) => r.bidAt !== null && r.fillAt !== r.bidAt + HOUR).length,
    recovered: rows.filter((r) => r.bidAt !== null && r.fillAt !== null && r.fillAt > r.bidAt + HOUR).length,
    sign: conditional('signMs'),
    fill: conditional('fillMs'),
    perProposal: score(false),
    perHour: score(true),
  };
}

type Offer = Parameters<typeof nextOpening>[1];
type Trace = {
  panel: 'older' | 'recent';
  arm: string;
  scenario: 'delay' | 'delayHalf';
  phase: number;
  startMs: number;
  events: { at: number }[];
  decisions: Offer[];
  history: NonNullable<Parameters<typeof bidRisk>[1]>;
};

/** Restore forecasts using the visible Screen prefix only. Attach receipts and
 * realized-path approximations after computing the original policy choice.
 */
export function nextAudit(root: string) {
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
  const strategy = validationCandidate('smart-v22');
  const key = (scenario: string, start: number, at: number) => [scenario, start, at].join();
  const bytes = readFileSync('docs/reports/smart-defer/forecast.json');
  assert.equal(
    createHash('sha256').update(bytes).digest('hex'),
    '508ec64aefe6c1122c3b5f2cda0e7e24809488151cba448ebbcad9c4aae35f30'
  );
  const prior: Prior[] = JSON.parse(bytes.toString('utf8')).rows;
  const labels = new Map(prior.map((r) => [key(r.scenario, r.start, r.at), r]));
  const receipts = nextContinuations();
  const later = new Map(receipts.map((r) => [key(r.scenario, r.start, r.at), r]));
  assert.equal(labels.size, prior.length);
  assert.equal(later.size, receipts.length);
  assert.equal(later.size, labels.size);
  const clocks = ['delay', 'delayHalf'];
  const traces = (arm: 'screen' | 'next') => {
    const all: Trace[] = JSON.parse(nextFiles(root, arm).fills);
    assert(all.length === 441 && all.every((r) => r.arm === arm));
    const selected = all.filter((r) => clocks.includes(r.scenario));
    for (const scenario of clocks) assert.equal(selected.filter((r) => r.scenario === scenario).length, 117);
    return selected;
  };
  const scored = traces('next');
  let matched = 0;
  const rows = traces('screen').flatMap((t) => {
    const { startMs: start, panel, scenario, phase } = t;
    const source = panels[panel],
      j = source.timestamps.indexOf(start);
    assert(j >= PRIOR && j + HOURS <= source.timestamps.length);
    const review = launchReview(boundedMarket(source, j - PRIOR, j + 1), strategy, rates);
    assert.equal(review.rejection, undefined);
    const candidate = scored.find((c) => c.startMs === start && c.scenario === scenario)!;
    assert(candidate.phase === phase && candidate.panel === panel);
    const first = t.events[0];
    return t.decisions.flatMap((d) => {
      if (d.action !== 'opening' || (first && d.at > first.at)) return [];
      const { at, estimateMs, elapsedMs } = d;
      const i = source.timestamps.indexOf(at);
      assert(i >= j && i < j + HOURS - 24 && elapsedMs === HOUR);
      assert.equal(d.admitted, first?.at === at);
      assert.equal(estimateMs, bidRisk(at, t.history).estimateMs);
      const xs = source.xorReserves.slice(i - PRIOR, i + 1),
        ts = source.tokenReserves.slice(i - PRIOR, i + 1);
      const input = BigInt(d.input),
        horizon = start + HOURS * HOUR - at;
      const terms = {
        costs,
        x: xs[PRIOR],
        t: ts[PRIOR],
        remainingMs: horizon,
        available: units('2'),
        ceiling: input,
        maximum: units(strategy.amount),
        lotCap: openingCap(source.closeUnits[j]),
        opening: true,
        gain: 0n,
        limitBps: 100n * BigInt(review.impactLimit),
      };
      const q = {
        input,
        minimum: BigInt(d.minimum),
        floor: BigInt(d.floor),
        estimateMs,
        elapsedMs,
        watching: d.timing.action === 'watch',
      };
      const choice = nextOpening('next', d, xs, ts, terms);
      assert('next' in choice);
      const { next } = choice;
      const defer = deferTiming(q, xs, ts, terms);
      const check = candidate.decisions.find((c) => c.action === 'opening' && c.at === at);
      const same =
        !!check &&
        'next' in check &&
        isDeepStrictEqual(candidate.history, t.history) &&
        d.input === check.input &&
        d.minimum === check.minimum &&
        (check.next as { original: boolean }).original === d.admitted;
      if (same) {
        assert.deepEqual(check.next, next);
        matched++;
      }
      // Everything below this line uses labels or future books for evaluation only.
      const id = key(scenario, start, at);
      const saved = labels.get(id),
        actual = later.get(id);
      assert(saved && actual && saved.panel === panel && saved.phase === phase);
      assert.equal(saved.estimatedWaitMs, defer.signMs);
      assert.equal(actual.bidAt, saved.later.at);
      assert.equal(saved.fee, d.fee);
      assert(labels.delete(id) && later.delete(id));
      const book = (h: number) => {
        assert(i + h < j + HOURS);
        return { x: source.xorReserves[i + h], t: source.tokenReserves[i + h] };
      };
      const bounds = saleBounds(input, terms);
      const proxySign = executableBid(
        q,
        terms,
        book,
        xs.slice(0, PRIOR).map((x, n) => bounds({ x, t: ts[n] }))
      );
      const depth = scenario === 'delay' ? 1n : 2n;
      const proxy = settleBid(q, terms, book, proxySign, 1, depth);
      const value = depth === 1n ? next.full : next.half;
      const limits = nextLimits(q, xs, ts, terms);
      assert.equal(limits.paths, next.paths);
      assert.equal(Math.floor((10000 * limits.signable) / limits.paths), value.later.signedBps);
      return [
        {
          scenario,
          panel,
          phase,
          start,
          at,
          horizon,
          kind: saved.kind,
          bidAt: actual.bidAt,
          fillAt: actual.fillAt,
          now: saved.now,
          later: saved.later,
          fee: saved.fee,
          defer,
          next: next.later,
          matched: same,
          limits,
          paths: next.paths,
          add: next.add,
          veto: next.veto,
          priorAdd: saved.add,
          priorVeto: saved.veto,
          predicted: xor(BigInt(value.delta)),
          beforeFees: xor(BigInt(value.beforeFailedSaleFees)),
          proxyNow: saved.proxyNow,
          proxyLater: xor(proxy.cash),
          proxySign,
          priorSign: saved.proxySign,
          deferPredicted: saved.predicted,
        },
      ];
    });
  });
  assert(!labels.size && !later.size && matched > 0);
  const summary = clocks.flatMap((scenario) =>
    [false, true].map((daily) => {
      const sample = rows.filter((r) => r.scenario === scenario && (daily || !r.phase));
      // One decision per account avoids letting a long idle spell vote many times.
      const first = Array.from(Map.groupBy(sample, (r) => r.start).values(), (group) =>
        group.reduce((a, b) => (a.at < b.at ? a : b))
      );
      const score = (group: typeof sample) => ({
        ...gradeNext(group),
        cash: gradeDefer(group),
        confirmed: group.filter((r) => r.proxySign !== null).length,
        exact: group.filter((r) => r.proxySign !== null && r.at + r.proxySign * HOUR === r.bidAt).length,
        oldConfirmed: group.filter((r) => r.priorSign !== null).length,
        oldExact: group.filter((r) => r.priorSign !== null && r.at + r.priorSign * HOUR === r.bidAt).length,
      });
      return {
        scenario,
        daily,
        all: score(sample),
        first: score(first),
        calibration: [0, 2500, 5000, 7500].map((lower) => {
          const selected = sample.filter(
            (r) => r.next.fillBps >= lower && (lower === 7500 || r.next.fillBps < lower + 2500)
          );
          const { proposals, hours, perHour } = gradeNext(selected);
          return { lower, proposals, hours, predicted: perHour?.next.fill ?? null, actual: perHour?.fill ?? null };
        }),
        idle: score(sample.filter((r) => r.kind === 'idle')),
        earlier: score(sample.filter((r) => r.kind === 'earlier')),
        signed: score(sample.filter((r) => r.kind === 'signed')),
        older: score(sample.filter((r) => r.panel === 'older')),
        recent: score(sample.filter((r) => r.panel === 'recent')),
        add: score(sample.filter((r) => r.add)),
        veto: score(sample.filter((r) => r.veto)),
        prior: score(sample.filter((r) => r.priorAdd)),
      };
    })
  );
  return { matched, summary, rows };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2], 'Expected scored directory');
  console.log(JSON.stringify(nextAudit(process.argv[2]), null, 2));
}
