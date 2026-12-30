// @vitest-environment node
/** Verify receipt selection, overlap attribution and the retrospective input interval. */
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import type { openingTempo } from '../../../../scripts/bots/smart-tempo-comparison';
import { firstBidStaleness, groupStaleBids, tempoStaleness } from '../../../../scripts/bots/smart-tempo-staleness';
import { HOUR, xor } from '../../../../scripts/bots/smart-validation-replay';

const at = 24 * HOUR;
const books = {
  timestamps: [at - HOUR, at, at + HOUR],
  xorReserves: [9900n, 9900n, 9900n],
  tokenReserves: [9000n, 10000n, 5000n],
};
const terms = { fee: 8n, rate: 0n, low: 80n, high: 300n };
const trace: Parameters<typeof firstBidStaleness>[0] = {
  startMs: 0,
  phase: 0,
  panel: 'older',
  arm: 'tempo',
  scenario: 'delay',
  events: [{ at, side: 'buy', action: 'submit', input: '100', fee: '8', minimum: '99' }],
  decisions: [{ at, action: 'opening', prior: '89', admitted: true }],
  failed: [{ quotedAt: at, timestamp: at + HOUR, side: 'buy', reason: 'slippage', fee: xor(8n) }],
  fills: [],
};
const start: Parameters<typeof firstBidStaleness>[1] = {
  startUtc: new Date(0).toISOString(),
  phase: 0,
  baseline: { outcome: 'idle', bid: null, purchase: null },
  candidate: { outcome: 'failed', bid: { at, xor: xor(100n), minimumDai: xor(99n) }, purchase: null },
};

it('checks all three hourly quotes and distinguishes a stale bid from an entire stale interval', () => {
  const first = firstBidStaleness(trace, start, books, terms);
  expect(first).toMatchObject({
    priorIdle: true,
    input: '100',
    low: '80',
    high: '300',
    priorQuote: '89',
    minimum: '99',
    actualQuote: '49',
    allStale: true,
  });
  const marginal = { ...books, tokenReserves: [9000n, 10000n, 9900n] };
  expect(firstBidStaleness(trace, start, marginal, terms)).toMatchObject({ actualQuote: '98', allStale: false });
  expect(() => firstBidStaleness(trace, start, { ...books, tokenReserves: [9000n, 10000n, 10000n] }, terms)).toThrow(
    /meet the minimum/
  );
  expect(() => firstBidStaleness(trace, start, { ...books, tokenReserves: [8000n, 10000n, 5000n] }, terms)).toThrow(
    /preceding quote/
  );
});

it('counts the first failed bid despite a successful retry and excludes a later failed buy after a success', () => {
  const later = at + 2 * HOUR;
  expect(firstBidStaleness({ ...trace, fills: [{ quotedAt: later }] }, start, books, terms)).toMatchObject({
    quoteUtc: new Date(at).toISOString(),
  });
  const after = {
    ...trace,
    fills: [{ quotedAt: at }],
    failed: [{ ...trace.failed[0], quotedAt: later, timestamp: later + HOUR }],
  };
  const filled = { ...start, candidate: { ...start.candidate, outcome: 'filled' as const } };
  expect(firstBidStaleness(after, filled, books, terms)).toBeNull();
  expect(() => firstBidStaleness(after, start, books, terms)).toThrow();
  expect(() => firstBidStaleness(trace, start, books, { ...terms, fee: 9n })).toThrow(/mismatched/);
  expect(() => firstBidStaleness(trace, start, books, { ...terms, low: 101n })).toThrow(/interval/);
});

it('reports distinct quote hours and newly activated former idles separately', () => {
  const first = firstBidStaleness(trace, start, books, terms)!;
  const another = firstBidStaleness(
    { ...trace, startMs: at, phase: 1 },
    { ...start, startUtc: new Date(at).toISOString(), phase: 1, baseline: start.candidate },
    books,
    terms
  )!;
  expect(groupStaleBids([first, another])).toMatchObject({
    priorIdle: 1,
    failedFirst: 2,
    quoteHours: 1,
    allStale: 2,
    groups: [{ quoteUtc: new Date(at).toISOString(), priorIdle: 1, failedFirst: 2, allStale: 2 }],
  });
});

it('accounts for every paid failed first bid on the accepted daily delay calendar exactly once', () => {
  const report = tempoStaleness();
  const { arrival }: { arrival: ReturnType<typeof openingTempo> } = JSON.parse(
    readFileSync('docs/reports/smart-tempo/openings.json', 'utf8')
  );
  const daily = arrival.find((r) => r.scenario === 'delay' && r.daily)!;
  const failed = daily.starts.filter((r) => r.candidate.outcome === 'failed');
  expect(report.accepted).toBe(117);
  expect(report.rows.map((r) => r.startUtc)).toEqual(failed.map((s) => s.startUtc));
  expect(report.priorIdle).toBe(failed.filter((r) => r.baseline.outcome === 'idle').length);
  expect(report.quoteHours).toBe(new Set(failed.map((r) => r.candidate.bid!.at)).size);
  expect(report.groups.reduce((n, r) => n + r.failedFirst, 0)).toBe(failed.length);
  expect(report.groups.reduce((n, r) => n + r.allStale, 0)).toBe(report.allStale);
}, 30000);
