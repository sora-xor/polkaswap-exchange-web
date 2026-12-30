/** Independent audit of saved rotation logs. No ledger execution or market inputs. */
import assert from 'node:assert/strict';
import { priceCohortOrder } from './smart-cohort-book';
import { cohortTime } from './smart-cohort-clock';
import type { RotationLog } from './smart-rotate-clock';
import type { spacingStudy } from './smart-rotate-spacing';
import type { rotateStudy } from './smart-rotate-study';

const HOUR = 3_600_000,
  HOURS = 336;
type Study = ReturnType<typeof rotateStudy> | ReturnType<typeof spacingStudy>;
type Receipt = Study['outcomes'][number]['traces'][number];

/** Reject duplicate callbacks, events on missing quotes and incomplete confirmation chains. */
function events(log: RotationLog) {
  const hours = (values: number[]) => {
    assert(
      Array.isArray(values) &&
        values.every((h, i) => Number.isInteger(h) && h >= 0 && h < HOURS && (!i || h > values[i - 1])),
      'Invalid event hours'
    );
    return new Set(values);
  };
  const watch = hours(log.watched),
    sale = hours(log.sales),
    missing = hours(log.missing);
  const compared = hours(log.compared),
    confirmed = hours(log.confirmed),
    admitted = hours(log.admitted);
  assert.equal(log.quotes, HOURS - missing.size);
  for (const h of watch) assert(!sale.has(h) && !missing.has(h) && !confirmed.has(h));
  for (const h of sale) assert(!missing.has(h));
  for (const h of compared) assert(!missing.has(h) && !sale.has(h) && watch.has(h - 1), 'Unreserved comparison');
  for (const h of confirmed) assert(compared.has(h), 'Missing comparison');
  for (const h of admitted) assert(confirmed.has(h), 'Missing confirmation');
  return { watch, sale, missing, compared, confirmed, admitted };
}

/** Reprice the frozen order at signing and inclusion. Any reservation must have
 * been released before signing. No receipt is available past the last close. */
function receipt(r: Receipt, s: Study['schedule'], at: number, last: number) {
  const close = at - (at % HOUR);
  assert.equal(r.quotedAt, at);
  assert.equal(r.due, at + cohortTime(s.profile, 'spread', s.seed, r.wallet, close).delayMs);
  const amount = (n: string) => {
    assert(typeof n === 'string' && /^(0|[1-9]\d{0,38})$/.test(n), 'Invalid order amount');
    return BigInt(n);
  };
  const order = {
    kind: 'order',
    side: r.side,
    at,
    fee: amount(r.fee),
    sold: amount(r.sold),
    input: amount(r.input),
    minimum: amount(r.minimum),
  } as const;
  const rates = { depth: s.depth, sellRate: 600000000000000018n };
  const quote = priceCohortOrder({ x: amount(r.quoteX), t: amount(r.quoteT) }, order, { ...rates, haircut: 50 });
  assert.equal(order.minimum, quote.output, 'Changed signed minimum');
  if (r.due > last) {
    assert(r.status === 'pending' && r.output === null && r.inclusionX === '' && r.inclusionT === '');
  } else {
    const actual = priceCohortOrder({ x: amount(r.inclusionX), t: amount(r.inclusionT) }, order, {
      ...rates,
      haircut: s.haircut,
    });
    assert.equal(r.status, actual.filled ? 'filled' : 'failed');
    assert.equal(r.output, actual.filled ? String(actual.output) : null);
  }
  return order;
}

/** Rebuild each quote using the initial schedule and recorded unsigned decisions.
 * Reserved counts include only in-window requests. Count each earliest wallet
 * once per grant for everFirst, including wallets that shared the first slot. */
export function auditRotation(input: Study) {
  const { schedule: s, mode, logs, decisions } = input;
  const spaced = mode === 'spaced' || mode === 'steady';
  if (spaced) assert((s.users === 5 || s.users === 10) && !s.isolated);
  else assert((mode === 'round' || mode === 'minute') && [1, 5, 10].includes(s.users));
  const counts = {
    quotes: 0,
    orders: 0,
    entryReserved: 0,
    saleReserved: 0,
    entryCutoff: 0,
    saleCutoff: 0,
    compared: 0,
    confirmed: 0,
    admitted: 0,
    leadTurns: 0,
    sharedLead: 0,
    everFirst: 0,
    accepted: 0,
  };
  const starts = new Set<number>();
  let observedOffers = 0;
  for (const { startMs, rows, traces } of input.outcomes) {
    const last = startMs + (HOURS - 1) * HOUR;
    assert(Number.isSafeInteger(last) && !starts.has(startMs));
    starts.add(startMs);
    assert.equal(rows.length, s.users);
    const initial = rows.map((row, w) => {
      assert(
        row.wallet === w &&
          row.startMs === startMs &&
          row.scenario === s.name &&
          row.arm === mode &&
          row.accepted === rows[0].accepted
      );
      return cohortTime(s.profile, 'spread', s.seed, w, startMs).offsetMs;
    });
    const sorted = initial.map((_, w) => w).sort((a, b) => initial[a] - initial[b] || a - b);
    // Equally spaced slots retain the original stable rank, even for tied draws.
    const slot = (rank: number) => (spaced ? ((2 * rank + 1) * 450000) / s.users : initial[sorted[rank]]);
    const leads = Array.from({ length: HOURS }, () => ({ at: Infinity, wallets: [] as number[] }));
    const orders = Map.groupBy(traces, (r) => r.wallet);
    for (const row of rows) {
      const { wallet } = row;
      const queue = orders.get(wallet) ?? [];
      orders.delete(wallet);
      if (!row.accepted) {
        assert.equal(queue.length, 0);
        continue;
      }
      const rank = sorted.indexOf(wallet);
      const log = logs[counts.accepted++];
      assert(log && log.startMs === startMs && log.wallet === wallet && log.firstMs === slot(rank));
      const { watch, sale, missing, compared, confirmed, admitted } = events(log);
      counts.compared += compared.size;
      counts.confirmed += confirmed.size;
      counts.admitted += admitted.size;
      observedOffers += new Set([...watch, ...compared]).size;
      let offset = 0,
        due = 0,
        next = 0,
        held = 0n,
        sold = 0n;
      for (let h = 0; h < HOURS; h++) {
        const reserved = watch.has(h - 1) || sale.has(h - 1);
        if (!reserved) {
          const position = mode === 'steady' ? rank : (rank + h) % s.users;
          offset = mode === 'minute' ? (initial[wallet] + 60000 * h) % 900000 : slot(position);
        }
        const at = startMs + h * HOUR + offset;
        // The engine requests a quote before applying the six-second post-success trading guard.
        assert.equal(missing.has(h), at <= due || at > last, 'Unexpected quote gap');
        if (missing.has(h)) {
          assert(!reserved || at > last);
          continue;
        }
        counts.quotes++;
        const lead = leads[h];
        if (at < lead.at) {
          lead.at = at;
          lead.wallets.length = 0;
        }
        if (at === lead.at) lead.wallets.push(wallet);
        if (watch.has(h) || compared.has(h)) assert.equal(held, 0n);
        if (watch.has(h)) counts[at + HOUR <= last ? 'entryReserved' : 'entryCutoff']++;
        if (sale.has(h)) {
          assert(held > 0n);
          counts[at + HOUR <= last ? 'saleReserved' : 'saleCutoff']++;
        }
        const r = queue[next];
        if (!r || r.quotedAt !== at) continue;
        assert(!watch.has(h) && !sale.has(h), 'Order on an unsigned reservation');
        if (confirmed.has(h)) assert(admitted.has(h));
        const order = receipt(r, s, at, last);
        assert.equal(order.sold, sold);
        if (r.side === 'buy') assert.equal(held, 0n);
        else assert(held >= order.input);
        if (r.status === 'filled') {
          held = r.side === 'buy' ? BigInt(r.output!) : held - order.input;
          if (r.side === 'sell') sold = held ? sold + order.input : 0n;
        }
        due = r.due;
        next++;
        counts.orders++;
      }
      assert.equal(next, queue.length, 'Order outside its quote schedule');
      assert.equal(row.open, held > 0n);
      assert.equal(row.fills, queue.filter((r) => r.status === 'filled').length);
      assert.equal(row.failures, queue.filter((r) => r.status === 'failed').length);
      assert.equal(Number(row.pending), queue.filter((r) => r.status === 'pending').length);
    }
    assert.equal(orders.size, 0, 'Unknown wallet');
    const first = new Set<number>();
    for (const { wallets } of leads) {
      if (wallets.length) counts.leadTurns++;
      if (wallets.length > 1) counts.sharedLead++;
      for (const wallet of wallets) first.add(wallet);
    }
    counts.everFirst += first.size;
  }
  assert.equal(counts.accepted, logs.length);
  assert.equal(counts.entryReserved + counts.entryCutoff, decisions.watched);
  assert.equal(counts.compared, decisions.compared);
  assert.equal(counts.confirmed, decisions.confirmed);
  assert.equal(counts.admitted, decisions.admittedAfterConfirmation);
  assert(
    Number.isSafeInteger(decisions.offers) && decisions.offers >= observedOffers && decisions.offers <= counts.quotes
  );
  return counts;
}
