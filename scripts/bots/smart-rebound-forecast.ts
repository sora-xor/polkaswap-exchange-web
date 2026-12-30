/** Post-score audit. Use the first review after a sale failure even if no profitable retry is possible.
 * node --import tsx scripts/bots/smart-rebound-forecast.ts STUDY > STUDY/forecast.json
 */
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import type { QuantFill, QuantFailedFill } from '@/features/bot-trading/quant-loop';
import { quotedCredit } from './smart-cadence-audit';
import type { ContinuationEvent } from './smart-continuation-rule';
import { firstReceipt } from './smart-passage-model';
import { reboundFiles } from './smart-rebound-attribution';
import { reboundRetry } from './smart-rebound-rule';
import { MODES, type ReboundMode } from './smart-rebound-validation';
import { HOUR, HOURS, panelDigest, units, xor } from './smart-validation-replay';
import { comparisonPanels, smartTenForwardObservation } from './super-smart-compare';

const END = 502;
type State = { held: bigint; basis: bigint; available: bigint; fee: bigint; sellRate: bigint; hours: number };
type Pool = { x: bigint; t: bigint };
type Trace = {
  arm: ReboundMode | 'screen';
  panel: 'older' | 'recent';
  scenario: string;
  phase: number;
  startMs: number;
  fills: QuantFill[];
  failed: QuantFailedFill[];
  events: (ContinuationEvent & { rebound?: ReturnType<typeof reboundRetry> })[];
};
type Market = ReturnType<typeof comparisonPanels>['older'];

/** Reprice the residual in every book, match movements into and out of failure and
 * compare with the same estimator without requiring a past missed sale.
 * At hour zero the last failed receipt is one hour old. The observed lag is one hour.
 */
export function afterFailure(q: State, books: readonly Pool[]) {
  const { basis, held, available, fee, sellRate, hours } = q;
  assert(books.length === END + 1 && basis > 0n && held > 0n && fee > 0n && available >= 0n);
  assert(Number.isSafeInteger(hours) && hours > 0 && hours <= HOURS);
  const quote = ({ x, t }: Pool) => ({
    credit: quotedCredit('sell', held, x, t, sellRate, 50n),
    legal: 19n * held <= t,
  });
  const historical = books.map(quote);
  const current = historical[END];
  const order = { ...q, ...books[END], minimum: current.credit, target: 1n, lagMs: HOUR };
  const move = (i: number, n: number) => {
    const a = historical[i].credit,
      b = historical[i - n].credit;
    return Number((20000n * (a - b)) / (a + b || 1n));
  };
  const origins: { i: number; distance: number; miss: boolean }[] = [];
  for (let i = 26; i + hours <= END; i++) {
    if (!historical[i - 2].legal) continue;
    const distance =
      Math.abs(move(i - 1, 1) - move(END - 1, 1)) +
      Math.abs(move(i, 1) - move(END, 1)) +
      Math.abs(move(i, 24) - move(END, 24));
    origins.push({ i, distance, miss: historical[i - 1].credit < historical[i - 2].credit });
  }
  origins.sort((a, b) => a.distance - b.distance || b.i - a.i);
  const estimate = (matched: boolean) => {
    const selected: number[] = [];
    const limit = Math.ceil(Math.sqrt(origins.length));
    for (const { i, miss } of origins) {
      if (matched && !miss) continue;
      if (selected.every((j) => Math.abs(i - j) > 2)) selected.push(i);
      if (selected.length >= limit) break;
    }
    if (!selected.length) return null;
    let won = 0,
      again = 0,
      elapsed = 0;
    let cash = 0n,
      paid = 0n;
    for (const i of selected) {
      const offer = (h: number) => {
        assert(i + h < END && h < hours);
        return quote({
          x: (books[END].x * books[i + h].x) / books[i].x,
          t: (books[END].t * books[i + h].t) / books[i].t,
        });
      };
      const result = firstReceipt(order, offer, hours * HOUR, 0, 1);
      if (result.sold) won++;
      if (result.failed) again++;
      cash += result.cash - basis;
      paid += result.failed;
      elapsed += result.time / HOUR;
    }
    const paths = selected.length;
    return {
      paths,
      won,
      again,
      restrictedHours: elapsed / paths,
      meanXor: xor(cash / BigInt(paths)),
      futureFailedFeesXor: xor(paid / BigInt(paths)),
    };
  };
  return {
    currentlyProfitable: current.legal && current.credit > basis + fee && available >= fee,
    matched: estimate(true),
    ordinary: estimate(false),
  };
}

/** Separate the visible lot and fee state from the future label. Account cash includes
 * preceding failed bids, principal and actual partial proceeds through the review only.
 */
export function visibleState(t: Pick<Trace, 'fills' | 'failed'>, at: number) {
  const receipts = [...t.fills, ...t.failed].filter((r) => r.timestamp < at).sort((a, b) => a.timestamp - b.timestamp);
  let available = units('2'),
    basis = 0n,
    held = 0n,
    misses = 0,
    partial = false;
  for (const r of receipts) {
    const fee = units(r.fee);
    available -= fee;
    basis += fee;
    if ('reason' in r) {
      if (r.side === 'sell' && fee > 0n) misses++;
    } else if (r.side === 'buy') {
      assert.equal(held, 0n);
      held = units(r.output);
      basis += units(r.input);
    } else {
      held -= units(r.input);
      basis -= units(r.output);
      assert.equal(held > 0n, !!r.partial);
      partial = !!r.partial;
      if (!partial) {
        basis = 0n;
        misses = 0;
      }
    }
    assert(held >= 0n && available >= 0n);
  }
  return { available, basis, held, misses, partial };
}

/** Check every delayed retry estimate against its original signed quote before labeling it. */
function checkRetries(t: Trace, m: Market, depth: bigint, sellRate: bigint) {
  const end = t.startMs + HOURS * HOUR;
  return t.events.flatMap((e) => {
    if (!e.rebound) return [];
    const { at } = e;
    const i = m.timestamps.indexOf(at);
    const state = visibleState(t, at);
    assert(t.arm !== 'screen' && i >= END && e.side === 'sell' && e.originalTarget && e.forecastMs && !state.partial);
    assert.equal(state.held, BigInt(e.input));
    const previous = t.fills.filter((r) => r.timestamp < at && r.side === 'buy').at(-1)!;
    const waited = t.events.some((r) => r.at > previous.timestamp && r.at < at && r.action === 'wait');
    const retry = reboundRetry(
      t.arm,
      {
        ...state,
        x: m.xorReserves[i] / depth,
        t: m.tokenReserves[i] / depth,
        sellRate,
        lagMs: e.forecastMs,
        minimum: BigInt(e.minimum),
        fee: BigInt(e.fee),
        target: BigInt(e.originalTarget),
      },
      m.xorReserves.slice(i - END, i + 1),
      m.tokenReserves.slice(i - END, i + 1),
      end - at,
      state.misses,
      waited
    );
    assert.deepEqual(e.rebound, retry);
    assert.equal(retry.wait, e.action === 'wait');
    const attempted = [...t.fills, ...t.failed].find((r) => r.quotedAt === at);
    assert.equal(!!attempted, !retry.wait);
    const close = t.fills.find((r) => r.timestamp > at && r.side === 'sell' && !r.partial);
    return [
      {
        arm: t.arm,
        scenario: t.scenario,
        start: t.startMs,
        phase: t.phase,
        at,
        ...retry,
        stale: attempted ? 'reason' in attempted : null,
        won: !!close && units(close.roundTripNetXor!) > 0n,
      },
    ];
  });
}

/** For a delayed Screen lot, grade at the next possible quote even when that quote
 * would have been blocked. A pending order has neither a paid fee nor proceeds.
 */
function labelFailure(t: Trace, r: QuantFailedFill, m: Market, depth: bigint, rate: bigint) {
  const at = r.timestamp + HOUR,
    end = t.startMs + HOURS * HOUR;
  assert(r.timestamp === r.quotedAt + HOUR && r.side === 'sell' && units(r.fee) > 0n && r.timestamp < end);
  const state = visibleState(t, at);
  const i = m.timestamps.indexOf(at);
  const hours = (end - at) / HOUR;
  assert(state.misses > 0 && state.held > 0n && hours >= 0 && (!hours || i >= END));
  const forecast =
    !hours || state.partial
      ? null
      : afterFailure(
          { ...state, hours, sellRate: rate, fee: units(r.fee) },
          Array.from({ length: END + 1 }, (_, j) => ({
            x: m.xorReserves[i - END + j] / depth,
            t: m.tokenReserves[i - END + j] / depth,
          }))
        );
  const close = t.fills.find((f) => f.timestamp >= at && f.side === 'sell' && !f.partial);
  const stop = close?.timestamp ?? end;
  const additional = t.failed.filter((f) => f.timestamp >= at && f.timestamp < stop);
  assert(additional.every((f) => f.side === 'sell'));
  const proceeds = t.fills
    .filter((f) => f.timestamp >= at && f.timestamp <= stop)
    .reduce((s, f) => s + units(f.output) - units(f.fee), 0n);
  const net = proceeds - state.basis - additional.reduce((s, f) => s + units(f.fee), 0n);
  if (close) assert.equal(net, units(close.roundTripNetXor!));
  return {
    scenario: t.scenario,
    start: t.startMs,
    phase: t.phase,
    receipt: r.timestamp,
    at,
    miss: state.misses,
    partial: state.partial,
    hours,
    forecast,
    close: close?.timestamp ?? null,
    won: !!close && net > 0n,
    again: additional.length > 0,
    cashXor: xor(net),
    restrictedHours: (stop - at) / HOUR,
  };
}
type Label = ReturnType<typeof labelFailure>;

/** Grade both estimators on identical supported rows, with one vote per receipt hour
 * as well as one per failed sale. Zero support never implies a failed recovery.
 */
export function gradeRecoveries(rows: readonly Label[]) {
  const supported = rows.filter((r) => r.forecast?.matched && r.forecast.ordinary);
  const byHour = Map.groupBy(supported, (r) => r.receipt);
  const grade = (groups: Label[][]) => {
    if (!groups.length) return null;
    const mean = (fn: (r: Label) => number) =>
      groups.reduce((s, g) => s + g.reduce((x, r) => x + fn(r), 0) / g.length, 0) / groups.length;
    const value = (fn: (r: Label) => string) =>
      xor(
        groups.reduce((s, g) => s + g.reduce((x, r) => x + units(fn(r)), 0n) / BigInt(g.length), 0n) /
          BigInt(groups.length)
      );
    const score = (key: 'ordinary' | 'matched') => {
      const estimate = (r: Label) => r.forecast![key]!;
      const prob = (r: Label) => estimate(r).won / estimate(r).paths;
      return {
        probability: mean(prob),
        brier: mean((r) => (prob(r) - Number(r.won)) ** 2),
        again: mean((r) => estimate(r).again / estimate(r).paths),
        restrictedHours: mean((r) => estimate(r).restrictedHours),
        meanXor: value((r) => estimate(r).meanXor),
      };
    };
    return {
      ordinary: score('ordinary'),
      matched: score('matched'),
      observed: {
        probability: mean((r) => Number(r.won)),
        again: mean((r) => Number(r.again)),
        restrictedHours: mean((r) => r.restrictedHours),
        meanXor: value((r) => r.cashXor),
      },
    };
  };
  return {
    failures: rows.length,
    won: rows.filter((r) => r.won).length,
    unclosed: rows.filter((r) => !r.close).length,
    supported: supported.length,
    hours: byHour.size,
    perSale: grade(supported.map((r) => [r])),
    perHour: grade([...byHour.values()]),
  };
}

/** Keep actual subsequent policy decisions separate from the unconditional Screen benchmark. */
export function reboundForecast(root: string) {
  const panels = comparisonPanels('smart-ten-forward');
  assert.equal(panelDigest(panels.older), '25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9');
  assert.equal(panelDigest(panels.recent), '15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd');
  const rate = units(smartTenForwardObservation().fees.sellSwapFeePercent);
  const labels: Label[] = [],
    retries: ReturnType<typeof checkRetries> = [];
  for (const arm of ['screen', ...MODES] as const) {
    const traces: Trace[] = JSON.parse(reboundFiles(root, arm).fills);
    for (const scenario of ['delay', 'delayHalf']) {
      const subset = traces.filter((t) => t.scenario === scenario);
      assert.equal(subset.length, 117);
      for (const t of subset) {
        assert.equal(t.arm, arm);
        const market = panels[t.panel],
          depth = scenario === 'delay' ? 1n : 2n;
        if (arm === 'screen')
          labels.push(...t.failed.filter((r) => r.side === 'sell').map((r) => labelFailure(t, r, market, depth, rate)));
        else retries.push(...checkRetries(t, market, depth, rate));
      }
    }
  }
  const summary = ['delay', 'delayHalf'].flatMap((scenario) =>
    [false, true].map((daily) => {
      const rows = labels.filter((r) => r.scenario === scenario && (daily || !r.phase));
      return {
        scenario,
        daily,
        first: gradeRecoveries(rows.filter((r) => r.miss === 1)),
        repeated: gradeRecoveries(rows.filter((r) => r.miss > 1)),
        all: gradeRecoveries(rows),
      };
    })
  );
  return { summary, labels, retries };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2]);
  process.stdout.write(JSON.stringify(reboundForecast(process.argv[2]), null, 2) + '\n');
}
