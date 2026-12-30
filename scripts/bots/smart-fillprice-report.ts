/** Reproduce docs/reports/smart-fillprice/summary.json. From the repository root:
 *   node --import ./scripts/bots/smart-viability-guard.mjs --import tsx \
 *     scripts/bots/smart-fillprice-report.ts [diagnosis|evaluation] > summary.json
 * Reads the pinned development panels and two sealed development archives only. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { cohortPanels } from './smart-cohort-panels';
import { archivedReference, primaryRuns, primaryStarts } from './smart-fillprice-data';
import {
  adverseSelection,
  attribution,
  liquidityMoves,
  peerImpact,
  reversionTest,
  staleness,
} from './smart-fillprice-diagnosis';
import { evaluation, offerEconomics, offerRows, walkForward } from './smart-fillprice-evaluate';
import { archivedDelays, offsetNull, reversionByStart } from './smart-fillprice-followup';
import { lifetimeSurvival, settlementSplit } from './smart-fillprice-lifetime';

const FOLDER = 'docs/reports/smart-fillprice/';
/** Text sealed before the amendment on order lifetime. */
const ORIGINAL = '3cf9aaad95cf62202f21244d3e3d8d78d0450ca5f54b037144925720c05ea708';

/** Six significant decimals keep the output stable and readable. */
export function rounded(value: unknown): unknown {
  if (typeof value === 'number') return Number.isInteger(value) ? value : Number(value.toFixed(6));
  if (typeof value === 'bigint') return value.toString();
  if (Array.isArray(value)) return value.map(rounded);
  if (value instanceof Set) return [...value].sort();
  if (value && typeof value === 'object')
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, rounded(v)]));
  return value;
}

/** Refuse to score anything if the frozen protocol or its original part changed. */
export function sealedProtocol() {
  const hash = (data: Uint8Array) => createHash('sha256').update(data).digest('hex');
  const text = readFileSync(FOLDER + 'protocol.md');
  const amended = hash(text),
    original = hash(text.subarray(0, text.indexOf('\n## Amendment 1')));
  const seal = readFileSync(FOLDER + 'protocol.sha256', 'utf8');
  assert.equal(seal, `${amended}  ${FOLDER}protocol.md\n`, 'Protocol changed after sealing');
  assert.equal(original, ORIGINAL, 'Original protocol text changed');
  return { original, amended };
}

/** Run one or both parts. Each part is deterministic and independent of the other. */
export function fillpriceReport(part: 'diagnosis' | 'evaluation' | 'all' = 'all') {
  assert(
    (globalThis as Record<symbol, unknown>)[Symbol.for('smart-viability-guard')],
    'Preload smart-viability-guard.mjs'
  );
  const protocol = sealedProtocol();
  const note = (text: string) => process.stderr.write(`${new Date().toISOString()} ${text}\n`);
  note('panels');
  const data = cohortPanels();
  const starts = primaryStarts(data);
  note('offers');
  const reference = archivedReference(starts, primaryRuns());
  const population = {
    starts: starts.length,
    approved: starts.filter((s) => s.approved).length,
    archivedOffers: reference.records,
    afterEarlierReceipt: reference.stale,
    distinctFreshOffers: reference.offers.length,
    offerHours: [...reference.hours.values()].reduce((n, h) => n + h.size, 0),
    offerStarts: [...reference.hours.values()].filter((h) => h.size).length,
    byStart: starts.map((s) => ({
      date: new Date(s.startMs).toISOString().slice(0, 10),
      approved: s.approved,
      offerHours: reference.hours.get(s.startMs)!.size,
      freshOffers: reference.offers.filter((o) => o.startMs === s.startMs).length,
    })),
  };
  let diagnosis, followUp, evaluated;
  if (part !== 'evaluation') {
    note('reversion');
    const reversion = reversionTest(starts);
    note('selection');
    const selection = adverseSelection(starts, reference.hours);
    note('staleness');
    const stale = staleness(starts, data.pools);
    note('attribution');
    const parts = attribution(starts, reference.offers);
    note('liquidity');
    const liquidity = liquidityMoves(starts),
      peers = peerImpact(starts, reference.controls);
    note('order lifetime');
    const lifetime = {
      survival: lifetimeSurvival(starts, data.pools),
      settlement: settlementSplit(starts, reference.offers),
    };
    diagnosis = {
      reversion,
      adverseSelection: selection,
      staleness: stale,
      attribution: parts,
      liquidity,
      peers,
      lifetime,
    };
    note('follow-up');
    followUp = {
      reversionByStart: reversionByStart(starts),
      moveOnLevelNull: offsetNull(starts.filter((s) => s.approved)),
      archivedDelays: archivedDelays(reference.controls),
    };
  }
  if (part !== 'diagnosis') {
    note('walk forward');
    const run = walkForward(starts);
    note('offers');
    const rows = offerRows(starts, reference.offers, run.params);
    note('scores');
    evaluated = { ...evaluation(run), offers: offerEconomics(rows) };
  }
  note('done');
  return rounded({ protocol, population, diagnosis, followUp, evaluation: evaluated });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const part = process.argv[2] ?? 'all';
  assert(part === 'all' || part === 'diagnosis' || part === 'evaluation');
  process.stdout.write(JSON.stringify(fillpriceReport(part), null, 2) + '\n');
}
