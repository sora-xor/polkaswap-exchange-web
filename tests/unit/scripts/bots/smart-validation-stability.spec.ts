// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { stabilityReport, stabilitySource } from '../../../../scripts/bots/smart-validation-stability';

vi.unmock('@/lib/substrate/sdk/assets/consts');

/** Read only real policy files. The baseline and perturbed replay use the pinned reserve archive. */
function source(file: string) {
  return readFileSync('src/features/bot-trading/' + file + '.ts', 'utf8');
}

describe('Smart v22 one-factor sensitivity', () => {
  it('rejects unknown trials, duplicates, stale code and the wrong module before a replay', () => {
    expect(() => stabilityReport([])).toThrow(/trial/);
    expect(() => stabilityReport([1, 1])).toThrow(/trial/);
    expect(() => stabilityReport([24])).toThrow(/trial/);
    expect(() => stabilitySource(-1, '')).toThrow(/trial/);
    expect(() => stabilitySource(0, source('quote-target'))).toThrow(/digest/);
    expect(() => stabilitySource(0, source('frontier-order') + ' ')).toThrow(/digest/);
  });

  it('changes one v22 condition at a time in symmetric pairs, retaining previous policies and the absolute exit ceiling', () => {
    const front = source('frontier-order'),
      repeat = source('resilient-order'),
      sale = source('quote-target');
    for (const [i, file, base, small, large] of [
      [0, front, 8720, 1, 10],
      [4, front, 250, 5, 25],
      [8, front, 478, 2, 10],
      [12, repeat, 96, 2, 12],
      [16, repeat, 60, 2, 12],
      [20, sale, 400, 5, 25],
    ] as const) {
      for (const [offset, delta] of [-large, -small, small, large].entries()) {
        const v = base + delta;
        const change = stabilitySource(i + offset, file);
        expect(change).toMatchObject({ base, delta, value: v });
        const original =
          i === 0 || i === 8
            ? change.revised.replace("policy === 'smart-v22' ? " + v + 'n : ', '')
            : i === 4
              ? change.revised.replace(
                  "policy === 'smart-v22' && opening && regime.delayBps > " + v + 'n ? regime.delayBps - ' + v + 'n',
                  "policy === 'smart-v22' && opening && regime.delayBps > 250n ? regime.delayBps - 250n"
                )
              : i === 20
                ? change.revised.replace(
                    "(policy === 'smart-v22' ? " + v + 'n : 400n) || impact > SMART_SALE_LIMIT_BPS',
                    '400n || impact > SMART_SALE_LIMIT_BPS'
                  )
                : change.revised.replace(
                    "momentum.rebound === 'smart-v22' &&\n    remainingMs > " + v + ' * HOUR',
                    "momentum.rebound === 'smart-v22' &&\n    remainingMs > " + base + ' * HOUR'
                  );
        expect(original).toBe(file);
      }
    }
  });

  it('reproduces daily and disjoint controls and moves actual replay outcomes in a private process', () => {
    const before = source('frontier-order');
    const {
      control,
      variants: [trial],
    } = stabilityReport([0]);
    expect(source('frontier-order')).toBe(before);
    expect(control.groups).toHaveLength(6);
    expect(control.groups[0]).toMatchObject({
      cohort: 'daily',
      depth: 100,
      accepted: 117,
      rejected: 60,
      changed: 0,
      idle: 0,
      fills: 456,
      cashLosses: 0,
      maxDDPct: '4.22',
      meanCashChangeXor: '0.385355157789370625',
    });
    expect(control.groups[1]).toMatchObject({ depth: 43, unsold: 9, cashLosses: 15, losingTrips: 6, maxDDPct: '6.24' });
    expect(control.groups[2]).toMatchObject({
      depth: 14,
      unsold: 41,
      cashLosses: 76,
      losingTrips: 35,
      meanCashChangeXor: '-0.281906915776759397',
      maxDDPct: '12.8',
    });
    expect(control.groups.slice(3).every((g) => g.cohort === 'disjoint' && g.accepted === 10 && g.rejected === 4)).toBe(
      true
    );
    expect(control.latest.map((r) => [r.minute, r.result.cashChangeXor])).toEqual([
      [0, '0.763861671465102738'],
      [15, '0.640394061233834066'],
      [30, '0.763861671465102738'],
      [45, '0.865720623969449789'],
    ]);
    expect(trial).toMatchObject({ factor: 'cashFloorBps', base: 8720, delta: -10, value: 8710 });
    expect(trial.groups[0]).toMatchObject({
      accepted: 117,
      rejected: 60,
      changed: 95,
      better: 81,
      worse: 14,
      meanCashChangeXor: '0.387343054212746306',
      maxDDPct: '4.23',
    });
    expect(trial.rowsSha256).not.toBe(control.rowsSha256);
  }, 60000);
});
