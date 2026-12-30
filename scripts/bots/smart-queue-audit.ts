/** Offline verification of same-output reservations using only logged decisions and receipts. */
import assert from 'node:assert/strict';
import { priceCohortOrder } from './smart-cohort-book';
import { auditRotation } from './smart-rotate-audit';
import type { RotationLog } from './smart-rotate-clock';
import type { spacingStudy } from './smart-rotate-spacing';
import { HOUR, HOURS, units } from './smart-validation-replay';

type Study = ReturnType<typeof spacingStudy>;
type Grant = Study['outcomes'][number];
type Receipt = Grant['traces'][number];
const FEE = '100020612589707326';
const RATE = 10n ** 20n,
  SELL = 600000000000000018n;

/** An unsigned intent and the outstanding reservation observed at its scheduled quote. */
export type Denial = {
  startMs: number;
  at: number;
  wallet: number;
  side: 'buy' | 'sell';
  holder: number;
  since: number;
  input: string;
  minimum: string;
  fee: string;
  quoteX: string;
  quoteT: string;
  sold: string;
};

/** Older receipts settle before the next quote batch. A newly signed order
 * owns its side for the full batch even when its simulated delay is zero. */
function active(order: Receipt, at: number) {
  return order.quotedAt === at || (order.quotedAt < at && at < order.due);
}

/** Validate quote eligibility and derive the actual slot by unwinding any
 * chain of reservations. The rotation audit already checks each initial midpoint. */
function verifyDenial(d: Denial, log: RotationLog, study: Study, orders: Receipt[], held: bigint, sold: bigint) {
  const { schedule: s } = study;
  const h = Math.floor((d.at - log.startMs) / HOUR);
  assert(Number.isSafeInteger(d.at) && h >= 0 && h < HOURS && !log.missing.includes(h), 'No request at denied time');
  assert(!log.watched.includes(h) && (!log.confirmed.includes(h) || log.admitted.includes(h)));
  let source = h;
  while (log.watched.includes(source - 1) || log.sales.includes(source - 1)) source--;
  const shift = study.mode === 'steady' ? 0 : source * (900000 / s.users);
  assert.equal(d.at, log.startMs + h * HOUR + ((log.firstMs + shift) % 900000), 'Off-schedule refusal');
  const holder = orders.find((o) => o.wallet === d.holder && o.quotedAt === d.since && o.side === d.side);
  assert(holder && active(holder, d.at), 'Missing active same-output reservation');
  for (const peer of orders)
    if (peer.quotedAt === d.at) {
      assert.equal(d.quoteX, peer.quoteX);
      assert.equal(d.quoteT, peer.quoteT);
    }
  assert.equal(d.fee, FEE);
  for (const n of [d.quoteX, d.quoteT, d.input, d.sold, d.minimum])
    assert(typeof n === 'string' && /^(0|[1-9]\d{0,38})$/.test(n));
  const input = BigInt(d.input),
    minimum = BigInt(d.minimum);
  assert.equal(BigInt(d.sold), sold);
  assert(d.side === 'buy' ? held === 0n : held >= input, 'Denial exceeds inventory');
  const quote = priceCohortOrder(
    { x: BigInt(d.quoteX), t: BigInt(d.quoteT) },
    { kind: 'order', at: d.at, side: d.side, input, minimum, fee: BigInt(d.fee), sold },
    { depth: s.depth, haircut: 50, sellRate: SELL }
  );
  assert.equal(minimum, quote.output, 'Changed unsigned minimum');
}

/** Merge unsigned decisions and signed transactions without treating a denied
 * intent as a fill, a network charge, a pending trade or an inventory change. */
function reconcile(study: Study, grant: Grant, wallet: number, log: RotationLog | undefined, denied: Denial[]) {
  const row = grant.rows[wallet];
  const orders = grant.traces.filter((r) => r.wallet === wallet);
  let network = 0n,
    low = 0n,
    high = 0n,
    beforeFees = 0n,
    held = 0n,
    sold = 0n,
    cycles = 0;
  const events = [
    ...orders.map((order) => ({ at: order.quotedAt, order })),
    ...denied.map((denial) => ({ at: denial.at, denial })),
  ].sort((a, b) => a.at - b.at);
  let until = grant.startMs - 1;
  for (const event of events) {
    assert(event.at > until, 'Duplicate or overlapping wallet request');
    if ('denial' in event) {
      assert(log && row.accepted, 'Ineligible wallet');
      verifyDenial(event.denial, log, study, grant.traces, held, sold);
      until = event.at;
      continue;
    }
    const r = event.order;
    until = r.due;
    assert.equal(r.fee, FEE);
    if (r.status === 'pending') continue;
    network += BigInt(FEE);
    if (r.status === 'failed') continue;
    const input = BigInt(r.input),
      credit = BigInt(r.output!);
    if (r.side === 'buy') {
      // Net input is floor(gross * 994 / 1000). Bound all possible gross
      // debits before reconciling the exact pool charge in the wallet log.
      low += (input * 1000n + 993n) / 994n - input;
      high += ((input + 1n) * 1000n - 1n) / 994n - input;
      held = credit;
      beforeFees -= input;
    } else {
      const divisor = study.schedule.depth === 50 ? 2n : 1n;
      const x = BigInt(r.inclusionX) / divisor,
        t = BigInt(r.inclusionT) / divisor,
        prior = t + sold;
      const gross = (input * ((x * t) / prior)) / (prior + input);
      const pool = gross - (gross * (RATE - SELL)) / RATE;
      low += pool;
      high += pool;
      beforeFees += credit + pool;
      held -= input;
      sold = held ? sold + input : 0n;
      if (!held) cycles++;
    }
  }
  const fees = units(row.feesXor);
  assert(network <= units('2') && fees >= network + low && fees <= network + high, 'Invalid fees');
  assert.equal(beforeFees - fees, units(row.cashXor));
  assert.equal(row.open, held > 0n);
  assert.equal(row.cycles, cycles);
  assert.equal(row.failedBuys, orders.filter((o) => o.status === 'failed' && o.side === 'buy').length);
  assert.equal(row.failedSales, orders.filter((o) => o.status === 'failed' && o.side === 'sell').length);
  assert.equal(row.collisions, orders.filter((o) => o.collision).length);
  assert.equal(row.collisionMisses, orders.filter((o) => o.collisionMiss).length);
}

/** Check every lock and unsigned refusal. The optional outsider neither owns
 * nor observes reservations, but its signatures, receipts and cash still count.
 * Recovery counts are per wallet session following that wallet's first denial. */
export function auditQueue(result: Study, denials: readonly Denial[], outsider?: number) {
  const users = result.schedule.users;
  assert(outsider === undefined || (Number.isInteger(outsider) && outsider >= 0 && outsider < users));
  assert(result.mode === 'steady' || result.mode === 'spaced');
  const audit = auditRotation(result);
  const counts = {
    ...audit,
    deniedBuys: 0,
    deniedSales: 0,
    simultaneous: 0,
    laterOrder: 0,
    laterFill: 0,
    laterSameSideFill: 0,
    deniedWallets: 0,
  };
  const refusals = Map.groupBy(denials, (d) => d.startMs);
  let next = 0;
  for (const grant of result.outcomes) {
    const prior = new Map<Receipt['side'], Receipt>();
    for (const o of [...grant.traces].sort((a, b) => a.quotedAt - b.quotedAt)) {
      if (o.wallet === outsider) continue;
      const owner = prior.get(o.side);
      assert(!owner || !active(owner, o.quotedAt), 'Concurrent same-output orders');
      prior.set(o.side, o);
    }
    const blocked = refusals.get(grant.startMs) ?? [];
    refusals.delete(grant.startMs);
    for (const d of blocked) {
      assert(
        d.wallet !== d.holder &&
          [d.wallet, d.holder].every((w) => Number.isInteger(w) && w >= 0 && w < users && w !== outsider),
        'Invalid reservation identity'
      );
      if (d.at === d.since) counts.simultaneous++;
      if (d.side === 'buy') counts.deniedBuys++;
      else counts.deniedSales++;
    }
    for (const row of grant.rows) {
      assert(typeof row.accepted === 'boolean' && typeof row.pending === 'boolean');
      const denied = blocked.filter((d) => d.wallet === row.wallet).sort((a, b) => a.at - b.at);
      reconcile(result, grant, row.wallet, row.accepted ? result.logs[next++] : undefined, denied);
      if (!denied.length) continue;
      counts.deniedWallets++;
      const later = grant.traces.filter((o) => o.wallet === row.wallet && o.quotedAt > denied[0].at);
      if (later.length) counts.laterOrder++;
      if (later.some((o) => o.status === 'filled')) counts.laterFill++;
      if (later.some((o) => o.status === 'filled' && o.side === denied[0].side)) counts.laterSameSideFill++;
    }
  }
  assert.equal(refusals.size, 0, 'Unknown denial grant');
  return counts;
}
