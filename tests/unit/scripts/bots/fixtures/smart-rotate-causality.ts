/** Change the first post-signing book for five wallets on the verified
 * quarter-hour development tape. No original data or controls are modified. */
import assert from 'node:assert/strict';
import { withCohortLedger } from '../../../../../scripts/bots/smart-cohort-ledger';
import { cohortPanels } from '../../../../../scripts/bots/smart-cohort-panels';
import { phaseReplay } from '../../../../../scripts/bots/smart-cohort-phase';
import { cohortSchedules } from '../../../../../scripts/bots/smart-cohort-study';
import { auditRotation } from '../../../../../scripts/bots/smart-rotate-audit';
import { spacingStudy } from '../../../../../scripts/bots/smart-rotate-spacing';
import { rotateStudy } from '../../../../../scripts/bots/smart-rotate-study';

const data = cohortPanels();
const schedule = cohortSchedules().find((s) => s.name === 'quarter-5-q15-100-50-17-shared')!;
const cutoff = data.latest.startMs + 900000;
const pools = new Map(data.pools);
const [x, t] = pools.get(cutoff)!;
pools.set(cutoff, [x * 2n, t]);
withCohortLedger((run) => {
  for (const mode of ['round', 'minute', 'spaced', 'steady'] as const) {
    const replay = (market: typeof data) =>
      mode === 'round' || mode === 'minute'
        ? rotateStudy(phaseReplay, run, market, { mode, schedule, carry: false })
        : spacingStudy(phaseReplay, run, market, { mode, schedule, carry: false });
    const base = replay(data),
      changed = replay({ ...data, pools });
    auditRotation(base);
    auditRotation(changed);
    const signatures = (result: typeof base) =>
      result.outcomes[0].traces
        .filter((r) => r.quotedAt < cutoff)
        .map(({ wallet, quotedAt, due, side, input, minimum, fee, sold, quoteX, quoteT }) => ({
          wallet,
          quotedAt,
          due,
          side,
          input,
          minimum,
          fee,
          sold,
          quoteX,
          quoteT,
        }));
    assert.equal(signatures(base).length, 5);
    assert(signatures(base).every((r) => r.due >= cutoff));
    assert.deepEqual(signatures(changed), signatures(base));
    assert.equal(base.outcomes[0].traces[0].status, 'filled');
    assert.equal(changed.outcomes[0].traces[0].status, 'failed');
    assert.equal(changed.outcomes[0].traces[0].inclusionX, String(x * 2n));
    assert.notDeepEqual(base.outcomes[0].rows, changed.outcomes[0].rows);
  }
});
