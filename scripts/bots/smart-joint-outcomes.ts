/**
 * Post-score only. Run node --import tsx scripts/bots/smart-joint-outcomes.ts STUDY > STUDY/outcomes.json.
 * A matched flip has one observed order on one side. On the other side report the actual
 * later opening, if any. Never assign a receipt to a proposal that neither policy signed.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { fromCodec, toCodec } from '@/features/bot-trading/amounts';
import { jointFiles, type attributeJoint } from './smart-joint-attribution';
import { saleEpisodes } from './smart-retry-audit';

const arms = ['jointCash', 'jointRisk', 'joint'] as const;
const clocks = ['direct', 'delay', 'delayHalf'];
const HOUR = 3_600_000;
const utc = (at: number) => new Date(at).toISOString();
const units = (s: string) => (s.startsWith('-') ? -BigInt(toCodec(s.slice(1), 18)) : BigInt(toCodec(s, 18)));
const xor = (n: bigint) => (n < 0n ? '-' : '') + fromCodec(String(n < 0n ? -n : n), 18);
type Arm = (typeof arms)[number];
type Proposal = {
  action: string;
  at: number;
  input: string;
  minimum: string;
  fee: string;
  admitted: boolean;
  joint?: { mode: Arm; add: boolean; veto: boolean };
};
type Trace = Parameters<typeof attributeJoint>[0]['screen']['traces'][number] & {
  history: unknown[];
  decisions: Proposal[];
};

/** Include all paid failures through the first completed cycle. A partial sale releases
 * only its actual proceeds. An unfinished position is censored at the 336-hour deadline.
 */
export function firstRound(t: Trace) {
  const session = saleEpisodes(t);
  const bid = t.events[0];
  const ordered = [...t.fills].sort((a, b) => a.timestamp - b.timestamp);
  const buy = ordered.find((r) => r.side === 'buy');
  const close = ordered.find((r) => r.side === 'sell' && !r.partial);
  const end = close?.timestamp ?? t.startMs + 336 * HOUR;
  const fills = t.fills.filter((r) => r.timestamp <= end);
  const failures = t.failed.filter((r) => r.timestamp <= end).sort((a, b) => a.timestamp - b.timestamp);
  const failedBuys = failures.filter((r) => r.side === 'buy');
  const failedSales = failures.filter((r) => r.side === 'sell');
  const charges = (items: { fee: string }[]) => items.reduce((s, r) => s + units(r.fee), 0n);
  const network = charges(fills) + charges(failures);
  const pool = fills.reduce((s, r) => s + units(r.swapFeeXor!), 0n);
  const cash = fills.reduce((s, r) => s + (r.side === 'buy' ? -units(r.input) : units(r.output)), -network);
  assert.equal(cash, close ? units(close.roundTripNetXor!) : session.cash, 'First cycle cash mismatch');
  const firstFailed = !!bid && failedBuys.some((r) => r.quotedAt === bid.at);
  const firstBid = !bid ? 'idle' : firstFailed ? 'failed' : buy ? 'filled' : 'pending';
  const outcome = !buy ? firstBid : !close ? 'open' : cash > 0n ? 'profit' : cash < 0n ? 'loss' : 'flat';
  return {
    bidAt: bid?.at ?? null,
    buyAt: buy?.timestamp ?? null,
    closeAt: close?.timestamp ?? null,
    firstBid,
    outcome,
    pending: !close && !!session.pending,
    holdingHours: buy ? (end - buy.timestamp) / HOUR : 0,
    failedBuys: failedBuys.length,
    failedSales: failedSales.length,
    failedBidThenBought: firstFailed && !!buy,
    failedSaleThenClosed: !!failedSales.length && !!close,
    failedSaleThenRecovered: !!failedSales.length && !!close && cash >= 0n,
    postFailureHours: failedSales.length ? (end - failedSales[0].timestamp) / HOUR : 0,
    cashXor: xor(cash),
    feesXor: xor(network + pool),
    networkFeesXor: xor(network),
    poolFeesXor: xor(pool),
    failedBuyFeesXor: xor(charges(failedBuys)),
    failedSaleFeesXor: xor(charges(failedSales)),
  };
}
type Round = ReturnType<typeof firstRound>;

/** Strip only the new diagnostic and preserve every earlier admission bit and quoted term.
 * The last bit may be reversed only on the currently tested addition or veto.
 */
function proposals(t: Trace) {
  assert(Array.isArray(t.history) && t.events.every((e) => e.action === 'submit'), 'Missing history or invalid wait');
  const opening = t.decisions.filter((d) => d.action === 'opening');
  const signed = opening.filter((d) => d.admitted);
  const order = t.events[0];
  assert.equal(signed.length, Number(!!order), 'Unexpected opening count');
  if (order) {
    assert.equal(order.side, 'buy');
    for (const key of ['at', 'input', 'fee', 'minimum'] as const)
      assert.equal(signed[0][key], order[key], 'Opening order changed');
  }
  return opening.map((d, i) => {
    assert(
      Number.isSafeInteger(d.at) &&
        d.at >= t.startMs &&
        d.at < t.startMs + 336 * HOUR &&
        d.at % HOUR === 0 &&
        (!i || d.at > opening[i - 1].at),
      'Invalid proposal chronology'
    );
    const { joint, ...terms } = d;
    if (joint) {
      assert(
        t.arm !== 'screen' && joint.mode === t.arm && typeof joint.add === 'boolean' && typeof joint.veto === 'boolean'
      );
      assert(
        !(joint.add && joint.veto) && (!joint.add || d.admitted) && (!joint.veto || !d.admitted),
        'Inconsistent change'
      );
      assert(
        !(joint.mode === 'jointCash' && joint.veto) && !(joint.mode === 'jointRisk' && joint.add),
        'Wrong comparison arm'
      );
    }
    return terms;
  });
}

/** Distinguish a real Screen fork from a superficially similar quote after the paths diverged. */
export function matchJointOutcomes(screen: Trace, candidate: Trace) {
  const { arm, panel, startMs, scenario, phase } = candidate;
  assert(screen.arm === 'screen' && arms.some((a) => a === arm));
  assert.deepEqual(
    [screen.panel, screen.startMs, screen.scenario, screen.phase],
    [panel, startMs, scenario, phase],
    'Different start'
  );
  const a = proposals(screen),
    b = proposals(candidate);
  const history = isDeepStrictEqual(screen.history, candidate.history);
  const before = firstRound(screen),
    after = firstRound(candidate);
  const openings = candidate.decisions.filter((d) => d.action === 'opening');
  const changes = openings.flatMap((d, index) => {
    const signal = d.joint;
    if (!signal || !(signal.add || signal.veto)) return [];
    const kind = signal.add ? 'add' : 'veto';
    const at = d.at;
    const match = !history
      ? 'history'
      : !isDeepStrictEqual(a.slice(0, index), b.slice(0, index))
        ? 'prefix'
        : !isDeepStrictEqual(a[index], { ...b[index], admitted: !d.admitted })
          ? 'proposal'
          : 'matched';
    const matched = match === 'matched';
    if (matched) {
      assert.equal((signal.add ? after : before).bidAt, at, 'Missing signed side');
      const other = signal.add ? before : after;
      assert(other.bidAt === null || other.bidAt > at, 'Earlier order on unsigned side');
    }
    return [
      {
        arm,
        panel,
        startMs,
        phase,
        scenario,
        kind,
        at,
        quoteUtc: utc(at),
        index,
        match,
        input: d.input,
        minimum: d.minimum,
        fee: d.fee,
        candidate: after,
        screen: matched ? before : null,
        cashDeltaXor: matched ? xor(units(after.cashXor) - units(before.cashXor)) : null,
      },
    ];
  });
  assert(changes.filter((c) => c.match === 'matched').length <= 1, 'Duplicate matched start');
  return changes;
}
type Change = ReturnType<typeof matchJointOutcomes>[number];

/** First-round economics include unsuccessful bids. Positive gains count completed profits only. */
function totals(rows: Round[]) {
  const count = (
    key:
      | 'failedBuys'
      | 'failedSales'
      | 'holdingHours'
      | 'postFailureHours'
      | 'failedBidThenBought'
      | 'failedSaleThenClosed'
      | 'failedSaleThenRecovered'
      | 'pending'
  ) => rows.reduce((s, r) => s + Number(r[key]), 0);
  const sum = (
    key: 'cashXor' | 'networkFeesXor' | 'poolFeesXor' | 'feesXor' | 'failedBuyFeesXor' | 'failedSaleFeesXor'
  ) => xor(rows.reduce((s, r) => s + units(r[key]), 0n));
  const is = (status: Round['outcome']) => rows.filter((r) => r.outcome === status).length;
  const cash = (status: Round['outcome']) =>
    xor(rows.reduce((s, r) => s + (r.outcome === status ? units(r.cashXor) : 0n), 0n));
  return {
    starts: rows.length,
    idle: is('idle'),
    pending: count('pending'),
    bidHours: new Set(rows.flatMap((r) => (r.bidAt === null ? [] : [r.bidAt]))).size,
    exitHours: new Set(rows.flatMap((r) => (r.closeAt === null ? [] : [r.closeAt]))).size,
    firstFailed: rows.filter((r) => r.firstBid === 'failed').length,
    failedBuys: count('failedBuys'),
    failedBidThenBought: count('failedBidThenBought'),
    feeOnly: is('failed'),
    failedSales: count('failedSales'),
    failedSaleStarts: rows.filter((r) => r.failedSales).length,
    failedSaleThenClosed: count('failedSaleThenClosed'),
    failedSaleThenRecovered: count('failedSaleThenRecovered'),
    completed: rows.filter((r) => r.closeAt !== null).length,
    profitable: is('profit'),
    losing: is('loss'),
    flat: is('flat'),
    open: is('open'),
    holdingHours: count('holdingHours'),
    postFailureHours: count('postFailureHours'),
    cashXor: sum('cashXor'),
    profitableXor: cash('profit'),
    losingXor: cash('loss'),
    openCashXor: cash('open'),
    feeOnlyCashXor: cash('failed'),
    feesXor: sum('feesXor'),
    networkFeesXor: sum('networkFeesXor'),
    poolFeesXor: sum('poolFeesXor'),
    failedBuyFeesXor: sum('failedBuyFeesXor'),
    failedSaleFeesXor: sum('failedSaleFeesXor'),
  };
}

/** A later profitable first round may replace some or all of a missed profit. Keep remaining
 * lost positive gains distinct from cash differences, which also include fees and open debits.
 */
function paired(changes: Change[]) {
  const screen = totals(changes.map((r) => r.screen!)),
    candidate = totals(changes.map((r) => r.candidate));
  const profit = (r: Round) => (r.outcome === 'profit' ? units(r.cashXor) : 0n);
  const gaps = changes.map((r) => profit(r.screen!) - profit(r.candidate));
  const cash = changes.map((r) => units(r.cashDeltaXor!));
  return {
    starts: changes.length,
    hours: new Set(changes.map((r) => r.at)).size,
    laterScreenOrders: changes.filter((r) => r.screen!.bidAt !== null && r.screen!.bidAt > r.at).length,
    laterCandidateOrders: changes.filter((r) => r.candidate.bidAt !== null && r.candidate.bidAt > r.at).length,
    better: cash.filter((v) => v > 0n).length,
    worse: cash.filter((v) => v < 0n).length,
    lostProfitXor: xor(gaps.reduce((s, g) => (g > 0n ? s + g : s), 0n)),
    gainedProfitXor: xor(gaps.reduce((s, g) => (g < 0n ? s - g : s), 0n)),
    cashDeltaXor: xor(units(candidate.cashXor) - units(screen.cashXor)),
    screen,
    candidate,
  };
}

/** Repeated vetoes before one eventual purchase are multiple decisions, one candidate start.
 * Only the first exact divergence can contribute a price comparison for that start.
 */
export function outcomeSummary(changes: Change[]) {
  const unique = new Map(changes.map((r) => [r.startMs, r.candidate]));
  const matched = changes.filter((r) => r.match === 'matched');
  assert.equal(new Set(matched.map((r) => r.startMs)).size, matched.length, 'Duplicate matched outcome');
  const hours = new Map<number, number>();
  for (const r of changes) hours.set(r.at, (hours.get(r.at) ?? 0) + 1);
  return {
    decisions: changes.length,
    starts: unique.size,
    hours: hours.size,
    repeatedHours: [...hours.values()].filter((n) => n > 1).length,
    repeatedDecisions: changes.length - hours.size,
    unmatched: {
      history: changes.filter((r) => r.match === 'history').length,
      prefix: changes.filter((r) => r.match === 'prefix').length,
      proposal: changes.filter((r) => r.match === 'proposal').length,
    },
    observedCandidate: totals([...unique.values()]),
    matched: paired(matched),
    matchedHours: [...new Set(matched.map((r) => r.at))]
      .sort((a, b) => a - b)
      .map((at) => ({ quoteUtc: utc(at), ...paired(matched.filter((r) => r.at === at)) })),
  };
}

/** Match each accepted receipt trace to its own CSV, preserving exact fees and spendable cash. */
function ledger(root: string, arm: Arm | 'screen') {
  const { csv, fills } = jointFiles(root, arm);
  const records: Trace[] = JSON.parse(fills);
  const keyed = new Map<string, Trace>();
  for (const t of records) {
    assert.equal(t.arm, arm, 'Unexpected trace arm');
    if (!clocks.includes(t.scenario)) continue;
    const key = [utc(t.startMs), t.scenario].join();
    assert(!keyed.has(key), 'Duplicate trace');
    keyed.set(key, t);
  }
  const accepted = new Map<string, Trace>();
  for (const line of csv.trimEnd().split('\n').slice(1)) {
    const fields = line.split(',');
    const [start, panel, phase, scenario, label, review] = fields;
    if (!clocks.includes(scenario) || label === 'control' || review !== 'accepted') continue;
    const key = [start, scenario].join(),
      t = keyed.get(key);
    assert(t && t.panel === panel && String(t.phase) === phase && label === arm, 'Missing paired trace');
    keyed.delete(key);
    const s = saleEpisodes(t);
    assert.equal(fields[6], xor(s.cash), 'Grant cash mismatch');
    assert.equal(fields[8], xor(s.network + s.pool), 'Grant fees mismatch');
    assert.deepEqual(fields.slice(12), [String(units(t.heldDai) > 0n), String(t.failed.length), String(!!s.pending)]);
    accepted.set(key, t);
  }
  assert.equal(keyed.size, 0, 'Orphaned trace');
  return accepted;
}

/** Daily results contain the disjoint starts. Never sum across modes, calendars or changes. */
export function jointOutcomes(root: string) {
  const screen = ledger(root, 'screen');
  const changes: Change[] = [];
  const summary: {
    arm: Arm;
    scenario: string;
    daily: boolean;
    approvals: number;
    add: ReturnType<typeof outcomeSummary>;
    veto: ReturnType<typeof outcomeSummary>;
  }[] = [];
  for (const arm of arms) {
    const current = ledger(root, arm);
    assert.equal(current.size, screen.size);
    const records = [...current].map(([key, t]) => {
      const prior = screen.get(key);
      assert(prior, 'Missing Screen start');
      const events = matchJointOutcomes(prior, t);
      changes.push(...events);
      return { t, events };
    });
    for (const scenario of clocks)
      for (const daily of [false, true]) {
        const approvals = records.filter(({ t }) => t.scenario === scenario && (daily || !t.phase));
        assert.equal(approvals.length, daily ? 117 : 10);
        const events = approvals.flatMap((r) => r.events);
        summary.push({
          arm,
          scenario,
          daily,
          approvals: approvals.length,
          add: outcomeSummary(events.filter((r) => r.kind === 'add')),
          veto: outcomeSummary(events.filter((r) => r.kind === 'veto')),
        });
      }
  }
  return { summary, changes };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2], 'Expected scored study directory');
  process.stdout.write(JSON.stringify(jointOutcomes(process.argv[2]), null, 2) + '\n');
}
