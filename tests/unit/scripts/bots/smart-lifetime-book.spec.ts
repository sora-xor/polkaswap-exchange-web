// @vitest-environment node
/** The patched book and account checks on synthetic wallets. The two overlays
 * are applied to private copies exactly as the study applies them. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Participant, QueueEvent, TimedBook, shareBook } from '../../../../scripts/bots/smart-cohort-book';
import type { WalletLedger } from '../../../../scripts/bots/smart-cohort-ledger';
import { Reservations, reservedWallet, type Draft } from '../../../../scripts/bots/smart-queue-reservations';

type Order = Extract<QueueEvent, { kind: 'order' }>;
type View = (TimedBook & { lapsed?: true }) | undefined;
type Share = (...args: [...Parameters<typeof shareBook>, number?]) => {
  accounts: unknown[];
  receipts: (Record<string, unknown> & { wallet: number; status: string; due: number; quotedAt: number })[];
};
const scripts = resolve('scripts/bots');
const hour = 3_600_000,
  start = 12 * hour,
  LIFE = 414_000;
const pool = { x: 1_000_000n, t: 1_000_000n };
const tape = {
  start,
  step: hour,
  books: [pool, pool, pool],
  depth: 100,
  haircut: 50,
  sellRate: 6n * 10n ** 17n,
} as const;
let root: string;
const books = {} as Record<'hourly' | 'persistent', Share>;

beforeAll(async () => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'smart-lifetime-spec-')));
  for (const name of ['hourly', 'persistent'] as const) {
    const dir = join(root, name);
    mkdirSync(dir);
    for (const file of ['cohort-book', 'cohort-phase', 'cohort-study'])
      copyFileSync(join(scripts, `smart-${file}.ts`), join(dir, `smart-${file}.ts`));
    symlinkSync(join(scripts, 'smart-validation-replay.ts'), join(dir, 'smart-validation-replay.ts'));
    for (const patch of name === 'hourly' ? ['lifetime-family'] : ['cohort-carry', 'lifetime-family'])
      execFileSync('patch', ['-s', '-p1', '-f', '-F0'], {
        cwd: dir,
        input: readFileSync(join(scripts, `smart-${patch}.patch`)),
      });
    books[name] = (await import(/* @vite-ignore */ join(dir, 'smart-cohort-book.ts'))).shareBook;
  }
}, 60_000);
afterAll(() => rmSync(root, { recursive: true, force: true }));

type Step = { at: number; side?: 'buy' | 'sell'; observe?: boolean };
/** Quote, sign at the 50 bp minimum and record what comes back. */
function* wallet(steps: Step[], seen: View[] = [], quotes: View[] = []): Participant<View[]> {
  for (const { at, side = 'buy', observe } of steps) {
    const q = yield { kind: 'quote', at };
    assert(q);
    quotes.push(q);
    if (observe) continue;
    const input = 50_000n;
    const gross = side === 'buy' ? (input * q.t) / (q.x + input) : (input * q.x) / (q.t + input);
    const paid = side === 'buy' ? gross : (gross * 994n) / 1000n;
    const order: Order = { kind: 'order', at, side, input, fee: 17n, minimum: (paid * 995n) / 1000n, sold: 0n };
    seen.push(yield order);
  }
  return seen;
}
const delays =
  (...ms: number[]) =>
  (w: number) => ({ priority: w, delayMs: ms[w] });

describe.each(['hourly', 'persistent'] as const)('%s book', (name) => {
  const share: Share = (...args) => books[name](...args);

  it('settles a delay equal to the window and expires the next millisecond', () => {
    const run = (delayMs: number) => share([wallet([{ at: start }])], tape, delays(delayMs), LIFE);
    expect(run(LIFE).receipts[0]).toMatchObject({ status: 'filled', due: start + LIFE, output: '47380' });
    expect(run(LIFE).receipts[0]).not.toHaveProperty('delayMs');
    const { receipts, accounts } = run(LIFE + 1);
    expect(receipts).toEqual([
      expect.objectContaining({
        status: 'expired',
        quotedAt: start,
        due: start + LIFE,
        delayMs: LIFE + 1,
        output: null,
        inclusionX: '',
        inclusionT: '',
        collision: false,
        collisionMiss: false,
      }),
    ]);
    const seen = accounts[0] as View[];
    expect(seen).toEqual([{ at: start + LIFE, x: 0n, t: 0n, lapsed: true }]);
    expect(Object.isFrozen(seen[0])).toBe(true);
  });

  it('tells the wallet the same whatever the late delay was', () => {
    const views = [LIFE + 1, 600_000, hour].map((d) => {
      const { accounts, receipts } = share([wallet([{ at: start }])], tape, delays(d), LIFE);
      const { delayMs, ...row } = receipts[0];
      expect(delayMs).toBe(d);
      return JSON.stringify([accounts, row], (_, v) => (typeof v === 'bigint' ? String(v) : v));
    });
    expect(new Set(views).size).toBe(1);
  });

  it('leaves the pool and the collision counter untouched for the next wallet', () => {
    const at = start + LIFE;
    const quotes: View[] = [];
    const late = share([wallet([{ at: start }]), wallet([{ at }], [], quotes)], tape, delays(600_000, 0), LIFE);
    expect(quotes).toEqual([{ at, ...pool }]);
    // The expiry at this instant comes before the new quote and settlement.
    expect(late.receipts.map((r) => [r.wallet, r.status, r.collision])).toEqual([
      [0, 'expired', false],
      [1, 'filled', false],
    ]);
    // A reference order still in flight would fill later and shift the pool.
    const early = share([wallet([{ at: start }]), wallet([{ at }])], tape, delays(12_000, 0), LIFE);
    expect(early.receipts[1].quoteX).toBe('1050000');
  });

  it('refuses a new quote before the window closes and accepts one at any later instant', () => {
    const steps = (gap: number) => [{ at: start }, { at: start + gap, observe: true }];
    expect(() => share([wallet(steps(LIFE - 1))], tape, delays(hour), LIFE)).toThrow();
    const quotes: View[] = [];
    share([wallet(steps(LIFE + 1), [], quotes)], tape, delays(hour), LIFE);
    expect(quotes.map((q) => q!.at)).toEqual([start, start + LIFE + 1]);
  });

  it('expires in the last hour, at the last observation, and stays pending beyond it', () => {
    const last = start + 2 * hour;
    const run = (at: number) => share([wallet([{ at }])], tape, delays(hour), LIFE);
    expect(run(last - hour / 2).receipts[0]).toMatchObject({ status: 'expired', due: last - hour / 2 + LIFE });
    expect(run(last - LIFE).receipts[0]).toMatchObject({ status: 'expired', due: last });
    const { receipts, accounts } = run(last - LIFE + 1);
    expect(receipts[0]).toMatchObject({ status: 'pending', due: last + 1, output: null, inclusionX: '' });
    expect(receipts[0]).not.toHaveProperty('delayMs');
    expect(accounts[0]).toEqual([undefined]);
  });

  it('equals the unlimited book when no delay is too long, and rejects invalid windows', () => {
    const actors = () => [wallet([{ at: start }, { at: start + hour, side: 'sell' }]), wallet([{ at: start + 9_000 }])];
    const clock = delays(90_000, 300_000);
    expect(share(actors(), tape, clock, LIFE)).toEqual(share(actors(), tape, clock));
    for (const life of [0, -1, 1.5, NaN, hour + 1]) expect(() => share(actors(), tape, clock, life)).toThrow();
  });
});

it('keeps persistent impact and replaces hourly impact around an expired order', () => {
  const seen = (name: 'hourly' | 'persistent') => {
    const quotes: View[] = [];
    const wallets = [
      wallet([{ at: start }]),
      wallet([{ at: start + 100_000 }]),
      wallet([{ at: start + hour, observe: true }], [], quotes),
    ];
    const { receipts } = books[name](wallets, tape, delays(12_000, hour, 0), LIFE);
    expect(receipts.map((r) => r.status)).toEqual(['filled', 'expired']);
    return quotes[0];
  };
  expect(seen('hourly')).toEqual({ at: start + hour, ...pool });
  expect(seen('persistent')).toEqual({ at: start + hour, x: 1_050_000n, t: 952_381n });
});

/** One reserved attempt per listed time, bound to the group's reservations. */
function contender(locks: Reservations, id: number, times: number[], signed: number[]) {
  const run: WalletLedger = function* (_m, _c, _from, _to, _r, _p, _v, options) {
    const { reserveOutput } = options as unknown as { reserveOutput: (d: Draft) => boolean };
    for (const at of times) {
      const q = yield { kind: 'quote', at };
      assert(q);
      const minimum = (((50_000n * q.t) / (q.x + 50_000n)) * 995n) / 1000n;
      const order = { at, side: 'buy', input: 50_000n, fee: 17n, minimum, sold: 0n } as const;
      if (!reserveOutput({ ...order, quoteX: q.x, quoteT: q.t })) continue;
      signed.push(at);
      yield { kind: 'order', ...order };
    }
    return { trades: 0, fills: [], equity: [], maxImpactPercent: '0', returnPercent: '0', drawdownPercent: '0' };
  };
  const args = [{ timestamps: [start] }, {}, 0, 1, {}, undefined, undefined, {}] as unknown as Parameters<WalletLedger>;
  return reservedWallet(run, locks, id)(...args);
}

it.each(['hourly', 'persistent'] as const)('hands an expired reservation to one contender in the %s book', (name) => {
  const free = start + LIFE;
  const run = (delayMs: number) => {
    const locks = new Reservations(start, 5, 'guard'),
      signed: number[][] = [[], [], [], []];
    // The holder signs first. One peer asks a millisecond too early, two ask as the window closes.
    const times = [[start], [free - 1], [free], [free]];
    const { receipts } = books[name](
      times.map((t, w) => contender(locks, w, t, signed[w])),
      tape,
      delays(delayMs, 12_000, 12_000, 12_000),
      LIFE
    );
    locks.finish([]);
    return {
      signed,
      statuses: receipts.map((r) => [r.wallet, r.status]),
      denied: locks.denied.map((d) => [d.wallet, d.holder, d.since]),
    };
  };
  const expected = {
    signed: [[start], [], [free], []],
    statuses: [
      [0, 'expired'],
      [2, 'filled'],
    ],
    denied: [
      [1, 0, start],
      [3, 2, free],
    ],
  };
  expect(run(LIFE + 1)).toEqual(expected);
  expect(run(hour)).toEqual(expected);
  // The same contention when the order settles in time at that instant.
  expect(run(LIFE)).toEqual({ ...expected, statuses: [[0, 'filled'], expected.statuses[1]] });
});
