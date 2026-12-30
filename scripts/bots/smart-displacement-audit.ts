/** Reconstruct the policy inputs and audit original and candidate
 * signatures, clocks, prior receipts and complete quote paths. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { displacementForecast, displacementHistory } from './smart-displacement-model';
import { reservedRegimes, slotManifest, type slotTrial } from './smart-displacement-slot';
import type { Label } from './smart-regime-odds-model';
import { displacementManifest, type displacementTrial } from './smart-displacement-study';
import { auditedFirstRuns } from './smart-first-group-report';
import type { FirstProbe, firstTrial } from './smart-first-group-study';
import { withTiming, waitOneHour, type timingTrial } from './smart-idle-timing-study';
import { packSecond } from './smart-second-entry-report';
import { entryCases, entryReferences } from './smart-second-entry-study';
import { HOUR } from './smart-validation-replay';

type Result = ReturnType<typeof displacementTrial>;
type Arm = ReturnType<typeof firstTrial>;
const previous = 'docs/reports/smart-idle-timing/replay.ndjson.gz';

/** Redo the calculation from the exact recorded reserves. Historical
 * clocks and outcomes are available only for expired grants. */
export function priceProbe(control: Arm['trial'], p: FirstProbe) {
  const group = control.replay.outcomes.find((g) => g.startMs === p.startMs);
  assert(group?.rows[0].accepted);
  const history = displacementHistory(control, group.rows[0]);
  const forecast = displacementForecast(
    {
      input: BigInt(p.input),
      minimum: BigInt(p.minimum),
      x: BigInt(p.quoteX),
      t: BigInt(p.quoteT),
      elapsedMs: p.at - p.startMs,
      fee: BigInt(p.fee),
      estimateMs: p.estimateMs,
    },
    history
  );
  assert(forecast.latestEnd === null || forecast.latestEnd <= p.startMs);
  return forecast;
}

/** Only a second probe in the following signal hour can spend the slot.
 * Preserve the original decision if this opportunity does not exist. */
export function checkChoices(
  control: Arm['trial'],
  arm: Result['model'],
  rule: 'feeReason' | 'reason',
  reserved: ReadonlySet<number> = new Set()
) {
  const chosen = new Set<FirstProbe>();
  const first = new Map<number, number>();
  const saved = new Map(arm.choices.map((c) => [c.startMs, c]));
  assert.equal(saved.size, arm.choices.length);
  for (const p of arm.probes) {
    const hour = Math.floor((p.at - p.startMs) / HOUR);
    const prior = first.get(p.startMs);
    if (prior === undefined) first.set(p.startMs, hour);
    if (prior !== undefined && prior + 1 === hour) {
      const expected = priceProbe(control, p);
      assert.deepEqual(saved.get(p.startMs), { startMs: p.startMs, at: p.at, forecast: expected });
      assert(saved.delete(p.startMs));
      if (expected[rule] === 'enter' && !reserved.has(p.startMs)) chosen.add(p);
    }
    assert.equal(p.added, chosen.has(p));
  }
  assert.equal(saved.size, 0);
  return (p: FirstProbe) => chosen.has(p);
}

/** Rebuild grant-start possibilities without looking up whether a later
 * eligible watch actually happened. Check every proposal in order. */
export function checkSlot(control: Arm['trial'], slot: ReturnType<typeof slotTrial>['slot'], labels: readonly Label[]) {
  const expected = slot.choices.map(({ startMs }) => {
    const grant = control.replay.outcomes.find((g) => g.startMs === startMs);
    assert(grant);
    return { startMs, regimes: reservedRegimes(labels, grant.rows[0].panel, startMs) };
  });
  assert.deepEqual(slot.reservations, expected);
  const reserved = new Set(expected.filter((r) => r.regimes.length).map((r) => r.startMs));
  return checkChoices(control, slot, 'reason', reserved);
}

/** Limit expanded data, verify all schedules and read only named fields
 * from the archive. Old wait decisions never enter the new forecasts. */
export function auditedDisplacement(source: string, slotSource: string) {
  assert.equal(slotManifest(), readFileSync('docs/reports/smart-displacement/slot.sha256', 'utf8'));
  assert.equal(displacementManifest(), readFileSync('docs/reports/smart-displacement/protocol.sha256', 'utf8'));
  const cases = entryCases(),
    refs = entryReferences();
  const read = (bytes: Buffer) => {
    const lines = gunzipSync(bytes, { maxOutputLength: 256 * 1024 * 1024 })
      .toString()
      .trimEnd()
      .split('\n');
    assert.equal(lines.length, cases.length);
    return lines;
  };
  const slots = read(slotSource.endsWith('.ndjson.gz') ? readFileSync(slotSource) : packSecond(slotSource));
  const baseline = auditedFirstRuns('docs/reports/smart-first-group/replay.ndjson.gz');
  const old = read(readFileSync(previous)),
    lines = read(source.endsWith('.ndjson.gz') ? readFileSync(source) : packSecond(source));
  return withTiming((_, verify) =>
    cases.map(({ base, kind }, i) => {
      const { control, record } = baseline[i];
      const before: ReturnType<typeof timingTrial> = JSON.parse(old[i]);
      const trial: Result = JSON.parse(lines[i]);
      assert.equal(before.kind, kind);
      assert.equal(trial.kind, kind);
      const { wait } = before,
        { model, fee } = trial;
      const labels = refs[base].labels;
      verify({ ...record, model: wait }, control, labels, waitOneHour());
      verify({ ...record, model: fee }, control, labels, checkChoices(control, fee, 'feeReason'));
      verify({ ...record, model }, control, labels, checkChoices(control, model, 'reason'));
      const extra: ReturnType<typeof slotTrial> = JSON.parse(slots[i]);
      assert.equal(extra.kind, kind);
      verify({ ...record, model: extra.slot }, control, labels, checkSlot(control, extra.slot, labels));
      return { kind, control, wait, fee, model, slot: extra.slot };
    })
  );
}
