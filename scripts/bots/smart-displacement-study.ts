/** Development replays for the fee-only and displacement-aware decisions.
 * In the pinned calibration snapshot use OUTPUT [PART COUNT] or --manifest. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { withCarryReplay } from './smart-cohort-carry';
import { cohortPanels } from './smart-cohort-panels';
import { phaseReplay } from './smart-cohort-phase';
import { displacementForecast, displacementHistory, type Proposal } from './smart-displacement-model';
import { firstControls, withFirstLedger, type firstTrial } from './smart-first-group-study';
import { waitOneHour, withTiming } from './smart-idle-timing-study';
import { entryCases, entryParts, entryReferences } from './smart-second-entry-study';
import { HOUR, HOURS } from './smart-validation-replay';

const folder = 'docs/reports/smart-displacement/',
  previous = 'docs/reports/smart-idle-timing/';
type Simulate = Parameters<Parameters<typeof withTiming>[0]>[0];
type Case = ReturnType<typeof entryCases>[number];
type Ref = ReturnType<typeof firstTrial>['trial'];
type Choice = { startMs: number; at: number; forecast: ReturnType<typeof displacementForecast> };

/** Pin the preceding protocol and mechanical comparator in addition to
 * the experimental decisions and accounting. Preserve every old study. */
export function displacementManifest() {
  return [
    folder + 'protocol.md',
    previous + 'protocol.sha256',
    previous + 'evidence.sha256',
    previous + 'replay.ndjson.gz',
    ...[
      'displacement-study',
      'displacement-model',
      'displacement-attribution',
      'idle-timing-study',
      'first-group-study',
      'first-group-metrics',
      'first-group-scores',
      'cohort-metrics',
      'cohort-panels',
      'admission-economics',
      'second-entry-study',
      'validation-replay',
    ].map((f) => 'scripts/bots/smart-' + f + '.ts'),
  ]
    .map((f) => createHash('sha256').update(readFileSync(f)).digest('hex') + '  ' + f + '\n')
    .join('');
}

/** Qualify only the next signal hour of a previously unsigned group.
 * The only reference access is through expired observations. */
export function displacementTrial(
  simulate: Simulate,
  play: typeof phaseReplay,
  run: Parameters<typeof firstTrial>[1],
  data: ReturnType<typeof cohortPanels>,
  item: Case,
  labels: Parameters<typeof firstTrial>[4],
  control: Ref
) {
  const { kind, design } = item;
  const market = kind === 'rolling' ? { ...data, grants: data.grants.filter((g) => g.phase !== 0) } : data;
  assert.deepEqual(control.replay.schedule, design.schedule);
  assert.equal(control.replay.carry, design.carry);
  const replay = (rule: 'feeReason' | 'reason') => {
    const choices: Choice[] = [];
    const fresh = waitOneHour();
    const result = simulate(play, run, market, design, labels, 'observe', (quote, bid, _xs, _ts, terms) => {
      if (!fresh(quote)) return false;
      const { at, startMs } = quote;
      assert.equal(terms.remainingMs, HOURS * HOUR - (at - startMs));
      assert.equal(terms.costs.buyFee, terms.costs.sellFee);
      const q: Proposal = {
        input: bid.input,
        minimum: bid.minimum,
        estimateMs: bid.estimateMs,
        elapsedMs: at - startMs,
        x: terms.x,
        t: terms.t,
        fee: terms.costs.buyFee,
      };
      const forecast = displacementForecast(q, displacementHistory(control, quote));
      choices.push({ startMs, at, forecast });
      return forecast[rule] === 'enter';
    });
    if (!result.probes.some((p) => p.added))
      assert(JSON.stringify(result.trial) === JSON.stringify(control), 'Reference diverged');
    return { ...result, choices };
  };
  return { kind, fee: replay('feeReason'), model: replay('reason') };
}

/** Run complete independent calendars and refuse to overwrite a prior record. */
export function runDisplacement(out: string, part = 0, count = 1) {
  const indices = entryParts(count)[part];
  assert(indices && Number.isInteger(part));
  const seal = displacementManifest();
  assert.equal(seal, readFileSync(folder + 'protocol.sha256', 'utf8'));
  const cases = entryCases(),
    controls = firstControls(),
    refs = entryReferences(),
    data = cohortPanels();
  mkdirSync(out, { recursive: true });
  withTiming((simulate) =>
    withFirstLedger((run) =>
      withCarryReplay((carry) => {
        for (const i of indices) {
          const item = cases[i];
          const result = displacementTrial(
            simulate,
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
    )
  );
  assert.equal(displacementManifest(), seal);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === '--manifest') process.stdout.write(displacementManifest());
  else {
    assert(args.length === 1 || args.length === 3);
    runDisplacement(args[0], ...args.slice(1).map(Number));
  }
}
