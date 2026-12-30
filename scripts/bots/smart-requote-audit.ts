/** Verify proposed first-watch decisions against the queue trace. Run with auditQueue
 * for the independent checks on initial slots, receipts and wallet balances. */
import assert from 'node:assert/strict';
import { priceCohortOrder } from './smart-cohort-book';
import type { immediateStudy } from './smart-requote-immediate';
import type { requoteStudy } from './smart-requote-study';
import type { RotationLog } from './smart-rotate-clock';
import { HOUR, HOURS } from './smart-validation-replay';

type Trial = ReturnType<typeof requoteStudy> | ReturnType<typeof immediateStudy>;
type Check = Trial['checks'][number];
type Grant = Trial['replay']['outcomes'][number];

/** Rebuild a fixed or rotating slot, preserving consecutive hourly reservations. */
function quoteAt(log: RotationLog, h: number, shift: number) {
  let source = h;
  while (source && (log.watched.includes(source - 1) || log.sales.includes(source - 1))) source--;
  return log.startMs + h * HOUR + ((log.firstMs + source * shift) % 900000);
}

/** Tied quotes use insertion order. A first-time buyer was queued by its
 * previous quote, while a peer may have been queued by a receipt. Older
 * receipts precede that quote batch and new zero-delay receipts follow it. */
function beforePeer(log: RotationLog, peer: RotationLog, hour: number, shift: number, traces: Grant['traces']) {
  for (let h = hour - 1; h >= 0; h--) {
    const at = quoteAt(log, h, shift);
    let prior = h;
    while (peer.missing.includes(prior)) prior--;
    assert(prior >= 0);
    const queuedAt = quoteAt(peer, prior, shift);
    const order = traces.find((r) => r.wallet === peer.wallet && r.quotedAt === queuedAt);
    if (order) return at < order.due || (at === order.due && order.quotedAt === at);
    if (at !== queuedAt) return at < queuedAt;
  }
  return log.wallet < peer.wallet;
}

/** Check the gross debit and both rounded amounts without using the future fill. */
function netInput(c: Check, depth: 50 | 100) {
  for (const term of [c.input, c.minimum, c.quoteX, c.quoteT])
    assert(typeof term === 'string' && /^[1-9]\d{0,38}$/.test(term));
  assert.equal(c.fee, '100020612589707326');
  const input = (BigInt(c.input) * 994n) / 1000n;
  const quote = priceCohortOrder(
    { x: BigInt(c.quoteX), t: BigInt(c.quoteT) },
    { kind: 'order', side: 'buy', at: c.at, input, fee: BigInt(c.fee), minimum: BigInt(c.minimum), sold: 0n },
    { depth, haircut: 50, sellRate: 600000000000000018n }
  );
  assert.equal(quote.output, BigInt(c.minimum), 'Changed watch minimum');
  return String(input);
}

/** Each check must be an eligible first proposal on a free buy lane. A shadow
 * recommendation never spends funds. Actual advances replace the unsigned watch. */
export function auditRequote(t: Trial) {
  const { replay, policy, checks, mode, denials } = t;
  assert(mode === 'active' || mode === 'shadow' || mode === 'immediate');
  assert(policy === 'guard' || policy === 'outsider');
  assert(replay.mode === 'spaced' || replay.mode === 'steady');
  const outsider = policy === 'outsider' ? 0 : undefined;
  const shift = replay.mode === 'steady' ? 0 : 900000 / replay.schedule.users;
  const groups = Map.groupBy<number, Check>(checks, (c) => c.startMs);
  const logs = Map.groupBy(replay.logs, (l) => l.startMs);
  for (const { startMs, rows, traces } of replay.outcomes) {
    const clocks = new Map(logs.get(startMs)?.map((l) => [l.wallet, l]));
    const seen = new Set<number>();
    let prior: Check | undefined;
    for (const c of groups.get(startMs) ?? []) {
      const { wallet, at, advanced } = c;
      const log = clocks.get(wallet);
      assert(log && wallet !== outsider && rows[wallet]?.accepted, 'Ineligible watch');
      assert(!seen.has(wallet), 'Repeated watch check');
      seen.add(wallet);
      const h = Math.floor((at - startMs) / HOUR);
      assert(Number.isSafeInteger(at) && h >= 0 && h < HOURS - 25 && !log.missing.includes(h), 'Missing or late quote');
      assert.equal(at, quoteAt(log, h, shift), 'Wrong quote time');
      assert(!log.compared.includes(h) && !log.confirmed.includes(h) && !log.sales.includes(h), 'Not a fresh watch');
      if (mode === 'immediate') assert(advanced === true && !('forecast' in c), 'Expected unconditional advance');
      else {
        assert('forecast' in c && typeof c.forecast.advance === 'boolean');
        assert.equal(advanced, mode === 'active' && c.forecast.advance, 'Unexpected intervention');
      }
      assert.equal(log.watched.includes(h), !advanced, 'Watch state disagrees with action');
      const input = netInput(c, replay.schedule.depth);
      if (prior) {
        assert(prior.at <= at, 'Unordered checks');
        if (prior.at === at) {
          assert(!prior.advanced && beforePeer(clocks.get(prior.wallet)!, log, h, shift, traces), 'Wrong batch order');
          assert(prior.quoteX === c.quoteX && prior.quoteT === c.quoteT);
        }
      }
      prior = c;
      assert(!denials.some((d) => d.startMs === startMs && d.wallet === wallet && d.at === at), 'Denied proposal');
      for (const o of traces) {
        if (o.wallet === wallet) assert(o.quotedAt >= at, 'Prior wallet order');
        if (o.quotedAt === at) assert(o.quoteX === c.quoteX && o.quoteT === c.quoteT, 'Changed batch reserves');
        if (o.wallet === outsider || o.wallet === wallet || o.side !== 'buy') continue;
        if (o.quotedAt < at) assert(o.due <= at, 'Buy lane occupied');
        if (o.quotedAt === at)
          assert(!advanced && beforePeer(log, clocks.get(o.wallet)!, h, shift, traces), 'Buy lane already taken');
      }
      const orders = traces.filter((o) => o.wallet === wallet && Math.floor((o.quotedAt - startMs) / HOUR) === h);
      assert.equal(orders.length, Number(advanced), 'Unexpected order count');
      if (advanced) {
        const [order] = orders;
        assert(order.side === 'buy' && order.quotedAt === at && order.sold === '0');
        assert.equal(order.input, input, 'Changed watch input');
        assert(order.minimum === c.minimum && order.fee === c.fee, 'Changed signature');
      }
    }
    groups.delete(startMs);
  }
  assert.equal(groups.size, 0, 'Unknown watch start');
}
