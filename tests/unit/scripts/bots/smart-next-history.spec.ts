// @vitest-environment node
/** Synthetic history must be mature, phase-local and still unsigned at the comparison hour. */
import { expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { historicalWait, historicalAudit } from '../../../../scripts/bots/smart-next-history';
import { HOUR } from '../../../../scripts/bots/smart-validation-replay';

const q = { scenario: 'delay' as const, phase: 2, panel: 'older' as const, start: 2000 * HOUR, at: 2010 * HOUR };
const expired = { ...q, startMs: 1640 * HOUR, events: [], fills: [], failed: [] };
const ordered = (start: number, sign: number, paid = false) => {
  const at = (start + sign) * HOUR;
  const buy = { side: 'buy', timestamp: at + HOUR };
  return {
    ...expired,
    startMs: start * HOUR,
    events: [{ side: 'buy', action: 'submit', at }],
    fills: paid ? [] : [buy],
    failed: paid ? [buy] : [],
  };
};
it('uses a full-day embargo and excludes a completion a millisecond too new', () => {
  const excluded = {
    ...expired,
    startMs: expired.startMs + 1,
    get events(): never {
      throw new Error('Access to immature history');
    },
  };
  const paths = [
    excluded,
    { ...expired, phase: 0 },
    { ...expired, panel: 'recent' as const },
    { ...expired, scenario: 'delayHalf' as const },
  ];
  expect(historicalWait(q, paths)).toMatchObject({
    completed: 0,
    eligible: 0,
    through: null,
    forecast: { unsignedBps: 10000, fillOrExpiryMs: 326 * HOUR },
  });
  expect(historicalWait(q, [expired, ...paths])).toMatchObject({
    completed: 1,
    eligible: 1,
    through: q.start - 24 * HOUR,
  });
});
it('separates a paid miss from no bid and excludes already signed histories', () => {
  const r = historicalWait(q, [expired, ordered(1304, 12), ordered(968, 10), ordered(632, 11, true)]);
  expect(r).toMatchObject({
    completed: 4,
    eligible: 3,
    forecast: { unsignedBps: 3333, fillBps: 3333, staleBps: 3333, fillMs: 3 * HOUR },
  });
  expect(() => historicalWait(q, [expired, ordered(1600, 15)])).toThrow(/Overlapping/);
  expect(() => historicalWait(q, [{ ...ordered(1304, 12), fills: [] }])).toThrow(/Missing paid/);
});
it('reconciles every timing comparison including the cold starts', () => {
  const root = 'docs/reports/smart-next';
  const audit = historicalAudit(root);
  expect(JSON.stringify(audit, null, 2) + '\n').toBe(readFileSync(root + '/history.json', 'utf8'));
  for (const g of audit.summary) {
    expect(g.supported.proposals + g.cold.proposals).toBe(g.all.proposals);
    expect(g.first.proposals).toBe(g.all.starts);
  }
  expect(audit.rows.every((r) => !r.through || r.through + 24 * HOUR <= r.start)).toBe(true);
});
