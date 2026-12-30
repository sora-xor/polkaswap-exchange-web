/**
 * Chain test e: does the app's own order code prove an expiry on a real chain, and carry on?
 *
 * Usage: `node --import <guard> --import tsx scripts/chain-tests/app/runs.ts <run> <instance> <pass> <bundle folder>`
 *
 * Each call starts one chain instance, opens the bundled app against it, performs one run and stops everything
 * it started. The checks come from `checks.ts`. As in the other tests, a check that does not hold is a finding:
 * the exit code is 0 when the run was completed and 1 when it was aborted. Evidence is never overwritten.
 */
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

import { DAI } from '../lib/amounts';
import { finalized, multiplierAt, poolReserves } from '../lib/blocks';
import { Evidence } from '../lib/evidence';
import { rpcOf } from '../lib/rpc';
import { runFacts } from '../lib/script';
import { holds, type Check } from '../lib/verdict';
import type { BundleManifest } from './build';
import {
  botVersions,
  checkContinued,
  checkExpiry,
  checkKeptRunning,
  checkLateFill,
  checkSecondBot,
  checkUnreadable,
  checkWaited,
  CONTINUE_MS,
  eraFrom,
  latestEvent,
  orderVersions,
  parseJournal,
  payloadEra,
  reserved,
  scanTiming,
  type LedgerCommit,
  type OrderEra,
  type StoredOrder,
} from './checks';
import { AppClient, servePage } from './client';
import { startProxy, type BlockFault } from './proxy';
import { errorText, type SessionSnapshot, type TestBot } from './protocol';
import { ChainTrace } from './trace';

import type { ApiPromise } from '@polkadot/api';
import type { KeyringPair } from '@polkadot/keyring/types';

export const RUNS = [
  'never-included',
  'never-included-built-in',
  'reload',
  'unreadable',
  'late',
  'second-bot',
] as const;
export type RunName = (typeof RUNS)[number];

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const SCRATCH = process.env.CHAIN_TESTS_APP_HOME ?? '/private/tmp/claude-501/s/938188815404/scratchpad/app';
/** How long the app watches a sent order (`BOT_FINALITY_WAIT_MS`). */
const WATCH_MS = 90_000;
/** Derivation path of the trading account in `lib/setup.ts`, for the app's own wallet. */
const TRADER_URI = '//ChainTests//Trader';
/** Seconds after sending at which the state is written down: around the app's own limits of 60 s and 90 s. */
const SAMPLES = [1, 30, 58, 63, 88, 93];
/** Later samples, in step with the 30 s checks of the app. */
const SAMPLE_MS = 30_000;
/** Longest silence of a private chain before a run gives up. */
const STALL_MS = 120_000;

/** One purchase per hour, so a filled bot does not trade again during the run. */
const BOT: Omit<TestBot, 'name'> = {
  allocation: '2',
  feeBudget: '1',
  amount: '0.5',
  intervalMs: 3_600_000,
  sessionDurationMs: 4 * 3_600_000,
};

/**
 * HEAD's quote check is one base unit off unless 0.5 % of the output is a whole number, and refuses the order
 * (`bots.errors.policy`). The quote for this amount from the prepared pool passes: 2229532857059836600.
 */
const HEAD_AMOUNT = '0.500029';

/** What a run needs from the chain and harness scripts. The rehearsal without a node replaces it. */
export interface Environment {
  /** Run one `chain.sh` command and return its output. */
  chain(command: 'start' | 'stop' | 'cutoff' | 'reconnect', instance: number): Promise<string>;
  connect(endpoint: string): Promise<ApiPromise>;
  prepare(api: ApiPromise): Promise<{ trader: KeyringPair }>;
  blockMs: number;
  /** Folder for the ledger, its journal and the app's log. */
  scratch: string;
  evidence: string;
}

const PASSED = Symbol('deadline passed');
const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/** Parse the `key=value` lines of `chain.sh endpoints`. */
export function parseEndpoints(text: string): Record<string, string> {
  return Object.fromEntries(
    text
      .split('\n')
      .map((line) => /^([a-z_]+)=(.*)$/.exec(line))
      .filter((match): match is RegExpExecArray => match !== null)
      .map((match) => [match[1], match[2]])
  );
}

/** The private chain of `chain.sh`, prepared by the shared library. */
async function localEnvironment(): Promise<Environment> {
  const [{ connectLocalChain }, { prepareChain }] = await Promise.all([
    import('../lib/connect'),
    import('../lib/setup'),
  ]);
  return {
    async chain(command, instance) {
      const script = join(ROOT, 'scripts/chain-tests/chain.sh');
      return (await promisify(execFile)(script, [command, String(instance)])).stdout;
    },
    connect: connectLocalChain,
    prepare: (api) => prepareChain(api),
    blockMs: 6_000,
    scratch: join(SCRATCH, 'runs'),
    evidence: process.env.CHAIN_TESTS_APP_EVIDENCE ?? join(ROOT, 'docs/reports/smart-chain-tests/evidence'),
  };
}

/** The sent order, as the proxy and the wallet saw it. */
interface SentOrder {
  id: string;
  botId: string;
  hash: string;
  hex: string;
  nonce: number;
  sentAt: number;
  era: OrderEra;
}

/** One run in progress. */
class Run {
  readonly started = Date.now();
  readonly checks: Check[] = [];
  readonly steps: Record<string, unknown>[] = [];
  /** State of the ledger and of the page at fixed times after the first order was sent. */
  readonly samples: Record<string, unknown>[] = [];
  /** Password of the app's own wallet. New for every run and never written down. */
  readonly password: string | undefined;
  private sampling = false;
  private journal: { size: number; commits: LedgerCommit[] } = { size: -1, commits: [] };
  readonly folder: string;
  app!: AppClient;

  constructor(
    readonly name: RunName,
    readonly environment: Environment,
    readonly api: ApiPromise,
    /** The node that is cut off from the validator. */
    readonly observer: ApiPromise,
    readonly trader: KeyringPair,
    readonly trace: ChainTrace,
    readonly proxy: Awaited<ReturnType<typeof startProxy>>,
    readonly page: Awaited<ReturnType<typeof servePage>>,
    readonly instance: number,
    readonly pass: number,
    readonly bundle: string,
    /** XOR per order. */
    readonly amount: string
  ) {
    this.password = name === 'never-included-built-in' ? randomUUID() : undefined;
    this.folder = join(environment.scratch, `${name}-${pass}-${this.started}`);
    mkdirSync(this.folder, { recursive: true });
  }

  get commits(): LedgerCommit[] {
    const file = join(this.folder, 'journal.jsonl');
    const size = statSync(file, { throwIfNoEntry: false })?.size ?? 0;
    if (size !== this.journal.size)
      this.journal = { size, commits: size ? parseJournal(readFileSync(file, 'utf8')) : [] };
    return this.journal.commits;
  }

  order(id: string): StoredOrder | undefined {
    return this.commits.at(-1)?.orders.find((order) => order.id === id);
  }

  /** Record the state of the account and of the ledger at this moment. */
  step(name: string, details: Record<string, unknown> = {}): void {
    const block = this.trace.blocks.at(-1);
    const last = this.commits.at(-1);
    const row = {
      step: name,
      at: new Date().toISOString(),
      block: block && { height: block.height, hash: block.hash, ...block.account },
      orders: last?.orders.map(({ id, status, txHash, expired }) => ({ id, status, txHash, expired })),
      bots: last?.bots.map((bot) => ({ name: bot.name, status: bot.status, holdings: bot.portfolio.holdings })),
      ...details,
    };
    this.steps.push(row);
    console.log(`${row.at} #${block?.height ?? 0} ${name} ${JSON.stringify(details)}`);
  }

  /** Write down statuses, sessions and the order from now on, until the run ends. */
  sample(order: SentOrder): void {
    this.sampling = true;
    const take = async () => {
      const page = await this.app.call('snapshot').catch((error: unknown) => errorText(error));
      const last = this.commits.at(-1);
      this.samples.push({
        afterMs: Date.now() - order.sentAt,
        block: this.trace.height,
        order: this.order(order.id)?.status,
        bots: last?.bots.map((bot) => ({ name: bot.name, status: bot.status, lastEvent: latestEvent(bot)?.message })),
        page:
          typeof page === 'string'
            ? page
            : { active: page.activeIds.length, error: page.error, runs: page.runs.map(({ id: _id, ...run }) => run) },
      });
    };
    void (async () => {
      for (let index = 0; this.sampling; index++) {
        const next = SAMPLES[index] ?? 120 + (index - SAMPLES.length) * (SAMPLE_MS / 1000);
        while (this.sampling && Date.now() < order.sentAt + next * 1000) await sleep(200);
        if (this.sampling) await take();
      }
    })();
  }

  stopSampling(): void {
    this.sampling = false;
  }

  /** Like {@link until}, but a passed deadline is an observation and not a failure of the run. */
  async within<T>(label: string, probe: () => T | undefined | false, deadline: number): Promise<T | undefined> {
    const found = await this.until(label, () => probe() || (this.trace.height > deadline && PASSED), Infinity);
    if (found !== PASSED) return found as T;
    this.step(`not reached by block ${deadline}: ${label}`);
    return undefined;
  }

  /** Poll until `probe` returns something. Fails when the chain stalls or `deadline` blocks have passed. */
  async until<T>(label: string, probe: () => T | undefined | false, deadline: number): Promise<T> {
    let height = this.trace.height;
    let movedAt = Date.now();
    for (;;) {
      const found = probe();
      if (found) return found;
      if (this.trace.failure) throw new Error(`Chain read failed: ${errorText(this.trace.failure)}`);
      if (this.trace.height !== height) {
        height = this.trace.height;
        movedAt = Date.now();
      }
      if (Date.now() - movedAt > STALL_MS) throw new Error(`No finalized block for ${STALL_MS / 1000} s: ${label}`);
      if (height > deadline) throw new Error(`Not reached by block ${deadline}: ${label}`);
      await sleep(250);
    }
  }

  /** Disconnect or reconnect the second node. */
  chain(command: 'cutoff' | 'reconnect'): Promise<string> {
    return this.environment.chain(command, this.instance);
  }

  /** Wait for finalized blocks. */
  blocks(through: number): Promise<true> {
    return this.until(`block ${through}`, () => this.trace.height >= through, through + 1);
  }

  /** Open the app with whatever the ledger file holds. */
  async open(): Promise<SessionSnapshot> {
    this.app = new AppClient({
      bundle: join(this.bundle, 'session.mjs'),
      endpoint: this.proxy.url,
      page: this.page.url,
      ledger: join(this.folder, 'ledger.json'),
      journal: join(this.folder, 'journal.jsonl'),
      log: join(this.folder, 'app.log'),
      pair: this.trader,
      genesis: this.api.genesisHash.toHex(),
      builtIn: this.password ? { uri: TRADER_URI, password: this.password } : undefined,
    });
    const snapshot = await this.app.call('open');
    this.step('app open', { pid: this.app.pid, snapshot });
    return snapshot;
  }

  /** Create the bots, start them in this order and return the first order that the app sends. */
  async trade(names: string[]): Promise<{ bots: string[]; order: SentOrder }> {
    const bots: string[] = [];
    for (const name of names) bots.push(await this.app.call('createBot', { name, ...BOT, amount: this.amount }));
    // Start right after a block: an open order of the first bot would refuse the second start.
    await this.blocks(this.trace.height + 1);
    for (const bot of bots) await this.app.call('startBot', bot, this.password);
    this.step('bots started', { bots });
    const { submissions } = this.proxy.rules;
    const sent = await this.until('first order', () => submissions[0], this.trace.height + 30);
    // Only the first order is held back. Every later one goes to the validator.
    this.proxy.rules.submitTo = 'node';
    const tx = this.api.registry.createType('Extrinsic', sent.hex);
    const hash = tx.hash.toHex();
    const stored = await this.until(
      'stored order',
      () => this.commits.at(-1)?.orders.find((order) => order.txHash === hash),
      this.trace.height + 5
    );
    // Only an extension shows what it signed. For the app's own wallet the era comes from the order itself.
    const signed = this.app.signed.at(0)?.payload;
    const mortal = tx.era.asMortalEra;
    const order: SentOrder = {
      id: stored.id,
      botId: stored.botId,
      hash,
      hex: sent.hex,
      nonce: tx.nonce.toNumber(),
      sentAt: sent.at,
      era: signed
        ? payloadEra(signed)
        : eraFrom(mortal.period.toNumber(), mortal.birth(stored.signedAtBlock ?? this.trace.height)),
    };
    // Without this an order that no node ever held would look like one that was never included.
    let waiting = false;
    for (let attempt = 0; attempt < 20 && !waiting; attempt++) {
      if (attempt) await sleep(250);
      const held = await this.observer.rpc.author.pendingExtrinsics();
      waiting = held.some((item) => item.hash.toHex() === hash);
    }
    this.checks.push(holds('cut-off node holds the order', 'yes', waiting ? 'yes' : 'no', waiting));
    this.step('order sent', {
      hash,
      to: sent.to,
      bytes: tx.encodedLength,
      nonce: order.nonce,
      era: order.era,
      signedAtBlock: stored.signedAtBlock,
      expiresAtBlock: stored.expiresAtBlock,
      call: tx.method.toHuman(),
    });
    this.sample(order);
    this.checks.push(
      holds(
        'stored end of the era',
        `block ${order.era.last + 1}, or later`,
        stored.expiresAtBlock,
        (stored.expiresAtBlock ?? 0) > order.era.last
      )
    );
    return { bots, order };
  }

  /** Wait until the app settles or releases the order. */
  async resolved(order: SentOrder, deadline: number): Promise<StoredOrder | undefined> {
    const found = await this.within(
      'order resolved',
      () => {
        const stored = this.order(order.id);
        return stored && !reserved(stored) ? stored : undefined;
      },
      deadline
    );
    if (!found) return undefined;
    const at = orderVersions(this.commits, order.id).find((version) => !reserved(version.order))!.at;
    const { expired } = found;
    this.step('order resolved', {
      order: found,
      afterMs: at - order.sentAt,
      scan: expired && { ...scanTiming(this.proxy.rules.calls, at), latencyMs: this.proxy.rules.latencyMs },
    });
    return found;
  }

  /** Whether every bot gets its session back without a user, and after how long. */
  async continued(bots: string[], order: SentOrder): Promise<boolean> {
    const at = releaseTime(this.commits, order.id);
    let activeAfterMs: number | null = null;
    let state = 'order still open';
    while (Number.isFinite(at)) {
      const { activeIds, runs } = await this.app.call('snapshot');
      if (bots.every((id) => activeIds.includes(id))) activeAfterMs = Date.now() - at;
      state = runs
        .map(({ name, state, needsPassword }) => `${name}: ${state}${needsPassword ? ', needs password' : ''}`)
        .join('; ');
      if (activeAfterMs !== null || Date.now() > at + CONTINUE_MS) break;
      await sleep(500);
    }
    this.checks.push(checkContinued(activeAfterMs, state));
    this.step('continues by itself', { activeAfterMs, state });
    return activeAfterMs !== null;
  }

  /**
   * The hardest case for the scan: a node with 200 ms per answer, and a signature late enough for the full length,
   * which starts 72 blocks before it.
   */
  async farAway(): Promise<void> {
    this.proxy.rules.latencyMs = 200;
    // A node that was cut off long ago does not know the signed block and refuses the order.
    await this.chain('reconnect');
    await this.blocks(76);
    await this.chain('cutoff');
    this.step('second node followed the chain until now and is cut off again');
  }

  /** What a user does with the app's own wallet: press Resume and enter the password. */
  async resume(botId: string): Promise<void> {
    const failure = await this.app.call('resumeBot', botId, this.password);
    const { activeIds, runs } = await this.app.call('snapshot');
    this.step('user presses Resume and enters the password', { failure, active: activeIds.includes(botId), runs });
  }

  /** Wait until an order of this bot is filled or has failed. */
  async settled(botId: string): Promise<void> {
    await this.within(
      'order of the second bot',
      () => this.commits.at(-1)?.orders.some((order) => order.botId === botId && !reserved(order)),
      this.trace.height + 40
    );
  }

  /** The checks of an expiry, with every record as it is now. */
  expiry(order: SentOrder): void {
    const { commits } = this;
    this.checks.push(
      ...checkExpiry({ order, commits, trace: this.trace.blocks, reads: this.proxy.rules.reads }),
      checkWaited(this.proxy.rules.submissions, commits, order.id)
    );
  }

  /** Offer the released order to the validator again. A dead order must be refused. */
  async resubmit(order: SentOrder): Promise<void> {
    const nextNonce = (await this.api.rpc.system.accountNextIndex(this.trader.address)).toNumber();
    const answer = await this.api.rpc.author.submitExtrinsic(order.hex).then(
      (hash) => `accepted as ${hash.toHex()}`,
      (error: unknown) => errorText(error)
    );
    this.checks.push(holds('validator refuses the expired order', 'refused', answer, !answer.startsWith('accepted')));
    this.step('expired order offered again', { answer, nextNonce, nonceOfOrder: order.nonce });
  }
}

/** Highest block at which the app may still be proving an expiry: era end, margin, and two checks of 30 s. */
const proofDeadline = (era: OrderEra): number => era.last + 40;

const scenarios: Record<RunName, (run: Run) => Promise<void>> = {
  async 'never-included'(run) {
    if (run.pass >= 3 && !run.password) await run.farAway();
    const { bots, order } = await run.trade(['A']);
    if (run.password && run.pass === 2) {
      // A user who comes back early, while the order can still enter a block.
      await sleep(Math.max(0, order.sentAt + 150_000 - Date.now()));
      await run.resume(order.botId);
    }
    // Pass 3 of the app's own wallet waits longer than the 30 minutes after which the app calls for attention.
    const patience = run.password && run.pass === 3 ? Math.ceil((32 * 60_000) / run.environment.blockMs) : 0;
    await run.resolved(order, Math.max(proofDeadline(order.era), run.trace.height + patience));
    const goesOn = await run.continued(bots, order);
    if (!goesOn && run.password) await run.resume(order.botId);
    await run.resubmit(order);
    // The node that still holds the order comes back and may pass it on.
    await run.chain('reconnect');
    run.step('cut-off node connected again');
    await run.blocks(run.trace.height + 10);
    run.expiry(order);
    run.checks.push(checkKeptRunning(bots, order.sentAt, run.commits, order.id));
  },

  'never-included-built-in': (run) => scenarios['never-included'](run),

  async reload(run) {
    if (run.pass >= 3) await run.farAway();
    const { order } = await run.trade(['A']);
    await run.app.kill();
    run.step('app process killed', { afterMs: Date.now() - order.sentAt });
    // From pass 3 on it comes back after the era, so one scan has to read every block of it.
    await run.blocks(run.pass >= 3 ? order.era.last + 5 : run.trace.height + 10);
    await run.open();
    await run.resolved(order, proofDeadline(order.era));
    await run.resubmit(order);
    // The interrupted bot continues by itself and trades again.
    await run.within('next order', () => run.proxy.rules.submissions[1], run.trace.height + 30);
    await run.blocks(run.trace.height + 10);
    run.expiry(order);
    const snapshot = await run.app.call('snapshot');
    const active = snapshot.activeIds.includes(order.botId);
    run.checks.push(holds('bot runs again after the reload', 'active', active ? 'active' : snapshot.runs, active));
  },

  async unreadable(run) {
    const { bots, order } = await run.trade(['A', 'B']);
    const height = order.era.birth + 30;
    // Pass 2 answers `null` instead of an error: the provider patches treat the two differently.
    const fault: BlockFault = run.pass === 2 ? 'null' : 'error';
    run.proxy.rules.unreadable = { height, fault };
    run.step('block withheld', { height, fault });
    // Three minutes past the first possible proof are at least five checks of the app.
    await run.blocks(order.era.last + 3 + Math.ceil(180_000 / run.environment.blockMs));
    run.step('still withheld', { status: run.order(order.id)?.status });
    run.proxy.rules.unreadable = null;
    const liftedAt = Date.now();
    run.step('block readable again');
    await run.resolved(order, run.trace.height + 40);
    await run.continued(bots, order);
    await run.resubmit(order);
    await run.blocks(run.trace.height + 10);
    run.expiry(order);
    run.checks.push(
      checkKeptRunning(bots, order.sentAt, run.commits, order.id),
      ...checkUnreadable(height, liftedAt, run.proxy.rules.reads, run.commits, order, run.trace.blocks)
    );
  },

  async late(run) {
    const { bots, order } = await run.trade(['A', 'B']);
    await run.blocks(order.era.last - 14);
    run.step('before the late inclusion', { status: run.order(order.id)?.status });
    const connected = await run.chain('reconnect');
    run.step('cut-off node connected again', { connected: connected.trim() });
    // The node normally passes the order on by itself. If it does not, hand over the same bytes in time.
    await sleep(3 * run.environment.blockMs);
    const waiting = await run.api.rpc.author.pendingExtrinsics();
    const seen =
      waiting.some((item) => item.hash.toHex() === order.hash) ||
      run.trace.blocks.some((block) => block.orders.some((item) => item.hash === order.hash)) ||
      (await run.api.rpc.system.accountNextIndex(run.trader.address)).toNumber() > order.nonce;
    if (!seen) await run.api.rpc.author.submitExtrinsic(order.hex);
    run.step('order reaches the validator', {
      by: seen ? 'gossip of the reconnected node' : 'resubmission of the same bytes',
    });
    await run.resolved(order, order.era.last + 40);
    await run.continued(bots, order);
    await run.settled(bots[1]);
    await run.blocks(run.trace.height + 10);
    const { activeIds } = await run.app.call('snapshot');
    run.checks.push(
      ...checkLateFill({ ...order, submittedAt: order.sentAt }, run.commits, run.trace.blocks, activeIds, WATCH_MS),
      checkWaited(run.proxy.rules.submissions, run.commits, order.id),
      checkKeptRunning(bots, order.sentAt, run.commits, order.id),
      ...checkSecondBot(bots[1], order.nonce + 1, releaseTime(run.commits, order.id), run.commits, run.trace.blocks)
    );
  },

  async 'second-bot'(run) {
    const { bots, order } = await run.trade(['A', 'B']);
    await run.resolved(order, proofDeadline(order.era));
    await run.continued(bots, order);
    await run.settled(bots[1]);
    await run.resubmit(order);
    await run.blocks(run.trace.height + 10);
    run.expiry(order);
    run.checks.push(
      checkKeptRunning(bots, order.sentAt, run.commits, order.id),
      ...checkSecondBot(bots[1], order.nonce, releaseTime(run.commits, order.id), run.commits, run.trace.blocks)
    );
  },
};

const releaseTime = (commits: LedgerCommit[], id: string): number =>
  orderVersions(commits, id).find((version) => !reserved(version.order))?.at ?? Infinity;

/** What each run shows when the plan holds. */
const EXPECTED: Record<RunName, string> = {
  'never-included': 'Released as expired once every possible block is final and read. No charge.',
  'never-included-built-in': "The same with the app's own wallet, which asks for a password to resume.",
  reload: 'The same after a reload that keeps only the stored ledger.',
  unreadable: 'No release while one block of the era cannot be read. Released after it was read.',
  late: 'Settled as filled from its block. The session goes on.',
  'second-bot': 'After the release the second bot signs with the correct nonce and is included.',
};

/** Records behind the checks: compact, and complete enough to repeat every one of them. */
function records(run: Run): Record<string, unknown> {
  const { commits, trace, proxy } = run;
  const last = commits.at(-1);
  const asked = new Map<number, { served: number; refused: number }>();
  for (const { height, served } of proxy.rules.reads) {
    const row = asked.get(height) ?? { served: 0, refused: 0 };
    row[served ? 'served' : 'refused']++;
    asked.set(height, row);
  }
  return {
    wallet: run.password ? 'built-in' : 'extension',
    timeline: run.steps,
    samples: run.samples,
    orders: last?.orders.map(({ id }) => orderVersions(commits, id).map(({ at, order }) => ({ at, ...order }))),
    bots: last?.bots.map(({ id, name }) => ({ id, name, history: botVersions(commits, id) })),
    submissions: proxy.rules.submissions,
    // Only blocks with a change; a run has more than a hundred.
    accountChanges: trace.blocks.filter(
      (block, index, all) =>
        index === 0 || block.orders.length || JSON.stringify(block.account) !== JSON.stringify(all[index - 1].account)
    ),
    finalizedBlocks: { first: trace.blocks[0]?.height, last: trace.height, count: trace.blocks.length },
    bodiesAskedByApp: [...asked].map(([height, counts]) => ({ height, ...counts })),
  };
}

/** The three "falsified if" conditions of the plan, by the checks that decide them. */
const FALSIFIERS = [
  'order is in no block up to the end of the run',
  'every possible block read by the app before the release',
  'account unchanged from signing to the proof',
];

/** Perform one run on its own instance. Returns whether it was completed, not whether every check held. */
export async function perform(
  environment: Environment,
  name: RunName,
  instance: number,
  pass: number,
  bundle: string
): Promise<boolean> {
  const cleanup: (() => Promise<unknown>)[] = [];
  try {
    // Also stops a chain that failed while starting.
    cleanup.push(() => environment.chain('stop', instance));
    const endpoints = parseEndpoints(await environment.chain('start', instance));
    const api = await environment.connect(endpoints.validator_ws);
    cleanup.push(() => api.disconnect());
    const observer = await environment.connect(endpoints.observer_ws);
    cleanup.push(() => observer.disconnect());
    const manifest = JSON.parse(readFileSync(join(bundle, 'manifest.json'), 'utf8')) as BundleManifest;
    const amount = manifest.source === 'head' ? HEAD_AMOUNT : BOT.amount;
    const file = join(environment.evidence, `e-${name}-${pass}${manifest.source === 'head' ? '-head' : ''}.json`);
    const options = {
      endpoint: endpoints.validator_ws,
      observer: endpoints.observer_ws,
      run: pass,
      instance,
      out: file,
    };
    const facts = await runFacts(api, `e-${name}`, options);
    const evidence = new Evidence(file, { ...facts, app: manifest });
    const { trader } = await environment.prepare(api);
    const trace = await ChainTrace.follow(api, trader.address);
    cleanup.push(() => trace.close());
    const page = await servePage();
    cleanup.push(() => page.close());
    const proxy = await startProxy({ node: endpoints.validator_ws, cutoff: endpoints.observer_ws });
    cleanup.push(() => proxy.close());
    const run = new Run(name, environment, api, observer, trader, trace, proxy, page, instance, pass, bundle, amount);
    cleanup.push(() => run.app?.kill() ?? Promise.resolve());
    let failure: unknown;
    try {
      const { hash } = await finalized(rpcOf(api));
      const [pool, multiplier] = await Promise.all([poolReserves(api, DAI, hash), multiplierAt(api, hash)]);
      run.step('chain ready', { pool: pool.map(String), multiplier: String(multiplier) });
      await run.open();
      await run.chain('cutoff');
      proxy.rules.submitTo = 'cutoff';
      run.step('second node cut off');
      await scenarios[name](run);
    } catch (error) {
      failure = error;
      run.step('run failed', { error: errorText(error) });
    }
    run.stopSampling();
    const broken = run.checks.filter((check) => !check.ok);
    evidence.step(name, {
      title: `App order: ${name}`,
      expected: EXPECTED[name],
      observed: broken.length ? broken.map(({ what, observed }) => `${what}: ${observed}`).join('. ') : 'as expected',
      checks: run.checks,
      ...records(run),
    });
    run.checks.filter(({ what }) => FALSIFIERS.includes(what)).forEach((check) => evidence.falsification(check));
    evidence.finish(failure);
    for (const { ok, what, expected, observed } of run.checks)
      console.log(`${ok ? 'ok  ' : 'DEVIATES'} ${what}: expected ${expected}; observed ${observed}`);
    console.log(`${name} ${pass}: ${failure ? 'aborted' : 'completed'}, ${broken.length} deviations, ${file}`);
    return failure === undefined;
  } finally {
    for (const close of cleanup.reverse())
      await close().catch((error: unknown) => console.error('cleanup:', errorText(error)));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [name, instance, pass, bundle] = process.argv.slice(2);
  if (!RUNS.includes(name as RunName) || !/^\d+$/.test(instance ?? '') || !/^[1-9]\d*$/.test(pass ?? '') || !bundle) {
    console.error(`Usage: runs.ts <${RUNS.join('|')}> <instance> <pass> <bundle folder>`);
    process.exit(2);
  }
  localEnvironment()
    .then((environment) => perform(environment, name as RunName, Number(instance), Number(pass), resolve(bundle)))
    .then(
      (passed) => process.exit(passed ? 0 : 1),
      (error: unknown) => {
        console.error(error);
        process.exit(1);
      }
    );
}
