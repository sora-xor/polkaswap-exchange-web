// @vitest-environment node
/** Synthetic grants use the actual rotation and reservation logic. The filesystem,
 * market loaders and private ledger are replaced before any study runs. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { beforeEach, it, expect, vi } from 'vitest';
import { priceCohortOrder, shareBook } from '../../../../scripts/bots/smart-cohort-book';
import { cohortTime } from '../../../../scripts/bots/smart-cohort-clock';
import type { WalletLedger } from '../../../../scripts/bots/smart-cohort-ledger';
import type { Draft } from '../../../../scripts/bots/smart-queue-reservations';
import {
  queueCases,
  queueManifest,
  queueStudy,
  runQueue,
  withQueueLedger,
} from '../../../../scripts/bots/smart-queue-study';
import { rotationManifest } from '../../../../scripts/bots/smart-rotate-study';
import { spacingCases, spacingManifest } from '../../../../scripts/bots/smart-rotate-spacing';

type Play = Parameters<typeof queueStudy>[0];
type Data = Parameters<Play>[1];
type Market = Parameters<WalletLedger>[0];
type Options = Parameters<WalletLedger>[7];
const io = vi.hoisted(() => ({
  mkdir: vi.fn(),
  copy: vi.fn(),
  link: vi.fn(),
  remove: vi.fn(),
  create: vi.fn(),
  resolve: vi.fn(),
  read: vi.fn<(file: string) => string>(),
  write: vi.fn<(file: string, text: string, opts: { flag: string }) => void>(),
  sources: vi.fn(),
  patch: vi.fn(),
  load: vi.fn(),
  loader: vi.fn<(work: (run: WalletLedger) => unknown, pins: Record<string, string>) => unknown>(),
  panels: vi.fn<() => Data>(),
  ordinary: vi.fn<Play>(),
  persist: vi.fn<Play>(),
  carry: vi.fn<(work: (play: Play) => void) => void>(),
}));
vi.mock('node:fs', () => ({
  mkdirSync: io.mkdir,
  copyFileSync: io.copy,
  symlinkSync: io.link,
  rmSync: io.remove,
  mkdtempSync: io.create,
  realpathSync: io.resolve,
  readFileSync: io.read,
  writeFileSync: io.write,
}));
vi.mock('node:module', () => ({ createRequire: () => io.load }));
vi.mock('../../../../scripts/bots/smart-cohort-ledger', () => ({ cohortSources: io.sources }));
vi.mock('../../../../scripts/bots/smart-cohort-panels', () => ({ cohortPanels: io.panels }));
vi.mock('../../../../scripts/bots/smart-cohort-phase', () => ({ phaseReplay: io.ordinary }));
vi.mock('../../../../scripts/bots/smart-cohort-carry', () => ({ withCarryReplay: io.carry }));
vi.mock('../../../../scripts/bots/smart-sizing-validation', () => ({ applyStudyPatch: io.patch }));
vi.mock('../../../../scripts/bots/smart-execution', () => ({ executionResult: vi.fn() }));
vi.mock('../../../../scripts/bots/smart-latency-history', () => ({ GrantHistory: vi.fn() }));
vi.mock('../../../../scripts/bots/smart-validation-replay', () => ({}));

const data = {} as Data;
const hour = 3600000,
  start = 10 * hour;
const decisions = { offers: 0, watched: 0, compared: 0, confirmed: 0, admittedAfterConfirmation: 0 };
const empty = { outcomes: [], decisions };
const prior = 'docs/reports/smart-rotate/',
  folder = 'docs/reports/smart-queue/';
const files = [
  folder + 'protocol.md',
  prior + 'evidence.sha256',
  prior + 'spacing.ndjson.gz',
  ...['reservations.ts', 'study.ts', 'study.patch', 'ledger.patch'].map((name) => 'scripts/bots/smart-queue-' + name),
];
const pins = Object.fromEntries(files.map((f) => [f, createHash('sha256').update(f).digest('hex')]));
const protocol = Object.entries(pins)
  .map(([file, digest]) => digest + '  ' + file + '\n')
  .join('');
const seals = new Map<string, string>();
const rates = { depth: 100, haircut: 50, sellRate: 0n } as const;
const pool = { x: 20000n, t: 50000n };

/** Attempt one purchase. The shared book holds all submitted orders past the last close. */
const actor: WalletLedger = function* (m, _c, from, to, _r, _p, _v, opts): ReturnType<WalletLedger> {
  const { reserveOutput } = opts as Options & { reserveOutput: (draft: Draft) => boolean };
  const close = m.timestamps[from],
    at = close + opts.cohortOffset(close);
  const book = yield { kind: 'quote', at };
  assert(book?.at === at);
  const order = { kind: 'order', at, side: 'buy', fee: 1n, input: 100n, sold: 0n, minimum: 1n } as const;
  const minimum = priceCohortOrder(book, order, rates).output;
  if (reserveOutput({ ...order, minimum, quoteX: book.x, quoteT: book.t })) {
    const receipt = yield { ...order, minimum };
    assert.equal(receipt, undefined);
  }
  assert(opts.cohortOffset(m.timestamps[to - 1]) > 0);
  return { trades: 0, fills: [], equity: [], maxImpactPercent: '0', returnPercent: '0', drawdownPercent: '0' };
};

beforeEach(() => {
  vi.resetAllMocks();
  seals.clear();
  io.read.mockImplementation((f) => seals.get(f) ?? f);
  seals.set(prior + 'protocol.sha256', rotationManifest());
  seals.set(prior + 'spacing.sha256', spacingManifest());
  seals.set(folder + 'protocol.sha256', protocol);
  io.resolve.mockReturnValue('/synthetic');
  io.load.mockReturnValue({ withCohortLedger: io.loader });
  io.loader.mockImplementation((work) => work(actor));
  io.panels.mockReturnValue(data);
  io.ordinary.mockReturnValue(empty);
  io.persist.mockReturnValue(empty);
  io.carry.mockImplementation((work) => work(io.persist));
});

/** A refused session between two approvals must neither acquire nor inherit a hold. */
const play: Play = (run, d, s, arm) => {
  const outcomes = [start, start + 336 * hour, start + 672 * hour].map((startMs, index) => {
    const accepted = index !== 1;
    const m = { timestamps: [startMs - hour, startMs, startMs + hour] } as Market;
    const wallets = Array.from({ length: s.users }, (_, w) => w);
    const actors = accepted
      ? wallets.map((w) =>
          run(m, d.strategy, 1, 3, d.rates, undefined, undefined, {
            opportunity: true,
            patience: true,
            entryMode: 'recheck',
            unwindMode: 'screen',
            replacementMode: 'replacement',
            cohortOffset: (close: number) => cohortTime(s.profile, 'spread', s.seed, w, close).offsetMs,
          } as Options)
        )
      : [];
    const traces = accepted
      ? shareBook(actors, { ...rates, start: startMs, step: hour, books: [pool, pool] }, (w) => ({
          delayMs: hour,
          priority: w,
        })).receipts
      : [];
    const rows = wallets.map((wallet) => ({
      startMs,
      scenario: s.name,
      wallet,
      arm,
      panel: 'synthetic',
      phase: 0,
      accepted,
      cashXor: '0',
      markedXor: '0',
      feesXor: '0',
      drawdownBps: 0,
      fills: 0,
      failures: 0,
      cycles: 0,
      failedBuys: 0,
      failedSales: 0,
      collisions: 0,
      collisionMisses: 0,
      open: false,
      pending: traces.some((t) => t.wallet === wallet),
    }));
    return { startMs, rows, traces };
  });
  return { decisions, outcomes };
};
const cases = queueCases();

it('includes all spacing controls and repeats only the 96 primary comparisons for outsider and disabled policies', () => {
  const spacing = spacingCases();
  expect(cases).toHaveLength(440);
  expect(cases.filter((t) => t.policy === 'guard')).toEqual(spacing.map((s) => ({ ...s, policy: 'guard' })));
  for (const policy of ['outsider', 'off'] as const) {
    const stress = cases.filter((t) => t.policy === policy);
    expect(stress).toHaveLength(96);
    expect(stress).toEqual(spacing.filter((t) => t.schedule.primary).map((s) => ({ ...s, policy })));
  }
});

it.each([5, 10])('keeps identities and pending locks local to each complete %i-wallet calendar', (users) => {
  for (const policy of ['guard', 'outsider', 'off'] as const) {
    const design = cases.find((t) => t.schedule.primary && t.schedule.users === users && t.policy === policy)!;
    const { replay, denials } = queueStudy(play, actor, data, design);
    const granted = policy === 'guard' ? 1 : policy === 'outsider' ? 2 : users;
    expect(replay.logs).toHaveLength(users * 2);
    expect(denials).toHaveLength(2 * (users - granted));
    for (const [index, g] of replay.outcomes.entries()) {
      const denied = denials.filter((d) => d.startMs === g.startMs);
      expect(g.traces).toHaveLength(index === 1 ? 0 : granted);
      expect(denied).toHaveLength(index === 1 ? 0 : users - granted);
      if (index === 1) continue;
      const signed = g.traces.map((r) => r.wallet);
      if (policy === 'outsider') expect(signed).toContain(0);
      const holder = signed.find((w) => policy !== 'outsider' || w !== 0);
      for (const d of denied) expect(d.holder).toBe(holder);
      expect([...signed, ...denied.map((d) => d.wallet)].sort()).toEqual(Array.from({ length: users }, (_, i) => i));
    }
  }
});

it('rejects missing participants, an extra actor and unreported pending signatures', () => {
  const design = cases.find((d) => d.policy === 'guard')!;
  const refused: Play = (...args) => {
    const r = play(...args);
    r.outcomes[0].rows[0].accepted = false;
    return r;
  };
  expect(() => queueStudy(refused, actor, data, design)).toThrow();
  const extra: Play = (run, d, s, arm) => {
    const result = play(run, d, s, arm);
    const unexpected = run({ timestamps: [start] } as Market, d.strategy, 0, 1, d.rates, undefined, undefined, {
      opportunity: true,
      patience: true,
      entryMode: 'recheck',
      unwindMode: 'screen',
      replacementMode: 'replacement',
      cohortOffset: (close: number) => cohortTime(s.profile, 'spread', s.seed, 0, close).offsetMs,
    } as Options);
    unexpected.next();
    return result;
  };
  expect(() => queueStudy(extra, actor, data, design)).toThrow();
  const lost: Play = (...args) => {
    const r = play(...args);
    for (const row of r.outcomes[0].rows) row.pending = false;
    return r;
  };
  expect(() => queueStudy(lost, actor, data, design)).toThrow();
});

it('pins the exact inputs and sends their hashes to the private patch and loader', () => {
  expect(queueManifest()).toBe(protocol);
  expect(withQueueLedger((run) => run === actor)).toBe(true);
  expect(io.sources).toHaveBeenCalledOnce();
  expect(io.copy).toHaveBeenCalledWith('scripts/bots/smart-cohort-ledger.ts', '/synthetic/smart-cohort-ledger.ts');
  expect(io.link).toHaveBeenCalledTimes(2);
  expect(io.patch).toHaveBeenCalledWith('/synthetic', 'queue-study', pins);
  expect(io.load).toHaveBeenCalledWith('/synthetic/smart-cohort-ledger.ts');
  expect(io.loader.mock.calls[0][1]).toEqual(pins);
  expect(io.remove).toHaveBeenCalledWith('/synthetic', { recursive: true, force: true });
});

it('rejects altered protocol layers before staging and changed evidence after the callback', () => {
  for (const key of seals.keys()) {
    const original = seals.get(key)!;
    seals.set(key, 'changed');
    expect(() => withQueueLedger(() => 0)).toThrow();
    seals.set(key, original);
  }
  expect(io.create).not.toHaveBeenCalled();
  expect(() => withQueueLedger(() => seals.set(files[2], 'changed'))).toThrow();
  expect(io.remove).toHaveBeenCalledOnce();
});

it('cleans up staging even if the private patch fails', () => {
  io.patch.mockImplementationOnce(() => {
    throw new Error('synthetic patch failure');
  });
  expect(() => withQueueLedger(() => 0)).toThrow('synthetic patch failure');
  expect(io.loader).not.toHaveBeenCalled();
  expect(io.remove).toHaveBeenCalledOnce();
});

it('rejects invalid shard indices before loading panels or creating outputs', () => {
  for (const [index, count] of [
    [-1, 1],
    [0, 0],
    [1, 1],
    [0, 441],
    [1.1, 2],
    [0, 1.1],
  ])
    expect(() => runQueue('dir', index, count)).toThrow();
  expect(io.panels).not.toHaveBeenCalled();
  expect(io.mkdir).not.toHaveBeenCalled();
  expect(io.write).not.toHaveBeenCalled();
});

it('routes every complete schedule to one exclusive file in nine shards', () => {
  const paths = new Set<string>();
  for (let n = 0; n < 9; n++) {
    const first = io.write.mock.calls.length;
    runQueue('dir', n, 9);
    const expected = cases.filter((_, i) => i % 9 === n);
    const writes = io.write.mock.calls.slice(first);
    expect(writes).toHaveLength(expected.length);
    writes.forEach(([path, body, opts], i) => {
      const { policy, carry, mode, schedule } = expected[i];
      expect(path).toBe(['dir', policy, carry ? 'carry' : 'ordinary', mode, schedule.name + '.json'].join('/'));
      expect(opts).toEqual({ flag: 'wx' });
      expect(JSON.parse(body)).toEqual({ policy, denials: [], replay: { carry, mode, schedule, ...empty, logs: [] } });
      paths.add(path);
    });
  }
  expect(paths.size).toBe(440);
  expect(io.persist).toHaveBeenCalledTimes(cases.filter((c) => c.carry).length);
  expect(io.ordinary).toHaveBeenCalledTimes(cases.filter((c) => !c.carry).length);
});
