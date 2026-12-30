// @vitest-environment node
/** Check the policy adapter on previous development results and synthetic counterexamples. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { InventoryRow } from '../../../../scripts/bots/smart-recovery-checks';
import { timingContrast, timingCriteria, timingParticipation } from '../../../../scripts/bots/smart-timing-comparison';

const path = 'docs/reports/smart-anchor/';
const prior = readFileSync(path + 'grants.csv', 'utf8');
const current = prior.replaceAll(',anchor,', ',timing,');

/** Duplicate only the archived anchor arm as the candidate to exercise exact accounting without a market replay. */
function sameInventory(): InventoryRow[] {
  const [head, ...lines] = readFileSync(path + 'inventory.csv', 'utf8')
    .trimEnd()
    .split('\n');
  const keys = head.split(',').slice(4);
  return lines.flatMap((line) => {
    const [startUtc, phase, scenario, arm, ...values] = line.split(',');
    const metrics = Object.fromEntries(keys.map((key, i) => [key, Number(values[i])])) as InventoryRow['metrics'];
    return (arm === 'anchor' ? ['anchor', 'timing'] : [arm]).map((arm) => ({
      startUtc,
      phase: Number(phase),
      scenario,
      arm,
      metrics: { ...metrics },
    }));
  });
}

/** Exact one-unit improvement in direct cash, strict reductions on the two delayed schedules. */
function improved() {
  const base = {
    idle: 2,
    fills: 16,
    cashCodec: '1000000000000000000',
    markedCodec: '-1',
    failures: 4,
    feeOnly: 2,
    worstBps: 1514,
    open: 1,
  };
  return ['direct', 'delay', 'delayHalf'].flatMap((scenario) =>
    [false, true].map((daily) => ({
      scenario,
      daily,
      anchor: { ...base },
      timing: {
        ...base,
        ...(scenario === 'direct' ? { fills: 18, cashCodec: '1000000000000000001' } : { failures: 3 }),
        ...(scenario === 'delayHalf' && { worstBps: 1513 }),
      },
    }))
  );
}

describe('timing study compared with anchor', () => {
  it('retains both calendars and identifies an exact one-unit change from idle to filled', () => {
    const inventory = sameInventory();
    const target = inventory.find((r) => r.arm === 'timing' && !r.phase && r.scenario === 'direct' && r.metrics.idle)!;
    const start = [target.startUtc, 'older', 0, 'direct', 'timing', 'accepted'].join(',');
    const changed = current.replace(
      start + ',0,0,0,0,0,0,false,0,false',
      start + ',0.000000000000000001,0.000000000000000001,0.2,120,2,0,false,0,false'
    );
    Object.assign(target.metrics, { idle: 0, positions: 1, recovered: 1 });
    const rows = timingParticipation(changed, inventory);
    expect(rows).toHaveLength(20);
    for (const r of rows) {
      expect(r.scheduled).toBe(r.daily ? 177 : 14);
      expect(r.accepted + r.refused).toBe(r.scheduled);
      expect(r).not.toHaveProperty('recovery');
      expect(r.sharedFills.timing).toEqual(r.sharedFills.anchor);
      expect(r.newlyIdle.starts).toEqual([]);
      if (r.scenario === 'direct') {
        expect(r.regained).toMatchObject({
          count: 1,
          starts: [target.startUtc],
          anchor: { idle: 1 },
          timing: { fills: 2, cashCodec: '1' },
        });
        expect(r.formerlyIdle.timing.filled).toBe(1);
        expect(BigInt(r.timing.cashCodec) - BigInt(r.anchor.cashCodec)).toBe(1n);
      } else expect(r.timing).toEqual(r.anchor);
    }
  });
  it('rejects mislabeled or unmatched inputs', () => {
    expect(() => timingParticipation(prior, sameInventory())).toThrow('Unexpected policy');
    expect(() => timingParticipation(current, [], prior)).toThrow('Unmatched inventory');
    expect(() => timingContrast(current, current)).toThrow('Unexpected policy');
    expect(() => timingContrast(current.replace(',control,accepted,', ',control,changed,'), prior)).toThrow(
      'Different control'
    );
  });
  it('retains matched primary and overlapping outcomes with the same baseline', () => {
    const rows = timingContrast(current, prior);
    expect(rows).toHaveLength(10);
    for (const r of rows) {
      expect(r.primary.candidate).toEqual(r.primary.baseline);
      expect(r.primary.baseline.grants).toBe(14);
      expect(r.phases).toHaveLength(14);
      expect(r.phases.every((p) => p.meanCashXor === '0' && p.failures === 0)).toBe(true);
      expect(r.cash.map((p) => p.draws)).toEqual([10000, 10000, 10000, 10000]);
    }
  }, 60000);
  it('requires complete unique pairs and compares exact signed amounts', () => {
    const rows = improved();
    expect(timingCriteria(rows).passed).toBe(true);
    expect(() => timingCriteria(rows.slice(1))).toThrow();
    expect(() => timingCriteria([...rows.slice(1), rows[1]])).toThrow();
  });
  it('cannot offset a failed condition on either calendar with another result', () => {
    for (const daily of [true, false]) {
      for (const [scenario, change, key] of [
        ['delayHalf', { worstBps: 1514 }, 'combinedDrawdown'],
        ['delay', { worstBps: 1515 }, 'drawdown'],
        ['delay', { failures: 4 }, 'failures'],
        ['delayHalf', { feeOnly: 3 }, 'feeOnly'],
        ['delay', { cashCodec: '999999999999999999' }, 'cash'],
        ['direct', { markedCodec: '-2' }, 'marked'],
        ['delayHalf', { open: 2 }, 'unsold'],
        ['direct', { fills: 16 }, 'moreFills'],
        ['direct', { cashCodec: '1000000000000000000' }, 'moreCash'],
        ['direct', { idle: 3 }, 'idle'],
      ] as const) {
        const rows = improved();
        Object.assign(rows.find((r) => r.scenario === scenario && r.daily === daily)!.timing, change);
        const { criteria, passed } = timingCriteria(rows);
        expect(passed).toBe(false);
        expect(Object.keys(criteria).filter((k) => !criteria[k as keyof typeof criteria])).toEqual([key]);
      }
    }
  });
});
