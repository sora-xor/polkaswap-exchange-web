// @vitest-environment node
/** Synthetic reserves and clocks only. Never open a saved market or replay. */
import { expect, it, vi } from 'vitest';
import type { WalletRow } from '../../../../scripts/bots/smart-cohort-metrics';
import { firstExit } from '../../../../scripts/bots/smart-first-group-exits';
import { HOUR, HOURS, units } from '../../../../scripts/bots/smart-validation-replay';

vi.mock('../../../../scripts/bots/super-smart-compare', () => ({}));
vi.mock('../../../../scripts/bots/super-smart-forward', () => ({}));
vi.mock('@/features/bot-trading/quant-loop', () => ({}));
vi.mock('@/features/bot-trading/quant-studio', () => ({}));
vi.mock('@/features/bot-trading/quote-target', () => ({}));

const startMs = HOUR;
const close = (h: number) => startMs + h * HOUR;
const at = (h: number) => close(h) + 90000 + (h % 5) * 180000;

/** Build a flat hourly pool and one quote for wallet zero in the first slot. */
function fixture(x = units('1000'), hour = 0) {
  const t = units('1000');
  const market = {
    timestamps: Array.from({ length: HOURS }, (_, i) => close(i)),
    xorReserves: Array<bigint>(HOURS).fill(x),
    tokenReserves: Array<bigint>(HOURS).fill(t),
  };
  const net = units('1.988');
  const probe = {
    startMs,
    wallet: 0,
    at: at(hour),
    input: String(units('2')),
    minimum: String((((net * t) / (x + net)) * 995n) / 1000n),
    fee: '100020612589707326',
    quoteX: String(x),
    quoteT: String(t),
  };
  const rows = Array.from({ length: 5 }, (_, wallet): WalletRow => ({
    wallet,
    scenario: 'five',
    arm: 'spaced',
    panel: 'synthetic',
    phase: 0,
    startMs,
    accepted: true,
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
  const control: Parameters<typeof firstExit>[2] = {
    policy: 'guard',
    denials: [],
    replay: {
      schedule: {
        name: 'five',
        calendar: 'primary',
        users: 5,
        profile: 'hour',
        seed: 17,
        depth: 100,
        haircut: 50,
        isolated: false,
        primary: true,
      },
      mode: 'spaced',
      carry: false,
      logs: rows.map(({ wallet }) => ({
        wallet,
        startMs,
        firstMs: 90000 + wallet * 180000,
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
    },
  };
  return { market, probe, replay: control.replay, run: () => firstExit(probe, market, control) };
}

it('uses signed minima, delayed cash receipts and the first versus best profitable whole sale', () => {
  const { market, probe, replay, run } = fixture();
  expect(probe.minimum).toBe('1974135418787450547');
  replay.logs[0].watched = [0, 1, 2, 3, 4];
  market.xorReserves[2] = units('1400');
  market.xorReserves[4] = units('1500');
  market.xorReserves[5] = units('1600');
  market.xorReserves[8] = units('1800');
  market.xorReserves[9] = units('1900');
  expect(run()).toMatchObject({
    status: 'profitable',
    buyDue: at(0) + HOUR,
    exitAt: at(4),
    exitDue: at(4) + HOUR,
    bestExitAt: at(8),
    bestExitDue: at(8) + HOUR,
    cashXor: '0.917770437577392083',
    bestCashXor: '1.502360124344293346',
    quoteSlots: 5,
    profitableSlots: 2,
  });
});

it('distinguishes a paid buy failure, an unsold lot and a pending buy with no network charge', () => {
  const { market, run } = fixture();
  expect(run()).toMatchObject({
    status: 'open',
    cashXor: '-2.100020612589707326',
    exitAt: null,
    bestExitDue: null,
    profitableSlots: 0,
  });
  market.xorReserves[1] = units('1100');
  expect(run()).toMatchObject({ status: 'failed', cashXor: '-0.100020612589707326', executableSlots: 0 });
  expect(fixture(undefined, 334).run()).toMatchObject({
    status: 'pending',
    cashXor: '0',
    bestCashXor: '0',
    exitDue: null,
  });
});

it('charges own impact on the receipt book until replenishment and checks whole-sale depth', () => {
  const { market, replay, run } = fixture(units('74'));
  const full = run().executableSlots;
  expect(full).toBe(333);
  replay.schedule.depth = 50;
  expect(run().executableSlots).toBe(full - 1);
  replay.carry = true;
  expect(run().executableSlots).toBe(0);
  market.xorReserves[3] += 1n;
  expect(run().executableSlots).toBe(full - 2);
});

it('keeps reserved entry offsets and ignores sale receipts after the last close', () => {
  const { market, probe, replay, run } = fixture(undefined, 2);
  replay.logs[0].watched = [0, 1];
  probe.at = close(2) + 90000;
  market.xorReserves[334] = units('1800');
  market.timestamps.push(close(336));
  market.xorReserves.push(units('1800'));
  market.tokenReserves.push(units('1000'));
  expect(run()).toMatchObject({ status: 'open', quoteSlots: 0, buyDue: close(3) + 90000 });
  replay.schedule.profile = 'prompt';
  expect(run()).toMatchObject({ status: 'profitable', exitDue: at(334), exitAt: at(334) });
});

it('refuses changed inputs, missing closes, busy or unapproved groups and quarter-hour clocks', () => {
  const { market, probe, replay, run } = fixture();
  probe.minimum = '1';
  expect(run).toThrow(/minimum/);
  probe.minimum = '1974135418787450547';
  market.timestamps[5]++;
  expect(run).toThrow(/hourly close/);
  market.timestamps[5]--;
  replay.schedule.calendar = 'quarter';
  expect(run).toThrow(/hourly schedule/);
  replay.schedule.calendar = 'daily';
  const grant = replay.outcomes[0];
  grant.rows[0].accepted = false;
  expect(run).toThrow(/idle group/);
  grant.rows[0].accepted = true;
  grant.traces.push({
    wallet: 1,
    status: 'pending',
    quotedAt: at(0),
    due: at(0) + HOUR,
    side: 'buy',
    input: '1',
    minimum: '1',
    fee: '1',
    sold: '0',
    quoteX: '2',
    quoteT: '2',
    inclusionX: '',
    inclusionT: '',
    output: null,
    collision: false,
    collisionMiss: false,
  });
  expect(run).toThrow(/idle group/);
  expect(fixture(units('20')).run).toThrow(/impact/);
});
