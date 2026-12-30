// @vitest-environment node
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { scenarios } from '../../../../scripts/bots/smart-grants';
import { grantSummaryCsv, summarizeGrants } from '../../../../scripts/bots/smart-grants-summary';

vi.unmock('@/lib/substrate/sdk/assets/consts');

const initial = {
  policy: 'smart-v11',
  startUtc: '',
  grantHours: '336',
  review: 'accepted',
  scoredHours: '168',
  quoteMinute: '0',
  scenario: 'direct',
  exitDepthPercent: '100',
  impactLimit: '4',
  failedSwaps: '0',
  failedFeesXor: '0',
  missedCloses: '0',
  pending: 'false',
  cashChangeXor: '0',
  heldDai: '0',
  markedChangeXor: '0',
  cashLoss: 'false',
  markedLoss: 'false',
  drawdownPercent: '0',
  fills: '0',
  roundTrips: '0',
  losingTrips: '0',
  networkFeesXor: '0',
  poolFeesXor: '0',
};
const header = Object.keys(initial).join(',');

/** Build all relevant rows for a synthetic start, including the shortened and full scores. */
function rows(hour: number, fields: Partial<typeof initial> = {}, daily = false) {
  const startUtc = new Date(Date.UTC(2026, 0, 1) + hour * 3_600_000).toISOString();
  const entry = { ...initial, startUtc, ...fields };
  if (entry.review !== 'accepted')
    return [
      Object.values(entry)
        .map((v, i) => (i < 4 ? v : ''))
        .join(','),
    ];
  return ['168', '336'].flatMap((scoredHours) =>
    scenarios
      .filter((s) => daily || s === 'direct')
      .map((s) => {
        const exitDepthPercent = String(typeof s === 'number' ? s : 100);
        return Object.values({
          ...entry,
          scoredHours,
          scenario: typeof s === 'number' ? 'thin-exit' : s,
          exitDepthPercent,
        }).join(',');
      })
  );
}

describe('Smart grant history summary', () => {
  it('keeps v14 pending orders separate from admitted and refused control sessions on the same start', () => {
    const csv = [
      header,
      ...rows(0, { policy: 'smart-v12', review: 'impact-limit' }),
      ...rows(0, { policy: 'smart-v13' }),
      ...rows(0, { policy: 'smart-v14', pending: 'true' }),
    ].join('\n');
    const summary = summarizeGrants('hourly', csv);
    for (const mode of ['hourly', 'nonoverlap']) {
      for (const hours of [168, 336]) {
        const group = summary.filter((entry) => entry.mode === mode && entry.scoredHours === hours);
        expect(group).toMatchObject([
          { policy: 'smart-v12', accepted: 0, refused: 1, idle: 0, pending: 0 },
          { policy: 'smart-v13', accepted: 1, refused: 0, idle: 1, pending: 0 },
          { policy: 'smart-v14', accepted: 1, refused: 0, idle: 0, pending: 1 },
        ]);
      }
    }
  });

  it('keeps exact cash, marks and fees and separates inactivity from failed or pending orders', () => {
    const csv = [
      header,
      ...rows(0),
      ...rows(1, { pending: 'true' }),
      ...rows(2, {
        cashLoss: 'true',
        markedLoss: 'true',
        failedSwaps: '2',
        missedCloses: '3',
        drawdownPercent: '4.01',
        failedFeesXor: '0.400000000000000003',
        networkFeesXor: '0.400000000000000003',
        cashChangeXor: '-0.400000000000000003',
        markedChangeXor: '-0.400000000000000003',
      }),
      ...rows(3, {
        cashLoss: 'true',
        cashChangeXor: '-1.999999999999999999',
        markedChangeXor: '0.400000000000000007',
        heldDai: '8.123456789012345678',
        fills: '1',
        networkFeesXor: '0.100000000000000001',
        poolFeesXor: '0.011',
        drawdownPercent: '20.01',
      }),
      ...rows(4, { review: 'impact-limit' }),
    ].join('\r\n');
    const summary = summarizeGrants('hourly', csv);
    expect(summary[0]).toMatchObject({
      mode: 'hourly',
      policy: 'smart-v11',
      scoredHours: 168,
      scenario: 'direct',
      exitDepthPercent: 100,
      reviews: 5,
      accepted: 4,
      refused: 1,
      idle: 1,
      zeroFills: 3,
      pending: 1,
      failedSessions: 1,
      failedSwaps: 2,
      missedCloses: 3,
      fills: 1,
      roundTrips: 0,
      unsold: 1,
      heldDai: '8.123456789012345678',
      cashLoss: 2,
      markedLoss: 1,
      meanCashChangeXor: '-0.6',
      meanMarkedChangeXor: '0.000000000000000001',
      maxDDPct: '20.01',
      meanDDPct: '6.005',
      networkFeesXor: '0.500000000000000004',
      poolFeesXor: '0.011',
      failedFeesXor: '0.400000000000000003',
      totalFeesXor: '0.511000000000000004',
    });
    expect(summary[1]).toMatchObject({ scoredHours: 336, accepted: 4, refused: 1 });
    expect(summary[2]).toMatchObject({
      mode: 'nonoverlap',
      refused: 1,
      accepted: 0,
      meanDDPct: '',
      maxDDPct: '',
      meanCashChangeXor: '',
    });
  });

  it('selects every 336th start from the end of each panel before screening reviews', () => {
    const history = Array.from({ length: 338 }, (_, i) =>
      rows(i, { review: i === 337 || i === 1 ? 'impact-limit' : 'accepted' })
    ).flat();
    const csv = [header, ...rows(2048, { fills: '4', roundTrips: '2', losingTrips: '1' }), ...history].join('\n');
    const summary = summarizeGrants('hourly', csv);
    expect(summary[1]).toMatchObject({ mode: 'hourly', reviews: 339, refused: 2, idle: 336 });
    expect(summary[3]).toMatchObject({
      mode: 'nonoverlap',
      scoredHours: 336,
      reviews: 3,
      refused: 2,
      accepted: 1,
      idle: 0,
      fills: 4,
      roundTrips: 2,
      losingTrips: 1,
    });
  });

  it('detects optional hourly depths and rejects incomplete paired outcomes', () => {
    const policy = 'smart-v12';
    const direct = rows(0, { policy });
    const stressed = rows(0, { policy, fills: '1', heldDai: '5', cashChangeXor: '-1', cashLoss: 'true' }).map((s) =>
      s.replace(',direct,100,', ',thin-exit,12,')
    );
    const rejected = rows(1, { policy, review: 'impact-limit' });
    const summary = summarizeGrants('hourly', [header, ...direct, ...stressed, ...rejected].join('\n'));
    expect(summary).toHaveLength(8);
    expect(summary[0]).toMatchObject({ policy, scenario: 'direct', refused: 1, idle: 1, cashLoss: 0 });
    expect(summary[1]).toMatchObject({
      policy,
      scenario: 'thin-exit',
      exitDepthPercent: 12,
      refused: 1,
      accepted: 1,
      unsold: 1,
      cashLoss: 1,
    });
    expect(summary[7]).toMatchObject({ mode: 'nonoverlap', refused: 1, accepted: 0, exitDepthPercent: 12 });
    expect(() => summarizeGrants('hourly', [header, ...direct, stressed[0]].join('\n'))).toThrow(/Incomplete/);
    expect(() =>
      summarizeGrants('hourly', [header, ...direct, ...stressed, ...rows(1, { policy })].join('\n'))
    ).toThrow(/Incomplete/);
  });

  it.each([
    ['smart-v13', 'smart-v14'],
    ['smart-v14', 'smart-v15'],
    ['smart-v15', 'smart-v16'],
    ['smart-v16', 'smart-v17'],
    ['smart-v17', 'smart-v18'],
    ['smart-v18', 'smart-v19'],
    ['smart-v19', 'smart-v20'],
    ['smart-v20', 'smart-v21'],
    ['smart-v21', 'smart-v22'],
  ])(
    'keeps %s and %s paired across stress and week-one outcomes, including failed and pending orders',
    (base, next) => {
      const pair = [base, next];
      const before = rows(0, { policy: pair[0] });
      const after = rows(0, { policy: pair[1] });
      const filled = rows(0, { policy: pair[1], fills: '2', roundTrips: '1' });
      const thin = [...before, ...after].map((row) => row.replace(',direct,100,', ',thin-exit,14,'));
      const summary = summarizeGrants('hourly', [header, ...before, after[0], filled[1], ...thin].join('\n'), pair);
      const active = summary.filter((row) => row.activity === 'newly-active' && row.policy === pair[1]);
      expect(active.map(({ accepted, idle }) => [accepted, idle])).toEqual([
        [1, 1],
        [1, 1],
        [1, 0],
        [1, 1],
      ]);
      const csv = [
        header,
        ...before,
        ...rows(0, { policy: pair[1], failedSwaps: '1' }),
        ...rows(1, { policy: pair[0], pending: 'true' }),
        ...rows(1, { policy: pair[1] }),
        ...pair.flatMap((policy) => rows(2, { policy, review: 'impact-limit' })),
      ].join('\n');
      const groups = summarizeGrants('hourly', csv, pair);
      expect(groups.filter((r) => r.accepted).map((r) => r.activity)).toEqual([
        ...Array(4).fill('newly-active'),
        ...Array(4).fill('newly-idle'),
      ]);
      expect(groups.every((r) => r.refused === 0)).toBe(true);
    }
  );

  it('rejects mismatched admissions, limits and invalid pairs', () => {
    const pair = ['smart-v13', 'smart-v14'];
    const first = [header, ...rows(0, { policy: pair[0] })];
    const second = { policy: pair[1] };
    for (const override of [{ review: 'impact-limit' }, { impactLimit: '5' }]) {
      const csv = [...first, ...rows(0, { ...second, ...override })].join('\n');
      expect(() => summarizeGrants('hourly', csv, pair)).toThrow(/Unmatched/);
    }
    expect(() => summarizeGrants('hourly', first.join('\n'), pair)).toThrow(/Unknown/);
    expect(() => summarizeGrants('hourly', first.join('\n'), [pair[0], pair[0]])).toThrow(/distinct/);
  });

  it('combines daily and hourly results without merging policies, depths, durations or refused starts', () => {
    const dir = mkdtempSync(join(tmpdir(), 'smart-grants-'));
    try {
      const daily = join(dir, 'daily.csv'),
        hourly = join(dir, 'hourly.csv');
      writeFileSync(
        daily,
        [header, ...rows(0, {}, true), ...rows(0, { policy: 'smart-v10', review: 'impact-limit' })].join('\n')
      );
      writeFileSync(hourly, [header, ...rows(0)].join('\n'));
      const csv = grantSummaryCsv(['--daily', daily, '--hourly', hourly]);
      const lines = csv.trimEnd().split('\n');
      expect(lines).toHaveLength(1 + 4 * scenarios.length + 4);
      expect(lines.filter((s) => s.startsWith('mode,'))).toHaveLength(1);
      expect(lines.some((s) => s.startsWith('daily,smart-v10,336,thin-exit,13,1,1,0,'))).toBe(true);
      expect(lines.some((s) => s.startsWith('daily,smart-v11,168,thin-exit,14,1,0,1,'))).toBe(true);
      writeFileSync(hourly, [header, ...rows(0), ...rows(0, { policy: 'smart-v12' })].join('\n'));
      expect(grantSummaryCsv(['--pair', 'smart-v11,smart-v12', '--hourly', hourly])).toContain(
        'hourly,both-idle,smart-v12,336,direct,100,1,0,1,1,'
      );
      expect(() => grantSummaryCsv(['--daily', daily, '--daily', daily])).toThrow(/duplicate/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects duplicates, missing horizons or policies, time gaps and invalid amounts', () => {
    const invalid = [
      [...rows(0), ...rows(0)],
      [rows(0)[0]],
      [...rows(0), ...rows(0, { review: 'impact-limit' })],
      [...rows(0), ...rows(1), ...rows(0, { policy: 'smart-v9' })],
      [...rows(0), ...rows(2)],
      rows(0, { cashLoss: 'true' }),
      rows(0, { fills: '2.5' }),
      rows(0, { pending: 'no' }),
      rows(0, { heldDai: '0.0000000000000000001' }),
      rows(0, { failedFeesXor: '0.1' }),
      rows(0, { quoteMinute: '15' }),
    ];
    for (const bad of invalid) expect(() => summarizeGrants('hourly', [header, ...bad].join('\n'))).toThrow();
    expect(() => grantSummaryCsv(['--latest', 'latest.csv'])).toThrow(/mode/);
  });
});
