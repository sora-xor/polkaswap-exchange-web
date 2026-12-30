/** Audit the development ledgers and report spendable, marked and DAI-denominated
 * outcomes. Run with a ledger directory, an archive or --pack DIRECTORY. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { summarizeAdmissions } from './smart-admission-economics';
import { cohortComparison, type WalletRow } from './smart-cohort-metrics';
import { auditQueue } from './smart-queue-audit';
import { packSecond } from './smart-second-entry-report';
import { auditedValueRuns } from './smart-slot-value-audit';
import { CAPITAL, HOUR, HOURS, units, xor } from './smart-validation-replay';
import { earnings, walletChanges } from './smart-wallet-earnings-metrics';
import { earningsManifest, profitableClose, type earningsTrial } from './smart-wallet-earnings-study';

type Run = ReturnType<typeof earningsTrial>;
type Trial = Run['trial'];
type Spot = Run['spots'][number];
type Order = Trial['replay']['outcomes'][number]['traces'][number];
const fee = '100020612589707326';

/** Validate unsigned base units before performing integer comparisons. */
function amount(raw: string) {
  assert(typeof raw === 'string' && /^(0|[1-9]\d{0,38})$/.test(raw));
  return BigInt(raw);
}

/** Compare the marked wallet with starting DAI value and with simply keeping
 * XOR. Cross multiplication preserves exact signs even for tiny movements. */
export function daiOutcomes(rows: readonly WalletRow[], spots: readonly Spot[]) {
  const rates = new Map(
    spots.map(({ startMs, initial, end }) => {
      const a = amount(initial.t) * amount(end.x),
        b = amount(end.t) * amount(initial.x);
      assert(a > 0n && b > 0n);
      return [startMs, { a, b }];
    })
  );
  assert.equal(spots.length, rates.size);
  const approved = rows
    .filter((r) => r.accepted)
    .map((r) => {
      const price = rates.get(r.startMs);
      assert(price, 'Missing spot');
      const wealth = CAPITAL + units(r.markedXor);
      assert(wealth >= 0n);
      return {
        active: !!(r.fills || r.failures || r.pending),
        cashWin: units(r.cashXor) > 0n,
        gain: wealth * price.b - CAPITAL * price.a,
        passive: CAPITAL * (price.b - price.a),
        initial: CAPITAL * price.a,
        beatHold: wealth > CAPITAL,
      };
    });
  // Sort exact rational returns before truncating the median to one basis point.
  const medianBps = (set: typeof approved, key: 'gain' | 'passive') => {
    if (!set.length) return null;
    const sorted = [...set].sort((a, b) => {
      const delta = a[key] * b.initial - b[key] * a.initial;
      return delta === 0n ? 0 : delta < 0n ? -1 : 1;
    });
    const a = sorted[Math.floor((set.length - 1) / 2)],
      b = sorted[Math.floor(set.length / 2)];
    return String(((a[key] * b.initial + b[key] * a.initial) * 5000n) / (a.initial * b.initial));
  };
  const count = (set: typeof approved) => ({
    medianBps: medianBps(set, 'gain'),
    passiveMedianBps: medianBps(set, 'passive'),
    sessions: set.length,
    gain: set.filter((w) => w.gain > 0n).length,
    loss: set.filter((w) => w.gain < 0n).length,
    passiveGain: set.filter((w) => w.passive > 0n).length,
    passiveLoss: set.filter((w) => w.passive < 0n).length,
    beatHold: set.filter((w) => w.beatHold).length,
  });
  return {
    approved: count(approved),
    active: count(approved.filter((w) => w.active)),
    cashWinners: count(approved.filter((w) => w.cashWin)),
  };
}

/** Reverse a later receipt from final cash. A buy input is net of its pool
 * fee. Logged orders use gross purchase sizes on the strategy's sizing grid. */
function cashFlow(o: Order) {
  if (o.status === 'pending') return 0n;
  const paid = amount(o.fee);
  if (o.status === 'failed') return -paid;
  return (o.side === 'buy' ? -(amount(o.input) * 1000n + 993n) / 994n : amount(o.output!)) - paid;
}

/** Reconstruct the cash, inventory, time budget, and actual receipt behind
 * each below-target offer. An unsigned quote cannot change a balance. */
export function auditCloses({ quotes, trial }: Pick<Run, 'quotes' | 'trial'>) {
  const groups = new Map(trial.replay.outcomes.map((g) => [g.startMs, g]));
  const wallets = new Map<string, { at: number; signed: boolean; best: bigint | null }>();
  let accepted = 0,
    signed = 0,
    filled = 0,
    losingLots = 0,
    lotNet = 0n;
  for (const q of quotes) {
    const { startMs, wallet, at } = q;
    const g = groups.get(startMs),
      row = g?.rows[wallet];
    assert(g && row?.accepted && row.wallet === wallet);
    const id = startMs + '/' + wallet;
    const state = wallets.get(id) ?? { at: startMs, signed: false, best: null };
    assert(at > state.at && at >= startMs + (HOURS - 6) * HOUR && at <= startMs + (HOURS - 1) * HOUR);
    assert.equal(q.fee, fee);
    const orders = g.traces.filter((o) => o.wallet === wallet);
    let held = 0n,
      cash = CAPITAL + units(row.cashXor);
    for (const o of orders) {
      if (o.quotedAt >= at) cash -= cashFlow(o);
      else {
        assert(o.due <= at && o.status !== 'pending');
        if (o.status === 'filled') held += o.side === 'buy' ? amount(o.output!) : -amount(o.input);
      }
    }
    assert.equal(q.cash, String(cash), 'Changed cash before quote');
    assert.equal(q.lot, String(held), 'Expected full inventory');
    const offer = { at, cash, lot: held, fee: amount(q.fee), out: amount(q.out), hurdle: amount(q.hurdle) };
    assert.equal(q.accepted, profitableClose(startMs, offer, state.signed));
    if (!state.signed && at <= startMs + (HOURS - 2) * HOUR) {
      const net = cash + offer.out - offer.fee - CAPITAL;
      if (state.best === null || net > state.best) state.best = net;
    }
    const submission = orders.find((o) => o.quotedAt === at);
    assert.equal(q.signed, !!submission);
    if (q.accepted) accepted++;
    if (submission) {
      assert(q.accepted && !state.signed && submission.side === 'sell' && submission.status !== 'pending');
      assert.equal(submission.minimum, q.out);
      assert.equal(submission.input, q.lot);
      assert.equal(submission.fee, q.fee);
      assert(!orders.some((o) => o.quotedAt > at && o.side === 'buy'));
      state.signed = true;
      signed++;
      if (submission.status === 'filled') {
        assert(!row.open && !row.pending && units(row.cashXor) > 0n);
        const start = orders.findLastIndex((o) => o.side === 'buy' && o.status === 'filled' && o.quotedAt < at);
        assert(start >= 0);
        const lotCash = orders.slice(start).reduce((n, o) => n + cashFlow(o), 0n);
        lotNet += lotCash;
        if (lotCash < 0n) losingLots++;
        filled++;
      }
    }
    state.at = at;
    wallets.set(id, state);
  }
  const best = Array.from(wallets.values()).flatMap((w) => (w.best === null ? [] : [w.best]));
  return {
    quotes: quotes.length,
    wallets: wallets.size,
    inTime: best.length,
    bestNetXor: best.length ? xor(best.reduce((a, b) => (a > b ? a : b))) : null,
    accepted,
    signed,
    filled,
    failed: signed - filled,
    losingLots,
    lotNetXor: xor(lotNet),
  };
}

/** Combine sign counts only across distinct schedule and wallet pairs. */
function closeTotals(sets: ReturnType<typeof auditCloses>[]) {
  const sum = (k: Exclude<keyof (typeof sets)[number], 'bestNetXor' | 'lotNetXor'>) =>
    sets.reduce((n, w) => n + w[k], 0);
  return {
    quotes: sum('quotes'),
    wallets: sum('wallets'),
    inTime: sum('inTime'),
    accepted: sum('accepted'),
    signed: sum('signed'),
    filled: sum('filled'),
    failed: sum('failed'),
    losingLots: sum('losingLots'),
    lotNetXor: xor(sets.reduce((n, w) => n + units(w.lotNetXor), 0n)),
  };
}

/** Delete the same date from both arms. All schedules from that start
 * leave together, including unchanged wallets and refusals. */
function byDate(e: ReturnType<typeof summarizeAdmissions>) {
  const starts = e.before.starts.map((b, i) => {
    const a = e.after.starts[i];
    assert(a.startMs === b.startMs && a.paths === b.paths);
    return { startMs: b.startMs, deltaXor: xor(units(a.totalCashXor) - units(b.totalCashXor)) };
  });
  const best = starts.reduce((a, b) => (units(a.deltaXor) >= units(b.deltaXor) ? a : b));
  const sum = starts.reduce((n, s) => n + units(s.deltaXor), 0n);
  return { starts, incrementXor: xor(sum), best, withoutStrongestXor: xor(sum - units(best.deltaXor)) };
}

/** Show disjoint calendar starts alongside repeated allocations. A
 * count of wallet wins can hide a single large losing date. */
function startResults(rows: WalletRow[], spots: Spot[]) {
  return Array.from(
    Map.groupBy(rows, (r) => r.startMs),
    ([startMs, group]) => {
      const e = earnings(group);
      const dai = daiOutcomes(group, spots);
      return {
        startMs,
        approved: e.approved,
        active: e.active,
        positive: e.positive,
        negative: e.negative,
        cashXor: e.totalCashXor,
        markedXor: e.totalMarkedXor,
        feesXor: e.totalFeesXor,
        open: e.open,
        pending: e.pending,
        daiGain: dai.approved.gain,
        daiMedianBps: dai.approved.medianBps,
        passiveMedianBps: dai.approved.passiveMedianBps,
        passiveGain: dai.approved.passiveGain,
        cashAndDaiGain: dai.cashWinners.gain,
      };
    }
  );
}

/** Validate new receipts against the pinned controls, then score without
 * pooling the clock stress cases or the overlapping starts. */
export function earningsReport(source: string) {
  assert.equal(earningsManifest(), readFileSync('docs/reports/smart-wallet-earnings/protocol.sha256', 'utf8'));
  const previous = auditedValueRuns('docs/reports/smart-slot-value/replay.ndjson.gz');
  const packed = source.endsWith('.ndjson.gz') ? readFileSync(source) : packSecond(source);
  const lines = gunzipSync(packed, { maxOutputLength: 256 * 1024 * 1024 })
    .toString()
    .trimEnd()
    .split('\n');
  assert.equal(lines.length, previous.length);
  const rates = new Map<number, Spot>();
  const runs = previous.map(({ kind, control, model }, i) => {
    const run: Run = JSON.parse(lines[i]);
    const { trial, spots } = run;
    assert.equal(run.kind, kind);
    assert.equal(trial.policy, 'guard');
    assert.equal(trial.replay.carry, control.replay.carry);
    assert.deepEqual(trial.replay.schedule, control.replay.schedule);
    const starts = control.replay.outcomes.map((g) => g.startMs);
    assert.deepEqual(
      trial.replay.outcomes.map((g) => g.startMs),
      starts
    );
    assert.deepEqual(
      spots.map((s) => s.startMs),
      starts
    );
    for (const s of spots) {
      if (rates.has(s.startMs)) assert.deepEqual(s, rates.get(s.startMs));
      rates.set(s.startMs, s);
    }
    const closes = auditCloses(run);
    auditQueue(trial.replay, trial.denials);
    if (!closes.signed) assert.deepEqual(trial, control);
    return { kind, control, active: trial, slot: model.trial, closes, spots };
  });
  const rows = (trial: Trial) => trial.replay.outcomes.flatMap((g) => g.rows);
  const book = (carry: boolean) => {
    const all = runs.filter((r) => r.control.replay.carry === carry);
    const main = all.filter((r) => r.kind === 'primary');
    const economics = summarizeAdmissions(main);
    const slotEconomics = summarizeAdmissions(main.map((r) => ({ control: r.control, active: r.slot })));
    const reference = main.flatMap((r) => rows(r.control)),
      active = main.flatMap((r) => rows(r.active)),
      slot = main.flatMap((r) => rows(r.slot));
    const profile = (w: WalletRow[]) => ({
      ...earnings(w),
      dai: daiOutcomes(w, main[0].spots),
      byStart: startResults(w, main[0].spots),
    });
    const base = profile(reference),
      close = profile(active);
    const dates = byDate(economics);
    const { before, after } = economics;
    assert(base.medianActiveXor !== null && close.medianActiveXor !== null);
    const checks = {
      moreResolvedWins: close.resolvedPositive > base.resolvedPositive,
      fewerUnfinished: close.active - close.resolved < base.active - base.resolved,
      higherCash: units(close.totalCashXor) > units(base.totalCashXor),
      higherMark: units(close.totalMarkedXor) > units(base.totalMarkedXor),
      survivesAnyStart: units(dates.withoutStrongestXor) > 0n,
      activeMedian: units(close.medianActiveXor) >= units(base.medianActiveXor),
      lossCount: close.negative <= base.negative,
      lossAmount: units(close.totalLossXor) >= units(base.totalLossXor),
      failures: after.failures <= before.failures,
      drawdown: after.worstDrawdownBps <= before.worstDrawdownBps,
    };
    return {
      reference: base,
      slot: profile(slot),
      close,
      changes: { slot: walletChanges(reference, slot), close: walletChanges(reference, active) },
      dates,
      checks,
      qualifies: Object.values(checks).every(Boolean),
      closes: closeTotals(main.map((r) => r.closes)),
      economics,
      slotEconomics,
      diagnostics: all
        .filter((r) => r.kind !== 'primary')
        .map(({ kind, control, active, closes }) => {
          const { delta, cash } = cohortComparison(rows(control), rows(active));
          return { kind, name: control.replay.schedule.name, closes, delta, cash };
        }),
    };
  };
  const ordinary = book(false),
    persistent = book(true);
  return { qualifies: ordinary.qualifies && persistent.qualifies, ordinary, persistent };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if (args.length === 2 && args[0] === '--pack') process.stdout.write(packSecond(args[1]));
  else {
    assert(args.length === 1);
    process.stdout.write(JSON.stringify(earningsReport(args[0]), null, 2) + '\n');
  }
}
