/** Reconcile entry forecasts with signed orders and inventory visible at each quote.
 * Run alongside auditQueue, which verifies the underlying receipts and hourly clocks. */
import assert from 'node:assert/strict';
import type { backlogStudy } from './smart-backlog-study';
import { priceCohortOrder } from './smart-cohort-book';
import type { RotationLog } from './smart-rotate-clock';
import { HOUR, HOURS, PRIOR } from './smart-validation-replay';

type Trial = ReturnType<typeof backlogStudy>;
type Check = Trial['checks'][number];
type Receipt = Trial['replay']['outcomes'][number]['traces'][number];

/** Rebuild FIFO inventory from observed receipts. An older receipt at the quote
 * time is available, but all new zero-delay receipts wait for the batch to end. */
function ownersAt(receipts: Receipt[], check: Check) {
  const balances = new Map<number, bigint>();
  for (const r of receipts) {
    if (r.quotedAt >= check.at) continue;
    if (r.due > check.at) {
      assert(r.side !== 'buy', 'Forecast during an unresolved buy');
      continue;
    }
    if (r.status !== 'filled') continue;
    const held = balances.get(r.wallet) ?? 0n;
    if (r.side === 'buy') {
      assert(!held && r.output && BigInt(r.output) > 0n, 'Unexpected buy receipt');
      balances.set(r.wallet, BigInt(r.output));
    } else {
      const remainder = held - BigInt(r.input);
      assert(remainder >= 0n, 'Sale exceeds observed holdings');
      if (remainder) balances.set(r.wallet, remainder);
      else balances.delete(r.wallet);
    }
  }
  assert(!balances.has(check.wallet), 'Forecast with an open position');
  return [...balances.keys()];
}

/** An unsigned veto must have had a real, executable buy quote at the
 * scheduled slot, including any slot reserved for a confirmation. */
function verifyQuote(check: Check, log: RotationLog, replay: Trial['replay']) {
  const { at, startMs, input, minimum, fee, quoteX, quoteT } = check;
  const h = Math.floor((at - startMs) / HOUR);
  assert(Number.isSafeInteger(at) && h >= 0 && h < HOURS - 1 && !log.missing.includes(h), 'No entry quote');
  assert(
    !log.watched.includes(h) && !log.sales.includes(h) && (!log.confirmed.includes(h) || log.admitted.includes(h))
  );
  let source = h;
  while (source > 0 && (log.watched.includes(source - 1) || log.sales.includes(source - 1))) source--;
  const shift = replay.mode === 'steady' ? 0 : source * (900000 / replay.schedule.users);
  assert.equal(at, startMs + h * HOUR + ((log.firstMs + shift) % 900000), 'Off-schedule entry');
  for (const n of [input, minimum, quoteX, quoteT]) assert(typeof n === 'string' && /^[1-9]\d{0,38}$/.test(n));
  assert.equal(fee, '100020612589707326');
  const quote = priceCohortOrder(
    { x: BigInt(quoteX), t: BigInt(quoteT) },
    { kind: 'order', at, side: 'buy', input: BigInt(input), minimum: BigInt(minimum), fee: BigInt(fee), sold: 0n },
    { depth: replay.schedule.depth, haircut: 50, sellRate: 600000000000000018n }
  );
  assert.equal(quote.output, BigInt(minimum), 'Changed buy quote');
}

/** Check the horizon and sample counts independently of the model's decision rule. */
function verifyForecast({ forecast: f, owners, at, startMs }: Check) {
  assert.equal(f.hours, Math.floor((startMs + (HOURS - 1) * HOUR - at) / HOUR), 'Wrong time to expiry');
  assert(f.hours >= 1);
  assert.equal(f.peers, owners.length, 'Wrong exit demand');
  assert(['allow', 'expiry', 'queue'].includes(f.decision));
  if (!f.peers) {
    assert.deepEqual(f.full.solo, f.full.queue, 'Queue impact without peers');
    assert.deepEqual(f.half.solo, f.half.queue, 'Queue impact without peers');
  }
  for (const cell of [f.full.solo, f.full.queue, f.half.solo, f.half.queue]) {
    assert.equal(cell.paths, PRIOR - f.hours, 'Incomplete rolling history');
    for (const count of [cell.exits, cell.failures, cell.hours]) assert(Number.isSafeInteger(count) && count >= 0);
    assert(cell.exits <= cell.paths && cell.failures <= cell.hours);
    assert((cell.paths - cell.exits) * f.hours <= cell.hours && cell.hours <= cell.paths * f.hours);
    assert(typeof cell.cash === 'string' && /^(0|-?[1-9]\d*)$/.test(cell.cash));
  }
}

/** Match every participating buy exactly once and reject checks on queue
 * refusals. A veto can precede another wallet's signature in the same batch.
 * Once a wallet signs, its side stays reserved through the rest of the batch. */
export function auditBacklog(trial: Trial) {
  const { checks, mode, policy, replay, denials } = trial;
  assert(mode === 'active' || mode === 'shadow');
  assert(policy === 'guard' || policy === 'outsider');
  const outsider = policy === 'outsider' ? 0 : undefined;
  const byStart = Map.groupBy(checks, (c) => c.startMs);
  const logs = Map.groupBy(replay.logs, (l) => l.startMs);
  for (const { startMs, rows, traces } of replay.outcomes) {
    const participants = traces.filter((r) => r.wallet !== outsider).sort((a, b) => a.due - b.due);
    const buys = new Set(participants.filter((r) => r.side === 'buy'));
    const seen = new Set<string>();
    let previous = startMs,
      signed = -1;
    for (const c of byStart.get(startMs) ?? []) {
      const { wallet, at } = c;
      const log = logs.get(startMs)?.find((l) => l.wallet === wallet);
      assert(log && rows[wallet]?.accepted && wallet !== outsider, 'Ineligible wallet');
      assert(at >= previous && at > signed, 'Out-of-order or reserved forecast');
      previous = at;
      const key = wallet + '/' + at;
      assert(!seen.has(key), 'Duplicate forecast');
      seen.add(key);
      assert(
        !denials.some((d) => d.startMs === startMs && d.wallet === wallet && d.at === at),
        'Denied before forecast'
      );
      verifyQuote(c, log, replay);
      assert.deepEqual(c.owners, ownersAt(participants, c), 'Wrong inventory at entry');
      verifyForecast(c);
      for (const peer of traces)
        if (peer.quotedAt === at) {
          assert.equal(c.quoteX, peer.quoteX);
          assert.equal(c.quoteT, peer.quoteT);
        }
      const order = participants.find((r) => r.wallet === wallet && r.quotedAt === at);
      if (mode === 'active' && c.forecast.decision !== 'allow') {
        assert(!order, 'Vetoed order signed');
      } else {
        assert(order && buys.delete(order), 'Missing forecast signature');
        for (const field of ['input', 'minimum', 'fee', 'quoteX', 'quoteT'] as const)
          assert.equal(c[field], order[field]);
        signed = at;
      }
    }
    assert.equal(buys.size, 0, 'Unchecked participating buy');
    byStart.delete(startMs);
  }
  assert.equal(byStart.size, 0, 'Unknown forecast start');
}
