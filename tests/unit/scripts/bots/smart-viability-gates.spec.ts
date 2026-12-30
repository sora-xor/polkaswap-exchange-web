import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { firstControls } from '../../../../scripts/bots/smart-first-group-study';
import { units, xor } from '../../../../scripts/bots/smart-validation-replay';
import {
  REFERENCE,
  remaining,
  SCHEDULE_GATES,
  viabilityGates,
  type BookName,
  type GateDate,
  type GateSummary,
} from '../../../../scripts/bots/smart-viability-gates';

const archived = (name: string): GateSummary =>
  JSON.parse(readFileSync(`docs/reports/smart-${name}/summary.json`, 'utf8'));
const books = ['hourly', 'persistent'] as const;

/** An imaginary candidate that improves every measure on every approved start. */
function improved() {
  const summary = archived('affordable');
  for (const name of books) {
    const { metrics, schedules, diagnostics } = summary[name];
    const { base, active, dates } = metrics;
    for (const d of dates)
      Object.assign(d, { dual: 1, afterFee: 1, passiveFlatOrDown: 0, cashXor: '0.1', markedXor: '0.2' });
    Object.assign(active, base, {
      dual: base.dual + 14,
      afterFee: base.afterFee + 14,
      cashXor: xor(units(base.cashXor) + units('1.4')),
      markedXor: xor(units(base.markedXor) + units('2.8')),
      cycles: base.cycles + 1,
      fills: base.fills + 1,
      idle: base.idle - 1,
      failures: base.failures - 1,
      worstDrawdownBps: base.worstDrawdownBps - 1,
    });
    schedules.passed = 24;
    for (const key of Object.keys(SCHEDULE_GATES) as (keyof typeof SCHEDULE_GATES)[]) schedules.criteria[key] = 24;
    for (const d of diagnostics) d.active = { ...d.base };
  }
  return summary;
}

describe('archived verdicts', () => {
  it('reproduces the rejection of the affordable-fee rule', () => {
    const result = viabilityGates(archived('affordable'));
    expect(result).toMatchObject({ passed: false, schedulesPassed: 0, schedules: 48 });
    const verdict = (book: (typeof books)[number]) =>
      Object.fromEntries(result.gates.filter((g) => g.book === book).map((g) => [g.gate, [g.candidate, g.passed]]));
    expect(verdict('hourly')).toMatchObject({
      moreCash: ['20', false],
      moreFills: ['24', true],
      fewerFailures: ['0', false],
      lowerDrawdown: ['0', false],
      dual: ['216', true],
      afterFee: ['61', false],
      passiveFlatOrDown: ['74', true],
      failures: ['13', false],
      worstDrawdownBps: ['791', false],
      unfinished: ['27', true],
      withoutOneDual: ['0', false],
      withoutOneCash: ['-0.142467847674146005', false],
    });
    expect(verdict('persistent')).toMatchObject({
      dual: ['190', true],
      failures: ['9', false],
      afterFee: ['49', false],
    });
    // The documented one-hour stress: a loss against the reference and a deeper drawdown.
    for (const stress of result.stresses.filter((s) => s.kind === 'hour'))
      expect(stress).toMatchObject({ approved: 150, cashChangeXor: '-0.406467812581940824', cycles: 2, failures: 4 });
    expect(result.stresses.find((s) => s.kind === 'hour')!.drawdownBps).toEqual([456, 666]);
  });

  it.each(['affordable', 'cycle'])('agrees with the gates recorded by the %s report', (name) => {
    const summary = archived(name) as GateSummary & Record<BookName, { gates: Record<string, boolean> }>;
    const { gates } = viabilityGates(summary);
    const names: Record<string, string[]> = {
      schedules: ['allCriteria'],
      dual: ['dual'],
      buffered: ['afterFee'],
      flatOrDown: ['passiveFlatOrDown'],
      cash: ['cashXor'],
      marked: ['markedXor'],
      cycles: ['cycles'],
      fills: ['fills'],
      idle: ['idle'],
      failures: ['failures'],
      drawdown: ['worstDrawdownBps'],
      unfinished: ['unfinished'],
      withoutOne: ['withoutOneDual', 'withoutOneCash'],
      withoutPair: ['withoutPairDual', 'withoutPairCash'],
    };
    for (const book of books) {
      const recorded = summary[book].gates;
      expect(Object.keys(recorded).sort()).toEqual(Object.keys(names).sort());
      for (const [key, parts] of Object.entries(names)) {
        const passed = parts.every((gate) => gates.find((g) => g.book === book && g.gate === gate)!.passed);
        expect([book, key, passed]).toEqual([book, key, recorded[key]]);
      }
      const emitted = summary[book].metrics as unknown as Record<'withoutOne' | 'withoutPair', object>;
      expect(emitted.withoutOne).toMatchObject(remaining(summary[book].metrics.dates, 1));
      expect(emitted.withoutPair).toMatchObject(remaining(summary[book].metrics.dates, 2));
    }
  });

  it('counts the reference schedules that leave no failure to remove', { timeout: 60_000 }, () => {
    const controls = firstControls().filter((c) => c.replay.schedule.primary);
    for (const [name, carry] of [
      ['hourly', false],
      ['persistent', true],
    ] as const) {
      const failures = controls
        .filter((c) => c.replay.carry === carry)
        .map((c) => c.replay.outcomes.flatMap((g) => g.rows).reduce((n, r) => n + r.failures, 0));
      expect(failures).toHaveLength(24);
      expect(failures.reduce((a, b) => a + b)).toBe(REFERENCE[name].counts.failures);
      expect(failures.filter((n) => !n)).toHaveLength(REFERENCE[name].zeroFailures);
    }
  });
});

describe('individual gates', () => {
  it('passes only when every measure improves in both books', () => {
    const result = viabilityGates(improved());
    expect(result.failed).toEqual([]);
    expect(result.passed).toBe(true);
    expect(result.gates).toHaveLength(2 * (9 + 1 + 11 + 4));
  });

  type Change = (book: GateSummary['hourly']) => void;
  const shift = (dates: GateDate[], value: Partial<GateDate>, others: Partial<GateDate>) =>
    dates.forEach((d, i) => Object.assign(d, i ? others : value));
  const cases: [string, string[], Change][] = [
    [
      'tied after-fee wins',
      ['afterFee'],
      ({ metrics: m }) => {
        m.active.afterFee = m.base.afterFee;
        m.dates.forEach((d) => (d.afterFee = 0));
      },
    ],
    [
      'a lost win under a flat price',
      ['passiveFlatOrDown'],
      ({ metrics: m }) => {
        m.active.passiveFlatOrDown -= 1;
        m.dates[3].passiveFlatOrDown = -1;
      },
    ],
    [
      'a tied marked balance',
      ['markedXor'],
      ({ metrics: m }) => {
        m.active.markedXor = m.base.markedXor;
        m.dates.forEach((d) => (d.markedXor = '0'));
      },
    ],
    ['no extra round trip', ['cycles'], ({ metrics: m }) => (m.active.cycles = m.base.cycles)],
    ['no extra fill', ['fills'], ({ metrics: m }) => (m.active.fills = m.base.fills)],
    ['unchanged inactivity', ['idle'], ({ metrics: m }) => (m.active.idle = m.base.idle)],
    ['unchanged failures', ['failures'], ({ metrics: m }) => (m.active.failures = m.base.failures)],
    [
      'unchanged drawdown',
      ['worstDrawdownBps'],
      ({ metrics: m }) => (m.active.worstDrawdownBps = m.base.worstDrawdownBps),
    ],
    ['one more unfinished session', ['unfinished'], ({ metrics: m }) => (m.active.unfinished += 1)],
    [
      'gains from a single start',
      ['withoutOneDual', 'withoutOneCash', 'withoutPairDual', 'withoutPairCash'],
      ({ metrics: m }) => shift(m.dates, { dual: 14, cashXor: '1.4' }, { dual: 0, cashXor: '0' }),
    ],
    [
      'cash gains from a single start',
      ['withoutOneCash', 'withoutPairCash'],
      ({ metrics: m }) => {
        shift(m.dates, { cashXor: '1.4' }, { cashXor: '0' });
      },
    ],
    [
      'gains from two adjacent starts',
      ['withoutPairDual', 'withoutPairCash'],
      ({ metrics: m }) => {
        shift(m.dates, { dual: 7, cashXor: '0.7' }, { dual: 0, cashXor: '0' });
        Object.assign(m.dates[1], { dual: 7, cashXor: '0.7' });
      },
    ],
    [
      'one failed schedule',
      ['fewerFailures', 'allCriteria'],
      ({ schedules: s }) => {
        s.criteria.fewerFailures = 23;
        s.passed = 23;
      },
    ],
    ['criteria met on different schedules', ['allCriteria'], ({ schedules: s }) => (s.passed = 23)],
  ];
  it.each(cases)('rejects %s', (_, failed, change) => {
    for (const book of books) {
      const summary = improved();
      change(summary[book]);
      const result = viabilityGates(summary);
      expect(result.passed).toBe(false);
      expect(result.failed.sort()).toEqual(failed.map((gate) => `${book}.${gate}`).sort());
    }
  });

  const invalid: [string, RegExp, Change][] = [
    ['another comparator', /Changed comparator/, ({ metrics: m }) => (m.base.cycles += 1)],
    [
      'a comparator off by one base unit',
      /Changed comparator/,
      ({ metrics: m }) => (m.base.cashXor = xor(units(m.base.cashXor) + 1n)),
    ],
    ['missing wallets', /Incomplete wallet coverage/, ({ metrics: m }) => (m.active.approved -= 1)],
    ['a missing start', /every disjoint start/, ({ metrics: m }) => void m.dates.pop()],
    ['a repeated start', /Repeated start/, ({ metrics: m }) => (m.dates[1].startMs = m.dates[0].startMs)],
    ['unreconciled wins', /Unreconciled dates dual/, ({ metrics: m }) => (m.dates[0].dual += 1)],
    ['unreconciled cash', /Unreconciled cashXor/, ({ metrics: m }) => (m.dates[0].cashXor = '0.100000000000000001')],
    ['a dropped schedule', /every primary schedule/, ({ schedules: s }) => (s.count = 23)],
    [
      'a dropped criterion',
      /Changed schedule criteria/,
      ({ schedules: s }) => Reflect.deleteProperty(s.criteria, 'fewerFailures'),
    ],
    [
      'more passes than its weakest criterion',
      /Inconsistent schedule criteria/,
      ({ schedules: s }) => (s.criteria.moreCash = 1),
    ],
    [
      'a missing one-hour stress',
      /Missing separate stress/,
      (b) => (b.diagnostics = b.diagnostics.filter((d) => d.kind !== 'hour')),
    ],
    ['a negative count', /Invalid idle/, ({ metrics: m }) => (m.active.idle = -1)],
  ];
  it.each(invalid)('refuses %s', (_, message, change) => {
    const summary = improved();
    change(summary.persistent);
    expect(() => viabilityGates(summary)).toThrow(message);
  });

  it('deletes pairs only when adjacent and in one panel', () => {
    const step = 336 * 3_600_000;
    const date = (index: number, panel: string, dual: number): GateDate => ({
      startMs: index * step,
      panel,
      dual,
      afterFee: 0,
      passiveFlatOrDown: 0,
      cashXor: String(dual),
      markedXor: '0',
    });
    // Unsorted input, a calendar gap after index 2 and a panel change after index 4.
    const dates = [
      date(4, 'older', 4),
      date(0, 'older', 1),
      date(1, 'older', 2),
      date(5, 'recent', 8),
      date(2, 'older', -1),
    ];
    expect(remaining(dates, 1)).toMatchObject({ deletions: 5, dual: 6, cashXor: '6' });
    expect(remaining(dates, 2)).toMatchObject({ deletions: 2, dual: 11, cashXor: '11' });
    expect(() => remaining([date(0, 'older', 1), date(2, 'older', 1)], 2)).toThrow(/No eligible deletion/);
  });
});
