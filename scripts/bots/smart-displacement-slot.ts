/** Exploratory safeguard after detecting a displaced group-wide early
 * slot. Keep the frozen primary study unmodified. Run in a new calibration
 * snapshot with OUTPUT [PART COUNT] or --manifest. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { withCarryReplay } from './smart-cohort-carry';
import { cohortPanels } from './smart-cohort-panels';
import { phaseReplay } from './smart-cohort-phase';
import { displacementForecast, displacementHistory } from './smart-displacement-model';
import { displacementManifest, type displacementTrial } from './smart-displacement-study';
import { firstControls, withFirstLedger } from './smart-first-group-study';
import { waitOneHour, withTiming } from './smart-idle-timing-study';
import { advanceRegime, regimeOdds, type Label } from './smart-regime-odds-model';
import { entryCases, entryParts, entryReferences } from './smart-second-entry-study';
import { HOUR, HOURS } from './smart-validation-replay';

const folder = 'docs/reports/smart-displacement/';

/** Freeze the secondary hypothesis separately from the primary screens. */
export function slotManifest() {
  return [
    folder + 'protocol.sha256',
    folder + 'slot.md',
    'scripts/bots/smart-displacement-slot.ts',
    'scripts/bots/smart-regime-odds-model.ts',
  ]
    .map((f) => createHash('sha256').update(readFileSync(f)).digest('hex') + '  ' + f + '\n')
    .join('');
}

/** At grant start the reference odds are fixed. Give every possible market
 * direction the benefit of a supported watch with an unused slot. This
 * upper bound needs no knowledge of future quotes, wallets or fills. */
export function reservedRegimes(labels: readonly Label[], panel: string, startMs: number) {
  const past = labels.filter((r) => r.panel === panel && r.startMs + HOURS * HOUR <= startMs);
  return (['rising', 'falling', 'range'] as const).filter((regime) =>
    advanceRegime(regimeOdds(past, panel, startMs, regime), true, false, 'regime')
  );
}

/** Replay all orders independently. Reserve the grant's only early signature
 * for the existing rule wherever it could ever admit an early order. */
export function slotTrial(...args: Parameters<typeof displacementTrial>) {
  const [simulate, play, run, data, item, labels, control] = args;
  const { design, kind } = item;
  const market = kind === 'rolling' ? { ...data, grants: data.grants.filter((g) => g.phase !== 0) } : data;
  const choices: ReturnType<typeof displacementTrial>['model']['choices'] = [];
  const reservations: { startMs: number; regimes: ReturnType<typeof reservedRegimes> }[] = [];
  const fresh = waitOneHour();
  const result = simulate(play, run, market, design, labels, 'observe', (quote, bid, _xs, _ts, terms) => {
    if (!fresh(quote)) return false;
    const { at, startMs, panel } = quote;
    const forecast = displacementForecast(
      {
        input: bid.input,
        minimum: bid.minimum,
        estimateMs: bid.estimateMs,
        elapsedMs: at - startMs,
        x: terms.x,
        t: terms.t,
        fee: terms.costs.buyFee,
      },
      displacementHistory(control, quote)
    );
    const regimes = reservedRegimes(labels, panel, startMs);
    choices.push({ startMs, at, forecast });
    reservations.push({ startMs, regimes });
    return forecast.reason === 'enter' && !regimes.length;
  });
  if (!result.probes.some((p) => p.added)) assert(JSON.stringify(result.trial) === JSON.stringify(control));
  return { kind, slot: { ...result, choices, reservations } };
}

/** Use the same partitions, controls and reference labels as the main study. */
export function runSlot(out: string, part = 0, count = 1) {
  const indices = entryParts(count)[part];
  assert(indices && Number.isInteger(part));
  const seal = slotManifest();
  assert.equal(displacementManifest(), readFileSync(folder + 'protocol.sha256', 'utf8'));
  assert.equal(seal, readFileSync(folder + 'slot.sha256', 'utf8'));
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
          const record = slotTrial(
            simulate,
            item.design.carry ? carry : phaseReplay,
            run,
            data,
            item,
            refs[item.base].labels,
            controls[i]
          );
          writeFileSync(join(out, i + '.json'), JSON.stringify(record) + '\n', { flag: 'wx' });
        }
      })
    )
  );
  assert.equal(slotManifest(), seal);
  assert.equal(displacementManifest(), readFileSync(folder + 'protocol.sha256', 'utf8'));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === '--manifest') process.stdout.write(slotManifest());
  else {
    assert(args.length === 1 || args.length === 3);
    runSlot(args[0], ...args.slice(1).map(Number));
  }
}
