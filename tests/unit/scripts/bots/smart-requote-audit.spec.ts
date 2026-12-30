// @vitest-environment node
/** Synthetic queue logs focused on first-watch eligibility and signing order. */
import { expect, it } from 'vitest';
import { auditRequote } from '../../../../scripts/bots/smart-requote-audit';

type Trial = Exclude<Parameters<typeof auditRequote>[0], { mode: 'immediate' }>;
type Check = Trial['checks'][number];
type Receipt = Trial['replay']['outcomes'][number]['traces'][number];
const hour = 3600000;
const slots = [90000, 270000, 450000, 630000, 810000];
const terms = { input: '10000', minimum: '19585', fee: '100020612589707326', quoteX: '1000000', quoteT: '2000000' };

/** The queue audit separately checks grant accounting and initial assignments. */
function sample() {
  const t = {
    policy: 'guard',
    mode: 'active',
    checks: [],
    denials: [],
    replay: {
      mode: 'steady',
      schedule: { users: 5, depth: 100 },
      outcomes: [{ startMs: hour, rows: slots.map((_, wallet) => ({ wallet, accepted: true })), traces: [] }],
      logs: slots.map((firstMs, wallet) => ({
        wallet,
        firstMs,
        startMs: hour,
        watched: [],
        compared: [],
        confirmed: [],
        admitted: [],
        sales: [],
        missing: [],
      })),
    },
  } as unknown as Trial;
  const { logs, outcomes } = t.replay;
  const { traces } = outcomes[0];
  const check = (wallet: number, h = 1, advance = false) => {
    const advanced = t.mode === 'active' && advance;
    const c: Check = {
      ...terms,
      wallet,
      startMs: hour,
      at: (h + 1) * hour + slots[wallet],
      forecast: { advance } as Check['forecast'],
      advanced,
    };
    if (!advanced) logs[wallet].watched.push(h);
    t.checks.push(c);
    return c;
  };
  const buy = (wallet: number, quotedAt: number, due = quotedAt) => {
    const receipt: Receipt = {
      ...terms,
      input: '9940',
      wallet,
      quotedAt,
      due,
      side: 'buy',
      sold: '0',
      status: 'filled',
      output: terms.minimum,
      inclusionX: terms.quoteX,
      inclusionT: terms.quoteT,
      collision: false,
      collisionMiss: false,
    };
    traces.push(receipt);
    return receipt;
  };
  return { t, logs, check, buy };
}

it('checks gross to net rounding and requires the exact advanced signature in place of the watch', () => {
  const { t, logs, check, buy } = sample();
  const c = check(2, 1, true);
  expect(() => auditRequote(t)).toThrow(/order count/);
  const r = buy(2, c.at);
  auditRequote(t);
  for (const fields of [
    { input: '10000' },
    { fee: '0' },
    { minimum: '19584' },
    { quoteX: '999999' },
    { side: 'sell' },
    { quotedAt: c.at + 1 },
  ]) {
    const copy = structuredClone(t);
    Object.assign(copy.replay.outcomes[0].traces[0], fields);
    expect(() => auditRequote(copy)).toThrow();
  }
  logs[2].watched.push(1);
  expect(() => auditRequote(t)).toThrow(/Watch state/);
  logs[2].watched.pop();
  r.quotedAt = c.at - hour;
  expect(() => auditRequote(t)).toThrow(/Prior wallet/);
});

it('preserves the shadow watch and permits a later ordinary buy', () => {
  const { t, logs, check, buy } = sample();
  t.mode = 'shadow';
  const c = check(2, 1, true);
  const later = buy(2, c.at + hour);
  auditRequote(t);
  c.advanced = true;
  expect(() => auditRequote(t)).toThrow(/intervention/);
  c.advanced = false;
  logs[2].watched = [];
  expect(() => auditRequote(t)).toThrow(/Watch state/);
  logs[2].watched = [1];
  later.quotedAt = c.at;
  expect(() => auditRequote(t)).toThrow(/order count/);
});

it('keeps a participating buy locked through the instant before its receipt and ignores an outsider', () => {
  const { t, check, buy } = sample();
  const c = check(2);
  const earlier = buy(0, c.at - 200, c.at);
  auditRequote(t);
  earlier.due++;
  expect(() => auditRequote(t)).toThrow(/occupied/);
  t.policy = 'outsider';
  auditRequote(t);
  c.wallet = 0;
  expect(() => auditRequote(t)).toThrow(/Ineligible/);
});

it('uses prior insertion order at a tie, including a zero-delay buy and repeated reservations', () => {
  const { t, logs, check, buy } = sample();
  t.replay.mode = 'spaced';
  logs[2].watched = [0];
  const c = check(1);
  c.at = 2 * hour + slots[2];
  // Wallet one queued its next slot before wallet two reserved that same time.
  buy(2, c.at);
  auditRequote(t);
  const occupied = sample();
  occupied.t.replay.mode = 'spaced';
  occupied.logs[2].watched = [0];
  const after = occupied.check(2);
  occupied.buy(1, after.at);
  expect(() => auditRequote(occupied.t)).toThrow(/already taken/);
  const reversed = sample();
  reversed.t.replay.mode = 'spaced';
  reversed.logs[2].watched = [0, 1];
  const first = reversed.check(0, 2);
  first.at = 3 * hour + slots[2];
  reversed.check(2, 2);
  auditRequote(reversed.t);
  reversed.t.checks.reverse();
  expect(() => auditRequote(reversed.t)).toThrow(/batch order/);
  reversed.t.checks.shift();
  reversed.buy(2, first.at);
  auditRequote(reversed.t);
});

it('distinguishes an older receipt before the preceding batch from a new zero-delay receipt after it', () => {
  const { t, logs, check, buy } = sample();
  t.replay.mode = 'spaced';
  // After a full rotation both wallets request slot one at hours five and six.
  logs[1].watched = [5];
  logs[0].watched = [1, 2, 3, 4];
  const c = check(1, 6);
  const prior = buy(0, c.at - hour);
  prior.status = 'failed';
  prior.output = null;
  buy(0, c.at);
  auditRequote(t);
  // The same prior receipt from an hour-four signature queues the peer first.
  prior.quotedAt -= hour;
  logs[0].watched.pop();
  logs[0].missing.unshift(5);
  expect(() => auditRequote(t)).toThrow(/already taken/);
});

it('rejects duplicate, denied, compared, missing, off-schedule, late and malformed checks', () => {
  const { t, logs, check } = sample();
  const c = check(1);
  auditRequote(t);
  t.checks.push(c);
  expect(() => auditRequote(t)).toThrow(/Repeated/);
  t.checks.pop();
  t.denials.push({ ...terms, startMs: hour, at: c.at, wallet: 1, holder: 2, since: c.at - 1, sold: '0', side: 'buy' });
  expect(() => auditRequote(t)).toThrow(/Denied/);
  t.denials = [];
  for (const fields of [
    { fee: '0' },
    { input: '010000' },
    { minimum: '19586' },
    { at: c.at + 1 },
    { startMs: 0 },
    { wallet: 6 },
    { quoteX: '1e3' },
    { quoteT: '-4' },
  ])
    expect(() => auditRequote({ ...t, checks: [{ ...c, ...fields }] })).toThrow();
  for (const key of ['missing', 'compared', 'confirmed', 'sales'] as const) {
    logs[1][key].push(1);
    expect(() => auditRequote(t)).toThrow();
    logs[1][key].pop();
  }
  logs[1].watched = [311];
  c.at = 312 * hour + slots[1];
  expect(() => auditRequote(t)).toThrow(/late/);
});
