/** Change the first inclusion book after all five candidate quote times.
 * Reservations must not depend on the outcome of the first signed order. */
import assert from 'node:assert/strict';
import { withCarryReplay } from '../../../../../scripts/bots/smart-cohort-carry';
import { cohortPanels } from '../../../../../scripts/bots/smart-cohort-panels';
import { phaseReplay } from '../../../../../scripts/bots/smart-cohort-phase';
import { auditQueue } from '../../../../../scripts/bots/smart-queue-audit';
import { queueCases, queueStudy, withQueueLedger } from '../../../../../scripts/bots/smart-queue-study';

const data = cohortPanels();
const boundary = data.latest.startMs + 900000;
const pools = new Map(data.pools);
const [x, t] = pools.get(boundary)!;
pools.set(boundary, [2n * x, t]);
const designs = queueCases().filter((s) => s.schedule.name === 'quarter-5-q15-100-50-17-shared');
assert.equal(designs.length, 4);

withQueueLedger((run) =>
  withCarryReplay((persist) => {
    for (const design of designs) {
      const play = design.carry ? persist : phaseReplay;
      const base = queueStudy(play, run, data, design);
      const adverse = queueStudy(play, run, { ...data, pools }, design);
      const outsider = queueStudy(play, run, data, { ...design, policy: 'outsider' });
      const disabled = queueStudy(play, run, data, { ...design, policy: 'off' });
      for (const result of [base, adverse, outsider]) {
        auditQueue(result.replay, result.denials, result.policy === 'outsider' ? 0 : undefined);
      }
      const declines = (trial: typeof base) => trial.denials.filter((d) => d.at < boundary);
      const initial = (trial: typeof base) => trial.replay.outcomes[0].traces.filter((o) => o.quotedAt < boundary);
      assert.equal(declines(base).length, 4);
      assert.equal(initial(base).length, 1);
      assert.equal(initial(outsider).length, 2);
      assert.equal(declines(outsider).length, 3);
      assert.equal(initial(disabled).length, 5);
      assert.equal(initial(disabled).filter((r) => r.status === 'failed').length, 4);
      assert.deepEqual(declines(base), declines(adverse));
      const before = initial(base)[0],
        after = initial(adverse)[0];
      assert.equal(before.status, 'filled');
      assert.equal(after.status, 'failed');
      for (const key of ['wallet', 'side', 'quotedAt', 'due', 'minimum', 'input', 'fee', 'quoteX', 'quoteT'] as const) {
        assert.equal(before[key], after[key]);
      }
      assert(
        declines(base).every((d) => d.holder === before.wallet && d.since === before.quotedAt && d.at < before.due)
      );
      assert.equal(after.inclusionX, String(2n * x));
      assert(adverse.replay.outcomes[0].traces.some((o) => o.side === 'buy' && o.quotedAt > after.due));
    }
  })
);
