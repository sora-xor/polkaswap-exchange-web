/** Post-score audit. Each paid delayed sale failure gets its own next-review forecast.
 * node --import tsx scripts/bots/smart-horizon-failure.ts STUDY > STUDY/failure.json
 */
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import type { QuantFill, QuantFailedFill } from '@/features/bot-trading/quant-loop';
import { quotedCredit } from './smart-cadence-audit';
import { horizonFiles } from './smart-horizon-attribution';
import { terminalLot, terminalRisk } from './smart-horizon-model';
import { MODES, type HorizonMode } from './smart-horizon-validation';
import type { ExitQuote } from './smart-opportunity-rule';
import { firstReceipt, HOUR, passageTracks, type Track } from './smart-passage-model';
import { visibleState } from './smart-rebound-forecast';
import { HOURS, panelDigest, PRIOR, units, xor } from './smart-validation-replay';
import { comparisonPanels, smartTenForwardObservation } from './super-smart-compare';

type Trace = {
  arm: HorizonMode | 'screen';
  scenario: string;
  panel: 'older' | 'recent';
  startMs: number;
  phase: number;
  fills: QuantFill[];
  failed: QuantFailedFill[];
};
type Market = Pick<ReturnType<typeof comparisonPanels>['older'], 'timestamps' | 'xorReserves' | 'tokenReserves'>;
type Terms = Parameters<typeof terminalLot>[0] & { held: bigint; sellRate: bigint };
type Outcome = ReturnType<typeof terminalLot>;
type Series = readonly bigint[];

/** Extend Passage's nearest one-hour and one-day moves to blocked spot books and short horizons.
 * Admit only full historical follow-ups ending strictly before the current review.
 */
function fallback(q: ExitQuote, xs: Series, ts: Series, remainingMs: number): Track[] {
  const last = Math.floor((remainingMs - 1) / HOUR);
  const credit = (x: bigint, t: bigint) => quotedCredit('sell', q.held, x, t, q.sellRate, 50n);
  const value = xs.map((x, i) => credit((q.x * x) / xs[PRIOR], (q.t * ts[i]) / ts[PRIOR]));
  const move = (i: number, n: number) => ((value[i] - value[i - n]) * 10000n) / (value[i - n] || 1n);
  const distance = (i: number, n: number) => Math.abs(Number(move(i, n) - move(PRIOR, n)));
  const origins: { index: number; distance: number }[] = [];
  for (let i = 24; i + last < PRIOR; i++) origins.push({ index: i, distance: distance(i, 1) + distance(i, 24) });
  origins.sort((a, b) => a.distance - b.distance || b.index - a.index);
  const tracks: Track[] = [];
  const count = Math.ceil(Math.sqrt(origins.length));
  for (const { index } of origins) {
    if (tracks.some((t) => Math.abs(t.index - index) <= 2)) continue;
    const offer = (h: number) => {
      assert(Number.isSafeInteger(h) && h >= 0 && h <= last && index + h < PRIOR);
      const x = (q.x * xs[index + h]) / xs[index],
        t = (q.t * ts[index + h]) / ts[index];
      return { credit: credit(x, t), legal: t >= q.held * 19n };
    };
    tracks.push({ index, offer });
    if (tracks.length === count) break;
  }
  assert.equal(tracks.length, count);
  return tracks;
}

/** No loss allowance. Only a strictly profitable receipt can close the lot. */
function profitOnly(q: ExitQuote, offer: Track['offer'], remainingMs: number): Outcome {
  let legal = false;
  const outcome = firstReceipt(
    q,
    (h) => {
      const quote = offer(h);
      legal ||= quote.legal;
      return quote;
    },
    remainingMs,
    0,
    1
  );
  const failures = Number(outcome.failed / q.fee);
  const fees = outcome.paid;
  const cash = outcome.cash - q.basis;
  const timeMs = outcome.time;
  if (outcome.sold) {
    assert(cash > 0n);
    return { cash, timeMs, failures, open: false, reason: 'profit' };
  }
  const reason = fees + q.fee > q.available ? 'budget' : failures ? 'stale' : legal ? 'price' : 'blocked';
  return { cash, timeMs, failures, open: true, reason };
}

/** Evaluate both policies on identical historical origins using only the visible 503 books.
 * The failed receipt has already established a one-hour lag. Every projection starts at this review.
 */
export function failureForecast(state: Terms, xs: Series, ts: Series, depth: 1n | 2n) {
  assert(xs.length === PRIOR + 1 && ts.length === PRIOR + 1 && xs.every((x) => x > 0n) && ts.every((t) => t > 0n));
  const { remainingMs, held, sellRate } = state;
  assert(Number.isSafeInteger(remainingMs) && remainingMs > 0 && remainingMs <= HOURS * HOUR);
  const x = xs[PRIOR] / depth,
    t = ts[PRIOR] / depth;
  const minimum = quotedCredit('sell', held, x, t, sellRate, 50n);
  const q = { ...state, x, t, minimum, target: 1n, lagMs: HOUR };
  const legal = t >= held * 19n;
  const paths = legal && minimum && remainingMs > 6 * HOUR ? passageTracks(q, xs, ts, remainingMs) : [];
  const tracks = paths.length ? paths : fallback(q, xs, ts, remainingMs);
  const estimate = (rows: Outcome[]) => {
    const risk = terminalRisk(rows.map((outcome) => ({ weight: 1n, outcome })));
    const loss = rows.filter((r) => !r.open && r.cash < 0n);
    const count = (fn: (outcome: Outcome) => boolean) => rows.filter(fn).length;
    return {
      ...risk.stats,
      open: Number(risk.open),
      lost: loss.length,
      won: count((r) => r.cash > 0n),
      again: count((r) => r.failures > 0),
      cashXor: xor(risk.cash / risk.mass),
      debitXor: xor(risk.debit / risk.mass),
      saleLossXor: xor(loss.reduce((sum, r) => sum - r.cash, 0n) / risk.mass),
    };
  };
  return {
    legal,
    profitable: legal && minimum > state.basis + state.fee && state.available >= state.fee,
    source: paths.length ? 'passage' : 'analogues',
    paths: tracks.length,
    terminal: estimate(tracks.map(({ offer }) => terminalLot(state, offer, 0, 1))),
    profitOnly: estimate(tracks.map(({ offer }) => profitOnly(q, offer, remainingMs))),
  };
}

/** Label one failure through the first whole settlement or expiry. Earlier partial receipts
 * stay in the visible debit. A pending swap is neither a paid fee nor a liquidation.
 */
export function failureLabel(t: Trace, failure: QuantFailedFill, market: Market, sellRate: bigint) {
  const receipt = failure.timestamp,
    at = receipt + HOUR,
    end = t.startMs + HOURS * HOUR;
  const fee = units(failure.fee);
  assert(receipt === failure.quotedAt + HOUR && failure.side === 'sell' && fee > 0n && at <= end);
  assert(t.scenario === 'delay' || t.scenario === 'delayHalf');
  const state = visibleState(t, at);
  const buy = t.fills.filter((r) => r.timestamp < at && r.side === 'buy').at(-1);
  assert(buy && state.held > 0n && state.misses > 0);
  const remainingMs = end - at;
  let forecast: ReturnType<typeof failureForecast> | null = null;
  if (remainingMs && !state.partial) {
    const i = market.timestamps.indexOf(at);
    assert(i >= PRIOR);
    const window = (series: Series) => series.slice(i - PRIOR, i + 1);
    const terms = { ...state, fee, sellRate, remainingMs, principal: units(buy.input), ageMs: at - buy.timestamp };
    forecast = failureForecast(
      terms,
      window(market.xorReserves),
      window(market.tokenReserves),
      t.scenario === 'delay' ? 1n : 2n
    );
  }
  const close = t.fills.find((r) => r.timestamp >= at && r.timestamp < end && r.side === 'sell' && !r.partial);
  const stop = close?.timestamp ?? end;
  const sales = t.fills.filter((r) => r.timestamp >= at && r.timestamp < end && r.timestamp <= stop);
  const failures = t.failed.filter((r) => r.timestamp >= at && r.timestamp < stop);
  assert([...sales, ...failures].every((r) => r.side === 'sell'));
  const extraFees = failures.reduce((sum, r) => sum + units(r.fee), 0n);
  const cash = sales.reduce((sum, r) => sum + units(r.output) - units(r.fee), -state.basis - extraFees);
  if (close) assert.equal(cash, units(close.roundTripNetXor!));
  return {
    arm: t.arm,
    scenario: t.scenario,
    panel: t.panel,
    start: t.startMs,
    phase: t.phase,
    receipt,
    at,
    miss: state.misses,
    partial: state.partial,
    remainingHours: remainingMs / HOUR,
    basisXor: xor(state.basis),
    forecast,
    close: close?.timestamp ?? null,
    open: !close,
    lost: !!close && cash < 0n,
    won: !!close && cash > 0n,
    again: extraFees > 0n,
    extraFailedFeesXor: xor(extraFees),
    cashXor: xor(cash),
    debitXor: xor(!close && cash < 0n ? -cash : 0n),
    saleLossXor: xor(close && cash < 0n ? -cash : 0n),
    restrictedHours: (stop - at) / HOUR,
  };
}
type Label = ReturnType<typeof failureLabel>;

/** Count overlapping decisions individually and reweight so every receipt hour also gets exactly one vote.
 * Time to settlement is right-censored at expiry. The expiry open label itself is observed.
 */
export function gradeFailures(rows: readonly Label[]) {
  const supported = rows.filter((r) => r.forecast);
  const byHour = Map.groupBy(supported, (r) => r.receipt);
  const grade = (groups: Label[][]) => {
    if (!groups.length) return null;
    const mean = (fn: (r: Label) => number) =>
      groups.reduce((s, g) => s + g.reduce((a, r) => a + fn(r), 0) / g.length, 0) / groups.length;
    const value = (fn: (r: Label) => string) =>
      xor(
        groups.reduce((s, g) => s + g.reduce((a, r) => a + units(fn(r)), 0n) / BigInt(g.length), 0n) /
          BigInt(groups.length)
      );
    const score = (key: 'terminal' | 'profitOnly') => {
      const risk = (r: Label) => r.forecast![key];
      const prob = (r: Label, metric: 'open' | 'won' | 'lost' | 'again') => risk(r)[metric] / r.forecast!.paths;
      return {
        open: mean((r) => prob(r, 'open')),
        openBrier: mean((r) => (prob(r, 'open') - Number(r.open)) ** 2),
        won: mean((r) => prob(r, 'won')),
        lost: mean((r) => prob(r, 'lost')),
        lossBrier: mean((r) => (prob(r, 'lost') - Number(r.lost)) ** 2),
        again: mean((r) => prob(r, 'again')),
        cashXor: value((r) => risk(r).cashXor),
        debitXor: value((r) => risk(r).debitXor),
        saleLossXor: value((r) => risk(r).saleLossXor),
        restrictedHours: mean((r) => risk(r).meanMs / HOUR),
      };
    };
    return {
      terminal: score('terminal'),
      profitOnly: score('profitOnly'),
      observed: {
        open: mean((r) => Number(r.open)),
        won: mean((r) => Number(r.won)),
        lost: mean((r) => Number(r.lost)),
        again: mean((r) => Number(r.again)),
        cashXor: value((r) => r.cashXor),
        debitXor: value((r) => r.debitXor),
        saleLossXor: value((r) => r.saleLossXor),
        restrictedHours: mean((r) => r.restrictedHours),
      },
    };
  };
  const count = (fn: (r: Label) => boolean) => rows.filter(fn).length;
  return {
    failures: rows.length,
    hours: new Set(rows.map((r) => r.receipt)).size,
    open: count((r) => r.open),
    won: count((r) => r.won),
    lost: count((r) => r.lost),
    again: count((r) => r.again),
    noReview: count((r) => !r.remainingHours),
    partial: count((r) => r.partial),
    supported: supported.length,
    supportedHours: byHour.size,
    perDecision: grade(supported.map((r) => [r])),
    perHour: grade([...byHour.values()]),
  };
}

/** Read only the two delayed clocks. Keep disjoint and shifted calendars separate for every arm. */
export function horizonFailures(root: string) {
  const panels = comparisonPanels('smart-ten-forward');
  assert.equal(panelDigest(panels.older), '25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9');
  assert.equal(panelDigest(panels.recent), '15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd');
  const rate = units(smartTenForwardObservation().fees.sellSwapFeePercent);
  const labels: Label[] = [];
  type Grade = ReturnType<typeof gradeFailures>;
  const summary: {
    arm: Trace['arm'];
    scenario: string;
    daily: boolean;
    all: Grade;
    first: Grade;
    repeated: Grade;
  }[] = [];
  for (const arm of ['screen', ...MODES] as const) {
    const traces: Trace[] = JSON.parse(horizonFiles(root, arm).fills);
    for (const scenario of ['delay', 'delayHalf']) {
      const subset = traces.filter((t) => t.scenario === scenario);
      assert.equal(subset.length, 117);
      assert.equal(subset.filter((t) => !t.phase).length, 10);
      assert.equal(new Set(subset.map((t) => t.startMs)).size, 117);
      const failures = subset.flatMap((t) => {
        assert.equal(t.arm, arm);
        return t.failed
          .filter((r) => r.side === 'sell' && units(r.fee) > 0n)
          .map((r) => failureLabel(t, r, panels[t.panel], rate));
      });
      labels.push(...failures);
      for (const daily of [false, true]) {
        const rows = failures.filter((r) => daily || !r.phase);
        summary.push({
          arm,
          scenario,
          daily,
          all: gradeFailures(rows),
          first: gradeFailures(rows.filter((r) => r.miss === 1)),
          repeated: gradeFailures(rows.filter((r) => r.miss > 1)),
        });
      }
    }
  }
  return { summary, labels };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2]);
  process.stdout.write(JSON.stringify(horizonFailures(process.argv[2]), null, 2) + '\n');
}
