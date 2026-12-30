/**
 * Post-score only. Run node --import tsx scripts/bots/smart-horizon-outcomes.ts STUDY > STUDY/outcomes.json.
 * Track losses and unsold DAI by lot. The grant mark includes inventory that cannot be spent.
 * Impact groups compare the first exact divergence with Screen through expiry.
 */
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { fromCodec, toCodec } from '@/features/bot-trading/amounts';
import { horizonFiles } from './smart-horizon-attribution';
import { matchJointOutcomes } from './smart-joint-outcomes';
import { saleEpisodes } from './smart-retry-audit';

const arms = ['screen', 'horizonEntry', 'horizonExit', 'horizon'] as const;
const clocks = ['direct', 'delay', 'delayHalf'];
const hour = 3_600_000;
const utc = (at: number) => new Date(at).toISOString();
const units = (s: string) => (s.startsWith('-') ? -BigInt(toCodec(s.slice(1), 18)) : BigInt(toCodec(s, 18)));
const amount = (n: bigint) => (n < 0n ? '-' : '') + fromCodec(String(n < 0n ? -n : n), 18);
type Base = Parameters<typeof matchJointOutcomes>[0];
type Trace = Omit<Base, 'decisions'> & {
  decisions: (Base['decisions'][number] & { horizon?: { add?: boolean; veto?: boolean; advance?: boolean } })[];
};

/** A zero-inventory grant cannot receive mark credit. All remaining credit belongs to the
 * single open lot. Charge earlier failed purchases to the next acquired lot only once.
 */
export function horizonAccount(t: Trace, markedXor: string) {
  const { arm, panel, startMs, scenario, phase } = t;
  const meta = { arm, panel, startMs, scenario, phase };
  const end = startMs + 336 * hour;
  assert(t.events.every((e) => e.action === 'submit') && Array.isArray(t.history));
  const session = saleEpisodes(t),
    open = units(t.heldDai) > 0n;
  const credit = units(markedXor) - session.cash;
  assert(open ? credit >= 0n : credit === 0n, 'Unfunded inventory mark');
  const fills = [...t.fills].sort((a, b) => a.timestamp - b.timestamp);
  const failed = [...t.failed].sort((a, b) => a.timestamp - b.timestamp);
  const buys = fills.filter((r) => r.side === 'buy');
  const closes = fills.filter((r) => r.side === 'sell' && !r.partial);
  const fees = (rs: { fee: string }[]) => rs.reduce((s, r) => s + units(r.fee), 0n);
  const pending = session.pending ? t.events.at(-1) : undefined;
  assert.equal(buys.length, closes.length + Number(open));
  const lots = buys.map((buy, index) => {
    const close = closes[index],
      stop = close?.timestamp ?? end;
    const begin = closes[index - 1]?.timestamp ?? startMs - 1;
    const bad = failed.filter((r) => r.timestamp > begin && r.timestamp < stop);
    const bids = bad.filter((r) => r.side === 'buy'),
      sales = bad.filter((r) => r.side === 'sell');
    const sold = fills.filter((r) => r.side === 'sell' && r.timestamp > buy.timestamp && r.timestamp <= stop);
    const last = sales.at(-1);
    const residual = units(buy.output) - sold.reduce((s, r) => s + units(r.input), 0n);
    const principal = units(buy.input),
      proceeds = sold.reduce((s, r) => s + units(r.output), 0n);
    const paid = [buy, ...sold],
      network = fees(paid) + fees(bad),
      pool = paid.reduce((s, r) => s + units(r.swapFeeXor!), 0n);
    const net = proceeds - principal - network,
      mark = close ? 0n : credit;
    assert.equal(residual, close ? 0n : units(t.heldDai));
    if (close) assert.equal(close.roundTripNetXor, amount(net), 'Lot cash mismatch');
    const issued = t.events.filter((e) => e.side === 'sell' && e.at > buy.timestamp && e.at <= stop);
    const pendingSale = !close && pending?.side === 'sell';
    assert.equal(issued.length, sold.length + sales.length + Number(pendingSale));
    const status = !close ? 'unsold' : net < 0n ? 'loss' : net > 0n ? 'profit' : 'flat';
    // Classify the observed accounting shortfall or the last exit event. No hypothetical sale price.
    const cause = !close
      ? pendingSale
        ? 'pendingSale'
        : !issued.length
          ? 'noSaleSubmitted'
          : last && last.timestamp > (sold.at(-1)?.timestamp ?? 0)
            ? last.reason === 'slippage'
              ? 'staleSale'
              : 'failedSale'
            : 'partialExit'
      : net >= 0n
        ? null
        : net + fees(bad) >= 0n
          ? 'failedOrderFees'
          : proceeds >= principal
            ? 'networkFees'
            : 'proceedsBelowPrincipal';
    const advances = t.decisions.filter(
      (d) => d.action === 'advance' && d.horizon?.advance && d.at > buy.timestamp && d.at <= stop
    );
    return {
      ...meta,
      lot: index + 1,
      status,
      cause,
      bidUtc: utc(buy.quotedAt!),
      buyUtc: utc(buy.timestamp),
      buyHoursLeft: (end - buy.timestamp) / hour,
      bidHoursLeft: (end - buy.quotedAt!) / hour,
      holdingHours: (stop - buy.timestamp) / hour,
      closeUtc: close ? utc(close.timestamp) : null,
      closeHoursLeft: close ? (end - close.timestamp) / hour : null,
      lastFailedExitUtc: last ? utc(last.timestamp) : null,
      lastFailedExitHoursLeft: last ? (end - last.timestamp) / hour : null,
      lastFailureReason: last?.reason ?? null,
      hoursAfterLastFailure: last ? (stop - last.timestamp) / hour : null,
      lastSaleQuoteUtc: issued.length ? utc(issued.at(-1)!.at) : null,
      failureUtc: sales.map((r) => utc(r.timestamp)),
      saleAttempts: issued.length,
      partialSales: sold.filter((r) => r.partial).length,
      pending: pendingSale,
      failedBuys: bids.length,
      failedSales: sales.length,
      added: t.decisions.some((d) => d.action === 'opening' && d.horizon?.add && d.at === buy.quotedAt),
      advances: advances.length,
      principalXor: buy.input,
      proceedsXor: amount(proceeds),
      heldDai: amount(residual),
      networkFeesXor: amount(network),
      poolFeesXor: amount(pool),
      feesXor: amount(network + pool),
      failedBuyFeesXor: amount(fees(bids)),
      failedSaleFeesXor: amount(fees(sales)),
      cashXor: amount(net),
      debitXor: amount(net < 0n ? -net : 0n),
      inventoryMarkXor: amount(mark),
      markedXor: amount(net + mark),
    };
  });
  const unattached = open ? 0n : fees(failed.filter((r) => r.timestamp > (closes.at(-1)?.timestamp ?? startMs - 1)));
  const total = (key: 'cashXor' | 'feesXor' | 'markedXor') => lots.reduce((s, r) => s + units(r[key]), 0n);
  assert.equal(total('cashXor') - unattached, session.cash);
  assert.equal(total('markedXor') - unattached, units(markedXor));
  assert.equal(total('feesXor') + unattached, session.network + session.pool);
  const risks = lots.filter((r) => r.cause !== null);
  const grant = {
    cashXor: amount(session.cash),
    markedXor,
    inventoryMarkXor: amount(credit),
    feesXor: amount(session.network + session.pool),
    unattachedFeesXor: amount(unattached),
    bidUtc: t.events.length ? utc(t.events[0].at) : null,
    idle: !t.events.length,
    feeOnly: !buys.length && !!failed.length,
    completed: closes.length,
    losses: risks.filter((r) => r.status === 'loss').length,
    unsold: open,
    pending: !!pending,
    failedBuys: session.failedBuys,
    failedSales: failed.length - session.failedBuys,
    partialSales: fills.filter((r) => r.partial).length,
  };
  return { t, grant, risks };
}
type Account = ReturnType<typeof horizonAccount>;
type Risk = Account['risks'][number];

/** Keep repeated hour counts and amounts alongside each cause. Open debits are separate from realized losses. */
export function riskSummary(rows: Risk[]) {
  const sum = (
    key:
      | 'cashXor'
      | 'debitXor'
      | 'inventoryMarkXor'
      | 'markedXor'
      | 'networkFeesXor'
      | 'poolFeesXor'
      | 'feesXor'
      | 'failedBuyFeesXor'
      | 'failedSaleFeesXor'
  ) => amount(rows.reduce((s, r) => s + units(r[key]), 0n));
  const counts = (times: string[]) => ({
    observations: times.length,
    distinct: new Set(times).size,
    repeats: times.length - new Set(times).size,
  });
  return {
    lots: rows.length,
    starts: new Set(rows.map((r) => r.startMs)).size,
    buys: counts(rows.map((r) => r.buyUtc)),
    closes: counts(rows.flatMap((r) => (r.closeUtc ? [r.closeUtc] : []))),
    failedExits: counts(rows.flatMap((r) => r.failureUtc)),
    lastFailedExits: counts(rows.flatMap((r) => (r.lastFailedExitUtc ? [r.lastFailedExitUtc] : []))),
    pending: rows.filter((r) => r.pending).length,
    partial: rows.filter((r) => r.partialSales).length,
    afterFailedExit: rows.filter((r) => r.failedSales).length,
    added: rows.filter((r) => r.added).length,
    advanced: rows.filter((r) => r.advances).length,
    holdingHours: rows.reduce((s, r) => s + r.holdingHours, 0),
    buyHoursLeft: rows.map((r) => r.buyHoursLeft).sort((a, b) => a - b),
    cashXor: sum('cashXor'),
    debitXor: sum('debitXor'),
    inventoryMarkXor: sum('inventoryMarkXor'),
    markedXor: sum('markedXor'),
    feesXor: sum('feesXor'),
    networkFeesXor: sum('networkFeesXor'),
    poolFeesXor: sum('poolFeesXor'),
    failedBuyFeesXor: sum('failedBuyFeesXor'),
    failedSaleFeesXor: sum('failedSaleFeesXor'),
    causes: Object.fromEntries(
      [...Map.groupBy(rows, (r) => r.cause!)].map(([cause, group]) => [
        cause,
        {
          lots: group.length,
          cashXor: amount(group.reduce((s, r) => s + units(r.cashXor), 0n)),
          markedXor: amount(group.reduce((s, r) => s + units(r.markedXor), 0n)),
        },
      ])
    ),
  };
}

/** Reuse the original exact comparison of opening proposal prefixes. Only the new annotation
 * is translated. The exit cohort must have matching prior orders and settled receipts.
 */
export function horizonChanges(before: Account, after: Account) {
  const { t } = after,
    screen = before.t;
  assert(t.arm !== 'screen' && arms.some((a) => a === t.arm));
  const candidate: Base = {
    ...t,
    arm: 'joint',
    decisions: t.decisions.map(({ horizon, ...d }) => {
      if (d.action !== 'opening' || !horizon) return d;
      const add = !!horizon.add,
        veto = !!horizon.veto;
      assert(t.arm !== 'horizonExit' || !(add || veto), 'Entry change in exit arm');
      return { ...d, joint: { mode: 'joint' as const, add, veto } };
    }),
  };
  const entry = matchJointOutcomes(screen, candidate).map((r) => ({
    at: r.at,
    kind: r.kind,
    match: r.match,
    screenFirst: r.screen,
    candidateFirst: r.candidate,
  }));
  const exits = t.decisions
    .filter((d) => d.action === 'advance' && d.horizon?.advance)
    .map((d) => {
      assert(t.arm !== 'horizonEntry' && d.admitted, 'Unapproved early sale');
      const at = d.at,
        order = t.events.find((e) => e.at === at);
      assert(
        order?.side === 'sell' && order.input === d.input && order.minimum === d.minimum && order.fee === d.fee,
        'Early sale changed'
      );
      const prior = (v: Trace) => [
        v.events.filter((e) => e.at < at),
        v.fills.filter((r) => r.timestamp < at),
        v.failed.filter((r) => r.timestamp < at),
      ];
      const match = !isDeepStrictEqual(screen.history, t.history)
        ? 'history'
        : !isDeepStrictEqual(prior(screen), prior(t))
          ? 'prefix'
          : screen.events.some((e) => e.at === at)
            ? 'proposal'
            : 'matched';
      return { at, kind: 'advance', match, screenFirst: null, candidateFirst: null };
    });
  const changes = [...entry, ...exits].sort((a, b) => a.at - b.at);
  assert(changes.filter((c) => c.match === 'matched').length <= 1, 'Multiple matched changes on one start');
  return changes.map((c) => {
    const matched = c.match === 'matched';
    const delta = (key: 'cashXor' | 'markedXor' | 'feesXor') =>
      matched ? amount(units(after.grant[key]) - units(before.grant[key])) : null;
    const side = c.kind === 'veto' ? screen : t;
    return {
      ...c,
      arm: t.arm,
      scenario: t.scenario,
      phase: t.phase,
      startMs: t.startMs,
      panel: t.panel,
      quoteUtc: utc(c.at),
      receipt:
        c.kind === 'veto' && !matched
          ? null
          : side.failed.some((r) => r.quotedAt === c.at)
            ? 'failed'
            : side.fills.some((r) => r.quotedAt === c.at)
              ? 'filled'
              : 'pending',
      screen: matched ? before.grant : null,
      candidate: after.grant,
      cashDeltaXor: delta('cashXor'),
      markedDeltaXor: delta('markedXor'),
      feesDeltaXor: delta('feesXor'),
    };
  });
}
type Change = ReturnType<typeof horizonChanges>[number];

/** A later replacement can recover a vetoed gain. Use each matched grant once, through expiry. */
export function horizonImpact(rows: Change[]) {
  const paired = rows.filter((r) => r.match === 'matched');
  assert.equal(new Set(paired.map((r) => r.startMs)).size, paired.length, 'Repeated matched start');
  const sum = (key: 'cashDeltaXor' | 'markedDeltaXor' | 'feesDeltaXor') =>
    amount(paired.reduce((s, r) => s + units(r[key]!), 0n));
  const total = (side: 'screen' | 'candidate') => {
    const grants = paired.map((r) => r[side]!);
    const n = (
      key: 'idle' | 'feeOnly' | 'unsold' | 'losses' | 'completed' | 'failedBuys' | 'failedSales' | 'pending'
    ) => grants.reduce((s, a) => s + Number(a[key]), 0);
    return {
      idle: n('idle'),
      feeOnly: n('feeOnly'),
      completed: n('completed'),
      losses: n('losses'),
      unsold: n('unsold'),
      failedBuys: n('failedBuys'),
      failedSales: n('failedSales'),
      pending: n('pending'),
    };
  };
  const distinct = new Set(rows.map((r) => r.at)).size;
  return {
    decisions: rows.length,
    starts: new Set(rows.map((r) => r.startMs)).size,
    quoteHours: distinct,
    repeats: rows.length - distinct,
    matched: paired.length,
    matchedHours: new Set(paired.map((r) => r.at)).size,
    failed: paired.filter((r) => r.receipt === 'failed').length,
    filled: paired.filter((r) => r.receipt === 'filled').length,
    replacement: paired.filter((r) => r.kind === 'veto' && !r.candidate.idle).length,
    higher: paired.filter((r) => units(r.cashDeltaXor!) > 0n).length,
    lower: paired.filter((r) => units(r.cashDeltaXor!) < 0n).length,
    screen: total('screen'),
    candidate: total('candidate'),
    cashDeltaXor: sum('cashDeltaXor'),
    markedDeltaXor: sum('markedDeltaXor'),
    feesDeltaXor: sum('feesDeltaXor'),
  };
}

/** Reconcile every accepted account against its grant and preserve refused starts at zero. */
function ledger(root: string, arm: (typeof arms)[number]) {
  const { csv, fills } = horizonFiles(root, arm);
  const traces: Trace[] = JSON.parse(fills);
  const lookup = new Map<string, Trace>();
  for (const t of traces) {
    assert.equal(t.arm, arm);
    if (!clocks.includes(t.scenario)) continue;
    const key = [utc(t.startMs), t.scenario].join();
    assert(!lookup.has(key), 'Duplicate trace');
    lookup.set(key, t);
  }
  const [, ...lines] = csv.trimEnd().split('\n');
  assert.equal(lines.length % 2, 0);
  const accounts = new Map<string, Account>(),
    controls = new Map<string, string>();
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
    const t = lookup.get(key);
    assert(t && t.panel === panel && String(t.phase) === phase, 'Missing grant trace');
    lookup.delete(key);
    const account = horizonAccount(t, row[7]),
      g = account.grant;
    assert.equal(row[6], g.cashXor, 'Grant cash mismatch');
    assert.equal(row[8], g.feesXor, 'Grant fees mismatch');
    assert.deepEqual(row.slice(10), [t.fills.length, g.losses, g.unsold, t.failed.length, g.pending].map(String));
    accounts.set(key, account);
  }
  assert.equal(lookup.size, 0, 'Orphaned trace');
  return { accounts, controls };
}

/** Return details once, then summarize each overlapping calendar and execution clock separately. */
export function horizonOutcomes(root: string) {
  const screen = ledger(root, 'screen');
  const changes: Change[] = [],
    risks: Risk[] = [];
  const summary = arms.flatMap((arm) => {
    const { accounts, controls } = arm === 'screen' ? screen : ledger(root, arm);
    assert.deepEqual(controls, screen.controls, 'Changed controls');
    for (const [key, a] of accounts) {
      risks.push(...a.risks);
      if (arm !== 'screen') changes.push(...horizonChanges(screen.accounts.get(key)!, a));
    }
    return clocks.flatMap((scenario) =>
      [false, true].map((daily) => {
        const selected = [...accounts.values()].filter((a) => a.t.scenario === scenario && (daily || !a.t.phase));
        const scheduled = [...controls.values()].filter((line) => {
          const fields = line.split(',');
          return fields[3] === scenario && (daily || fields[2] === '0');
        }).length;
        assert.equal(scheduled, daily ? 177 : 14);
        assert.equal(selected.length, daily ? 117 : 10);
        const lots = selected.flatMap((a) => a.risks);
        const impact = (kind: string) =>
          horizonImpact(
            changes.filter((r) => r.arm === arm && r.scenario === scenario && (daily || !r.phase) && r.kind === kind)
          );
        const total = (key: 'cashXor' | 'markedXor' | 'feesXor' | 'inventoryMarkXor') =>
          amount(selected.reduce((s, a) => s + units(a.grant[key]), 0n));
        return {
          arm,
          scenario,
          daily,
          scheduled,
          accepted: selected.length,
          cashXor: total('cashXor'),
          markedXor: total('markedXor'),
          feesXor: total('feesXor'),
          inventoryMarkXor: total('inventoryMarkXor'),
          loss: riskSummary(lots.filter((r) => r.status === 'loss')),
          unsold: riskSummary(lots.filter((r) => r.status === 'unsold')),
          add: impact('add'),
          veto: impact('veto'),
          advance: impact('advance'),
        };
      })
    );
  });
  return { summary, risks, changes };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2], 'Expected scored study directory');
  process.stdout.write(JSON.stringify(horizonOutcomes(process.argv[2]), null, 2) + '\n');
}
