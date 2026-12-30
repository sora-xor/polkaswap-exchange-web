/** Verify the new decisions against the original quote and reservation audit
 * and reconstruct the opportunity cost from the two saved clock projections. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { auditedFirstRuns } from './smart-first-group-report';
import { substituteOdds } from './smart-idle-timing-model';
import { substituteHistory, waitOneHour, withTiming, type timingTrial } from './smart-idle-timing-study';
import { packSecond } from './smart-second-entry-report';
import { entryCases, entryReferences } from './smart-second-entry-study';

type Record = ReturnType<typeof timingTrial>;
type Reference = ReturnType<typeof auditedFirstRuns>[number];

/** Recalculate the exact waiting comparison by cross multiplication.
 * The original calibration charges the same network fee in each direction. */
export function auditScores({ model, wait }: Record) {
  const past = substituteHistory(wait);
  const byStart = new Map(model.trial.replay.outcomes.map((g) => [g.startMs, g.rows[0]]));
  assert.equal(model.probes.length, model.scores.length);
  for (const [i, p] of model.probes.entries()) {
    const score = model.scores[i];
    const { paths, eligible, odds } = score;
    const grant = byStart.get(p.startMs);
    assert(grant?.accepted);
    assert.deepEqual(odds, substituteOdds(past, grant));
    assert.equal(paths, p.forecast.paths);
    assert(Number.isInteger(eligible) && eligible >= 0 && eligible <= paths);
    for (const { now, later, reason, wait: value } of [score.full, score.half]) {
      assert.equal(now.signedBps, 10000);
      assert.equal(later.signedBps, Math.floor((10000 * eligible) / paths));
      for (const leg of [now, later]) {
        for (const n of [leg.missBps, leg.winBps, leg.openBps]) assert(Number.isInteger(n) && n >= 0);
        assert(leg.missBps + leg.winBps + leg.openBps <= leg.signedBps);
        assert(BigInt(leg.cash) >= BigInt(leg.trimmed) && BigInt(leg.debit) >= 0n && BigInt(leg.failedSaleFees) >= 0n);
      }
      const numerator = BigInt(later.cash) * BigInt(paths * (odds.replaced + 1));
      const divisor = BigInt(eligible * (odds.groups + 2));
      const cost = BigInt(value);
      if (!eligible) assert.equal(later.cash, '0');
      if (numerator <= 0n) assert.equal(cost, 0n);
      else assert((cost - 1n) * divisor < numerator && cost * divisor >= numerator);
      const expected =
        now.winBps <= 5000
          ? 'profit'
          : BigInt(now.trimmed) <= 0n
            ? 'concentration'
            : BigInt(now.debit) > BigInt(p.fee)
              ? 'inventory'
              : BigInt(now.cash) <= cost
                ? 'wait'
                : 'enter';
      assert.equal(reason, expected);
    }
    assert.equal(score.enter, score.full.reason === 'enter' && score.half.reason === 'enter');
    assert.equal(p.added, score.enter);
  }
}

/** Pair in sealed design order. Revalidate the entire one-entry reference
 * and the mechanical first bid before testing each new calendar against it. */
export function auditedTiming(source: string) {
  const cases = entryCases(),
    refs = entryReferences();
  const reference = auditedFirstRuns('docs/reports/smart-first-group/replay.ndjson.gz');
  const archive = source.endsWith('.ndjson.gz') ? readFileSync(source) : packSecond(source);
  const lines = gunzipSync(archive, { maxOutputLength: 256 * 1024 * 1024 })
    .toString()
    .trimEnd()
    .split('\n');
  assert.equal(lines.length, cases.length);
  return withTiming((_, verify) =>
    cases.map(({ base, kind }, i) => {
      const { control, record }: Reference = reference[i];
      const trial: Record = JSON.parse(lines[i]);
      assert.equal(trial.kind, kind);
      const { model, wait } = trial;
      const labels = refs[base].labels;
      verify({ ...record, model: wait }, control, labels, waitOneHour());
      auditScores(trial);
      const decisions = new Map(model.probes.map((p, j) => [p, model.scores[j].enter]));
      verify({ ...record, model }, control, labels, (p) => decisions.get(p)!);
      return { kind, control, first: record.first, wait, model };
    })
  );
}
