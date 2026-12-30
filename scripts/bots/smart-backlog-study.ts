/** One prospective exit screen inside Smart Queue. Run with NEW_DIR [PART COUNT]
 * in a private calibration snapshot, or --manifest to seal the source first. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { type ExitLot, exitForecast } from './smart-backlog-model';
import { priceCohortOrder, type QueueEvent, type TimedBook } from './smart-cohort-book';
import { withCarryReplay } from './smart-cohort-carry';
import type { WalletLedger } from './smart-cohort-ledger';
import { cohortPanels } from './smart-cohort-panels';
import { phaseReplay } from './smart-cohort-phase';
import type { Draft } from './smart-queue-reservations';
import { queueCases, queueStudy, withQueueLedger, type QueueCase } from './smart-queue-study';
import { HOUR, HOURS, PRIOR, units } from './smart-validation-replay';

const folder = 'docs/reports/smart-backlog/';
type Mode = 'active' | 'shadow';
export type BacklogCase = QueueCase & { modeScreen: Mode };
type Order = Extract<QueueEvent, { kind: 'order' }>;
type Market = Parameters<WalletLedger>[0];
export type BacklogCheck = {
  startMs: number;
  wallet: number;
  at: number;
  input: string;
  minimum: string;
  fee: string;
  quoteX: string;
  quoteT: string;
  owners: number[];
  forecast: ReturnType<typeof exitForecast>;
};

/** Bind the experiment to its own code and the entire preceding queue study. */
export function backlogManifest() {
  return [
    folder + 'protocol.md',
    'docs/reports/smart-queue/evidence.sha256',
    'docs/reports/smart-queue/replay.ndjson.gz',
    ...['model', 'study'].map((n) => 'scripts/bots/smart-backlog-' + n + '.ts'),
  ]
    .map((f) => createHash('sha256').update(readFileSync(f)).digest('hex') + '  ' + f + '\n')
    .join('');
}

/** The draft exposes the exact net pool input. Recover the largest possible
 * gross debit compatible with integer rounding of the frozen 0.6% pool fee. */
function gross(net: bigint) {
  assert(net > 0n);
  return ((net + 1n) * 1000n - 1n) / 994n;
}

/** A grant-local inventory ledger. No outsider, later grant, scheduled
 * inclusion time, or pending sale proceeds can affect its predictions. */
export class Backlog {
  private readonly positions = new Map<number, ExitLot>();
  private readonly budget = new Map<number, bigint>();
  private readonly losses = new Map<number, bigint>();
  private pendingBuy: number | undefined;
  private next = 0;
  readonly checks: BacklogCheck[] = [];
  constructor(
    private readonly startMs: number,
    private readonly design: BacklogCase
  ) {
    assert(design.policy !== 'off' && !design.schedule.isolated);
    assert(design.modeScreen === 'shadow' || design.modeScreen === 'active');
  }

  /** Account only for receipts just delivered by the shared execution book. */
  private receive(wallet: number, order: Order, book: TimedBook) {
    const { depth, haircut } = this.design.schedule;
    const result = priceCohortOrder(book, order, { depth, haircut, sellRate: 600000000000000018n });
    const available = (this.budget.get(wallet) ?? units('2')) - order.fee;
    assert(available >= 0n);
    this.budget.set(wallet, available);
    if (order.side === 'buy') {
      assert.equal(this.pendingBuy, wallet);
      this.pendingBuy = undefined;
      const fees = (this.losses.get(wallet) ?? 0n) + order.fee;
      if (!result.filled) this.losses.set(wallet, fees);
      else {
        this.losses.delete(wallet);
        assert(!this.positions.has(wallet));
        this.positions.set(wallet, { held: result.output, cost: gross(order.input) + fees, available, sold: 0n });
      }
      return;
    }
    const p = this.positions.get(wallet);
    assert(p && p.held >= order.input && p.sold === order.sold);
    p.available = available;
    p.cost += order.fee;
    if (!result.filled) return;
    p.held -= order.input;
    p.sold += order.input;
    p.cost -= result.output;
    if (!p.held) this.positions.delete(wallet);
  }

  /** Evaluate only signable, uncontested buys. Leave all existing protections
   * and the pre-sign reservation check in force on every admitted order. */
  private screen(m: Market, from: number, wallet: number, d: Draft) {
    assert(!this.positions.has(wallet));
    const { at, input, minimum, fee, quoteX, quoteT } = d;
    const close = from + Math.floor((at - this.startMs) / HOUR);
    const hours = Math.floor((this.startMs + (HOURS - 1) * HOUR - at) / HOUR);
    assert(close >= PRIOR && m.timestamps[close] <= at && m.timestamps[close] + HOUR > at);
    const position = {
      held: minimum,
      cost: gross(input) + fee + (this.losses.get(wallet) ?? 0n),
      sold: 0n,
      available: (this.budget.get(wallet) ?? units('2')) - fee,
    };
    const forecast = exitForecast(
      m.xorReserves.slice(close - PRIOR, close),
      m.tokenReserves.slice(close - PRIOR, close),
      hours,
      fee,
      position,
      [...this.positions.values()]
    );
    this.checks.push({
      startMs: this.startMs,
      wallet,
      at,
      input: String(input),
      minimum: String(minimum),
      fee: String(fee),
      quoteX: String(quoteX),
      quoteT: String(quoteT),
      owners: [...this.positions.keys()],
      forecast,
    });
    return this.design.modeScreen === 'shadow' || forecast.decision === 'allow';
  }

  /** Wrap the private Smart Queue generator. Every quote returns before the
   * corresponding receipt can update a peer's observed inventory. */
  bind(run: WalletLedger): WalletLedger {
    const group = this;
    return function* (m, c, from, to, r, p, v, options) {
      const wallet = group.next++;
      assert(wallet < group.design.schedule.users && m.timestamps[from] === group.startMs && to - from === HOURS);
      if (group.design.policy === 'outsider' && !wallet) return yield* run(m, c, from, to, r, p, v, options);
      const reserve = (options as typeof options & { reserveOutput?: (d: Draft) => boolean }).reserveOutput;
      assert(reserve);
      const reserveOutput = (draft: Draft) => {
        if (draft.side === 'buy') {
          if (group.pendingBuy !== undefined) {
            assert(!reserve(draft), 'Buy lock missing');
            return false;
          }
          if (!group.screen(m, from, wallet, draft)) return false;
        }
        const admitted = reserve(draft);
        if (draft.side === 'buy') assert(admitted, 'Untracked buy lock');
        return admitted;
      };
      const opts = { ...options, reserveOutput };
      const actor = run(m, c, from, to, r, p, v, opts);
      let step = actor.next();
      while (!step.done) {
        const event = step.value;
        if (event.kind === 'order' && event.side === 'buy') {
          assert.equal(group.pendingBuy, undefined);
          group.pendingBuy = wallet;
        }
        const book = yield event;
        if (event.kind === 'order' && book) group.receive(wallet, event, book);
        step = actor.next(book);
      }
      return step.value;
    };
  }
}

/** Replay the 344 participating designs, plus the 96 primary controls in
 * shadow mode. Spread slow calendars across partitions before shorter ones. */
export function backlogCases(): BacklogCase[] {
  const designs = queueCases().map(({ policy, ...basis }): BacklogCase => ({
    ...basis,
    policy: policy === 'off' ? 'guard' : policy,
    modeScreen: policy === 'off' ? 'shadow' : 'active',
  }));
  const weight = ({ schedule: s }: BacklogCase) =>
    s.users * (s.calendar === 'daily' ? 117 : s.calendar === 'quarter' ? 1 : 10);
  return designs.sort((a, b) => weight(b) - weight(a));
}

/** Queue remains responsible for grant allocation, admissions, hourly
 * confirmations and signatures. Start each shared inventory ledger empty. */
export function backlogStudy(
  play: typeof phaseReplay,
  run: WalletLedger,
  data: ReturnType<typeof cohortPanels>,
  design: BacklogCase
) {
  const { modeScreen, ...base } = design;
  const grants = new Map<number, Backlog>();
  const monitor: WalletLedger = (m, c, from, to, r, p, v, opts) => {
    const start = m.timestamps[from];
    let group = grants.get(start);
    if (!group) {
      group = new Backlog(start, design);
      grants.set(start, group);
    }
    return group.bind(run)(m, c, from, to, r, p, v, opts);
  };
  const trial = queueStudy(play, monitor, data, base);
  const checks = Array.from(grants.values()).flatMap((g) => g.checks);
  return { ...trial, mode: modeScreen, checks };
}

/** Shard complete schedules. All files are create-only and carry the case
 * ordinal from the sealed design independently of partition count. */
export function runBacklog(dir: string, part = 0, count = 1) {
  const cases = backlogCases();
  assert(Number.isInteger(part) && Number.isInteger(count) && part >= 0 && part < count && count <= cases.length);
  const seal = readFileSync(folder + 'protocol.sha256', 'utf8');
  assert.equal(backlogManifest(), seal);
  const data = cohortPanels();
  mkdirSync(dir, { recursive: true });
  withQueueLedger((run) =>
    withCarryReplay((persist) => {
      for (const [i, design] of cases.entries()) {
        if (i % count !== part) continue;
        const trial = backlogStudy(design.carry ? persist : phaseReplay, run, data, design);
        writeFileSync(join(dir, i + '.json'), JSON.stringify(trial) + '\n', { flag: 'wx' });
      }
    })
  );
  assert.equal(backlogManifest(), seal);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === '--manifest') process.stdout.write(backlogManifest());
  else {
    assert(args.length === 1 || args.length === 3);
    runBacklog(args[0], ...args.slice(1).map(Number));
  }
}
