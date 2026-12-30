/**
 * Development-only sensitivity for recoveryValidation(csv). All earlier decisions
 * were designed on reused history. Neither the selector nor the sign flips can
 * turn their results into independent evidence or authorize a release.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { EMBARGO_HOURS } from './smart-validation-folds';
import { HOUR, HOURS, PRIOR, units, xor } from './smart-validation-replay';

const previous = ['cadence', 'opportunity', 'continuation', 'speed', 'opening', 'opening/loss', 'trapped'] as const;
const trials = [...previous, 'recovery'] as const;
const scenarios = [
  'direct',
  'delay',
  'half',
  'quarter',
  'fees',
  'thin',
  'delayHalf',
  'failure',
  'delayHeadroom',
  'mixed',
] as const;
const selection = ['direct', 'delay', 'delayHalf'] as const;
const metrics = ['cash', 'marked', 'failures', 'drawdownBps'] as const;
const header =
  'startUtc,panel,phase,scenario,arm,review,cashXor,markedXor,feesXor,drawdownBps,fills,losingTrips,unsold,failures,pending';
const separation = PRIOR + HOURS + EMBARGO_HOURS;

type Trial = (typeof trials)[number];
type Policy = Trial | 'v22';
type Scenario = (typeof scenarios)[number];
type Metric = (typeof metrics)[number];
type Result = Record<Metric, bigint>;
type Outcomes = Record<Scenario, Result[]>;
type Start = { startMs: number; startUtc: string; panel: string; review: string };

/** Read only fixed, paired, primary starts. A refusal must be identical to holding cash. */
function parse(csv: string, trial: Trial) {
  const [columns, ...lines] = csv.trimEnd().split('\n');
  assert.equal(columns, header);
  assert.equal(lines.length % 2, 0);
  const controls: string[] = [];
  const candidate: string[] = [];
  const dates: Start[] = [];
  const baseline = {} as Outcomes;
  const treatments = {} as Outcomes;
  for (const name of scenarios) {
    baseline[name] = [];
    treatments[name] = [];
  }
  const result = (r: string[]) => {
    for (const i of [6, 7, 8]) assert.match(r[i], /^-?(?:0|[1-9]\d*)(?:\.\d{1,18})?$/);
    for (const i of [9, 10, 11, 13]) assert.match(r[i], /^\d+$/);
    for (const i of [12, 14]) assert.match(r[i], /^(true|false)$/);
    assert(units(r[8]) >= 0n && BigInt(r[9]) <= 10000n && BigInt(r[13]) <= BigInt(HOURS));
    if (r[5] !== 'accepted') assert.deepEqual(r.slice(6), ['0', '0', '0', '0', '0', '0', 'false', '0', 'false']);
    return { cash: units(r[6]), marked: units(r[7]), failures: BigInt(r[13]), drawdownBps: BigInt(r[9]) };
  };
  for (let i = 0; i < lines.length; i += 2) {
    const base = lines[i].split(',');
    const [startUtc, panel, phase, name, , review] = base;
    if (phase !== '0' || name.startsWith('quote') || name.startsWith('depth')) continue;
    assert(
      scenarios.some((s) => s === name),
      'Unknown scenario'
    );
    const scenario = name as Scenario;
    const treatment = lines[i + 1].split(',');
    assert(base.length === 15 && treatment.length === 15 && base[4] === 'control' && panel && review);
    assert.deepEqual(treatment.slice(0, 6), [
      startUtc,
      panel,
      phase,
      name,
      trial === 'opening/loss' ? 'opening' : trial,
      review,
    ]);
    const startMs = Date.parse(startUtc);
    assert(Number.isSafeInteger(startMs) && startMs % HOUR === 0 && new Date(startMs).toISOString() === startUtc);
    const date = { startUtc, startMs, panel, review };
    const last = dates.at(-1);
    if (!last || last.startMs !== startMs) {
      if (last) assert(startMs - last.startMs >= HOURS * HOUR, 'Overlapping or unordered primary starts');
      dates.push(date);
    } else assert.deepEqual(last, date);
    assert.equal(baseline[scenario].length, dates.length - 1, 'Missing or duplicate paired start');
    controls.push(lines[i]);
    candidate.push(treatment.slice(6).join(','));
    baseline[scenario].push(result(base));
    treatments[scenario].push(result(treatment));
  }
  assert.equal(dates.length, 14);
  for (const name of scenarios) assert.equal(treatments[name].length, dates.length);
  return { dates, controls, baseline, treatments, profile: candidate.join('\n') };
}

/**
 * Stress a retrospective selector that can only access complete, purged,
 * earlier starts. Compare the worst total cash gain over v22 in the three
 * designated clocks. Strict improvements only, ties retain the earlier rule.
 * Never deduplicate the menu using test-period returns before selection.
 */
function chronology(dates: Start[], outcomes: Record<Policy, Outcomes>) {
  const folds: {
    index: number;
    test: string;
    review: string;
    train: number;
    accepted: number;
    lastExclusive: string;
    gapHours: number;
    selected: Policy;
    trainingWorstGainXor: string;
  }[] = [];
  for (const [index, test] of dates.entries()) {
    const train = dates.slice(0, index).filter((row) => test.startMs - row.startMs >= separation * HOUR);
    const last = train.at(-1);
    if (!last) continue;
    let selected: Policy = 'v22',
      best = 0n;
    for (const policy of trials) {
      const totals = selection.map((name) =>
        train.reduce((sum, _, i) => sum + outcomes[policy][name][i].cash - outcomes.v22[name][i].cash, 0n)
      );
      const worst = totals.reduce((a, b) => (a < b ? a : b));
      if (worst > best) {
        selected = policy;
        best = worst;
      }
    }
    folds.push({
      index,
      test: test.startUtc,
      review: test.review,
      train: train.length,
      accepted: train.filter((r) => r.review === 'accepted').length,
      lastExclusive: new Date(last.startMs + HOURS * HOUR).toISOString(),
      gapHours: (test.startMs - last.startMs) / HOUR - PRIOR - HOURS,
      selected,
      trainingWorstGainXor: xor(best),
    });
  }
  const summarize = (rows: typeof folds) =>
    scenarios.map((scenario) => {
      const score = (policy: 'v22' | 'recovery' | 'selected') => {
        const values = rows.map(
          ({ index, selected }) => outcomes[policy === 'selected' ? selected : policy][scenario][index]
        );
        const total = (key: Metric) => values.reduce((sum, v) => sum + v[key], 0n);
        const n = BigInt(rows.length);
        return {
          meanCashXor: xor(total('cash') / n),
          meanMarkedXor: xor(total('marked') / n),
          failed: Number(total('failures')),
          worstDrawdownBps: Math.max(...values.map((v) => Number(v.drawdownBps))),
        };
      };
      return { scenario, v22: score('v22'), recovery: score('recovery'), selected: score('selected') };
    });
  assert(folds.length >= 4);
  return {
    separationHours: separation,
    selection,
    folds,
    allEligible: summarize(folds),
    lastFour: summarize(folds.slice(-4)),
  };
}

/**
 * Apply the same sign to every outcome in a block, across all policies and
 * clocks. Test only positive aggregate improvements. The one-sided statistic
 * is sum(d)/sqrt(sum(d^2)) for block sums d, truncated at zero. Compare its
 * square by exact cross products, retaining ties. An all-zero vector scores
 * zero. Joint sign symmetry across independent blocks is a sensitivity
 * assumption, especially weak for short, adjacent blocks and reused policies.
 */
function flip(dates: Start[], outcomes: Record<Policy, Outcomes>, length: number | 'panel') {
  const blocks: number[][] = [];
  for (const [i, row] of dates.entries()) {
    const last = blocks.at(-1);
    if (
      !last ||
      last.length === length ||
      dates[i - 1].panel !== row.panel ||
      dates[i - 1].startMs + HOURS * HOUR !== row.startMs
    )
      blocks.push([i]);
    else last.push(i);
  }
  const vectors = new Map<string, { d: bigint[]; norm: bigint; score: bigint }>();
  const targets: {
    scenario: Scenario;
    metric: Metric;
    column: { score: bigint };
    norm: bigint;
    positiveSquare: bigint;
    active: number;
    raw: number;
    adjusted: number;
  }[] = [];
  for (const trial of trials)
    for (const scenario of scenarios)
      for (const metric of metrics) {
        const direction = metric === 'cash' || metric === 'marked' ? 1n : -1n;
        const d = blocks.map((block) =>
          block.reduce(
            (sum, i) => sum + direction * (outcomes[trial][scenario][i][metric] - outcomes.v22[scenario][i][metric]),
            0n
          )
        );
        const key = d.join(',');
        const column = vectors.get(key) ?? {
          d,
          norm: d.reduce((s, v) => s + v * v, 0n),
          score: d.reduce((s, v) => s + v, 0n),
        };
        vectors.set(key, column);
        if (trial === 'recovery')
          targets.push({
            scenario,
            metric,
            column,
            norm: column.norm,
            positiveSquare: column.score > 0n ? column.score ** 2n : 0n,
            active: d.filter((v) => v !== 0n).length,
            raw: 0,
            adjusted: 0,
          });
      }
  const assignments = 2 ** blocks.length;
  // Gray code changes only one block per step, beginning with all signs positive.
  for (let step = 0; step < assignments; step++) {
    const bit = step ? 31 - Math.clz32(step & -step) : 0;
    const factor = ((step ^ (step >> 1)) & (1 << bit)) === 0 ? 2n : -2n;
    let maxSquare = 0n,
      maxNorm = 1n;
    for (const column of vectors.values()) {
      if (step) column.score += factor * column.d[bit];
      if (column.score <= 0n) continue;
      const square = column.score ** 2n;
      if (square * maxNorm > maxSquare * column.norm) {
        maxSquare = square;
        maxNorm = column.norm;
      }
    }
    for (const t of targets) {
      if (!t.positiveSquare || (t.column.score > 0n && t.column.score ** 2n >= t.positiveSquare)) t.raw++;
      if (maxSquare * t.norm >= t.positiveSquare * maxNorm) t.adjusted++;
    }
  }
  return {
    length,
    blockSizes: blocks.map((b) => b.length),
    assignments,
    distinctVectors: vectors.size,
    recovery: targets.map(({ scenario, metric, active, raw, adjusted }) => ({
      scenario,
      metric,
      nonzeroBlocks: active,
      raw: raw / assignments,
      familyMax: adjusted / assignments,
    })),
  };
}

/** Pair recovery with all archived comparators before applying any sensitivity check. */
export function recoveryValidation(csv: string, supplied?: Readonly<Record<(typeof previous)[number], string>>) {
  const current = parse(csv, 'recovery');
  const outcomes = { v22: current.baseline, recovery: current.treatments } as Record<Policy, Outcomes>;
  const profiles = new Map<string, Trial[]>();
  for (const trial of trials) {
    const data =
      trial === 'recovery'
        ? current
        : parse(
            supplied ? supplied[trial] : readFileSync('docs/reports/smart-' + trial + '/grants.csv', 'utf8'),
            trial
          );
    assert.deepEqual(data.controls, current.controls, 'Different v22 controls for ' + trial);
    outcomes[trial] = data.treatments;
    const names = profiles.get(data.profile) ?? [];
    names.push(trial);
    profiles.set(data.profile, names);
  }
  return {
    trials,
    matchingProfiles: [...profiles.values()],
    starts: current.dates.length,
    columns: trials.length * scenarios.length * metrics.length,
    limitations:
      'Reused development data. Trial counts exclude earlier and unrecorded searches. Block sign symmetry is unverified. No independent validation or promotion.',
    chronology: chronology(current.dates, outcomes),
    sensitivity: ([1, 2, 3, 4, 'panel'] as const).map((length) => flip(current.dates, outcomes, length)),
  };
}
