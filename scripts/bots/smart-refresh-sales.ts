/** Post-score only. Run node --import tsx scripts/bots/smart-refresh-sales.ts STUDY > sales.json.
 * One-hour sell calibration on signed orders. Each cohort is separate. No strategy hooks.
 */
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { quotedCredit } from './smart-cadence-audit';
import { refreshFiles } from './smart-refresh-attribution';
import { saleEpisodes } from './smart-retry-audit';
import { HOUR, HOURS, PRIOR, panelDigest, units, xor } from './smart-validation-replay';
import { comparisonPanels, smartTenForwardObservation } from './super-smart-compare';

const arms = ['screen', 'surge', 'refreshEntry', 'refreshRisk', 'refresh'] as const;
const scenarios = ['delay', 'delayHalf'] as const;
type Trace = Parameters<typeof saleEpisodes>[0];
type Panel = { timestamps: number[]; xorReserves: bigint[]; tokenReserves: bigint[] };
type Costs = { fee: bigint; rate: bigint };
type Book = { x: bigint; t: bigint };
type Kind = 'first' | 'retry' | 'continuation';

/** Match exitPool then depletedPool from the replay, with a fixed quantity already sold. */
function visible(m: Panel, i: number, half: boolean, sold: bigint) {
  const divisor = half ? 2n : 1n;
  const x = m.xorReserves[i] / divisor,
    t = m.tokenReserves[i] / divisor;
  assert(x > 0n && t > 0n);
  return { x: (x * t) / (t + sold), t: t + sold };
}

/** Full-hour counterpart of Refresh. Condition on the protected XOR quote for the exact DAI lot. */
export function saleForecast(books: Book[], input: bigint, minimum: bigint, rate: bigint) {
  assert(books.length === PRIOR + 1 && input > 0n && minimum > 0n);
  const quote = ({ x, t }: Book) => quotedCredit('sell', input, x, t, rate, 50n);
  const bids = books.map(quote);
  assert.equal(bids[PRIOR], minimum, 'Wrong signed sale minimum');
  const moved = (i: number) => books[i].x !== books[i - 1].x || books[i].t !== books[i - 1].t;
  const state = (i: number) => {
    if (!moved(i)) return moved(i - 1) ? 'pause' : 'idle';
    const a = bids[i - 1],
      b = bids[i];
    const speed = a === b ? 0n : (20000n * (b - a)) / (b + a);
    return speed > 50n ? 'rapidUp' : speed < -50n ? 'rapidDown' : 'ordinary';
  };
  const current = state(PRIOR);
  let changed = 0,
    misses = 0,
    recent = 0,
    examples = 0,
    updates = 0,
    bad = 0;
  for (let i = 0; i < PRIOR; i++) {
    const update = moved(i + 1);
    if (update) changed++;
    if (bids[i + 1] < bids[i]) misses++;
    if (update && PRIOR - i <= 24) recent++;
    if (i < 2 || state(i) !== current) continue;
    examples++;
    if (!update) continue;
    updates++;
    const x = (books[PRIOR].x * books[i + 1].x) / books[i].x,
      t = (books[PRIOR].t * books[i + 1].t) / books[i].t;
    if (!x || !t || quote({ x, t }) < minimum) bad++;
  }
  const numerator = (updates + 1) * 26 + (recent + 1) * (examples + 2);
  const denominator = 2 * (examples + 2) * 26;
  const bps = (n: number, d: number) => Math.floor((10000 * n) / d);
  const total = denominator * (updates + 2);
  return {
    state: current,
    examples,
    updates,
    bad,
    recent,
    refresh: {
      update: bps(numerator, denominator),
      adverse: bps(bad + 1, updates + 2),
      fill: bps(total - numerator * (bad + 1), total),
    },
    constant: {
      update: bps(changed, PRIOR),
      adverse: changed ? bps(misses, changed) : null,
      fill: bps(PRIOR - misses, PRIOR),
    },
  };
}

type Row = ReturnType<typeof saleForecast> & {
  at: number;
  kind: Kind;
  update: boolean;
  fill: boolean;
  fee: bigint;
  pool: bigint;
};

/** Reconcile every signature with the ledger and exclude pending receipts from realized outcomes. */
export function saleRows(t: Trace, m: Panel, costs: Costs) {
  assert(t.scenario === 'delay' || t.scenario === 'delayHalf');
  saleEpisodes(t);
  const half = t.scenario === 'delayHalf';
  const start = m.timestamps.indexOf(t.startMs);
  assert(start >= PRIOR && start + HOURS <= m.timestamps.length);
  const receipts = [...t.fills, ...t.failed].sort((a, b) => a.timestamp - b.timestamp);
  const rows: Row[] = [];
  let pending = 0,
    sold = 0n,
    retry = false;
  for (const [j, e] of t.events.filter((e) => e.action === 'submit').entries()) {
    const r = receipts[j];
    if (e.side === 'buy') {
      sold = 0n;
      retry = false;
      continue;
    }
    const i = start + (e.at - t.startMs) / HOUR;
    assert.equal(BigInt(e.fee), costs.fee, 'Unexpected sale fee');
    const book = (k: number) => {
      assert.equal(m.timestamps[k], e.at + (k - i) * HOUR);
      return visible(m, k, half, sold);
    };
    const input = BigInt(e.input),
      minimum = BigInt(e.minimum);
    const history = Array.from({ length: PRIOR + 1 }, (_, k) => book(i - PRIOR + k));
    const forecast = saleForecast(history, input, minimum, costs.rate);
    if (!r) {
      pending++;
      continue;
    }
    const current = history[PRIOR],
      next = book(i + 1);
    const credit = quotedCredit('sell', input, next.x, next.t, costs.rate, 50n);
    const fill = credit >= minimum;
    const update = current.x !== next.x || current.t !== next.t;
    assert(fill || update);
    let pool = 0n;
    if ('reason' in r) assert(!fill && r.reason === 'slippage', 'Incorrect sale failure');
    else {
      assert(fill && units(r.output) === credit, 'Incorrect sale output');
      pool =
        quotedCredit('sell', input, next.x, next.t, 0n, 0n) -
        quotedCredit('sell', input, next.x, next.t, costs.rate, 0n);
      assert.equal(units(r.swapFeeXor!), pool, 'Wrong sale swap fee');
    }
    rows.push({
      ...forecast,
      at: e.at,
      kind: retry ? 'retry' : sold ? 'continuation' : 'first',
      update,
      fill,
      fee: costs.fee,
      pool,
    });
    retry = !fill;
    if (fill) sold += input;
  }
  return { pending, rows };
}

/** Equal-hour Brier is the mean of within-hour mean errors, preserving each order's protected terms. */
function errors(rows: Row[], key: 'update' | 'adverse' | 'fill', model: 'refresh' | 'constant') {
  const hours = new Map<number, { n: number; bias: number; squared: number; events: number }>();
  let bias = 0,
    squared = 0,
    events = 0;
  for (const r of rows) {
    const p = r[model][key];
    assert(p !== null && Number.isInteger(p) && p >= 0 && p <= 10000);
    const event = Number(key === 'adverse' ? !r.fill : r[key]);
    const diff = p - 10000 * event;
    const h = hours.get(r.at) ?? { n: 0, bias: 0, squared: 0, events: 0 };
    h.n++;
    h.bias += diff;
    h.squared += diff * diff;
    h.events += event;
    hours.set(r.at, h);
    bias += diff;
    squared += diff * diff;
    events += event;
  }
  const mean = (k: 'bias' | 'squared' | 'events') => [...hours.values()].reduce((s, h) => s + h[k] / h.n, 0);
  const result = (n: number, b: number, s: number, e: number) => ({
    n,
    observed: n ? e / n : null,
    bias: n ? b / (n * 10000) : null,
    brier: n ? s / (n * 1e8) : null,
  });
  return {
    decision: result(rows.length, bias, squared, events),
    hour: result(hours.size, mean('bias'), mean('squared'), mean('events')),
  };
}

/** Changes alone define the adverse denominator. No historical changes means no conditional baseline. */
export function saleGroup(rows: Row[]) {
  const changed = rows.filter((r) => r.update);
  const adverse = changed.filter((r) => r.constant.adverse !== null);
  const pair = (sample: Row[], key: Parameters<typeof errors>[1]) => ({
    refresh: errors(sample, key, 'refresh'),
    constant: errors(sample, key, 'constant'),
  });
  const failures = rows.filter((r) => !r.fill);
  const sum = (sample: Row[], key: 'pool' | 'fee') => xor(sample.reduce((s, r) => s + r[key], 0n));
  return {
    settled: rows.length,
    hours: new Set(rows.map((r) => r.at)).size,
    changed: changed.length,
    failures: failures.length,
    failedHours: new Set(failures.map((r) => r.at)).size,
    networkFeesXor: sum(rows, 'fee'),
    failedFeesXor: sum(failures, 'fee'),
    poolFeesXor: sum(rows, 'pool'),
    noExamples: rows.filter((r) => !r.examples).length,
    noUpdates: rows.filter((r) => !r.updates).length,
    update: pair(rows, 'update'),
    adverse: {
      ...pair(adverse, 'adverse'),
      abstained: changed.length - adverse.length,
      refreshAll: errors(changed, 'adverse', 'refresh'),
    },
    fill: pair(rows, 'fill'),
  };
}

/** Match the delayed development roster and both schedules against the scored grant rows. */
export function refreshSales(root: string) {
  const panels = comparisonPanels('smart-ten-forward');
  assert.equal(panelDigest(panels.older), '25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9');
  assert.equal(panelDigest(panels.recent), '15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd');
  const rates = smartTenForwardObservation().fees;
  const costs = { fee: units(rates.sellNetworkFeeXor), rate: units(rates.sellSwapFeePercent) };
  return arms.flatMap((arm) => {
    const { csv, fills } = refreshFiles(root, arm);
    const traces: Trace[] = JSON.parse(fills);
    const grants = csv
      .trimEnd()
      .split('\n')
      .slice(1)
      .map((s) => s.split(','));
    return scenarios.flatMap((scenario) => {
      const sample = traces.filter((t) => t.scenario === scenario);
      const roster = new Map(
        grants.filter((r) => r[3] === scenario && r[4] === arm && r[5] === 'accepted').map((r) => [Date.parse(r[0]), r])
      );
      assert.equal(roster.size, 117);
      const reviewed = sample.map((t) => {
        const grant = roster.get(t.startMs);
        assert(
          t.arm === arm &&
            (t.panel === 'older' || t.panel === 'recent') &&
            grant &&
            grant[1] === t.panel &&
            grant[2] === String(t.phase)
        );
        assert.equal(Number(grant[13]), t.failed.length);
        assert.equal(Number(grant[10]), t.fills.length);
        roster.delete(t.startMs);
        return { ...saleRows(t, panels[t.panel], costs), phase: t.phase };
      });
      assert.equal(roster.size, 0);
      return [true, false].map((daily) => {
        const starts = reviewed.filter((t) => daily || t.phase === 0);
        assert.equal(starts.length, daily ? 117 : 10);
        const rows = starts.flatMap((t) => t.rows);
        const pending = starts.reduce((s, t) => s + t.pending, 0);
        const group = (k: Kind) => saleGroup(rows.filter((r) => r.kind === k));
        return {
          arm,
          scenario,
          daily,
          starts: starts.length,
          submitted: rows.length + pending,
          pending,
          all: saleGroup(rows),
          first: group('first'),
          retry: group('retry'),
          continuation: group('continuation'),
        };
      });
    });
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2], 'Expected scored folder');
  console.log(JSON.stringify(refreshSales(process.argv[2]), null, 2));
}
