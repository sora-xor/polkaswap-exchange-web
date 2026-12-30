/** Development only. Reprice every bid on the archived reference and reuse
 * a deterministic trajectory only when all decisions agree. Replay every
 * divergence from the first grant of the schedule in a calibration snapshot. */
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
import { gunzipSync } from 'node:zlib';
import { affordableForecast } from './smart-affordable-model';
import { withCarryReplay } from './smart-cohort-carry';
import { cohortPanels } from './smart-cohort-panels';
import { phaseReplay } from './smart-cohort-phase';
import { cycleManifest, type CycleRecord } from './smart-cycle-study';
import { NETWORK, SELL_RATE } from './smart-dual-margin-model';
import type { Decision, dualTrial } from './smart-dual-margin-study';
import { firstControls, withFirstLedger } from './smart-first-group-study';
import { entryCases, entryParts, entryReferences } from './smart-second-entry-study';
import { applyStudyPatch } from './smart-sizing-validation';
import { HOUR, HOURS, PRIOR, units } from './smart-validation-replay';

const dir = 'docs/reports/smart-affordable/';
const prior = 'docs/reports/smart-cycle/';
const original = ['smart-dual-margin-study.ts', 'smart-dual-margin-audit.ts'];
type Grant = ReturnType<typeof cohortPanels>['grants'][number];
export type Offer = Omit<Decision, 'forecast'> & { forecast: ReturnType<typeof affordableForecast> };
export type Arm = { trial: CycleRecord['trial']; decisions: Offer[] };
export type FeeRun = Arm & { kind: CycleRecord['kind']; shadow: Offer[] };
type Driver = {
  trial: (...args: Parameters<typeof dualTrial>) => Arm;
  audit: (grants: Grant[]) => (arm: 'expand', run: Arm) => void;
};

/** Bind the reference and the earlier, less restrictive expansion separately. */
export function feeManifest() {
  assert.equal(cycleManifest(), readFileSync(prior + 'protocol.sha256', 'utf8'));
  const files = [
    dir + 'protocol.md',
    prior + 'protocol.sha256',
    prior + 'replay.ndjson.gz',
    ...[
      'affordable-model.ts',
      'affordable-study.ts',
      'affordable-study.patch',
      'cycle-reconstruct.ts',
      'cycle-metrics.ts',
      'execution-research.ts',
      'first-group-scores.ts',
    ].map((name) => 'scripts/bots/smart-' + name),
  ];
  return files
    .map((file) => createHash('sha256').update(readFileSync(file)).digest('hex') + '  ' + file + '\n')
    .join('');
}

/** Substitute the forecast only in temporary copies of the sealed strategy
 * and receipt audit. Existing expansion and queue safeguards stay intact. */
export function withFeeRule<T>(work: (engine: Driver) => T) {
  const seal = feeManifest();
  assert.equal(seal, readFileSync(dir + 'protocol.sha256', 'utf8'));
  const pins = Object.fromEntries(
    seal
      .trimEnd()
      .split('\n')
      .map((line) => [line.slice(66), line.slice(0, 64)])
  );
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'smart-affordable-')));
  try {
    for (const file of original) copyFileSync(join('scripts/bots', file), join(root, file));
    for (const key of [
      'affordable-model',
      'cohort-book',
      'cohort-carry',
      'cohort-panels',
      'cohort-phase',
      'dual-margin-model',
      'first-group-study',
      'queue-audit',
      'queue-study',
      'regime-odds-model',
      'requote-audit',
      'resilience-rule',
      'second-entry-study',
      'validation-replay',
    ]) {
      const file = 'smart-' + key + '.ts';
      symlinkSync(resolve('scripts/bots', file), join(root, file));
    }
    applyStudyPatch(root, 'affordable-study', pins);
    const load = createRequire(import.meta.url);
    const result = work({
      trial: load(join(root, original[0])).dualTrial,
      audit: load(join(root, original[1])).marginAudit,
    });
    assert.equal(feeManifest(), seal);
    return result;
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

/** Compute a new forecast from pre-quote history, launch and settled cash.
 * Ignore the archived forecast, action, realized delay and all later data. */
export function reprice(grants: Grant[]) {
  const markets = new Map(grants.map((g) => [g.startMs, g.market]));
  const cache = new Map<string, Offer['forecast']>();
  return (d: Omit<Decision, 'forecast'>): Offer => {
    const { at, startMs, gross, held, cash, available } = d;
    const m = markets.get(startMs)!;
    const hour = Math.floor((at - startMs) / HOUR);
    assert(hour >= 0 && hour < HOURS && m.timestamps[PRIOR + hour] === startMs + hour * HOUR);
    const timeLeftMs = startMs + (HOURS - 1) * HOUR - at;
    const key = [startMs, hour, Math.floor(timeLeftMs / HOUR), gross, held, cash, available].join('/');
    let forecast = cache.get(key);
    if (!forecast) {
      forecast = affordableForecast(
        {
          cash: BigInt(cash),
          available: BigInt(available),
          gross: BigInt(gross),
          held: BigInt(held),
          timeLeftMs,
          capitalX: m.xorReserves[PRIOR],
          capitalT: m.tokenReserves[PRIOR],
        },
        m.xorReserves.slice(hour, hour + PRIOR + 1),
        m.tokenReserves.slice(hour, hour + PRIOR + 1)
      );
      cache.set(key, forecast);
    }
    return { ...d, forecast };
  };
}

/** Certify the price-based rule without consulting future receipts. On the
 * first different action, reject the remainder of that archived trajectory. */
export function compatible(decisions: readonly Offer[]) {
  return decisions.every((d) => d.signed === (d.source !== 'extra' || d.forecast.enter));
}

/** The first pass can reuse exact historical paths. The repeat always runs
 * changed calendars. No schedule can mix fragments of different histories. */
export function feeStudy(out: string, part: number, count: number, repeat: boolean) {
  const indices = entryParts(count)[part];
  assert(indices && Number.isInteger(part));
  mkdirSync(out, { recursive: true });
  withFeeRule(({ trial }) => {
    const data = cohortPanels(),
      cases = entryCases(),
      controls = firstControls(),
      refs = entryReferences();
    assert.equal(units(data.rates.networkFeeXor), NETWORK);
    assert.equal(units(data.rates.sellSwapFeePercent), SELL_RATE);
    const archive = (file: string) => {
      const lines = gunzipSync(readFileSync(file), { maxOutputLength: 384 * 1024 * 1024 })
        .toString()
        .trimEnd()
        .split('\n');
      assert.equal(lines.length, cases.length);
      return lines;
    };
    const shadows = archive(prior + 'replay.ndjson.gz');
    const expansions = repeat ? [] : archive('docs/reports/smart-dual-margin/replay.ndjson.gz');
    const price = reprice(data.grants);
    withFirstLedger((run) =>
      withCarryReplay((carry) => {
        for (const i of indices) {
          const { base, kind, design } = cases[i];
          const raw: CycleRecord = JSON.parse(shadows[i]);
          assert.equal(raw.kind, kind);
          const shadow = raw.shadow.map(price);
          let arm: Arm | undefined;
          if (compatible(shadow)) arm = { trial: controls[i], decisions: shadow };
          else if (!repeat) {
            const { expand }: { expand: ReturnType<typeof dualTrial> } = JSON.parse(expansions[i]);
            const decisions = expand.decisions.map(price);
            if (compatible(decisions)) arm = { trial: expand.trial, decisions };
          }
          if (!arm) {
            const market = kind === 'rolling' ? { ...data, grants: data.grants.filter((g) => g.phase !== 0) } : data;
            arm = trial(design.carry ? carry : phaseReplay, run, market, design, refs[base].labels, 'expand');
          }
          assert(compatible(arm.decisions));
          const record: FeeRun = { kind, trial: arm.trial, decisions: arm.decisions, shadow };
          writeFileSync(join(out, i + '.json'), JSON.stringify(record) + '\n', { flag: 'wx' });
        }
      })
    );
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === '--manifest') process.stdout.write(feeManifest());
  else {
    assert(args.length === 4 && ['first', 'repeat'].includes(args[3]));
    feeStudy(args[0], Number(args[1]), Number(args[2]), args[3] === 'repeat');
  }
}
