/** Development-only expiry experiment. Run in a calibration snapshot with
 * OUTPUT [PART COUNT]. Print the pre-scoring seal with --manifest. */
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
import { firstControls, firstManifest, firstTrial } from './smart-first-group-study';
import { queueManifest } from './smart-queue-study';
import { requoteManifest } from './smart-requote-study';
import { spacingManifest } from './smart-rotate-spacing';
import { rotationManifest } from './smart-rotate-study';
import { entryCases, entryParts, entryReferences } from './smart-second-entry-study';
import { applyStudyPatch } from './smart-sizing-validation';
import { CAPITAL, HOUR, HOURS, PRIOR } from './smart-validation-replay';

const dir = 'docs/reports/smart-wallet-earnings/';
const patch = 'scripts/bots/smart-walletclose-';
type Quote = { at: number; cash: bigint; lot: bigint; fee: bigint; out: bigint; hurdle: bigint };
type Case = ReturnType<typeof entryCases>[number];
type Inputs = Parameters<typeof firstTrial>;
type Close = {
  startMs: number;
  wallet: number;
  at: number;
  cash: string;
  lot: string;
  fee: string;
  out: string;
  hurdle: string;
  accepted: boolean;
  signed: boolean;
};

/** Freeze the single rule, both prior development ledgers and the private patches. */
export function earningsManifest() {
  return [
    dir + 'protocol.md',
    'scripts/bots/smart-wallet-earnings-study.ts',
    patch + 'study.patch',
    patch + 'ledger.patch',
    'docs/reports/smart-slot-value/evidence.sha256',
    'docs/reports/smart-slot-value/replay.ndjson.gz',
    'docs/reports/smart-second-entry/replay.ndjson.gz',
    ...[
      'first-group-study',
      'queue-study',
      'requote-study',
      'cohort-ledger',
      'cohort-panels',
      'second-entry-study',
      'validation-replay',
      'cohort-metrics',
      'admission-economics',
    ].map((f) => 'scripts/bots/smart-' + f + '.ts'),
  ]
    .map((f) => createHash('sha256').update(readFileSync(f)).digest('hex') + '  ' + f + '\n')
    .join('');
}

/** Try the ordinary full-lot minimum only inside the existing six-hour
 * protected window. Allow a whole hour of delay before the last observation. */
export function profitableClose(startMs: number, q: Quote, used: boolean) {
  const remaining = startMs + HOURS * HOUR - q.at;
  assert(Number.isSafeInteger(startMs) && startMs > 0 && Number.isSafeInteger(q.at));
  assert(q.fee > 0n && q.lot > 0n && q.cash >= 0n && q.out > 0n && q.hurdle > q.out);
  return !used && remaining <= 6 * HOUR && remaining >= 2 * HOUR && q.cash + q.out - q.fee > CAPITAL;
}

/** Build the original shared-pool ledger in a disposable directory. The
 * checkout, app and previous protocol hashes are never edited. */
function withEarningsLedger<T>(work: (run: WalletLedger) => T) {
  const pins: Record<string, string> = {};
  for (const [name, manifest] of [
    ['first-group', firstManifest()],
    ['queue', queueManifest()],
    ['requote', requoteManifest()],
    ['rotate', rotationManifest()],
    ['wallet-earnings', earningsManifest()],
  ] as const) {
    assert.equal(manifest, readFileSync('docs/reports/smart-' + name + '/protocol.sha256', 'utf8'));
    for (const line of manifest.trimEnd().split('\n')) pins[line.slice(66)] = line.slice(0, 64);
  }
  assert.equal(spacingManifest(), readFileSync('docs/reports/smart-rotate/spacing.sha256', 'utf8'));
  cohortSources();
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'smart-wallet-earnings-')));
  try {
    const loader = 'smart-cohort-ledger.ts';
    copyFileSync(join('scripts/bots', loader), join(root, loader));
    for (const f of ['smart-feecover-ledger.ts', 'smart-sizing-validation.ts'])
      symlinkSync(resolve('scripts/bots', f), join(root, f));
    for (const layer of ['queue-study', 'requote-study', 'firstgroup-study', 'walletclose-study'])
      applyStudyPatch(root, layer, pins);
    const run: (work: (run: WalletLedger) => T, hashes: Record<string, string>) => T = createRequire(import.meta.url)(
      join(root, loader)
    ).withCohortLedger;
    return run(work, pins);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

/** Keep the complete one-entry strategy, including ordinary retries.
 * Consume the extra attempt only on a real signature after queue admission. */
export function earningsTrial(
  play: Inputs[0],
  run: WalletLedger,
  data: Inputs[2],
  item: Case,
  labels: Inputs[4],
  control: ReturnType<typeof firstTrial>['trial']
) {
  const { kind, design } = item;
  const market = kind === 'rolling' ? { ...data, grants: data.grants.filter((g) => g.phase !== 0) } : data;
  const quotes: Close[] = [];
  const next = new Map<number, number>();
  const observe: WalletLedger = function* (m, c, from, to, r, p, v, opts) {
    const startMs = m.timestamps[from];
    const wallet = next.get(startMs) ?? 0;
    assert(wallet < design.schedule.users);
    next.set(startMs, wallet + 1);
    let used = false,
      last: Close | undefined;
    const walletExit = (q: Quote) => {
      const accepted = profitableClose(startMs, q, used);
      last = {
        startMs,
        wallet,
        at: q.at,
        cash: String(q.cash),
        lot: String(q.lot),
        fee: String(q.fee),
        out: String(q.out),
        hurdle: String(q.hurdle),
        accepted,
        signed: false,
      };
      quotes.push(last);
      return accepted;
    };
    const options = { ...opts, walletExit };
    const actor = run(m, c, from, to, r, p, v, options);
    let step = actor.next();
    while (!step.done) {
      const e = step.value;
      if (e.kind === 'order' && last?.at === e.at) {
        assert(
          last.accepted && !used && e.side === 'sell' && String(e.input) === last.lot && String(e.minimum) === last.out
        );
        last.signed = used = true;
      }
      step = actor.next(yield e);
    }
    return step.value;
  };
  const { trial } = firstTrial(play, observe, market, design, labels, 'observe');
  assert.deepEqual(trial.replay.schedule, control.replay.schedule);
  assert.equal(trial.replay.carry, control.replay.carry);
  if (!quotes.some((q) => q.signed)) assert(JSON.stringify(trial) === JSON.stringify(control), 'Unexpected divergence');
  // Endpoints are for post-replay numeraire comparisons only.
  const spots = trial.replay.outcomes.map(({ startMs }) => {
    const g = market.grants.find((g) => g.startMs === startMs)!;
    assert.equal(g.market.timestamps[PRIOR], startMs);
    assert.equal(g.market.timestamps.at(-1), startMs + (HOURS - 1) * HOUR);
    const price = (i: number) => ({ x: String(g.market.xorReserves[i]), t: String(g.market.tokenReserves[i]) });
    return { startMs, initial: price(PRIOR), end: price(PRIOR + HOURS - 1) };
  });
  return { kind, quotes, trial, spots };
}

/** Partition whole histories and reject attempts to overwrite a calendar. */
export function runEarnings(out: string, part = 0, count = 1) {
  const indices = entryParts(count)[part];
  assert(indices && Number.isInteger(part));
  const seal = earningsManifest();
  assert.equal(seal, readFileSync(dir + 'protocol.sha256', 'utf8'));
  const cases = entryCases(),
    controls = firstControls(),
    refs = entryReferences(),
    data = cohortPanels();
  mkdirSync(out, { recursive: true });
  withEarningsLedger((run) =>
    withCarryReplay((carry) => {
      for (const i of indices) {
        const item = cases[i];
        const result = earningsTrial(
          item.design.carry ? carry : phaseReplay,
          run,
          data,
          item,
          refs[item.base].labels,
          controls[i]
        );
        writeFileSync(join(out, i + '.json'), JSON.stringify(result) + '\n', { flag: 'wx' });
      }
    })
  );
  assert.equal(seal, earningsManifest());
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === '--manifest') process.stdout.write(earningsManifest());
  else {
    assert(args.length === 1 || args.length === 3);
    runEarnings(args[0], ...args.slice(1).map(Number));
  }
}
