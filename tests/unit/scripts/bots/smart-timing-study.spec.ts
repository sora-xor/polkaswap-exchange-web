// @vitest-environment node
/** Reconcile the paired development ledgers without rerunning any policy or opening market data. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'vitest';
import { toCodec } from '@/features/bot-trading/amounts';
import type { anchorContrast } from '../../../../scripts/bots/smart-anchor-contrast';
import type { timingValidation } from '../../../../scripts/bots/smart-timing-validation';
import type { stressClocks } from '../../../../scripts/bots/smart-continuation-clocks';
import type { executionMetrics, executionBootstrap } from '../../../../scripts/bots/smart-execution-metrics';

const trials = [
  'cadence',
  'opportunity',
  'continuation',
  'speed',
  'opening',
  'opening/loss',
  'trapped',
  'recovery',
  'anchor',
  'timing',
] as const;
type Trial = (typeof trials)[number];
type Metrics = ReturnType<typeof executionMetrics>;
type Summary = {
  scenarios: Record<
    string,
    Record<'primary' | 'daily' | 'recent' | 'outer', Metrics> & {
      alignments: Metrics['delta'][];
      bootstrap: ReturnType<typeof executionBootstrap>;
    }
  >;
  criteria: Record<string, boolean>;
  broadImprovement: boolean;
  depth: (Metrics & { depth: number })[];
  timing: (Metrics & { minute: number; delay: number })[];
  folds: { test: string; eligible: number; accepted: number; lastExclusive: string }[];
};
const counters = ['fastExits', 'missed', 'afterSwitch', 'deferredAfterSwitch'] as const;
type Transition<A extends Trial> = { firstFast: number } & Record<A | 'speed', Metrics> &
  Record<(typeof counters)[number], Record<A | 'speed', number>>;
const hour = 3_600_000;
const separation = 502 + 336 + 24;
const read = (file: string, arm: Trial = 'timing') => readFileSync('docs/reports/smart-' + arm + '/' + file, 'utf8');
const units = (s: string) => (s.startsWith('-') ? -BigInt(toCodec(s.slice(1), 18)) : BigInt(toCodec(s, 18)));
const sum = (values: bigint[]) => values.reduce((s, v) => s + v, 0n);
const summary: Summary = JSON.parse(read('summary.json'));
const prior: Summary = JSON.parse(read('summary.json', 'anchor'));
const audit: ReturnType<typeof timingValidation> = JSON.parse(read('validation.json'));

/** Keep monetary values in base units, including negative differences and cash refusals. */
function row(s: string) {
  const r = s.split(',');
  assert.equal(r.length, 15);
  if (r[5] !== 'accepted') assert.deepEqual(r.slice(6), ['0', '0', '0', '0', '0', '0', 'false', '0', 'false']);
  return {
    start: r[0],
    time: Date.parse(r[0]),
    phase: Number(r[2]),
    scenario: r[3],
    review: r[5],
    cash: units(r[6]),
    marked: units(r[7]),
    fees: units(r[8]),
    drawdownBps: BigInt(r[9]),
    fills: Number(r[10]),
    losses: Number(r[11]),
    open: r[12] === 'true',
    failures: BigInt(r[13]),
    pending: r[14] === 'true',
  };
}

const table = (arm: Trial) => read('grants.csv', arm).trimEnd().split('\n').slice(1);
const controls = table('timing').filter((_, i) => !(i % 2));
const catalog = Object.fromEntries(
  trials.map((arm) => {
    const lines = table(arm);
    assert.deepEqual(
      lines.filter((_, i) => !(i % 2)),
      controls
    );
    const values = lines
      .filter((_, i) => i % 2)
      .map((line, i) => {
        const head = controls[i].split(',').slice(0, 6);
        assert.equal(head[4], 'control');
        head[4] = arm === 'opening/loss' ? 'opening' : arm;
        assert.deepEqual(line.split(',').slice(0, 6), head);
        return row(line);
      });
    return [arm, values];
  })
) as Record<Trial, ReturnType<typeof row>[]>;
const policies = { ...catalog, v22: controls.map(row) };
const primary = (name: string, policy: Trial | 'v22' = 'timing') =>
  policies[policy].filter((r) => !r.phase && r.scenario === name);
const direct = primary('direct');
const clocks: ReturnType<typeof stressClocks> = JSON.parse(read('clocks.json'));

/** Compare all aggregate costs and activity with full denominators, keeping pending and paid failures out of idle. */
function reconcile(scope: typeof direct, m: Metrics['candidate']) {
  const accepted = scope.filter((r) => r.review === 'accepted');
  assert.deepEqual(
    [m.grants, m.accepted, m.refused, m.idle],
    [
      scope.length,
      accepted.length,
      scope.length - accepted.length,
      accepted.filter((r) => !r.fills && !r.failures && !r.pending).length,
    ]
  );
  assert.equal(
    m.fills,
    scope.reduce((n, r) => n + r.fills, 0)
  );
  assert.equal(BigInt(m.failed), sum(scope.map((r) => r.failures)));
  assert.equal(
    m.losingTrips,
    scope.reduce((n, r) => n + r.losses, 0)
  );
  assert.equal(m.cashLoss, scope.filter((r) => r.cash < 0n).length);
  assert.equal(m.markedLoss, scope.filter((r) => r.marked < 0n).length);
  assert.equal(m.open, scope.filter((r) => r.open).length);
  assert.equal(m.pending, scope.filter((r) => r.pending).length);
  assert.equal(units(m.totalFeesXor), sum(scope.map((r) => r.fees)));
  for (const [field, mean] of [
    ['cash', m.meanCashXor],
    ['marked', m.meanMarkedXor],
  ] as const)
    assert.equal(units(mean), sum(scope.map((r) => r[field])) / BigInt(scope.length));
  assert.equal(m.worstDrawdownBps, Math.max(...scope.map((r) => Number(r.drawdownBps))));
}

describe('Smart timing paired development checks', () => {
  it('compares all starts, phases, depth levels and quote schedules to the same controls', () => {
    assert.equal(controls.length, 3064);
    assert.deepEqual(Object.keys(summary.scenarios), Object.keys(prior.scenarios));
    assert.equal(Object.keys(summary.scenarios).length, 10);
    for (const [name, s] of Object.entries(summary.scenarios)) {
      const all = policies.timing.filter((r) => r.scenario === name);
      const grants = primary(name);
      assert.deepEqual([all.length, grants.length, s.alignments.length], [177, 14, 14]);
      for (const [key, scope] of [
        ['daily', all],
        ['primary', grants],
        ['outer', grants.slice(-4)],
        ['recent', grants.slice(-1)],
      ] as const) {
        assert.deepEqual(s[key].baseline, prior.scenarios[name][key].baseline);
        reconcile(scope, s[key].candidate);
      }
      for (const [phase, delta] of s.alignments.entries()) {
        const select = (arm: 'timing' | 'v22') => policies[arm].filter((r) => r.scenario === name && r.phase === phase);
        const n = BigInt(select('timing').length);
        for (const [field, mean] of [
          ['cash', delta.meanCashXor],
          ['marked', delta.meanMarkedXor],
        ] as const) {
          const total = (arm: 'timing' | 'v22') => sum(select(arm).map((r) => r[field]));
          assert.equal(units(mean), (total('timing') - total('v22')) / n);
        }
      }
      const b = s.bootstrap;
      assert.deepEqual([b.grants, b.seed, b.replications], [14, 20261218, 10000]);
      assert.deepEqual(b.runs, prior.scenarios[name].bootstrap.runs);
      assert.deepEqual(
        b.sensitivity.map((v) => [v.blockLength, v.draws]),
        [1, 2, 3, 4].map((n) => [n, 10000])
      );
    }
    assert.deepEqual(
      summary.depth.map((r) => r.depth),
      Array.from({ length: 91 }, (_, i) => 10 + i)
    );
    for (const d of summary.depth) reconcile(primary('depth' + d.depth), d.candidate);
    const minutes = [0, 15, 30, 45];
    assert.deepEqual(
      summary.timing.map((t) => [t.minute, t.delay]),
      minutes.flatMap((m) => [...minutes, 60].map((d) => [m, d]))
    );
    for (const t of summary.timing) reconcile(primary('quote' + t.minute + 'lag' + t.delay), t.candidate);
  });

  it('pairs the timing results with Anchor on exactly the same starts, including cash refusals', () => {
    const comparisons: ReturnType<typeof anchorContrast> = JSON.parse(read('contrast.json'));
    assert.deepEqual(comparisons.map((r) => r.scenario).sort(), Object.keys(summary.scenarios).sort());
    for (const { scenario, primary: full, lastFour, phases, cash, marked } of comparisons) {
      for (const [size, stats] of [
        [14, full],
        [4, lastFour],
      ] as const) {
        const previous = primary(scenario, 'anchor').slice(-size);
        const current = primary(scenario).slice(-size);
        reconcile(previous, stats.baseline);
        reconcile(current, stats.candidate);
        for (const field of ['cash', 'marked'] as const) {
          const changes = current.map((r, i) => r[field] - previous[i][field]);
          const leaveOneOut = changes.map((_, i) => sum(changes.filter((_x, j) => i !== j)) / BigInt(size - 1));
          const observed = stats.delta[field];
          assert.equal(observed.wins, changes.filter((d) => d > 0n).length);
          assert.equal(observed.losses, changes.filter((d) => d < 0n).length);
          assert.equal(observed.ties, changes.filter((d) => !d).length);
          assert.equal(
            units(observed.leaveOneOutMinXor!),
            leaveOneOut.reduce((a, b) => (a < b ? a : b))
          );
          assert.equal(
            units(observed.leaveOneOutMaxXor!),
            leaveOneOut.reduce((a, b) => (a > b ? a : b))
          );
        }
      }
      assert.equal(phases.length, 14);
      for (const [i, p] of phases.entries()) {
        const select = (arm: 'timing' | 'anchor') =>
          policies[arm].filter((r) => r.scenario === scenario && r.phase === i);
        const old = select('anchor'),
          now = select('timing');
        assert.deepEqual([p.phase, p.grants], [i, old.length]);
        assert.deepEqual(
          old.map((r) => r.start),
          now.map((r) => r.start)
        );
        const idle = (rows: typeof direct) =>
          rows.filter((r) => r.review === 'accepted' && !r.fills && !r.failures && !r.pending).length;
        const worst = (rows: typeof direct) => Math.max(...rows.map((r) => Number(r.drawdownBps)));
        const total = (rows: typeof direct, field: 'marked' | 'cash' | 'failures') => sum(rows.map((r) => r[field]));
        assert.equal(p.idle, idle(now) - idle(old));
        assert.equal(p.worstBps, worst(now) - worst(old));
        assert.equal(
          p.fills,
          now.reduce((n, r, j) => n + r.fills - old[j].fills, 0)
        );
        assert.equal(BigInt(p.failures), total(now, 'failures') - total(old, 'failures'));
        assert.equal(units(p.meanCashXor), (total(now, 'cash') - total(old, 'cash')) / BigInt(old.length));
        assert.equal(units(p.meanMarkedXor), (total(now, 'marked') - total(old, 'marked')) / BigInt(old.length));
      }
      for (const field of [cash, marked])
        assert.deepEqual(
          field.map((b) => [b.blockLength, b.draws]),
          [1, 2, 3, 4].map((n) => [n, 10000])
        );
      assert.deepEqual(
        cash.map((b) => b.worstDrawdown),
        marked.map((b) => b.worstDrawdown)
      );
    }
  });

  it('computes all eight gates on paired totals before any rounding', () => {
    const net = (name: string, field: 'cash' | 'marked', count = 14) => {
      const total = (arm: 'timing' | 'v22') =>
        sum(
          primary(name, arm)
            .slice(-count)
            .map((r) => r[field])
        );
      return total('timing') - total('v22');
    };
    const stress = (name: string, strict: boolean) => {
      const { candidate: c, baseline: b } = summary.scenarios[name].primary;
      const cash = net(name, 'cash'),
        marked = net(name, 'marked');
      return strict
        ? cash > 0n && marked > 0n && c.failed < b.failed && c.open <= b.open && c.worstDrawdownBps < b.worstDrawdownBps
        : cash >= 0n && marked >= 0n && c.failed <= b.failed;
    };
    const worst = (side: 'baseline' | 'candidate') => Math.max(...summary.depth.map((d) => d[side].worstDrawdownBps));
    const { candidate, baseline } = summary.scenarios.direct.primary;
    const checks = {
      directCash: net('direct', 'cash') >= 0n,
      outerCash: net('direct', 'cash', 4) >= 0n,
      directLoss: (['cashLoss', 'markedLoss', 'losingTrips', 'open'] as const).every(
        (k) => candidate[k] <= baseline[k]
      ),
      delay: stress('delay', true),
      delayHalf: stress('delayHalf', true),
      delayHeadroom: stress('delayHeadroom', false),
      mixed: stress('mixed', false),
      depth: worst('candidate') <= worst('baseline'),
    };
    assert.deepEqual(summary.criteria, checks);
    assert.equal(summary.broadImprovement, Object.values(checks).every(Boolean));
  });

  it('selects only on earlier purged data with the original tie order in all 11 folds', () => {
    assert.deepEqual(audit.trials, trials);
    assert.deepEqual([...audit.matchingProfiles.flat()].sort(), [...trials].sort());
    assert.deepEqual([audit.starts, audit.columns], [14, 400]);
    const { chronology: c } = audit;
    assert.deepEqual(c.selection, ['direct', 'delay', 'delayHalf']);
    assert.equal(c.separationHours, separation);
    assert.equal(c.folds.length, 11);
    const eligible = (r: (typeof direct)[number], test: typeof r) => r.time + separation * hour <= test.time;
    assert.deepEqual(
      summary.folds,
      direct.slice(-4).map((test) => {
        const train = policies.timing.filter((r) => r.scenario === 'direct' && eligible(r, test));
        return {
          test: test.start,
          eligible: train.length,
          accepted: train.filter((r) => r.review === 'accepted').length,
          lastExclusive: new Date(train.at(-1)!.time + 336 * hour).toISOString(),
        };
      })
    );
    for (const [i, fold] of c.folds.entries()) {
      const test = direct[i + 3];
      const train = direct.filter((r) => eligible(r, test));
      assert.deepEqual(
        [fold.index, fold.test, fold.review, fold.train, fold.accepted],
        [i + 3, test.start, test.review, train.length, train.filter((r) => r.review === 'accepted').length]
      );
      assert.equal(Date.parse(fold.lastExclusive), train.at(-1)!.time + 336 * hour);
      assert.equal(fold.gapHours, (test.time - Date.parse(fold.lastExclusive)) / hour - 502);
      assert(fold.gapHours >= 24);
      const scores = (['v22', ...trials] as const).map((arm) => {
        const gains = c.selection.map((name) => {
          const total = (policy: typeof arm) =>
            sum(
              primary(name, policy)
                .filter((r) => eligible(r, test))
                .map((r) => r.cash)
            );
          return total(arm) - total('v22');
        });
        return { arm, gain: gains.reduce((a, b) => (a < b ? a : b)) };
      });
      const best = scores.reduce((a, b) => (a.gain >= b.gain ? a : b));
      assert.deepEqual([fold.selected, units(fold.trainingWorstGainXor)], [best.arm, best.gain]);
    }
    for (const [scope, results] of [
      [c.folds, c.allEligible],
      [c.folds.slice(-4), c.lastFour],
    ] as const) {
      for (const result of results)
        for (const arm of ['v22', 'timing', 'selected'] as const) {
          const rows = scope.map((f) => primary(result.scenario, arm === 'selected' ? f.selected : arm)[f.index]);
          const stats = result[arm];
          assert.equal(units(stats.meanCashXor), sum(rows.map((r) => r.cash)) / BigInt(rows.length));
          assert.equal(units(stats.meanMarkedXor), sum(rows.map((r) => r.marked)) / BigInt(rows.length));
          assert.equal(BigInt(stats.failed), sum(rows.map((r) => r.failures)));
          assert.equal(stats.worstDrawdownBps, Math.max(...rows.map((r) => Number(r.drawdownBps))));
        }
    }
  });

  it('independently enumerates all paired sign assignments across the entire comparison family', () => {
    assert.deepEqual(
      audit.sensitivity.map((b) => b.length),
      [1, 2, 3, 4, 'panel']
    );
    const names = Object.keys(summary.scenarios);
    for (const b of audit.sensitivity) {
      const length = b.length === 'panel' ? 13 : b.length;
      assert.deepEqual(b.blockSizes, [
        ...Array.from({ length: Math.ceil(13 / length) }, (_, i) => Math.min(length, 13 - i * length)),
        1,
      ]);
      const count = 2 ** b.blockSizes.length;
      assert.equal(b.assignments, count);
      const maxima = Array.from({ length: count }, () => ({ square: 0n, norm: 1n }));
      const seen = new Set<string>();
      for (const trial of trials)
        for (const name of names) {
          const control = primary(name, 'v22');
          const treatment = primary(name, trial);
          for (const metric of ['cash', 'marked', 'failures', 'drawdownBps'] as const) {
            const direction = metric === 'cash' || metric === 'marked' ? 1n : -1n;
            const deltas = control.map((r, i) => direction * (treatment[i][metric] - r[metric]));
            let start = 0;
            const blocks = b.blockSizes.map((n) => {
              const value = sum(deltas.slice(start, start + n));
              start += n;
              return value;
            });
            const id = blocks.join();
            const unique = !seen.has(id);
            if (!unique && trial !== 'timing') continue;
            seen.add(id);
            // Binary expansion keeps the same assignment order across all policies and outcomes.
            let signed = [0n];
            for (const d of blocks) signed = signed.map((x) => x + d).concat(signed.map((x) => x - d));
            const norm = sum(blocks.map((d) => d * d));
            if (unique)
              for (const [i, x] of signed.entries()) {
                const m = maxima[i];
                if (x > 0n && x * x * m.norm > m.square * norm) maxima[i] = { square: x * x, norm };
              }
            if (trial === 'timing') {
              const t = b.timing.find((r) => r.scenario === name && r.metric === metric)!;
              assert.equal(t.nonzeroBlocks, blocks.filter((v) => v !== 0n).length);
              const total = sum(blocks);
              const raw = total > 0n ? signed.filter((x) => x >= total).length / count : 1;
              assert.equal(t.raw, raw);
            }
          }
        }
      assert.equal(b.distinctVectors, seen.size);
      assert.equal(b.timing.length, 40);
      for (const t of b.timing) {
        const control = primary(t.scenario, 'v22');
        const gain = t.metric === 'cash' || t.metric === 'marked' ? 1n : -1n;
        const deltas = primary(t.scenario).map((r, i) => gain * (r[t.metric] - control[i][t.metric]));
        const blocks = b.blockSizes.map((n) => sum(deltas.splice(0, n)));
        const total = sum(blocks),
          norm = sum(blocks.map((d) => d * d));
        const adjusted =
          total > 0n ? maxima.filter((m) => m.square * norm >= total * total * m.norm).length / count : 1;
        assert.equal(t.familyMax, adjusted);
      }
    }
  }, 60000);

  it('keeps the old control at every timing change and reconciles all 337 speed schedules', () => {
    const old: typeof clocks = JSON.parse(read('clocks.json', 'anchor'));
    assert.equal(clocks.length, 10);
    for (const [i, { period, invert, sessions, ...m }] of clocks.entries()) {
      assert.deepEqual([period, invert, m.baseline], [old[i].period, old[i].invert, old[i].baseline]);
      assert.deepEqual(
        sessions.map((s) => [s.start, s.review]),
        direct.map((r) => [r.start, r.review])
      );
      assert.equal(sum(sessions.map((s) => units(s.cashDeltaXor))) / 14n, units(m.delta.meanCashXor));
      assert.equal(sum(sessions.map((s) => units(s.markedDeltaXor))) / 14n, units(m.delta.meanMarkedXor));
      assert.equal(
        sessions.reduce((n, s) => n + s.fillsDelta, 0),
        m.candidate.fills - m.baseline.fills
      );
      assert.equal(
        sessions.reduce((n, s) => n + s.failuresDelta, 0),
        m.candidate.failed - m.baseline.failed
      );
      if (period === 24 && !invert) assert.deepEqual(m, summary.scenarios.mixed.primary);
    }
    const now: Transition<'timing'>[] = JSON.parse(read('transitions.json'));
    const prev: Transition<'anchor'>[] = JSON.parse(read('transitions.json', 'anchor'));
    assert.equal(now.length, 337);
    for (const [i, r] of now.entries()) {
      assert.equal(r.firstFast, i);
      assert.deepEqual(r.speed, prev[i].speed);
      assert.deepEqual(r.timing.baseline, prev[i].anchor.baseline);
      for (const k of counters) assert.equal(r[k].speed, prev[i][k].speed);
      assert(r.fastExits.timing <= r.afterSwitch.timing && r.afterSwitch.timing <= r.timing.candidate.fills);
      assert.deepEqual([r.missed.timing, r.deferredAfterSwitch.timing], [0, 0]);
    }
    const { baseline, candidate, delta } = clocks.find((c) => c.period === 168 && !c.invert)!;
    assert.deepEqual(now[0].timing, summary.scenarios.direct.primary);
    assert.deepEqual(now[168].timing, { baseline, candidate, delta });
    assert.deepEqual(now[336].timing, summary.scenarios.delay.primary);
  });
});
