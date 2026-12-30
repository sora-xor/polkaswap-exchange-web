/** Offline shared-slot valuation on the two sealed development panels.
 * Run in a calibration snapshot with OUTPUT [PART COUNT] or --manifest. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { withCarryReplay } from './smart-cohort-carry';
import type { WalletLedger } from './smart-cohort-ledger';
import { cohortPanels } from './smart-cohort-panels';
import { phaseReplay } from './smart-cohort-phase';
import { displacementManifest, type displacementTrial } from './smart-displacement-study';
import { firstControls, withFirstLedger } from './smart-first-group-study';
import { withTiming } from './smart-idle-timing-study';
import { entryCases, entryParts, entryReferences } from './smart-second-entry-study';
import { slotForecast, slotHistory } from './smart-slot-value-model';
import { matchedReplay } from './smart-slot-value-pairs';
import type { screenOpening } from './smart-unwind-rule';
import { HOUR, HOURS } from './smart-validation-replay';

const dir = 'docs/reports/smart-slot-value/',
  earlier = 'docs/reports/smart-displacement/';
type Advance = (...args: Parameters<typeof screenOpening>) => boolean;
type Choice = { startMs: number; at: number; forecast: ReturnType<typeof slotForecast> };

/** Pin rules and historical inputs separately from results. */
export function valueManifest() {
  return [
    dir + 'protocol.md',
    earlier + 'protocol.sha256',
    earlier + 'evidence.sha256',
    earlier + 'replay.ndjson.gz',
    'docs/reports/smart-second-entry/replay.ndjson.gz',
    'src/features/bot-trading/latency/observation.ts',
    ...[
      'slot-value-study',
      'slot-value-pairs',
      'slot-value-model',
      'displacement-slot',
      'displacement-model',
      'displacement-attribution',
      'first-group-study',
      'idle-timing-study',
      'regime-odds-model',
      'latency-history',
      'cohort-panels',
      'queue-study',
      'second-entry-study',
      'admission-economics',
      'cohort-metrics',
    ].map((name) => 'scripts/bots/smart-' + name + '.ts'),
  ]
    .map((f) => createHash('sha256').update(readFileSync(f)).digest('hex') + '  ' + f + '\n')
    .join('');
}

/** The primary policy has a single chance in the hour after the first
 * probe. The separate frequency test can reconsider consecutive hours. */
export function adjacentQuotes(repeat: boolean) {
  const hours = new Map<number, number>();
  return ({ startMs, at }: { startMs: number; at: number }) => {
    const hour = Math.floor((at - startMs) / HOUR);
    const previous = hours.get(startMs);
    assert(hour >= 0 && hour < HOURS - 25 && (previous === undefined || hour > previous));
    if (previous === undefined || repeat) hours.set(startMs, hour);
    return previous !== undefined && previous + 1 === hour;
  };
}

/** Observe only the first fresh watch per wallet before the group's
 * first buy. A same-time watch is not known for the forecast. */
export function watchBudget(run: WalletLedger, users: number) {
  const groups = new Map<number, { next: number; seen: Map<number, number> }>();
  const ledger: WalletLedger = (m, c, from, to, r, p, v, opts) => {
    const start = m.timestamps[from];
    const state = groups.get(start) ?? { next: 0, seen: new Map<number, number>() };
    groups.set(start, state);
    const wallet = state.next++;
    const advance = (opts as typeof opts & { advanceWatch: Advance }).advanceWatch;
    assert(wallet < users && typeof advance === 'function');
    const advanceWatch: Advance = (offer, ...other) => {
      if (offer.timing.action === 'watch' && !state.seen.has(wallet)) state.seen.set(wallet, offer.at);
      return advance(offer, ...other);
    };
    const options = { ...opts, advanceWatch };
    return run(m, c, from, to, r, p, v, options);
  };
  return {
    ledger,
    remaining: (startMs: number, at: number) => {
      const state = groups.get(startMs);
      assert(state);
      return users - Array.from(state.seen.values()).filter((t) => t < at).length;
    },
  };
}

/** Both policies start from fresh wallets. The only transfer across
 * ledgers is a set of expired reference pairs fixed at grant start. */
export function slotValueTrial(...args: Parameters<typeof displacementTrial>) {
  const [simulate, play, run, data, item, labels, control] = args;
  const { kind, design } = item;
  const market = kind === 'rolling' ? { ...data, grants: data.grants.filter((g) => g.phase !== 0) } : data;
  assert.deepEqual(control.replay.schedule, design.schedule);
  assert.equal(control.replay.carry, design.carry);
  const blocked = matchedReplay(play, run, market, design, labels, control);
  const samples = new Map<number, ReturnType<typeof slotHistory>>();
  const replay = (repeat: boolean) => {
    const budget = watchBudget(run, design.schedule.users);
    const next = adjacentQuotes(repeat);
    const choices: Choice[] = [];
    const result = simulate(play, budget.ledger, market, design, labels, 'observe', (quote, bid, _xs, _ts, terms) => {
      if (!next(quote)) return false;
      const { startMs, at } = quote;
      assert.equal(terms.remainingMs, HOURS * HOUR - (at - startMs));
      assert.equal(terms.costs.buyFee, terms.costs.sellFee);
      const sample = samples.get(startMs) ?? slotHistory(control, blocked, labels, quote);
      samples.set(startMs, sample);
      const forecast = slotForecast(
        {
          input: bid.input,
          minimum: bid.minimum,
          x: terms.x,
          t: terms.t,
          fee: terms.costs.buyFee,
          elapsedMs: at - startMs,
          estimateMs: bid.estimateMs,
        },
        sample,
        budget.remaining(startMs, at)
      );
      choices.push({ startMs, at, forecast });
      return forecast.reason === 'enter';
    });
    if (!result.probes.some((p) => p.added)) assert(JSON.stringify(result.trial) === JSON.stringify(control));
    return { ...result, choices };
  };
  return { kind, blocked, model: replay(false), rollingBid: replay(true) };
}

/** A worker owns complete schedules. Never overwrite prior runs. */
export function runSlotValue(out: string, part = 0, count = 1) {
  const indices = entryParts(count)[part];
  assert(indices && Number.isInteger(part));
  const seal = valueManifest();
  assert.equal(seal, readFileSync(dir + 'protocol.sha256', 'utf8'));
  assert.equal(displacementManifest(), readFileSync(earlier + 'protocol.sha256', 'utf8'));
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
          const result = slotValueTrial(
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
  assert.equal(valueManifest(), seal);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === '--manifest') process.stdout.write(valueManifest());
  else {
    assert(args.length === 1 || args.length === 3);
    runSlotValue(args[0], ...args.slice(1).map(Number));
  }
}
