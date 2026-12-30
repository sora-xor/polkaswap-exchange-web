/** Audit frozen actions independently of the runtime wallet observer. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { checkChoices } from './smart-displacement-audit';
import { displacementManifest, type displacementTrial } from './smart-displacement-study';
import { auditedFirstRuns } from './smart-first-group-report';
import type { FirstProbe, firstTrial } from './smart-first-group-study';
import { withTiming, waitOneHour, type timingTrial } from './smart-idle-timing-study';
import type { Label } from './smart-regime-odds-model';
import { packSecond } from './smart-second-entry-report';
import { entryCases, entryReferences } from './smart-second-entry-study';
import { slotForecast, slotHistory } from './smart-slot-value-model';
import { verifyPairs } from './smart-slot-value-pairs';
import { valueManifest, type slotValueTrial } from './smart-slot-value-study';
import { HOUR } from './smart-validation-replay';

type Result = ReturnType<typeof slotValueTrial>;
type Trial = ReturnType<typeof firstTrial>['trial'];

/** Rebuild the forecast from a logged quote. Count preceding wallet
 * watches from the arm being checked, never from its later outcomes. */
export function valueProbe(
  control: Trial,
  blocked: Result['blocked'],
  labels: readonly Label[],
  trial: Trial,
  p: FirstProbe
) {
  const { at, startMs } = p;
  const group = control.replay.outcomes.find((g) => g.startMs === startMs);
  assert(group?.rows[0].accepted);
  const earlier = trial.checks.filter((c) => c.startMs === startMs && c.at < at);
  assert(!earlier.some((c) => c.advanced));
  const remaining = trial.replay.schedule.users - new Set(earlier.map((c) => c.wallet)).size;
  const forecast = slotForecast(
    {
      elapsedMs: at - startMs,
      estimateMs: p.estimateMs,
      input: BigInt(p.input),
      minimum: BigInt(p.minimum),
      x: BigInt(p.quoteX),
      t: BigInt(p.quoteT),
      fee: BigInt(p.fee),
    },
    slotHistory(control, blocked, labels, group.rows[0]),
    remaining
  );
  assert(forecast.baseline.latestEnd === null || forecast.baseline.latestEnd <= startMs);
  return forecast;
}

/** Verify the first or recurring adjacent-hour test, including every
 * rejection and any missing quote. No action may reuse a spent slot. */
export function verifyValueChoices(
  control: Trial,
  blocked: Result['blocked'],
  labels: readonly Label[],
  arm: Result['model'],
  repeat: boolean
) {
  const admitted = new Set<FirstProbe>();
  let index = 0;
  for (const group of Map.groupBy(arm.probes, (p) => p.startMs).values()) {
    for (const [i, p] of group.entries()) {
      const hour = (q: FirstProbe) => Math.floor((q.at - q.startMs) / HOUR);
      if (i && (repeat || i === 1) && hour(p) === hour(group[i - 1]) + 1) {
        const forecast = valueProbe(control, blocked, labels, arm.trial, p);
        assert.deepEqual(arm.choices[index++], { startMs: p.startMs, at: p.at, forecast });
        if (forecast.reason === 'enter') admitted.add(p);
      }
      assert.equal(p.added, admitted.has(p));
    }
  }
  assert.equal(index, arm.choices.length);
  return (p: FirstProbe) => admitted.has(p);
}

/** Read only the named development ledgers and recheck calendar alignment,
 * prior policies, slot pairs, rotation, reservations and final receipts. */
export function auditedValueRuns(source: string) {
  const old = 'docs/reports/smart-displacement/';
  assert.equal(displacementManifest(), readFileSync(old + 'protocol.sha256', 'utf8'));
  assert.equal(valueManifest(), readFileSync('docs/reports/smart-slot-value/protocol.sha256', 'utf8'));
  const cases = entryCases(),
    refs = entryReferences();
  const read = (file: string) => {
    const bytes = file.endsWith('.ndjson.gz') ? readFileSync(file) : packSecond(file);
    const lines = gunzipSync(bytes, { maxOutputLength: 256 * 1024 * 1024 })
      .toString()
      .trimEnd()
      .split('\n');
    assert.equal(lines.length, cases.length);
    return lines;
  };
  const inputs = read(source),
    previous = read(old + 'replay.ndjson.gz'),
    mechanical = read('docs/reports/smart-idle-timing/replay.ndjson.gz');
  const baseline = auditedFirstRuns('docs/reports/smart-first-group/replay.ndjson.gz');
  return withTiming((_, verify) =>
    cases.map(({ kind, base }, i) => {
      const record: Result = JSON.parse(inputs[i]);
      const before: ReturnType<typeof displacementTrial> = JSON.parse(previous[i]);
      const fixed: ReturnType<typeof timingTrial> = JSON.parse(mechanical[i]);
      assert(kind === record.kind && kind === before.kind && kind === fixed.kind);
      const { control, record: original } = baseline[i],
        labels = refs[base].labels;
      const { model, rollingBid, blocked } = record;
      verifyPairs(control, blocked);
      verify({ ...original, model: fixed.wait }, control, labels, waitOneHour());
      verify({ ...original, model: before.model }, control, labels, checkChoices(control, before.model, 'reason'));
      for (const arm of [model, rollingBid])
        verify(
          { ...original, model: arm },
          control,
          labels,
          verifyValueChoices(control, blocked, labels, arm, arm === rollingBid)
        );
      return {
        kind,
        control,
        blocked,
        model,
        rollingBid,
        labels,
        observed: original.observed,
        wait: fixed.wait,
        prior: before.model,
      };
    })
  );
}
