// @vitest-environment node
/** Synthetic requests, prices and receipts. No execution engine or market loader. */
import { expect, it } from 'vitest';
import { auditRotation } from '../../../../scripts/bots/smart-rotate-audit';
import { cohortTime } from '../../../../scripts/bots/smart-cohort-clock';

type Study = Parameters<typeof auditRotation>[0];
type Receipt = Study['outcomes'][number]['traces'][number];
const HOUR = 3600000;

/** One synthetic wallet group. The last close has no observable offset. */
function sample(users: 1 | 5 | 10 = 1, mode: Study['mode'] = 'minute', startMs = HOUR): Study {
  const rows = Array.from({ length: users }, (_, wallet) => ({
    scenario: 'fixture',
    wallet,
    arm: mode,
    panel: 'test',
    phase: 0,
    accepted: true,
    startMs,
    cashXor: '0',
    markedXor: '0',
    feesXor: '0',
    drawdownBps: 0,
    fills: 0,
    failures: 0,
    open: false,
    pending: false,
    cycles: 0,
    failedBuys: 0,
    failedSales: 0,
    collisions: 0,
    collisionMisses: 0,
  }));
  return {
    schedule: {
      name: 'fixture',
      calendar: 'quarter',
      users,
      profile: 'prompt',
      seed: 17,
      haircut: 25,
      depth: 100,
      isolated: false,
      primary: false,
    },
    mode,
    carry: false,
    logs: rows.map(({ wallet }) => ({
      wallet,
      startMs,
      firstMs: cohortTime('prompt', 'spread', 17, wallet, startMs).offsetMs,
      watched: [],
      compared: [],
      confirmed: [],
      admitted: [],
      sales: [],
      missing: [335],
      quotes: 335,
    })),
    outcomes: [{ startMs, rows, traces: [] }],
    decisions: { offers: 0, watched: 0, compared: 0, confirmed: 0, admittedAfterConfirmation: 0 },
  };
}

/** Independent integer examples at a 50 bp signature and 25 bp execution haircut. */
function order(h: number, offset: number, side: 'buy' | 'sell' = 'buy'): Receipt {
  const quotedAt = (h + 1) * HOUR + offset;
  return {
    side,
    quotedAt,
    due: quotedAt,
    wallet: 0,
    fee: '100020612589707326',
    sold: '0',
    input: side === 'buy' ? '10000' : '19751',
    minimum: side === 'buy' ? '19701' : '9670',
    output: side === 'buy' ? '19751' : '9694',
    quoteX: '1000000',
    quoteT: '2000000',
    inclusionX: '1000000',
    inclusionT: '2000000',
    status: 'filled',
    collision: false,
    collisionMiss: false,
  };
}

/** Two watches renew the first offset. After the buy, a separate sale reservation
 * spans the point where the nominal minute clock would wrap back to zero.
 */
function cycle() {
  const input = sample();
  Object.assign(input.logs[0], { watched: [0, 1], compared: [1, 2], confirmed: [2], admitted: [2], sales: [3] });
  input.decisions = { offers: 3, watched: 2, compared: 2, confirmed: 1, admittedAfterConfirmation: 1 };
  input.outcomes[0].traces = [order(2, 700000), order(4, 880000, 'sell')];
  Object.assign(input.outcomes[0].rows[0], { fills: 2, cycles: 1 });
  return input;
}

it('reconstructs both reservation chains and reprices net buys and gross sales at settlement', () => {
  const input = cycle(),
    before = structuredClone(input);
  expect(auditRotation(input)).toEqual({
    quotes: 335,
    orders: 2,
    entryReserved: 2,
    saleReserved: 1,
    entryCutoff: 0,
    saleCutoff: 0,
    compared: 2,
    confirmed: 1,
    admitted: 1,
    leadTurns: 335,
    sharedLead: 0,
    everFirst: 1,
    accepted: 1,
  });
  expect(input).toEqual(before);
});

it.each(['spaced', 'steady'] as const)('checks midpoint reservations and absolute priority under %s timing', (mode) => {
  const input = sample(5, mode);
  const first = [630000, 90000, 450000, 810000, 270000];
  for (const log of input.logs) log.firstMs = first[log.wallet];
  const previous = cycle();
  input.decisions = previous.decisions;
  input.logs[0] = { ...previous.logs[0], firstMs: 630000 };
  const grant = input.outcomes[0];
  Object.assign(grant.rows[0], { fills: 2, cycles: 1 });
  // Two watches lock the buy to hour zero's slot. The sale uses hour three's slot.
  const rotating = mode === 'spaced';
  grant.traces = [order(2, 630000), order(4, rotating ? 270000 : 630000, 'sell')];
  expect(auditRotation(input)).toMatchObject({
    entryReserved: 2,
    saleReserved: 1,
    confirmed: 1,
    accepted: 5,
    everFirst: rotating ? 5 : 1,
    orders: 2,
  });
  grant.traces[1] = order(4, rotating ? 630000 : 270000, 'sell');
  expect(() => auditRotation(input)).toThrow(/schedule/);
});

it('resolves tied initial times by index at ten equal midpoints and rejects switched ranks or incomplete groups', () => {
  const input = sample(10, 'spaced', 167 * HOUR);
  const first = [315000, 405000, 45000, 135000, 495000, 675000, 855000, 225000, 765000, 585000];
  for (const log of input.logs) log.firstMs = first[log.wallet];
  expect(auditRotation(input)).toMatchObject({ leadTurns: 335, everFirst: 10, sharedLead: 0 });
  input.logs[2].firstMs = first[3];
  input.logs[3].firstMs = first[2];
  expect(() => auditRotation(input)).toThrow();
  expect(() => auditRotation(sample(1, 'steady'))).toThrow();
});

it('counts simultaneous leaders once per hour and each participating wallet once per grant', () => {
  const input = sample(5, 'round');
  // The first wallet retains 98 seconds as the last wraps into the same position.
  input.logs[1].watched = [0];
  input.decisions.offers = input.decisions.watched = 1;
  expect(auditRotation(input)).toMatchObject({
    entryReserved: 1,
    leadTurns: 335,
    sharedLead: 1,
    everFirst: 5,
    accepted: 5,
  });
  const tied = sample(5, 'round', 167 * HOUR);
  expect(auditRotation(tied)).toMatchObject({ leadTurns: 335, sharedLead: 335, everFirst: 5, accepted: 5 });
  const refused = sample(5, 'round', 2 * HOUR).outcomes[0];
  for (const row of refused.rows) row.accepted = false;
  input.outcomes.push(...tied.outcomes, refused);
  input.logs.push(...tied.logs);
  expect(auditRotation(input)).toMatchObject({
    quotes: 3350,
    leadTurns: 670,
    sharedLead: 336,
    everFirst: 10,
    accepted: 10,
  });
});

it('accounts separately for late reservations and includes a quote exactly at the final close', () => {
  const late = sample();
  late.logs[0].watched = [334];
  late.decisions.offers = late.decisions.watched = 1;
  expect(auditRotation(late)).toMatchObject({ entryReserved: 0, entryCutoff: 1 });
  const sale = cycle();
  sale.outcomes[0].traces.pop();
  Object.assign(sale.outcomes[0].rows[0], { fills: 1, cycles: 0, open: true });
  sale.logs[0].sales = [334];
  expect(auditRotation(sale)).toMatchObject({ saleReserved: 0, saleCutoff: 1 });
  const exact = sample(1, 'minute', 332 * HOUR);
  Object.assign(exact.logs[0], { quotes: 336, missing: [], watched: [335] });
  exact.decisions.offers = exact.decisions.watched = 1;
  expect(auditRotation(exact)).toMatchObject({ quotes: 336, entryCutoff: 1, leadTurns: 336 });
});

it('respects unresolved orders, paid failures and the receipt-time boundary', () => {
  const input = sample(1, 'round');
  input.schedule.profile = 'hour';
  const failed = order(0, 700000),
    pending = order(334, 700000);
  Object.assign(failed, { due: failed.quotedAt + HOUR, inclusionX: '2000000', status: 'failed', output: null });
  Object.assign(pending, {
    due: pending.quotedAt + HOUR,
    inclusionX: '',
    inclusionT: '',
    status: 'pending',
    output: null,
  });
  input.outcomes[0].traces = [failed, pending];
  Object.assign(input.outcomes[0].rows[0], { failures: 1, failedBuys: 1, pending: true });
  Object.assign(input.logs[0], { missing: [1, 335], quotes: 334 });
  expect(auditRotation(input)).toMatchObject({ quotes: 334, orders: 2, leadTurns: 334 });
  pending.inclusionX = '1';
  expect(() => auditRotation(input)).toThrow();
  pending.inclusionX = '';
  Object.assign(input.logs[0], { missing: [335], quotes: 335 });
  expect(() => auditRotation(input)).toThrow(/gap/);
});

it('rejects missing or extra callbacks, inappropriate holds and misaligned confirmations', () => {
  for (const changed of [
    { wallet: 1 },
    { startMs: 0 },
    { firstMs: 0 },
    { watched: [0, 0, 1] },
    { watched: [1, 0] },
    { watched: [336] },
    { compared: [1, 3] },
    { confirmed: [0] },
    { admitted: [1] },
    { sales: [0] },
    { sales: [3, 4] },
    { missing: [1, 335], quotes: 334 },
    { missing: [], quotes: 336 },
    { quotes: 334 },
  ]) {
    const input = cycle();
    Object.assign(input.logs[0], changed);
    expect(() => auditRotation(input)).toThrow();
  }
  const input = cycle();
  input.decisions.compared--;
  expect(() => auditRotation(input)).toThrow();
});

it('rejects order changes, unsupported inventory, invalid receipts and mismatched balances', () => {
  for (const changed of [
    { wallet: 1 },
    { due: 42 },
    { quotedAt: 3 * HOUR + 820000 },
    { input: '10001' },
    { input: '1e4' },
    { minimum: '19702' },
    { status: 'failed' },
    { output: '19750' },
    { quoteX: '1200000' },
    { inclusionT: '1500000' },
    { sold: '1' },
  ]) {
    const input = cycle();
    Object.assign(input.outcomes[0].traces[0], changed);
    expect(() => auditRotation(input)).toThrow();
  }
  const input = cycle();
  input.outcomes[0].rows[0].open = true;
  expect(() => auditRotation(input)).toThrow();
  input.outcomes[0].rows[0].open = false;
  input.outcomes[0].traces.shift();
  expect(() => auditRotation(input)).toThrow();
});
