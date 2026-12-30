/** Test advancing the first eligible watch using the cost of a later order.
 * Run in a private calibration snapshot with OUTPUT [PART COUNT] or --manifest. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { withCarryReplay } from './smart-cohort-carry';
import { cohortSources, type WalletLedger } from './smart-cohort-ledger';
import { cohortPanels } from './smart-cohort-panels';
import { phaseReplay } from './smart-cohort-phase';
import { queueManifest, queueStudy, type QueueCase } from './smart-queue-study';
import { backlogCases } from './smart-backlog-study';
import { requoteForecast } from './smart-requote-model';
import type { screenOpening } from './smart-unwind-rule';
import { HOUR } from './smart-validation-replay';
import { spacingManifest } from './smart-rotate-spacing';
import { rotationManifest } from './smart-rotate-study';
import { applyStudyPatch } from './smart-sizing-validation';

const folder = 'docs/reports/smart-requote/';
type Design = QueueCase & { modeScreen: 'active' | 'shadow' };
export type RequoteCheck = {
  startMs: number;
  wallet: number;
  at: number;
  input: string;
  minimum: string;
  fee: string;
  quoteX: string;
  quoteT: string;
  forecast: ReturnType<typeof requoteForecast>;
  advanced: boolean;
};

/** Include the exact prior reference, frozen design order and overlay. */
export function requoteManifest() {
  return [
    folder + 'protocol.md',
    'docs/reports/smart-queue/evidence.sha256',
    'docs/reports/smart-queue/replay.ndjson.gz',
    'docs/reports/smart-backlog/evidence.sha256',
    'scripts/bots/smart-backlog-study.ts',
    ...['study.ts', 'model.ts', 'study.patch', 'ledger.patch'].map((n) => 'scripts/bots/smart-requote-' + n),
  ]
    .map((f) => createHash('sha256').update(readFileSync(f)).digest('hex') + '  ' + f + '\n')
    .join('');
}

/** Use a private copy of the verified queue loader. No existing patches or
 * archived sources are modified by this experiment. */
export function withRequoteLedger<T>(work: (run: WalletLedger) => T) {
  const prior = 'docs/reports/smart-rotate/';
  const verified = () => {
    const seal = requoteManifest();
    assert.equal(seal, readFileSync(folder + 'protocol.sha256', 'utf8'));
    const queue = queueManifest();
    assert.equal(queue, readFileSync('docs/reports/smart-queue/protocol.sha256', 'utf8'));
    assert.equal(rotationManifest(), readFileSync(prior + 'protocol.sha256', 'utf8'));
    assert.equal(spacingManifest(), readFileSync(prior + 'spacing.sha256', 'utf8'));
    return Object.fromEntries(
      (seal + queue)
        .trimEnd()
        .split('\n')
        .map((line) => [line.slice(66), line.slice(0, 64)])
    );
  };
  const pins = verified();
  cohortSources();
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'smart-requote-')));
  try {
    const loader = 'smart-cohort-ledger.ts';
    copyFileSync(join('scripts/bots', loader), join(dir, loader));
    for (const name of ['smart-feecover-ledger.ts', 'smart-sizing-validation.ts'])
      symlinkSync(resolve('scripts/bots', name), join(dir, name));
    applyStudyPatch(dir, 'queue-study', pins);
    applyStudyPatch(dir, 'requote-study', pins);
    const patched: (fn: typeof work, hashes: Record<string, string>) => T = createRequire(import.meta.url)(
      join(dir, loader)
    ).withCohortLedger;
    const result = patched(work, pins);
    assert.deepEqual(verified(), pins);
    return result;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Track participating pending buys by receipt only. The outside wallet
 * neither sees the lock nor influences forecasts except via the actual pool. */
export function requoteStudy(
  play: typeof phaseReplay,
  run: WalletLedger,
  data: ReturnType<typeof cohortPanels>,
  design: Design
) {
  const { modeScreen, ...basis } = design;
  assert(
    (modeScreen === 'active' || modeScreen === 'shadow') && (basis.policy === 'guard' || basis.policy === 'outsider')
  );
  const grants = new Map<number, { next: number; owner?: number }>();
  const checks: RequoteCheck[] = [];
  const monitor: WalletLedger = function* (m, c, from, to, r, p, v, opts) {
    const startMs = m.timestamps[from];
    const group = grants.get(startMs) ?? { next: 0 };
    grants.set(startMs, group);
    const wallet = group.next++;
    assert(wallet < basis.schedule.users);
    if (basis.policy === 'outsider' && wallet === 0) return yield* run(m, c, from, to, r, p, v, opts);
    let evaluated = false;
    const advanceWatch = (...args: Parameters<typeof screenOpening>) => {
      if (evaluated || group.owner !== undefined) return false;
      const [candidate, xs, ts, terms] = args;
      const { at, input, minimum, fee, elapsedMs, estimateMs, floor } = candidate;
      assert(!candidate.admitted && candidate.timing.action === 'watch' && candidate.timing.from === undefined);
      assert(terms.opening && terms.remainingMs - HOUR === m.timestamps[to - 1] - at);
      assert(BigInt(fee) === terms.costs.buyFee && BigInt(input) <= BigInt(candidate.limit!));
      const forecast = requoteForecast(
        { input: BigInt(input), minimum: BigInt(minimum), floor: BigInt(floor), elapsedMs, estimateMs },
        xs,
        ts,
        { ...terms, remainingMs: terms.remainingMs - HOUR }
      );
      const advanced = modeScreen === 'active' && forecast.advance;
      checks.push({
        startMs,
        wallet,
        at,
        input,
        minimum,
        fee,
        quoteX: String(terms.x),
        quoteT: String(terms.t),
        forecast,
        advanced,
      });
      evaluated = true;
      return advanced;
    };
    const options = { ...opts, advanceWatch };
    const actor = run(m, c, from, to, r, p, v, options);
    let step = actor.next();
    while (!step.done) {
      const event = step.value;
      const buy = event.kind === 'order' && event.side === 'buy';
      if (buy) {
        assert.equal(group.owner, undefined);
        group.owner = wallet;
      }
      const receipt = yield event;
      if (buy && receipt) {
        assert.equal(group.owner, wallet);
        delete group.owner;
      }
      step = actor.next(receipt);
    }
    return step.value;
  };
  const trial = queueStudy(play, monitor, data, basis);
  return { ...trial, mode: modeScreen, checks };
}

/** Shard complete schedules. All files are create-only and carry the case
 * ordinal from the sealed design independently of partition count. */
export function runRequote(dir: string, part = 0, count = 1) {
  const cases = backlogCases();
  assert(Number.isInteger(part) && Number.isInteger(count) && part >= 0 && part < count && count <= cases.length);
  const seal = readFileSync(folder + 'protocol.sha256', 'utf8');
  assert.equal(requoteManifest(), seal);
  const data = cohortPanels();
  mkdirSync(dir, { recursive: true });
  withRequoteLedger((run) =>
    withCarryReplay((persist) => {
      for (const [i, design] of cases.entries()) {
        if (i % count !== part) continue;
        const trial = requoteStudy(design.carry ? persist : phaseReplay, run, data, design);
        writeFileSync(join(dir, i + '.json'), JSON.stringify(trial) + '\n', { flag: 'wx' });
      }
    })
  );
  assert.equal(requoteManifest(), seal);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === '--manifest') process.stdout.write(requoteManifest());
  else {
    assert(args.length === 1 || args.length === 3);
    runRequote(args[0], ...args.slice(1).map(Number));
  }
}
