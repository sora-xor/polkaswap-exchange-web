/**
 * Post-score attribution of paired Bid and Wait development accounts.
 * node --import tsx scripts/bots/smart-bid-attribution.ts <grants.csv> <fills.json>
 *
 * Each partition reports complete account effects, including later trades. Omission drops a whole
 * paired start if either arm used the event hour. Hours can overlap across these sensitivity checks.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { fromCodec, toCodec } from '@/features/bot-trading/amounts';
import { saleEpisodes } from './smart-expiry-audit';

const clocks = ['direct', 'delay', 'delayHalf'];
const header =
  'startUtc,panel,phase,scenario,arm,review,cashXor,markedXor,feesXor,drawdownBps,fills,losingTrips,unsold,failures,pending';
type Trace = Parameters<typeof saleEpisodes>[0];
type Evidence = { csv: string; traces: Trace[] };
type Arm = 'wait' | 'bid';
const utc = (ms: number) => new Date(ms).toISOString();
const units = (x: string) => BigInt(toCodec(x, 18));
const xor = (n: bigint) => (n < 0n ? '-' : '') + fromCodec(String(n < 0n ? -n : n), 18);

/** Reconcile paid fees and inventory before distinguishing first submission, purchase and completed sale. */
function session(t: Trace, row: string[]) {
  const { cash, network, pool, pending } = saleEpisodes(t);
  const drawdownBps = Number(row[9]);
  const unsold = units(t.heldDai) > 0n;
  assert(Number.isSafeInteger(drawdownBps) && drawdownBps >= 0 && String(drawdownBps) === row[9]);
  assert.equal(row[6], xor(cash), 'Cash mismatch');
  assert.equal(units(row[8]), network + pool, 'Fee mismatch');
  assert.equal(row[10], String(t.fills.length));
  assert.deepEqual(row.slice(12), [String(unsold), String(t.failed.length), String(!!pending)]);
  if (!unsold) assert.equal(row[7], row[6], 'Mark without inventory');
  const order = t.events.find((e) => e.action === 'submit');
  const fills = [...t.fills].sort((a, b) => a.timestamp - b.timestamp);
  const bought = fills.find((r) => r.side === 'buy');
  const closed = fills.find((r) => r.side === 'sell' && !r.partial);
  // Charge a failed opening to the next purchase. Fees after the last closure and any open lot stay separate.
  const lastClose = fills.findLast((r) => r.side === 'sell' && !r.partial)?.timestamp;
  const unfinished = [...fills, ...t.failed]
    .filter((r) => lastClose === undefined || r.timestamp > lastClose)
    .reduce(
      (n, r) => n - units(r.fee) + ('reason' in r ? 0n : r.side === 'buy' ? -units(r.input) : units(r.output)),
      0n
    );
  const missed = order && t.failed.some((r) => r.quotedAt === order.at);
  return {
    cash,
    unfinished,
    drawdownBps,
    unsold,
    fills,
    failed: t.failed,
    first: !order ? 'idle' : missed ? 'failed' : bought ? 'filled' : 'pending',
    attempt: order && { at: order.at, input: order.input, terms: [order.minimum, order.fee].join() },
    purchase: bought && {
      at: bought.timestamp,
      input: toCodec(bought.input, 18),
      terms: [bought.output, bought.fee].join(),
    },
    exit: closed && {
      at: closed.timestamp,
      input: toCodec(closed.input, 18),
      terms: [closed.output, closed.fee].join(),
    },
  };
}
type Session = ReturnType<typeof session>;
type Pair = { wait: Session; bid: Session };

/** Key by scenario and start. Keep every refusal in the schedule, with no fabricated idle session. */
function ledger(arm: Arm, { csv, traces }: Evidence) {
  const items = new Map<string, Trace>();
  for (const t of traces) {
    if (!clocks.includes(t.scenario)) continue;
    const id = [utc(t.startMs), t.scenario].join();
    assert(t.arm === arm && !items.has(id), 'Wrong arm or duplicate trace');
    items.set(id, t);
  }
  const [title, ...lines] = csv.trimEnd().split('\n');
  assert.equal(title, header);
  assert.equal(lines.length % 2, 0);
  const rows = new Map<string, { control: string; scenario: string; phase: number; session?: Session }>();
  for (let i = 0; i < lines.length; i += 2) {
    const control = lines[i].split(',');
    const row = lines[i + 1].split(',');
    const [start, panel, phase, scenario, label, review] = control;
    if (!clocks.includes(scenario)) continue;
    const id = [start, scenario].join();
    assert(label === 'control' && control.length === 15 && row.length === 15 && !rows.has(id), 'Invalid grant');
    assert.deepEqual(row.slice(0, 6), [start, panel, phase, scenario, arm, review]);
    assert(utc(Date.parse(start)) === start && panel && /^(?:[0-9]|1[0-3])$/.test(phase) && review);
    let account: Session | undefined;
    if (review === 'accepted') {
      const t = items.get(id);
      assert(t && t.panel === panel && t.phase === Number(phase), 'Missing or mismatched trace');
      account = session(t, row);
      items.delete(id);
    } else {
      assert.equal(row.slice(6).join(), '0,0,0,0,0,0,false,0,false');
      assert.deepEqual(row.slice(6), control.slice(6));
    }
    rows.set(id, { control: lines[i], scenario, phase: Number(phase), session: account });
  }
  assert.equal(items.size, 0, 'Orphan trace');
  return rows;
}

/** Give timing precedence over changed terms so each start is counted once per partition. */
function change(a: Session['attempt'], b: Session['attempt']) {
  if (!a || !b) return a ? 'lost' : b ? 'gained' : 'neither';
  if (a.at !== b.at) return a.at > b.at ? 'earlier' : 'later';
  if (a.input !== b.input) return 'resized';
  return a.terms === b.terms ? 'same' : 'repriced';
}

/** Measure account changes in spendable XOR after all fees. Drawdown uses the worst grant in each arm. */
function effects(pairs: Pair[]) {
  const total = (arm: Arm) => {
    const rows = pairs.map((p) => p[arm]);
    return {
      cash: rows.reduce((n, s) => n + s.cash, 0n),
      unfinished: rows.reduce((n, s) => n + s.unfinished, 0n),
      feeOnly: rows.filter((s) => !s.fills.length && s.failed.length > 0).length,
      fills: rows.reduce((n, s) => n + s.fills.length, 0),
      failures: rows.reduce((n, s) => n + s.failed.length, 0),
      idle: rows.filter((s) => !s.attempt).length,
      unsold: rows.filter((s) => s.unsold).length,
      worstDrawdownBps: Math.max(0, ...rows.map((s) => s.drawdownBps)),
    };
  };
  const wait = total('wait'),
    bid = total('bid');
  return {
    accounts: pairs.length,
    better: pairs.filter((p) => p.bid.cash > p.wait.cash).length,
    worse: pairs.filter((p) => p.bid.cash < p.wait.cash).length,
    cashDeltaXor: xor(bid.cash - wait.cash),
    closedCashDeltaXor: xor(bid.cash - bid.unfinished - (wait.cash - wait.unfinished)),
    unfinishedCashDeltaXor: xor(bid.unfinished - wait.unfinished),
    feeOnlyDelta: bid.feeOnly - wait.feeOnly,
    fillDelta: bid.fills - wait.fills,
    failureDelta: bid.failures - wait.failures,
    idleDelta: bid.idle - wait.idle,
    unsoldDelta: bid.unsold - wait.unsold,
    waitDrawdownBps: wait.worstDrawdownBps,
    bidDrawdownBps: bid.worstDrawdownBps,
  };
}

/** Intersect failures by start, side and receipt hour. Retiming one failure can both remove and add a charge. */
function failures(pairs: Pair[], side: 'buy' | 'sell') {
  const unique = (arm: Arm, other: Arm) =>
    pairs.flatMap((p) =>
      p[arm].failed.filter(
        (r) => r.side === side && !p[other].failed.some((x) => x.side === side && x.timestamp === r.timestamp)
      )
    );
  const aggregate = (rows: Trace['failed']) => ({
    count: rows.length,
    feesXor: xor(rows.reduce((n, r) => n + units(r.fee), 0n)),
    distinctHours: new Set(rows.map((r) => r.timestamp)).size,
  });
  const removed = unique('wait', 'bid'),
    introduced = unique('bid', 'wait');
  const common = pairs.reduce((n, p) => n + p.wait.failed.filter((r) => r.side === side).length, 0) - removed.length;
  return { common, removed: aggregate(removed), introduced: aggregate(introduced) };
}

/** Drop each distinct event once, retaining both members of every unaffected pair and all refusals. */
function omissions(pairs: Pair[], scheduled: number, hours: (s: Session) => number[]) {
  const groups = new Map<number, Set<Pair>>();
  for (const pair of pairs) {
    for (const at of [...hours(pair.wait), ...hours(pair.bid)]) {
      if (!groups.has(at)) groups.set(at, new Set());
      groups.get(at)!.add(pair);
    }
  }
  const rows = [...groups]
    .sort(([a], [b]) => a - b)
    .map(([at, removed]) => {
      const kept = pairs.filter((p) => !removed.has(p));
      const { cashDeltaXor, fillDelta, failureDelta } = effects(kept);
      return {
        hourUtc: utc(at),
        removed: removed.size,
        scheduled: scheduled - removed.size,
        cashDeltaXor,
        fillDelta,
        failureDelta,
      };
    });
  const positive = rows.filter((r) => r.cashDeltaXor !== '0' && !r.cashDeltaXor.startsWith('-')).length;
  const negative = rows.filter((r) => r.cashDeltaXor.startsWith('-')).length;
  return { positive, negative, tied: rows.length - positive - negative, rows };
}

/** Pair either-order inputs and compare disjoint and overlapping calendars separately. */
export function attributeBid(wait: Evidence, bid: Evidence) {
  const a = ledger('wait', wait),
    b = ledger('bid', bid);
  assert.equal(a.size, b.size);
  const grants = [...a].map(([id, x]) => {
    const y = b.get(id);
    assert(y && x.control === y.control, 'Different controls');
    const pair = x.session && y.session ? { wait: x.session, bid: y.session } : undefined;
    return { scenario: x.scenario, phase: x.phase, pair };
  });
  return clocks.flatMap((scenario) =>
    [false, true].map((daily) => {
      const rows = grants.filter((g) => g.scenario === scenario && (daily || !g.phase));
      const pairs = rows.flatMap((r) => (r.pair ? [r.pair] : []));
      const partition = (key: (p: Pair) => string) =>
        Object.fromEntries(
          Object.entries(Object.groupBy(pairs, key)).map(([group, items]) => [group, effects(items!)] as const)
        );
      const by = (stage: 'attempt' | 'purchase' | 'exit') => partition((p) => change(p.wait[stage], p.bid[stage]));
      const paidBuys = failures(pairs, 'buy'),
        paidSales = failures(pairs, 'sell');
      const total = effects(pairs);
      assert.equal(
        total.failureDelta,
        paidBuys.introduced.count + paidSales.introduced.count - paidBuys.removed.count - paidSales.removed.count
      );
      return {
        scenario,
        daily,
        scheduled: rows.length,
        refused: rows.length - pairs.length,
        total,
        firstOutcome: partition((p) => p.wait.first + '->' + p.bid.first),
        firstAttempt: by('attempt'),
        firstPurchase: by('purchase'),
        firstExit: by('exit'),
        paidBuys,
        paidSales,
        omitFirstQuote: omissions(pairs, rows.length, (s) => (s.attempt ? [s.attempt.at] : [])),
        omitPurchase: omissions(pairs, rows.length, (s) =>
          s.fills.filter((r) => r.side === 'buy').map((r) => r.timestamp)
        ),
        omitSale: omissions(pairs, rows.length, (s) =>
          s.fills.filter((r) => r.side === 'sell').map((r) => r.timestamp)
        ),
        omitFailedReceipt: omissions(pairs, rows.length, (s) => s.failed.map((r) => r.timestamp)),
      };
    })
  );
}

/** Read only the two supplied development outputs and the frozen Wait comparison. */
export function bidAttribution(
  grants: string,
  fills: string,
  read: (path: string, encoding: 'utf8') => string = readFileSync
) {
  const load = (csv: string, traces: string): Evidence => ({
    csv: read(csv, 'utf8'),
    traces: JSON.parse(read(traces, 'utf8')),
  });
  const frozen = (file: string, digest: string) => {
    const raw = read('docs/reports/smart-wait/' + file, 'utf8');
    assert.equal(createHash('sha256').update(raw).digest('hex'), digest, 'Changed Wait ' + file);
    return raw;
  };
  const wait = {
    csv: frozen('grants.csv', '4665273feff1d6252970957cbc7a5c4dabbef76c57c1c289c666e6d4916bb40e'),
    traces: JSON.parse(frozen('fills.json', 'a2a031417935eac08a9c34d6f8cd4c43cd604c959bbd7245f26139c418aac247')),
  };
  const result = attributeBid(wait, load(grants, fills));
  for (const r of result) {
    assert.equal(r.scheduled, r.daily ? 177 : 14);
    assert.equal(r.total.accounts, r.daily ? 117 : 10);
  }
  return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 4, 'Expected grants.csv and fills.json');
  process.stdout.write(JSON.stringify(bidAttribution(process.argv[2], process.argv[3]), null, 2) + '\n');
}
