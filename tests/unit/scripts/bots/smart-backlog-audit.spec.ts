// @vitest-environment node
/** Isolated entry and inventory audit on synthetic quotes and receipts. */
import { expect, it } from 'vitest';
import { auditBacklog } from '../../../../scripts/bots/smart-backlog-audit';

type Trial = Parameters<typeof auditBacklog>[0];
type Check = Trial['checks'][number];
type Receipt = Trial['replay']['outcomes'][number]['traces'][number];
const HOUR = 3600000;
const slots = [630000, 90000, 450000, 810000, 270000];
const terms = { input: '10000', minimum: '19701', fee: '100020612589707326', quoteX: '1000000', quoteT: '2000000' };

/** No wallet is excluded by default. Receipt repricing and P&L are covered by the separate queue audit. */
function sample(): Trial {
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
    policy: 'guard',
    mode: 'active',
    checks: [],
    denials: [],
    replay: {
      mode: 'steady',
      carry: false,
      schedule: {
        name: 'fixture',
        calendar: 'primary',
        users: 5,
        profile: 'mixed',
        depth: 100,
        haircut: 25,
        seed: 17,
        isolated: false,
        primary: true,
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
    },
  };
}

/** A synthetic proposal with complete rolling sample counts at both depths. */
function forecast(
  t: Trial,
  wallet: number,
  h: number,
  owners: number[],
  decision: Check['forecast']['decision'] = 'allow'
) {
  const hours = 334 - h,
    paths = 502 - hours;
  const stats = { paths, exits: decision === 'expiry' ? 0 : 1, failures: 0, hours: paths * hours, cash: '-123' };
  const queue = decision === 'queue' ? { ...stats, exits: 0, cash: '-200' } : stats;
  const cell = { solo: stats, queue };
  const check: Check = {
    ...terms,
    wallet,
    startMs: HOUR,
    at: (h + 1) * HOUR + slots[wallet],
    owners,
    forecast: { hours, peers: owners.length, full: structuredClone(cell), half: structuredClone(cell), decision },
  };
  t.checks.push(check);
  return check;
}

/** Append a synthetic signed buy, with receipt times adjustable for boundary cases. */
function buy(t: Trial, c: Check) {
  const r: Receipt = {
    ...terms,
    wallet: c.wallet,
    quotedAt: c.at,
    due: c.at + 12000,
    side: 'buy',
    sold: '0',
    status: 'filled',
    inclusionX: terms.quoteX,
    inclusionT: terms.quoteT,
    output: '19751',
    collision: false,
    collisionMiss: false,
  };
  t.replay.outcomes[0].traces.push(r);
  return r;
}

it('retains a partial seller and puts a repurchase at the back of the queue', () => {
  const t = sample();
  const first = buy(t, forecast(t, 1, 0, []));
  buy(t, forecast(t, 2, 0, [1]));
  const partial: Receipt = {
    ...first,
    quotedAt: first.quotedAt + HOUR,
    due: 2 * HOUR + slots[4],
    side: 'sell',
    input: '19750',
    output: '9670',
  };
  const traces = t.replay.outcomes[0].traces;
  traces.push(partial);
  buy(t, forecast(t, 4, 1, [1, 2]));
  traces.push({ ...partial, quotedAt: partial.quotedAt + HOUR, due: 3 * HOUR + slots[0], input: '1', sold: '19750' });
  buy(t, forecast(t, 0, 2, [2, 4]));
  buy(t, forecast(t, 1, 3, [2, 4, 0]));
  const veto = forecast(t, 3, 3, [2, 4, 0, 1], 'queue');
  const before = structuredClone(t);
  auditBacklog(t);
  expect(t).toEqual(before);
  veto.owners.reverse();
  expect(() => auditBacklog(t)).toThrow(/inventory/);
});

it('settles older buys before a new quote but keeps new zero-delay sales invisible to the batch', () => {
  const t = sample();
  t.replay.mode = 'spaced';
  const first = buy(t, forecast(t, 1, 0, []));
  const earlier = buy(t, forecast(t, 2, 0, [1]));
  first.due = earlier.quotedAt;
  Object.assign(t.replay.logs[4], { watched: [0], compared: [1], confirmed: [1], admitted: [1] });
  const veto = forecast(t, 4, 1, [1, 2], 'queue');
  const sale: Receipt = { ...first, side: 'sell', input: first.output!, quotedAt: veto.at, due: veto.at };
  t.replay.outcomes[0].traces.push(sale);
  const later = forecast(t, 0, 2, [2], 'queue');
  later.at = 3 * HOUR + 90000;
  auditBacklog(t);
  sale.due = later.at + 1;
  expect(() => auditBacklog(t)).toThrow(/inventory/);
  later.owners = [1, 2];
  later.forecast.peers++;
  auditBacklog(t);
  sale.due = veto.at;
  sale.status = 'failed';
  sale.output = null;
  auditBacklog(t);
  t.replay.logs[4].admitted = [];
  expect(() => auditBacklog(t)).toThrow();
});

it('permits a same-batch veto before a signature but no check after the buy reserves liquidity', () => {
  const t = sample();
  t.replay.mode = 'spaced';
  Object.assign(t.replay.logs[4], { watched: [0], compared: [1], confirmed: [1], admitted: [1] });
  const veto = forecast(t, 4, 1, [], 'expiry');
  const signed = forecast(t, 1, 1, []);
  signed.at = veto.at;
  buy(t, signed).due = veto.at;
  auditBacklog(t);
  t.checks.reverse();
  expect(() => auditBacklog(t)).toThrow(/reserved/);
});

it('requires signed shadow vetoes and excludes an outsider from both screening and inventory', () => {
  const t = sample();
  t.policy = 'outsider';
  t.mode = 'shadow';
  buy(t, forecast(t, 0, 0, []));
  const veto = forecast(t, 3, 0, [], 'expiry');
  expect(() => auditBacklog(t)).toThrow(/Ineligible/);
  t.checks.shift();
  expect(() => auditBacklog(t)).toThrow(/Missing forecast signature/);
  buy(t, veto);
  auditBacklog(t);
  t.mode = 'active';
  expect(() => auditBacklog(t)).toThrow(/Vetoed order signed/);
});

it('does not assign exit demand to a failed buy or admit a queue effect without peers', () => {
  const t = sample();
  const failed = buy(t, forecast(t, 1, 0, []));
  failed.status = 'failed';
  failed.output = null;
  const c = forecast(t, 4, 0, [], 'expiry');
  auditBacklog(t);
  c.forecast.full.queue = { ...c.forecast.full.queue, cash: '-125' };
  expect(() => auditBacklog(t)).toThrow(/without peers/);
  c.forecast.full.queue = c.forecast.full.solo;
  failed.status = 'filled';
  failed.output = '19751';
  expect(() => auditBacklog(t)).toThrow(/inventory/);
});

it('rejects overlapping, denied, missing, duplicate and changed requests', () => {
  const t = sample();
  const c = forecast(t, 1, 0, []);
  const signed = buy(t, c);
  const veto = forecast(t, 4, 0, [1], 'queue');
  signed.due = veto.at + 1;
  expect(() => auditBacklog(t)).toThrow(/unresolved/);
  signed.due = veto.at;
  t.denials.push({ ...terms, startMs: HOUR, at: veto.at, wallet: 4, sold: '0', side: 'buy', holder: 1, since: c.at });
  expect(() => auditBacklog(t)).toThrow(/Denied before/);
  t.denials = [];
  auditBacklog(t);
  t.checks.push(veto);
  expect(() => auditBacklog(t)).toThrow(/Duplicate/);
  t.checks.pop();
  signed.input = '9999';
  expect(() => auditBacklog(t)).toThrow();
  t.checks.shift();
  expect(() => auditBacklog(t)).toThrow(/Unchecked/);
});

it('rejects malformed quote terms, invalid hours, corrupted sample totals and impossible schedules', () => {
  const t = sample();
  const c = forecast(t, 1, 0, [], 'expiry');
  auditBacklog(t);
  for (const bad of [
    { startMs: 2 * HOUR },
    { wallet: 5 },
    { fee: '0' },
    { at: c.at + 1 },
    { input: '01' },
    { minimum: '19700' },
    { quoteT: '-1' },
    { quoteX: '1e6' },
  ])
    expect(() => auditBacklog({ ...t, checks: [{ ...c, ...bad }] })).toThrow();
  for (const change of [{ hours: 0 }, { peers: 1 }])
    expect(() => auditBacklog({ ...t, checks: [{ ...c, forecast: { ...c.forecast, ...change } }] })).toThrow();
  for (const change of [
    { paths: 1 },
    { exits: 999 },
    { failures: -1 },
    { cash: '1.5' },
    { hours: 1.5 },
    { hours: 0 },
  ]) {
    const copy = structuredClone(t);
    Object.assign(copy.checks[0].forecast.half.queue, change);
    expect(() => auditBacklog(copy)).toThrow();
  }
  t.replay.logs[1].missing.unshift(0);
  expect(() => auditBacklog(t)).toThrow(/No entry/);
});
