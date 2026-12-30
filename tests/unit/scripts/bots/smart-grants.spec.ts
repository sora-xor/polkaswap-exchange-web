// @vitest-environment node
import { readFileSync } from 'node:fs';
import { beforeAll, describe, it, expect, vi } from 'vitest';
import { toCodec } from '@/features/bot-trading/amounts';
import { forwardGrantExits, grantStudy, scenarios } from '../../../../scripts/bots/smart-grants';
import { useGrantReplays } from './fixtures/smart-grant-replays';
import type { StudyResults } from './fixtures/smart-grant-replay-worker';

vi.unmock('@/lib/substrate/sdk/assets/consts');

describe('historical 14-day Smart grants', () => {
  const replayRecent = useGrantReplays('recent', 5);
  const archives = [
    { flag: '--twelve', version: 'v12', policies: ['smart-v10', 'smart-v11', 'smart-v12'] },
    { flag: '--thirteen', version: 'v13', policies: ['smart-v11', 'smart-v12', 'smart-v13'] },
    { flag: '--fourteen', version: 'v14', policies: ['smart-v12', 'smart-v13', 'smart-v14'] },
    { flag: '--fifteen', version: 'v15', policies: ['smart-v13', 'smart-v14', 'smart-v15'] },
    { flag: '--sixteen', version: 'v16', policies: ['smart-v14', 'smart-v15', 'smart-v16'] },
    { flag: '--seventeen', version: 'v17', policies: ['smart-v15', 'smart-v16', 'smart-v17'] },
    { flag: '--eighteen', version: 'v18', policies: ['smart-v16', 'smart-v17', 'smart-v18'] },
    { flag: '--nineteen', version: 'v19', policies: ['smart-v17', 'smart-v18', 'smart-v19'] },
    { flag: '--twenty', version: 'v20', policies: ['smart-v18', 'smart-v19', 'smart-v20'] },
    { flag: '--twenty-one', version: 'v21', policies: ['smart-v19', 'smart-v20', 'smart-v21'] },
  ];
  const comparisons = new Map<string, StudyResults['recent']>();
  let rows: StudyResults['recent'];
  beforeAll(async () => {
    const results = await replayRecent([[], ...archives.map(({ flag }) => [flag]).reverse()]);
    rows = results[0];
    archives.forEach(({ flag }, i) => comparisons.set(flag, results[archives.length - i]));
  }, 30000);
  it('matches the recorded timing panel including all open balances, fees and failed attempts', () => {
    const fields = Object.keys(rows[0]) as (keyof (typeof rows)[number])[];
    const lines = [fields.join(','), ...rows.map((row) => fields.map((field) => row[field] ?? '').join(','))];
    expect(lines.join('\n') + '\n').toBe(readFileSync('docs/reports/bots-smart-v22-recent.csv', 'utf8'));
  });
  it('matches the forward comparison to all seven candidate exits in the complete timing panel', () => {
    const expected = rows.filter(
      (row) =>
        row.policy === 'smart-v22' &&
        row.scoredHours === 336 &&
        row.quoteMinute === 0 &&
        (row.scenario === 'direct' || row.scenario === 'thin-exit')
    );
    expect(expected).toHaveLength(7);
    expect(forwardGrantExits('twenty-two')).toEqual(expected);
    expect(() => forwardGrantExits('invalid' as never)).toThrow(/cohort/);
  });
  it('reports both start times, four quote offsets and all stressed paths, with the real expiry', () => {
    expect(() => grantStudy('--days=7').next()).toThrow(/Expected/);
    expect(rows).toHaveLength(3 * 2 * 4 * scenarios.length);
    expect([...new Set(rows.map((row) => row.policy))]).toEqual(['smart-v20', 'smart-v21', 'smart-v22']);
    expect(rows.every((row) => row.grantHours === 336 && row.review === 'accepted')).toBe(true);
    const direct = comparisons
      .get('--thirteen')!
      .filter((row) => row.policy === 'smart-v11' && row.scenario === 'direct');
    expect(direct.map((row) => [row.scoredHours, row.quoteMinute, row.fills])).toEqual([
      [168, 0, 4],
      [168, 15, 4],
      [168, 30, 2],
      [168, 45, 2],
      [336, 0, 10],
      [336, 15, 10],
      [336, 30, 8],
      [336, 45, 8],
    ]);
    expect(direct[0]).toMatchObject({
      startUtc: '2026-12-09T07:00:00.000Z',
      cashChangeXor: '0.07547700928569331',
      heldDai: '0',
      roundTrips: 2,
      losingTrips: 0,
    });
    expect(direct[4]).toMatchObject({
      startUtc: '2026-12-02T07:00:00.000Z',
      cashChangeXor: '1.557712067552747454',
      heldDai: '0',
      roundTrips: 5,
      drawdownPercent: '3.02',
    });
  });
  it('closes the near-half-backed repeat at the quarter-hour quote without using the expiry allowance', () => {
    const result = comparisons
      .get('--nineteen')!
      .find(
        (row) =>
          row.policy === 'smart-v19' && row.scoredHours === 336 && row.quoteMinute === 15 && row.scenario === 'direct'
      );
    expect(result).toMatchObject({
      fills: 6,
      roundTrips: 3,
      losingTrips: 0,
      heldDai: '0',
      cashChangeXor: '0.673120435559376199',
      drawdownPercent: '2.59',
    });
  });
  it('settles all three v22 purchases at the 45-minute quote after paying all six fees', () => {
    const result = rows.find(
      (row) =>
        row.policy === 'smart-v22' && row.scoredHours === 336 && row.quoteMinute === 45 && row.scenario === 'direct'
    );
    expect(result).toMatchObject({
      fills: 6,
      roundTrips: 3,
      losingTrips: 0,
      heldDai: '0',
      networkFeesXor: '0.600123675538243956',
      cashChangeXor: '0.865720623969449789',
      drawdownPercent: '2.53',
    });
  });
  it.each([
    'smart-v12',
    'smart-v13',
    'smart-v14',
    'smart-v15',
    'smart-v16',
    'smart-v17',
    'smart-v18',
    'smart-v19',
    'smart-v20',
    'smart-v21',
    'smart-v22',
  ])('compares every %s quote with v11 on the same observation clock and fee schedule', (policy) => {
    const source = [rows, ...comparisons.values()].find((sample) => sample.some((row) => row.policy === policy))!;
    const clock = (sample: typeof rows, policy: string) =>
      sample
        .filter((row) => row.policy === policy)
        .map((row) => [
          row.startUtc,
          row.scoredHours,
          row.quoteMinute,
          row.scenario,
          row.exitDepthPercent,
          row.inclusionMinutes,
        ]);
    expect(clock(source, policy)).toEqual(clock(comparisons.get('--thirteen')!, 'smart-v11'));
    for (const row of source.filter((row) => row.policy === policy)) {
      const expected = BigInt(row.fills + (row.failedSwaps ?? 0)) * 100020612589707326n;
      if (row.scenario !== 'fee-rise') expect(BigInt(toCodec(row.networkFeesXor, 18))).toBe(expected);
    }
  });
  it('runs optional hourly stresses beside their direct control on both horizons', () => {
    const depths = [10, 11, 12, 13, 14, 15, 25, 50, 75];
    const grants = grantStudy('--hourly', '--exit-depth=' + depths.join(','));
    for (const policy of ['smart-v20', 'smart-v21', 'smart-v22']) {
      for (const scoredHours of [168, 336]) {
        const control = grants.next().value;
        if (!control || !('scenario' in control)) throw new Error('Missing hourly control');
        expect(control).toMatchObject({ policy, scoredHours, scenario: 'direct', exitDepthPercent: 100 });
        for (const exitDepthPercent of depths) {
          expect(grants.next().value).toMatchObject({
            policy,
            scoredHours,
            scenario: 'thin-exit',
            exitDepthPercent,
            startUtc: control.startUtc,
            impactLimit: control.impactLimit,
          });
        }
      }
    }
    for (const value of [
      '--exit-depth=50,50',
      '--exit-depth=14,14',
      '--exit-depth=16',
      '--exit-depth=10.1',
      '--exit-depth=',
    ]) {
      expect(() => grantStudy('--hourly', value).next()).toThrow(/depth/);
    }
    expect(() => grantStudy('--daily', '--exit-depth=14').next()).toThrow(/hourly/);
  });
  it('keeps the earlier launch study selectable without changing the default comparison', () => {
    const prior = grantStudy('--hourly', '--eleven');
    for (const policy of ['smart-v9', 'smart-v10', 'smart-v11']) {
      for (const scoredHours of [168, 336]) {
        expect(prior.next().value).toMatchObject({ policy, scoredHours, scenario: 'direct' });
      }
    }
  });
  it.each(archives)(
    'reproduces the archived $version cohort including optional liquidity shocks',
    ({ flag, version, policies }) => {
      const prior = comparisons.get(flag)!;
      const following = archives[archives.findIndex((entry) => entry.flag === flag) + 1];
      const next = following ? comparisons.get(following.flag)! : rows;
      const [header, ...recorded] = readFileSync('docs/reports/bots-smart-' + version + '-recent.csv', 'utf8')
        .trimEnd()
        .split('\n');
      const fields = header.split(',');
      expect(prior.map((row) => fields.map((key) => row[key as keyof typeof row] ?? '').join(','))).toEqual(recorded);
      expect([...new Set(prior.map((row) => row.policy))]).toEqual(policies);
      expect(prior.filter((r) => r.policy !== policies[0])).toEqual(next.filter((r) => policies.includes(r.policy)));
      if (flag === '--twelve')
        expect(
          prior.find(
            (r) =>
              r.policy === 'smart-v10' &&
              r.scoredHours === 168 &&
              r.quoteMinute === 0 &&
              r.scenario === 'competing-inclusion'
          )
        ).toMatchObject({ failedSwaps: 4 });
      const grants = grantStudy('--hourly', flag, '--exit-depth=10,13,14,15');
      for (const policy of policies) {
        for (const scoredHours of [168, 336]) {
          for (const exitDepthPercent of [100, 10, 13, 14, 15]) {
            expect(grants.next().value).toMatchObject({ policy, scoredHours, exitDepthPercent });
          }
        }
      }
      expect(() => grantStudy('--hourly', '--eleven', flag).next()).toThrow(/cohort/);
      expect(() => grantStudy('--hourly', '--exit-depth=10', '--exit-depth=13').next()).toThrow(/depth/);
    }
  );
  it('avoids repeated charges after a failed opening but never invents proceeds for missed sales', () => {
    const result = (scenario: string) =>
      comparisons
        .get('--thirteen')!
        .find(
          (row) =>
            row.policy === 'smart-v11' && row.scoredHours === 168 && row.quoteMinute === 0 && row.scenario === scenario
        );
    expect(result('competing-quote')).toMatchObject({ failedSwaps: 0, fills: 0, cashChangeXor: '0' });
    for (const name of ['failed-buy', 'competing-inclusion']) {
      expect(result(name)).toMatchObject({
        failedSwaps: 1,
        failedFeesXor: '0.100020612589707326',
        fills: 0,
        cashChangeXor: '-0.100020612589707326',
      });
    }
    expect(result('failed-sell')).toMatchObject({
      failedSwaps: 1,
      roundTrips: 0,
      fills: 1,
      heldDai: '7.61426775812773805',
      markedLoss: true,
    });
    expect(result('fee-rise')).toMatchObject({ fills: 0, failedFeesXor: '0' });
    expect(result('missed-close')).toMatchObject({
      missedCloses: 1,
      roundTrips: 0,
      fills: 1,
      heldDai: '7.225599319013764826',
    });
  });
  it.each(['--daily', '--hourly'])('pairs %s scores at one starting instant with the same launch cap', (mode) => {
    const grants = grantStudy(mode);
    const count = mode === '--daily' ? scenarios.length : 1;
    const first = grants.next().value;
    for (let i = 1; i < count; i++) grants.next();
    const second = grants.next().value;
    if (!first || !('scenario' in first)) throw new Error('Missing historical start');
    expect(first.scoredHours).toBe(168);
    expect(second).toMatchObject({
      policy: first.policy,
      scoredHours: 336,
      startUtc: first.startUtc,
      scenario: 'direct',
      impactLimit: first.impactLimit,
    });
  });
});
