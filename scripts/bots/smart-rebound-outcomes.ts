/**
 * Post-score receipt audit. Run node --import tsx scripts/bots/smart-rebound-outcomes.ts STUDY > STUDY/outcomes.json.
 * One episode per affected lot. A partial exit never resets the clock or the lot's basis.
 * The daily calendar includes the disjoint starts. Neither calendar pools execution schedules.
 */
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { fromCodec, toCodec } from '@/features/bot-trading/amounts';
import { firstRound } from './smart-joint-outcomes';
import { deferredSales, reboundFiles } from './smart-rebound-attribution';
import { recoveryBounds, saleEpisodes } from './smart-retry-audit';

const arms = ['screen', 'reboundEntry', 'reboundRetry', 'rebound'] as const;
const clocks = ['direct', 'delay', 'delayHalf'];
const hour = 3_600_000;
const utc = (ms: number) => new Date(ms).toISOString();
const units = (s: string) => (s.startsWith('-') ? -BigInt(toCodec(s.slice(1), 18)) : BigInt(toCodec(s, 18)));
const xor = (n: bigint) => (n < 0n ? '-' : '') + fromCodec(String(n < 0n ? -n : n), 18);
type Base = Parameters<typeof firstRound>[0];
type Trace = Omit<Base, 'decisions'> & {
  decisions: (Base['decisions'][number] & { rebound?: { add: boolean } })[];
};

/** A paid opening failure stays on the next lot. A failed submission with no replacement
 * remains in the grant total. Waits and pending orders incur no fee or proceeds.
 */
export function reboundAccount(t: Trace) {
  const { arm, panel, startMs, phase, scenario } = t;
  const meta = { arm, panel, startMs, phase, scenario };
  const end = startMs + 336 * hour;
  const session = saleEpisodes(t);
  const adds = t.decisions.filter((d) => d.action === 'opening' && d.rebound?.add);
  assert(adds.length <= 1, 'Duplicate entry addition');
  const added = adds[0];
  if (added) {
    assert((arm === 'reboundEntry' || arm === 'rebound') && added.admitted, 'Invalid entry addition');
    const order = t.events[0];
    assert(order?.side === 'buy' && order.action === 'submit');
    for (const key of ['at', 'input', 'minimum', 'fee'] as const)
      assert.equal(order[key], added[key], 'Added bid changed');
  }
  const waits = deferredSales(t);
  const fills = [...t.fills].sort((a, b) => a.timestamp - b.timestamp);
  const failed = [...t.failed].sort((a, b) => a.timestamp - b.timestamp);
  const closes = fills.filter((r) => r.side === 'sell' && !r.partial);
  const charges = (rows: { fee: string }[]) => rows.reduce((s, r) => s + units(r.fee), 0n);
  const pool = (rows: Trace['fills']) => rows.reduce((s, r) => s + units(r.swapFeeXor!), 0n);
  const episodes = session.episodes.map((e) => {
    const at = Date.parse(e.firstFailureUtc);
    const previous = closes.filter((r) => r.timestamp < at);
    const close = closes[previous.length];
    const begin = previous.at(-1)?.timestamp ?? startMs - 1;
    const stop = close?.timestamp ?? end;
    const inLot = (r: { timestamp: number }) => r.timestamp > begin && r.timestamp <= stop;
    const paid = fills.filter(inLot);
    const bad = failed.filter(inLot);
    const badBuys = bad.filter((r) => r.side === 'buy');
    const badSales = bad.filter((r) => r.side === 'sell');
    const buy = paid.find((r) => r.side === 'buy');
    assert(buy && buy.timestamp < at && badSales[0].timestamp === at);
    const sales = paid.filter((r) => r.side === 'sell');
    const partials = sales.filter((r) => r.partial);
    const proceeds = sales.reduce((s, r) => s + units(r.output), 0n);
    const network = charges(paid) + charges(bad);
    const net = proceeds - units(buy.input) - network;
    const residual = units(buy.output) - sales.reduce((s, r) => s + units(r.input), 0n);
    assert.equal(residual, close ? 0n : units(t.heldDai));
    assert.equal(e.closedNetXor, close ? xor(net) : null);
    if (close) assert.equal(close.roundTripNetXor, xor(net), 'Inconsistent lot cash');
    assert.equal(e.exposureHours, (stop - at) / hour);
    const deferred = waits.filter((r) => r.at > at && r.at < stop);
    assert(deferred.length <= 1, 'Multiple waits on one lot');
    for (const w of deferred) {
      assert(!partials.some((r) => r.timestamp < w.at), 'Wait on a residual lot');
      assert(end - w.at > 6 * hour, 'Wait in protected final hours');
      const prior = t.events.filter((r) => r.action === 'submit' && r.at < w.at).at(-1);
      assert(
        prior && [...paid, ...bad].some((r) => r.quotedAt === prior.at && r.timestamp < w.at),
        'Wait before receipt'
      );
    }
    const retries = sales.filter((r) => r.timestamp > at);
    const retryFees = charges(badSales.slice(1)) + charges(retries) + pool(retries);
    return {
      ...meta,
      ...e,
      lot: previous.length + 1,
      openedByAddition: !!added && added.at === buy.quotedAt,
      buyUtc: utc(buy.timestamp),
      closeUtc: close ? utc(close.timestamp) : null,
      recoveryHours: e.outcome === 'recovered' ? e.exposureHours : null,
      profit: !!close && net > 0n,
      flat: !!close && net === 0n,
      pending: e.retries.some((r) => r.outcome === 'pending'),
      waitUtc: deferred.map((r) => utc(r.at)),
      failureUtc: badSales.map((r) => utc(r.timestamp)),
      saleUtc: sales.map((r) => utc(r.timestamp)),
      failedBuys: badBuys.length,
      failedSales: badSales.length,
      partialSales: partials.length,
      partialBeforeFailure: partials.filter((r) => r.timestamp < at).length,
      principalXor: buy.input,
      proceedsXor: xor(proceeds),
      heldDai: fromCodec(String(residual), 18),
      cashXor: xor(net),
      feesXor: xor(network + pool(paid)),
      networkFeesXor: xor(network),
      poolFeesXor: xor(pool(paid)),
      failedBuyFeesXor: xor(charges(badBuys)),
      failedSaleFeesXor: xor(charges(badSales)),
      failedRetryFeesXor: xor(charges(badSales.slice(1))),
      retryFeesXor: xor(retryFees),
    };
  });
  assert.equal(
    episodes.reduce((s, e) => s + e.waitUtc.length, 0),
    waits.length,
    'Wait outside failed sale episode'
  );
  assert.equal(
    episodes.reduce((s, e) => s + e.failedSales, 0),
    failed.length - session.failedBuys
  );
  return {
    ...meta,
    addition: added ? firstRound(t) : null,
    episodes,
    failedBuys: session.failedBuys,
    failedBuyFeesXor: xor(session.failedBuysFee),
    pending: !!session.pending,
    open: units(t.heldDai) > 0n,
    completed: closes.length,
    losing: closes.filter((r) => units(r.roundTripNetXor!) < 0n).length,
    cashXor: xor(session.cash),
    feesXor: xor(session.network + session.pool),
  };
}
type Account = ReturnType<typeof reboundAccount>;
type Episode = Account['episodes'][number];

/** Keep completed nonnegative recovery separate from a profitable sale and from censoring.
 * Exposure lasts until the final receipt or the exclusive grant cutoff, even on a pending sale.
 */
function summarize(rows: Episode[]) {
  const count = (
    key: 'failedSales' | 'failedBuys' | 'pending' | 'profit' | 'flat' | 'exposureHours' | 'partialSales'
  ) => rows.reduce((s, r) => s + Number(r[key]), 0);
  const sum = (
    key:
      | 'cashXor'
      | 'feesXor'
      | 'networkFeesXor'
      | 'poolFeesXor'
      | 'failedBuyFeesXor'
      | 'failedSaleFeesXor'
      | 'failedRetryFeesXor'
      | 'retryFeesXor'
  ) => xor(rows.reduce((s, r) => s + units(r[key]), 0n));
  const retries = rows.flatMap((r) => r.retries);
  const retry = (kind: Episode['retries'][number]['outcome']) => retries.filter((r) => r.outcome === kind).length;
  const hours = new Set(rows.map((r) => r.firstFailureUtc));
  const group = (outcome: Episode['outcome']) => {
    const items = rows.filter((r) => r.outcome === outcome);
    return {
      count: items.length,
      hours: items.reduce((s, e) => s + e.exposureHours, 0),
      cashXor: xor(items.reduce((s, e) => s + units(e.cashXor), 0n)),
    };
  };
  return {
    episodes: rows.length,
    starts: new Set(rows.map((r) => r.startMs)).size,
    firstFailureHours: hours.size,
    repeatedFirstFailures: rows.length - hours.size,
    failedSaleHours: new Set(rows.flatMap((r) => r.failureUtc)).size,
    saleHours: new Set(rows.flatMap((r) => r.saleUtc)).size,
    closeHours: new Set(rows.flatMap((r) => (r.closeUtc ? [r.closeUtc] : []))).size,
    firstStale: rows.filter((r) => r.cause === 'stale').length,
    firstFailed: rows.filter((r) => r.cause === 'failed').length,
    failedBuys: count('failedBuys'),
    failedSales: count('failedSales'),
    partialSales: count('partialSales'),
    waits: rows.reduce((s, r) => s + r.waitUtc.length, 0),
    waitHours: new Set(rows.flatMap((r) => r.waitUtc)).size,
    retries: {
      submitted: retries.length,
      stale: retry('stale'),
      failed: retry('failed'),
      partial: retry('partial'),
      closed: retry('closed'),
      pending: retry('pending'),
    },
    pending: count('pending'),
    profitable: count('profit'),
    flat: count('flat'),
    recovered: group('recovered'),
    soldAtLoss: group('soldAtLoss'),
    open: group('censored'),
    postFailureHours: count('exposureHours'),
    cashXor: sum('cashXor'),
    feesXor: sum('feesXor'),
    networkFeesXor: sum('networkFeesXor'),
    poolFeesXor: sum('poolFeesXor'),
    failedBuyFeesXor: sum('failedBuyFeesXor'),
    failedSaleFeesXor: sum('failedSaleFeesXor'),
    failedRetryFeesXor: sum('failedRetryFeesXor'),
    retryFeesXor: sum('retryFeesXor'),
  };
}

/** One grant contributes once to account totals and once per affected lot to the episode analysis. */
export function reboundSummary(accounts: Account[]) {
  const rows = accounts.flatMap((a) => a.episodes);
  const sum = (key: 'cashXor' | 'feesXor' | 'failedBuyFeesXor') =>
    xor(accounts.reduce((s, r) => s + units(r[key]), 0n));
  return {
    accepted: accounts.length,
    additions: accounts.filter((a) => a.addition).length,
    failedBuys: accounts.reduce((s, r) => s + r.failedBuys, 0),
    failedBuyFeesXor: sum('failedBuyFeesXor'),
    pending: accounts.filter((a) => a.pending).length,
    open: accounts.filter((a) => a.open).length,
    cashXor: sum('cashXor'),
    feesXor: sum('feesXor'),
    all: summarize(rows),
    repeated: summarize(rows.filter((r) => r.failedSales > 1)),
    waited: summarize(rows.filter((r) => r.waitUtc.length)),
    added: summarize(rows.filter((r) => r.openedByAddition)),
    bounds: [24, 72, 168].map((hours) => recoveryBounds(rows, hours)),
  };
}

/** Require exact agreement with the scored grant rows and identical controls on all four ledgers. */
function ledger(root: string, arm: (typeof arms)[number]) {
  const { csv, fills } = reboundFiles(root, arm);
  const traces: Trace[] = JSON.parse(fills);
  const keyed = new Map<string, Trace>();
  for (const t of traces) {
    assert.equal(t.arm, arm);
    if (!clocks.includes(t.scenario)) continue;
    const key = [utc(t.startMs), t.scenario].join();
    assert(!keyed.has(key), 'Duplicate trace');
    keyed.set(key, t);
  }
  const [, ...lines] = csv.trimEnd().split('\n');
  assert.equal(lines.length % 2, 0);
  const controls = new Map<string, string>();
  const accounts: Account[] = [];
  for (let i = 0; i < lines.length; i += 2) {
    const control = lines[i].split(','),
      row = lines[i + 1].split(',');
    const [start, panel, phase, scenario, label, review] = control;
    if (!clocks.includes(scenario)) continue;
    const key = [start, scenario].join();
    assert(label === 'control' && !controls.has(key));
    assert.deepEqual(row.slice(0, 6), [start, panel, phase, scenario, arm, review]);
    controls.set(key, lines[i]);
    if (review !== 'accepted') {
      assert.equal(row.slice(6).join(), '0,0,0,0,0,0,false,0,false');
      continue;
    }
    const t = keyed.get(key);
    assert(t && t.panel === panel && String(t.phase) === phase, 'Missing trace');
    keyed.delete(key);
    const a = reboundAccount(t);
    assert.equal(row[6], a.cashXor, 'Grant cash mismatch');
    assert.equal(row[8], a.feesXor, 'Grant fees mismatch');
    assert.deepEqual(row.slice(10), [
      String(t.fills.length),
      String(a.losing),
      String(a.open),
      String(t.failed.length),
      String(a.pending),
    ]);
    accounts.push(a);
  }
  assert.equal(keyed.size, 0, 'Orphaned trace');
  return { controls, accounts };
}

/** Emit details once per lot, indexed by phase so daily and disjoint events remain identifiable. */
export function reboundOutcomes(root: string) {
  const screen = ledger(root, 'screen');
  const episodes: Episode[] = [];
  const additions: Omit<Account, 'episodes'>[] = [];
  const summary = arms.flatMap((arm) => {
    const { controls, accounts } = arm === 'screen' ? screen : ledger(root, arm);
    assert.deepEqual(controls, screen.controls, 'Different controls');
    for (const { episodes: lots, ...a } of accounts) {
      episodes.push(...lots);
      if (a.addition) additions.push(a);
    }
    return clocks.flatMap((scenario) =>
      [false, true].map((daily) => {
        const selected = accounts.filter((a) => a.scenario === scenario && (daily || !a.phase));
        const scheduled = [...controls.values()].filter((line) => {
          const fields = line.split(',');
          return fields[3] === scenario && (daily || fields[2] === '0');
        }).length;
        assert.equal(scheduled, daily ? 177 : 14);
        assert.equal(selected.length, daily ? 117 : 10);
        return { arm, scenario, daily, scheduled, ...reboundSummary(selected) };
      })
    );
  });
  return { summary, episodes, additions };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2], 'Expected scored study directory');
  process.stdout.write(JSON.stringify(reboundOutcomes(process.argv[2]), null, 2) + '\n');
}
