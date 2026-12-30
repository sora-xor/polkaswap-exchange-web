// @vitest-environment node
/** Synthetic sessions for the order admission audit. No market data or ledger execution. */
import { it, expect } from 'vitest';
import { auditQueue, type Denial } from '../../../../scripts/bots/smart-queue-audit';
import { cohortTime } from '../../../../scripts/bots/smart-cohort-clock';
import { xor } from '../../../../scripts/bots/smart-validation-replay';

type Study = Parameters<typeof auditQueue>[0];
type Receipt = Study['outcomes'][number]['traces'][number];
const HOUR = 3600000,
  FEE = 100020612589707326n;
const slots = [630000, 90000, 450000, 810000, 270000];

/** Five synthetic clocks at the ordered midpoints for seed 17, first UTC hour. */
function sample(profile: Study['schedule']['profile'] = 'q15'): Study {
  const rows = slots.map((_, wallet) => ({
    wallet,
    arm: 'steady',
    phase: 0,
    panel: 'fixture',
    scenario: 'fixture',
    startMs: HOUR,
    accepted: true,
    cashXor: '0',
    markedXor: '0',
    feesXor: '0',
    drawdownBps: 0,
    fills: 0,
    failures: 0,
    failedBuys: 0,
    failedSales: 0,
    cycles: 0,
    open: false,
    pending: false,
    collisions: 0,
    collisionMisses: 0,
  }));
  return {
    mode: 'steady',
    carry: false,
    schedule: {
      name: 'fixture',
      calendar: 'primary',
      users: 5,
      profile,
      depth: 100,
      haircut: 25,
      seed: 17,
      isolated: false,
      primary: false,
    },
    outcomes: [{ startMs: HOUR, rows, traces: [] }],
    decisions: { offers: 0, watched: 0, compared: 0, confirmed: 0, admittedAfterConfirmation: 0 },
    logs: slots.map((firstMs, wallet) => ({
      wallet,
      startMs: HOUR,
      firstMs,
      watched: [],
      compared: [],
      confirmed: [],
      admitted: [],
      sales: [],
      missing: [335],
      quotes: 335,
    })),
  };
}

/** Fixed integer examples. A 10,061-unit buy puts 10,000 into this synthetic pool. */
function terms(sale = false, half = false) {
  return {
    fee: String(FEE),
    input: sale ? '19751' : '10000',
    sold: '0',
    quoteX: '1000000',
    quoteT: '2000000',
    minimum: sale ? (half ? '9576' : '9670') : '19701',
  };
}

/** Record one synthetic submission and the cash, fee and inventory changes. */
function sign(s: Study, wallet: number, h: number, status: Receipt['status'] = 'filled', offset = slots[wallet]) {
  const g = s.outcomes[0],
    row = g.rows[wallet],
    sale = row.open,
    half = s.schedule.depth === 50;
  const quotedAt = (h + 1) * HOUR + offset,
    due = quotedAt + cohortTime(s.schedule.profile, 'spread', 17, wallet, (h + 1) * HOUR).delayMs;
  const credit = sale ? (half ? 9600n : 9694n) : 19751n;
  const receipt: Receipt = {
    ...terms(sale, half),
    wallet,
    side: sale ? 'sell' : 'buy',
    quotedAt,
    due,
    status,
    inclusionX: status === 'pending' ? '' : status === 'failed' ? '2000000' : '1000000',
    inclusionT: status === 'pending' ? '' : '2000000',
    output: status === 'filled' ? String(credit) : null,
    collision: false,
    collisionMiss: false,
  };
  g.traces.push(receipt);
  if (status === 'pending') row.pending = true;
  else if (status === 'failed') {
    row.failures++;
    row.failedBuys++;
    row.feesXor = xor(FEE);
    row.cashXor = xor(-FEE);
  } else {
    row.fills++;
    row.open = !sale;
    row.cycles = Number(sale);
    row.feesXor = xor(sale ? 2n * FEE + 120n : FEE + 61n);
    row.cashXor = xor(sale ? credit - 10061n - 2n * FEE : -10061n - FEE);
  }
  return receipt;
}

/** Build an unsigned request from the outstanding receipt's quote. */
function denied(owner: Receipt, wallet: number, at = HOUR + slots[wallet], half = false): Denial {
  return {
    ...terms(owner.side === 'sell', half),
    wallet,
    holder: owner.wallet,
    startMs: HOUR,
    at,
    since: owner.quotedAt,
    side: owner.side,
  };
}

it('allows opposite flows and accounts for subsequent sales on the same wallet and grant', () => {
  const s = sample();
  const first = denied(sign(s, 1, 0), 4);
  sign(s, 4, 1);
  const second = denied(sign(s, 1, 2), 4, 3 * HOUR + slots[4]);
  sign(s, 2, 2);
  sign(s, 4, 3);
  const before = structuredClone(s);
  expect(auditQueue(s, [second, first])).toMatchObject({
    orders: 5,
    deniedWallets: 1,
    deniedBuys: 1,
    deniedSales: 1,
    laterOrder: 1,
    laterFill: 1,
    laterSameSideFill: 1,
    simultaneous: 0,
  });
  expect(s).toEqual(before);
});

it('releases a failed reservation before the next quote at equality', () => {
  const s = sample('slow');
  const owner = sign(s, 1, 1, 'failed');
  const at = 2 * HOUR + slots[4];
  expect(owner.due).toBe(at);
  expect(() => auditQueue(s, [denied(owner, 4, at)])).toThrow(/Missing active/);
  sign(s, 4, 1);
  expect(auditQueue(s, []).orders).toBe(2);
});

it('respects a repeated watch at a rotating slot and rejects a second same-time prompt order', () => {
  const s = sample('prompt');
  s.mode = 'spaced';
  for (const row of s.outcomes[0].rows) row.arm = 'spaced';
  Object.assign(s.logs[1], { watched: [0, 1], compared: [1, 2], confirmed: [2], admitted: [2] });
  s.decisions = { offers: 3, watched: 2, compared: 2, confirmed: 1, admittedAfterConfirmation: 1 };
  const owner = sign(s, 0, 2, 'filled', 90000);
  const intent = denied(owner, 1, owner.quotedAt);
  expect(auditQueue(s, [intent])).toMatchObject({ simultaneous: 1, deniedBuys: 1, laterOrder: 0 });
  expect(() => auditQueue(s, [{ ...intent, at: 3 * HOUR + 450000 }])).toThrow(/Off-schedule/);
  expect(() => auditQueue(s, [{ ...intent, quoteT: '2000001' }])).toThrow();
  sign(s, 1, 2, 'filled', 90000);
  expect(() => auditQueue(s, [])).toThrow(/Concurrent/);
});

it('reprices half-depth denials on the full raw book and rejects absent inventory', () => {
  const s = sample();
  s.schedule.depth = 50;
  sign(s, 1, 0);
  sign(s, 4, 1);
  const owner = sign(s, 1, 2),
    intent = denied(owner, 4, 3 * HOUR + slots[4], true);
  expect(auditQueue(s, [intent])).toMatchObject({ deniedSales: 1, laterSameSideFill: 0 });
  expect(() => auditQueue(s, [{ ...intent, minimum: '9670' }])).toThrow(/unsigned minimum/);
  expect(() => auditQueue(s, [denied(owner, 2, 3 * HOUR + slots[2], true)])).toThrow(/inventory/);
});

it('keeps an unresolved order outstanding without a charge, including for an outsider', () => {
  const s = sample('hour');
  const owner = sign(s, 1, 334, 'pending');
  const intent = denied(owner, 4, 335 * HOUR + slots[4]);
  expect(auditQueue(s, [intent])).toMatchObject({ orders: 1, deniedBuys: 1, laterOrder: 0 });
  expect(auditQueue(s, [], 1).orders).toBe(1);
  expect(() => auditQueue(s, [intent], 1)).toThrow(/identity/);
  expect(() => auditQueue(s, [intent], 4)).toThrow(/identity/);
  s.outcomes[0].rows[1].feesXor = xor(FEE);
  expect(() => auditQueue(s, [], 1)).toThrow(/fees/);
});

it('counts a later failure as activity only and rejects a refusal for the same request', () => {
  const s = sample(),
    intent = denied(sign(s, 1, 0), 4);
  const failed = sign(s, 4, 1, 'failed');
  expect(auditQueue(s, [intent])).toMatchObject({ laterOrder: 1, laterFill: 0, laterSameSideFill: 0 });
  expect(() => auditQueue(s, [{ ...intent, at: failed.quotedAt }])).toThrow(/overlapping/);
});

it('rejects missing, stale, ineligible, duplicated or tampered denials', () => {
  const s = sample(),
    owner = sign(s, 1, 0),
    intent = denied(owner, 4);
  for (const bad of [
    { wallet: 1 },
    { wallet: 5 },
    { holder: 0 },
    { holder: -1 },
    { holder: 0.5 },
    { startMs: 2 * HOUR },
    { side: 'sell' as const },
    { since: owner.quotedAt - 1 },
    { at: intent.at + 1 },
    { at: 335 * HOUR + slots[4] },
    { at: 336 * HOUR + slots[4] },
    { fee: '0' },
    { minimum: '19702' },
    { input: '10001' },
    { input: '01' },
    { quoteX: '1e6' },
    { sold: '1' },
  ])
    expect(() => auditQueue(s, [{ ...intent, ...bad }])).toThrow();
  expect(() => auditQueue(s, [intent, intent])).toThrow(/Duplicate/);
  s.logs = [];
  for (const row of s.outcomes[0].rows) row.accepted = false;
  s.outcomes[0].traces = [];
  expect(() => auditQueue(s, [intent])).toThrow();
});

it('excludes only the outsider from admission while retaining all financial checks', () => {
  const s = sample();
  sign(s, 1, 0);
  sign(s, 4, 0);
  expect(() => auditQueue(s, [])).toThrow(/Concurrent/);
  expect(auditQueue(s, [], 1).orders).toBe(2);
  for (const id of [-1, 0.1, 5, NaN]) expect(() => auditQueue(s, [], id)).toThrow();
  for (const patch of [
    { feesXor: xor(FEE) },
    { cashXor: '0' },
    { cycles: 1 },
    { failedSales: 1 },
    { collisions: 1 },
    { collisionMisses: 1 },
  ]) {
    const changed = structuredClone(s);
    Object.assign(changed.outcomes[0].rows[1], patch);
    expect(() => auditQueue(changed, [], 1)).toThrow();
  }
  sign(s, 2, 0);
  expect(() => auditQueue(s, [], 1)).toThrow(/Concurrent/);
});
