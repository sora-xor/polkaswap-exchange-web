/**
 * Post-score audit of the three principal development clocks. No market or decision inputs.
 * node --import tsx scripts/bots/smart-unwind-attribution.ts <study> > <study>/attribution.json
 *
 * Sales include staged fills. Only a nonpartial sale reducing exact DAI inventory to zero completes
 * a cycle. Pool fees are already reflected in executed amounts. Network fees are paid once per receipt.
 * Cash totals include refusals at zero. Marks and drawdowns come from the grant ledger.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { fromCodec, toCodec } from '@/features/bot-trading/amounts';
import { saleEpisodes } from './smart-retry-audit';

const arms = ['wait', 'recheck', 'screen', 'split', 'unwind'] as const;
const scenarios = ['direct', 'delay', 'delayHalf'];
const header =
  'startUtc,panel,phase,scenario,arm,review,cashXor,markedXor,feesXor,drawdownBps,fills,losingTrips,unsold,failures,pending';
type Arm = (typeof arms)[number];
type Base = Parameters<typeof saleEpisodes>[0];
type Trace = Omit<Base, 'fills'> & { fills: (Base['fills'][number] & { roundTripNetXor?: string })[] };
type Evidence = { csv: string; traces: Trace[] };
const units = (s: string) => BigInt(toCodec(s, 18));
const signed = (s: string) => (s.startsWith('-') ? -units(s.slice(1)) : units(s));
const amount = (n: bigint) => (n < 0n ? '-' : '') + fromCodec(String(n < 0n ? -n : n), 18);
const utc = (ms: number) => new Date(ms).toISOString();

/** Failed purchases while flat belong to the next funded cycle, if any. */
function emptyCycle() {
  return {
    principal: 0n,
    bought: 0n,
    sold: 0n,
    proceeds: 0n,
    network: 0n,
    pool: 0n,
    failedSaleFees: 0n,
    partials: 0,
    partialProceeds: 0n,
  };
}
type Cycle = ReturnType<typeof emptyCycle>;
const net = (c: Cycle) => c.proceeds - c.principal - c.network;

/** Match every submission (including failed or pending sales) to available inventory first, then
 * replay all actual cash movements and compare the resulting lot ledger to the signed-order audit.
 */
function account(t: Trace, row: string[]) {
  const replay = saleEpisodes(t);
  const closed: Cycle[] = [];
  let lot = emptyCycle();
  const orders = t.events.filter((e) => e.action === 'submit');
  for (const r of [...t.fills, ...t.failed].sort((a, b) => a.timestamp - b.timestamp)) {
    lot.network += units(r.fee);
    if ('reason' in r) {
      if (r.side === 'sell') lot.failedSaleFees += units(r.fee);
      continue;
    }
    lot.pool += units(r.swapFeeXor!);
    assert(r.partial === undefined || r.partial === true, 'Invalid partial flag');
    if (r.side === 'buy') {
      assert(!lot.principal && !r.partial && r.roundTripNetXor === undefined, 'Invalid purchase');
      lot.principal = units(r.input);
      lot.bought = units(r.output);
      continue;
    }
    lot.sold += units(r.input);
    assert(lot.sold <= lot.bought, 'Oversold DAI');
    lot.proceeds += units(r.output);
    if (r.partial) {
      assert(lot.sold < lot.bought && r.roundTripNetXor === undefined, 'Invalid partial sale');
      lot.partials++;
      lot.partialProceeds += units(r.output);
    } else {
      assert.equal(lot.sold, lot.bought, 'Incomplete exit');
      assert.equal(r.roundTripNetXor, amount(net(lot)), 'Cycle cash mismatch');
      closed.push(lot);
      lot = emptyCycle();
    }
  }
  const open = lot.principal ? [lot] : [];
  const flatFees = lot.principal ? 0n : lot.network;
  const cycles = [...closed, ...open];
  const sum = (key: keyof Omit<Cycle, 'partials'>) => cycles.reduce((n, c) => n + c[key], 0n);
  const cash = sum('proceeds') - sum('principal') - sum('network') - flatFees;
  const residual = sum('bought') - sum('sold');
  assert.equal(residual, units(t.heldDai), 'Residual DAI mismatch');
  assert.equal(sum('pool'), replay.pool);
  assert.equal(sum('network') + flatFees, replay.network);
  assert.equal(cash, replay.cash);
  assert.equal(cycles.length + closed.length + cycles.reduce((n, c) => n + c.partials, 0), t.fills.length);
  assert.equal(row[6], amount(cash), 'Grant cash mismatch');
  assert.equal(row[8], amount(replay.network + replay.pool), 'Grant fees mismatch');
  assert.deepEqual(
    row.slice(10),
    [
      String(t.fills.length),
      String(closed.filter((c) => net(c) < 0n).length),
      String(residual > 0n),
      String(t.failed.length),
      String(!!replay.pending),
    ],
    'Grant counts mismatch'
  );
  const marked = signed(row[7]),
    drawdown = Number(row[9]);
  assert(residual ? marked >= cash : marked === cash, 'Invalid inventory mark');
  assert(
    Number.isInteger(drawdown) && drawdown >= 0 && drawdown <= 10000 && String(drawdown) === row[9],
    'Invalid drawdown'
  );
  return {
    closed,
    open,
    cash,
    marked,
    drawdown,
    flatFees,
    pending: replay.pending,
    idle: !orders.length,
    feeOnly: !cycles.length && !!t.failed.length,
    failedBuys: replay.failedBuys,
    failedBuyFees: replay.failedBuysFee,
    failedSales: t.failed.length - replay.failedBuys,
    failedFirst: !!orders.length && t.failed.some((r) => r.quotedAt === orders[0].at),
    fills: t.fills.length,
    network: replay.network,
    pool: replay.pool,
    firstQuote: orders.slice(0, 1).map((e) => e.at),
    sale: t.fills.filter((r) => r.side === 'sell').map((r) => r.timestamp),
    exit: t.fills.filter((r) => r.side === 'sell' && !r.partial).map((r) => r.timestamp),
    failedSale: t.failed.filter((r) => r.side === 'sell').map((r) => r.timestamp),
  };
}
type Account = ReturnType<typeof account>;

/** Validate all control and treatment identities, retaining refused accounts in the paired schedule. */
function ledger(arm: Arm, { csv, traces }: Evidence) {
  const items = new Map<string, Trace>();
  for (const t of traces) {
    assert.equal(t.arm, arm, 'Unexpected trace arm');
    if (!scenarios.includes(t.scenario)) continue;
    const id = [utc(t.startMs), t.scenario].join();
    assert(!items.has(id), 'Duplicate trace');
    items.set(id, t);
  }
  const [title, ...rows] = csv.trimEnd().split('\n');
  assert.equal(title, header);
  assert.equal(rows.length % 2, 0);
  const grants = new Map<string, { control: string; scenario: string; phase: number; session?: Account }>();
  for (let i = 0; i < rows.length; i += 2) {
    const control = rows[i].split(','),
      row = rows[i + 1].split(',');
    const [start, panel, phase, scenario, label, review] = control;
    assert(control.length === 15 && row.length === 15 && label === 'control' && panel && review, 'Invalid grant');
    assert.deepEqual(row.slice(0, 6), [start, panel, phase, scenario, arm, review], 'Mismatched grant');
    if (!scenarios.includes(scenario)) continue;
    const id = [start, scenario].join();
    assert(
      utc(Date.parse(start)) === start && /^(?:[0-9]|1[0-3])$/.test(phase) && !grants.has(id),
      'Invalid or duplicate grant'
    );
    let session: Account | undefined;
    if (review === 'accepted') {
      const t = items.get(id);
      assert(t && t.panel === panel && t.phase === Number(phase), 'Missing receipt trace');
      session = account(t, row);
      items.delete(id);
    } else {
      assert.equal(row.slice(6).join(), '0,0,0,0,0,0,false,0,false');
      assert.deepEqual(row.slice(6), control.slice(6));
    }
    grants.set(id, { control: rows[i], scenario, phase: Number(phase), session });
  }
  assert.equal(items.size, 0, 'Orphaned receipts');
  return grants;
}

/** Open-cycle proceeds are realized sales. No credit is given for unsold DAI. */
function cycleTotals(cycles: Cycle[]) {
  const sum = (key: keyof Omit<Cycle, 'partials'>) => cycles.reduce((n, c) => n + c[key], 0n);
  const principal = sum('principal'),
    proceeds = sum('proceeds'),
    network = sum('network');
  const oversold = cycles.filter((c) => c.sold > c.bought).length;
  assert.equal(oversold, 0);
  return {
    cycles: cycles.length,
    oversold,
    principalXor: amount(principal),
    proceedsXor: amount(proceeds),
    networkFeesXor: amount(network),
    poolFeesXor: amount(sum('pool')),
    failedSaleFeesXor: amount(sum('failedSaleFees')),
    cashXor: amount(proceeds - principal - network),
    boughtDai: amount(sum('bought')),
    soldDai: amount(sum('sold')),
    residualDai: amount(sum('bought') - sum('sold')),
    partialSales: cycles.reduce((n, c) => n + c.partials, 0),
    partialProceedsXor: amount(sum('partialProceeds')),
  };
}

/** Reconcile completed, unresolved and unattached amounts, with staged cycles reported as subsets. */
function summarize(rows: Account[]) {
  const sum = (key: 'cash' | 'marked' | 'flatFees' | 'network' | 'pool' | 'failedBuyFees') =>
    rows.reduce((n, r) => n + r[key], 0n);
  const count = (key: 'idle' | 'feeOnly' | 'pending' | 'fills' | 'failedFirst' | 'failedBuys' | 'failedSales') =>
    rows.reduce((n, r) => n + Number(r[key]), 0);
  const completed = rows.flatMap((r) => r.closed),
    unresolved = rows.flatMap((r) => r.open);
  const closed = cycleTotals(completed),
    open = cycleTotals(unresolved);
  const stagedClosed = cycleTotals(completed.filter((c) => c.partials)),
    stagedOpen = cycleTotals(unresolved.filter((c) => c.partials));
  const network = sum('network'),
    pool = sum('pool'),
    flat = sum('flatFees');
  assert.equal(signed(closed.cashXor) + signed(open.cashXor) - flat, sum('cash'));
  assert.equal(units(closed.networkFeesXor) + units(open.networkFeesXor) + flat, network);
  assert.equal(units(closed.poolFeesXor) + units(open.poolFeesXor), pool);
  const partialSales = closed.partialSales + open.partialSales;
  assert.equal(count('fills'), 2 * completed.length + unresolved.length + partialSales);
  return {
    filledStarts: rows.filter((r) => r.fills).length,
    completedStarts: rows.filter((r) => r.closed.length).length,
    idle: count('idle'),
    feeOnly: count('feeOnly'),
    pending: count('pending'),
    fills: count('fills'),
    completedCycles: closed.cycles,
    losingCycles: completed.filter((c) => net(c) < 0n).length,
    profitableCycles: completed.filter((c) => net(c) > 0n).length,
    partialSales,
    partialStarts: rows.filter((r) => [...r.closed, ...r.open].some((c) => c.partials)).length,
    unsold: open.cycles,
    failures: count('failedBuys') + count('failedSales'),
    failedBuys: count('failedBuys'),
    failedFirst: count('failedFirst'),
    failedSales: count('failedSales'),
    failedBuyFeesXor: amount(sum('failedBuyFees')),
    failedSaleFeesXor: amount(units(closed.failedSaleFeesXor) + units(open.failedSaleFeesXor)),
    networkFeesXor: amount(network),
    poolFeesXor: amount(pool),
    feesXor: amount(network + pool),
    cashXor: amount(sum('cash')),
    markedXor: amount(sum('marked')),
    unattachedFeesXor: amount(flat),
    worstDrawdownBps: Math.max(0, ...rows.map((r) => r.drawdown)),
    closed,
    open,
    stagedClosed,
    stagedOpen,
  };
}
type Pair = { a: Account; b: Account };

/** Omit all paired starts exposed to the same hour on either side. Count shared receipts once per start. */
function omission(rows: Pair[], event: 'firstQuote' | 'sale' | 'exit' | 'failedSale', total: bigint) {
  const groups = new Map<number, { removed: number; cash: bigint }>();
  for (const { a, b } of rows) {
    for (const at of new Set([...a[event], ...b[event]])) {
      const group = groups.get(at) ?? { removed: 0, cash: 0n };
      group.removed++;
      group.cash += b.cash - a.cash;
      groups.set(at, group);
    }
  }
  let positive = 0,
    negative = 0;
  type Extreme = { hourUtc: string; removed: number; cashDeltaXor: string };
  let minimum: Extreme | null = null,
    maximum: Extreme | null = null;
  for (const [at, { removed, cash }] of [...groups].sort(([a], [b]) => a - b)) {
    const kept = total - cash;
    if (kept > 0n) positive++;
    if (kept < 0n) negative++;
    const row = { hourUtc: utc(at), removed, cashDeltaXor: amount(kept) };
    if (!minimum || kept < signed(minimum.cashDeltaXor)) minimum = row;
    if (!maximum || kept > signed(maximum.cashDeltaXor)) maximum = row;
  }
  return { hours: groups.size, positive, negative, tied: groups.size - positive - negative, minimum, maximum };
}

/** Match every arm to the same control grants before constructing the ten pairwise comparisons. */
export function attributeUnwind(data: Record<Arm, Evidence>) {
  const ledgers = new Map(arms.map((arm) => [arm, ledger(arm, data[arm])]));
  const reference = ledgers.get('wait')!;
  for (const grants of ledgers.values()) {
    assert.equal(grants.size, reference.size);
    for (const [id, r] of reference) assert.equal(grants.get(id)?.control, r.control, 'Different controls');
  }
  return scenarios.flatMap((scenario) =>
    [false, true].map((daily) => {
      const grants = [...reference].filter(([, g]) => g.scenario === scenario && (daily || !g.phase));
      const ids = grants.flatMap(([id, g]) => (g.session ? [id] : []));
      const sessions = new Map(arms.map((arm) => [arm, ids.map((id) => ledgers.get(arm)!.get(id)!.session!)]));
      const summary = Object.fromEntries(arms.map((arm) => [arm, summarize(sessions.get(arm)!)] as const));
      const comparisons = arms.flatMap((candidate, i) =>
        arms.slice(0, i).map((baseline) => {
          const prior = sessions.get(baseline)!,
            next = sessions.get(candidate)!;
          const pairs = prior.map((a, j) => ({ a, b: next[j] }));
          const a = summary[baseline],
            b = summary[candidate];
          const total = signed(b.cashXor) - signed(a.cashXor);
          return {
            baseline,
            candidate,
            cashDeltaXor: amount(total),
            closedDeltaXor: amount(signed(b.closed.cashXor) - signed(a.closed.cashXor)),
            openDeltaXor: amount(signed(b.open.cashXor) - signed(a.open.cashXor)),
            better: pairs.filter((p) => p.b.cash > p.a.cash).length,
            worse: pairs.filter((p) => p.b.cash < p.a.cash).length,
            filledStarts: b.filledStarts - a.filledStarts,
            idle: b.idle - a.idle,
            fills: b.fills - a.fills,
            completedCycles: b.completedCycles - a.completedCycles,
            partialSales: b.partialSales - a.partialSales,
            failedSales: b.failedSales - a.failedSales,
            failures: b.failures - a.failures,
            unsold: b.unsold - a.unsold,
            omitFirstQuote: omission(pairs, 'firstQuote', total),
            omitSale: omission(pairs, 'sale', total),
            omitExit: omission(pairs, 'exit', total),
            omitFailedSale: omission(pairs, 'failedSale', total),
          };
        })
      );
      return { scenario, daily, scheduled: grants.length, accepted: ids.length, summary, comparisons };
    })
  );
}

const archives = {
  wait: [
    'docs/reports/smart-wait',
    '4665273feff1d6252970957cbc7a5c4dabbef76c57c1c289c666e6d4916bb40e',
    'a2a031417935eac08a9c34d6f8cd4c43cd604c959bbd7245f26139c418aac247',
  ],
  recheck: [
    'docs/reports/smart-recheck/recheck',
    'd7999ceed31825f8e3d72f1dd9380a62c85249ef3af3c724c3c839b222a41e5c',
    'c98aad25768f94f411031e12bf4abaeef19c850ddcd6c54ef88984c45d6e3bc2',
  ],
} as const;

/** Read only the archived and newly scored grants and receipt ledgers, checking both archived references. */
export function unwindAttribution(root: string, read: (path: string, encoding: 'utf8') => string = readFileSync) {
  const load = (arm: Arm): Evidence => {
    const archive = arm === 'wait' || arm === 'recheck' ? archives[arm] : undefined;
    const dir = archive?.[0] ?? join(root, arm);
    const csv = read(join(dir, 'grants.csv'), 'utf8'),
      fills = read(join(dir, 'fills.json'), 'utf8');
    if (archive) {
      const hash = (raw: string) => createHash('sha256').update(raw).digest('hex');
      assert.equal(hash(csv), archive[1], 'Changed archived grants');
      assert.equal(hash(fills), archive[2], 'Changed archived receipts');
    }
    return { csv, traces: JSON.parse(fills) };
  };
  const result = attributeUnwind({
    wait: load('wait'),
    recheck: load('recheck'),
    screen: load('screen'),
    split: load('split'),
    unwind: load('unwind'),
  });
  for (const r of result) {
    assert.equal(r.scheduled, r.daily ? 177 : 14);
    assert.equal(r.accepted, r.daily ? 117 : 10);
  }
  return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 3, 'Expected study directory');
  process.stdout.write(JSON.stringify(unwindAttribution(process.argv[2]), null, 2) + '\n');
}
