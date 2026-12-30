/** Restate the signed purchases of the hazard study with one weight per start, for
 * docs/reports/smart-hazard/correction.json. The independent verification asked for it.
 *
 *   node --import ./scripts/bots/smart-viability-guard.mjs --import tsx \
 *     scripts/bots/smart-hazard-correction.ts > docs/reports/smart-hazard/correction.json
 *
 * It uses the rows, rule and delays of the scored report. Only the weighting is new, and the
 * one-minute delay, which was already part of the every-hour table. */
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import type { Arm, Offer } from './smart-affordable-study';
import { cohortPanels } from './smart-cohort-panels';
import { NETWORK } from './smart-dual-margin-model';
import { weightedMean } from './smart-hazard-estimators';
import { archive } from './smart-hazard-ledger';
import { approvedSessions, compactTable, type Row } from './smart-hazard-outcomes';
import { GRID, SHIPPED, UPDATE, type Delay, type Life } from './smart-hazard-paths';
import { compactNumber, recordedOffers } from './smart-hazard-report';
import { xor } from './smart-validation-replay';

/** The delays of the published table, and inclusion one minute after the quote. */
export const READINGS: Record<string, Delay> = {
  'archived:mixed': UPDATE.mixed,
  'archived:hour': GRID.hour,
  'shipped:floor': SHIPPED.floor,
  'shipped:minute': SHIPPED.minute,
  'shipped:mixed': SHIPPED.mixed,
  'shipped:limit': SHIPPED.limit,
  'shipped:ceiling': SHIPPED.ceiling,
};

const OUTCOMES = ['missed', 'closed0', 'closed1', 'closed2', 'closed3', 'open'] as const;
const outcome = (l: Life) => (l.state === 'closed' ? `closed${Math.min(3, l.failures)}` : l.state);
const average = (values: readonly number[]) =>
  values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;

/** Average each start over its own lots, then give every start the same weight.
 * A purchase that expires before inclusion counts as a lot with no change. */
export function startWeighted(rows: readonly Row[], delay: Delay) {
  assert(rows.length > 0);
  const included = 1 - (delay.expires ?? 0);
  const starts = [...Map.groupBy(rows, (r) => r.startMs).values()].map((own) => {
    const lives = own.flatMap((r) => r.lives);
    const mean = (value: (l: Life) => bigint) => weightedMean(lives.map((l) => ({ value: value(l), weight: l.p })))!;
    const chance = (keep: (l: Life) => boolean) => lives.reduce((s, l) => s + (keep(l) ? l.p : 0), 0) / own.length;
    const failed = lives.filter((l) => l.state !== 'missed' && l.failures > 0);
    const weight = failed.reduce((s, l) => s + l.p, 0);
    return {
      net: mean((l) => l.net),
      marked: mean((l) => l.marked),
      charges: mean((l) => BigInt(l.failures + Number(l.state === 'missed')) * NETWORK),
      outcomes: OUTCOMES.map((o) => chance((l) => outcome(l) === o)),
      afterFailure: weight
        ? {
            weight,
            profitable: failed.reduce((s, l) => s + (l.net > 0n ? l.p : 0), 0) / weight,
            net: weightedMean(failed.map((l) => ({ value: l.net, weight: l.p })))!,
          }
        : null,
    };
  });
  const scale = BigInt(Math.round(included * 1e9));
  const token = (values: readonly bigint[]) =>
    xor(((values.reduce((a, b) => a + b, 0n) / BigInt(values.length)) * scale) / 10n ** 9n);
  const reached = starts.flatMap((s) => (s.afterFailure ? [s.afterFailure] : []));
  return {
    starts: starts.length,
    startsPositive: starts.filter((s) => s.net > 0n).length,
    expiredPurchase: 1 - included,
    meanXor: token(starts.map((s) => s.net)),
    meanMarkedXor: token(starts.map((s) => s.marked)),
    failureChargesXor: token(starts.map((s) => s.charges)),
    outcomes: Object.fromEntries(OUTCOMES.map((o, i) => [o, average(starts.map((s) => s.outcomes[i]))! * included])),
    afterOneFailedSale: {
      starts: reached.length,
      weight: reached.reduce((s, r) => s + r.weight, 0),
      profitable: average(reached.map((r) => r.profitable)),
      meanXor: reached.length ? xor(reached.reduce((s, r) => s + r.net, 0n) / BigInt(reached.length)) : null,
    },
  };
}

/** Every reading of the signed and of all eligible purchases, per start beside per lot. */
export function correction() {
  const sessions = approvedSessions(cohortPanels().grants);
  const runs = archive<Arm & { kind: string; shadow: Offer[] }>('docs/reports/smart-affordable/replay.ndjson.gz');
  const { rows } = recordedOffers(
    runs.filter((r) => r.kind !== 'rolling'),
    sessions
  );
  return Object.fromEntries(
    Object.entries(READINGS).map(([name, delay]) => {
      const all = rows(delay);
      const describe = (own: typeof all) => ({ perStart: startWeighted(own, delay), perLot: compactTable(own, delay) });
      return [name, { signed: describe(all.filter((r) => r.signed)), all: describe(all) }];
    })
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  process.stdout.write(JSON.stringify(correction(), compactNumber, 1) + '\n');
