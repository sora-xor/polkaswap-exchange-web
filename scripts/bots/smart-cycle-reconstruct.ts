/** Reconstruct every shadow bid independently from the sealed pre-intervention
 * proposals and signed reference receipts. Only earlier receipts can affect a bid.
 * In a calibration snapshot run with OUTPUT PART COUNT. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { withCarryReplay } from './smart-cohort-carry';
import { phaseReplay } from './smart-cohort-phase';
import { entryCases, entryParts, entryReferences } from './smart-second-entry-study';
import { cohortPanels } from './smart-cohort-panels';
import { cycleAction, cycleForecast } from './smart-cycle-model';
import { withCycle, type CycleRecord, type CycleArm, type CycleDecision } from './smart-cycle-study';
import { NETWORK } from './smart-dual-margin-model';
import { withFirstLedger, firstControls, type FirstProbe } from './smart-first-group-study';
import { CAPITAL, HOUR, HOURS, PRIOR, units } from './smart-validation-replay';

type Market = ReturnType<typeof cohortPanels>['grants'][number]['market'];
type Trial = CycleArm['trial'];
type Offer = Pick<FirstProbe, 'startMs' | 'wallet' | 'at' | 'input' | 'quoteX' | 'quoteT' | 'minimum'>;

/** Merge chronological orders with unsigned first bids on each reference start.
 * The same model inputs receive the same forecast across wallets and schedules. */
export function reconstructShadow(markets: Map<number, Market>) {
  const cache = new Map<string, CycleDecision['forecast']>();
  return (trial: Trial, observed: Offer[]) => {
    const shadow: CycleDecision[] = [];
    const extras = Map.groupBy(observed, (d) => d.startMs);
    for (const { startMs, rows, traces } of trial.replay.outcomes) {
      const m = markets.get(startMs)!;
      assert.equal(m.timestamps[PRIOR], startMs);
      const inputs: (Offer & { source: CycleDecision['source'] })[] = (extras.get(startMs) ?? []).map((d) => ({
        ...d,
        source: 'extra',
      }));
      extras.delete(startMs);
      for (const a of traces) {
        if (a.side !== 'buy') continue;
        const watch = trial.checks.some(
          (w) => w.startMs === startMs && w.wallet === a.wallet && w.advanced && w.at === a.quotedAt
        );
        inputs.push({
          source: watch ? 'incumbent' : 'ordinary',
          startMs,
          wallet: a.wallet,
          at: a.quotedAt,
          input: String((BigInt(a.input) * 1000n + 993n) / 994n),
          minimum: a.minimum,
          quoteX: a.quoteX,
          quoteT: a.quoteT,
        });
      }
      for (const { source, wallet, at, input, minimum, quoteX: x, quoteT: t } of inputs.sort((a, b) => a.at - b.at)) {
        assert(rows[wallet].accepted);
        let cash = CAPITAL,
          available = units('2');
        for (const r of traces) {
          if (r.wallet !== wallet || r.quotedAt >= at) continue;
          assert(r.due < at && r.status !== 'pending' && BigInt(r.fee) === NETWORK);
          cash -= NETWORK;
          available -= NETWORK;
          if (r.status === 'filled')
            cash += r.side === 'buy' ? -(BigInt(r.input) * 1000n + 993n) / 994n : BigInt(r.output!);
        }
        const hour = Math.floor((at - startMs) / HOUR),
          timeLeftMs = startMs + (HOURS - 1) * HOUR - at;
        const key = [startMs, hour, Math.floor(timeLeftMs / HOUR), input, minimum, cash, available].join('/');
        if (!cache.has(key)) {
          const q = {
            capitalX: m.xorReserves[PRIOR],
            capitalT: m.tokenReserves[PRIOR],
            cash,
            available,
            gross: BigInt(input),
            held: BigInt(minimum),
            timeLeftMs,
          };
          cache.set(
            key,
            cycleForecast(q, m.xorReserves.slice(hour, hour + PRIOR + 1), m.tokenReserves.slice(hour, hour + PRIOR + 1))
          );
        }
        shadow.push({
          startMs,
          wallet,
          at,
          source,
          cash: String(cash),
          available: String(available),
          gross: input,
          held: minimum,
          x,
          t,
          forecast: cache.get(key)!,
          signed: source !== 'extra',
        });
      }
    }
    assert.equal(extras.size, 0);
    return shadow;
  };
}

/** Original unsigned proposals were logged before the first submission in
 * each wallet group. Later choices made in other experimental arms are ignored. */
export function archivedOffers() {
  const raw = readFileSync('docs/reports/smart-first-group/replay.ndjson.gz');
  assert.equal(
    createHash('sha256').update(raw).digest('hex'),
    '1efbe64004a18421ed5d9a42b341b26f4e64ef9d12a399fa5b7c98672634ffd7'
  );
  const rows = gunzipSync(raw, { maxOutputLength: 128 * 1024 * 1024 })
    .toString()
    .trimEnd()
    .split('\n')
    .map((line) => JSON.parse(line).observed as FirstProbe[]);
  assert.equal(rows.length, 64);
  return rows;
}
/** Independent second pass. Recreate the full control from immutable receipts,
 * then rerun every changed schedule from its first grant in the original engine.
 * Compare with runCycle's archive byte for byte, including both sets of decisions. */
export function repeatCycle(out: string, part: number, count: number) {
  const indices = entryParts(count)[part];
  assert(indices && Number.isInteger(part));
  mkdirSync(out, { recursive: true });
  withCycle(({ trial }) => {
    const data = cohortPanels(),
      observed = archivedOffers(),
      controls = firstControls(),
      cases = entryCases(),
      refs = entryReferences();
    const rebuild = reconstructShadow(new Map(data.grants.map((g) => [g.startMs, g.market])));
    withFirstLedger((run) =>
      withCarryReplay((carry) => {
        for (const i of indices) {
          const control = controls[i],
            shadow = rebuild(control, observed[i]);
          const { base, kind, design } = cases[i];
          const changed = shadow.some((d) => d.signed !== cycleAction('screen', d.source, d.forecast));
          const market = kind === 'rolling' ? { ...data, grants: data.grants.filter((g) => g.phase !== 0) } : data;
          const active = changed
            ? trial(design.carry ? carry : phaseReplay, run, market, design, refs[base].labels, 'screen')
            : { trial: control, decisions: shadow };
          const record: CycleRecord = { kind, ...active, shadow };
          writeFileSync(join(out, i + '.json'), JSON.stringify(record) + '\n', { flag: 'wx' });
        }
      })
    );
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  assert.equal(args.length, 3);
  repeatCycle(args[0], Number(args[1]), Number(args[2]));
}
