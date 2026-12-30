/**
 * Summarize the plain CSV emitted by smart-grants.ts. Example command for Node 26
 * node --import tsx scripts/bots/smart-grants-summary.ts --daily daily.csv --hourly hourly.csv
 * Each mode is optional. Hourly input also yields disjoint grants aligned to each panel's end.
 * Hourly thin-exit scenarios are detected from the file and required on every accepted grant.
 * Refused starts contribute only to review counts. Fees on failed swaps already enter network fees.
 * Idle means no fills, failed swaps or pending order. Unsold counts sessions, heldDai sums quantities.
 * Means truncate toward zero to 18 places. Overlapping starts can count the same fill many times.
 * Prefix --pair smart-v21,smart-v22 to group accepted starts by ordinary full-grant activity.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { fromCodec, toCodec } from '@/features/bot-trading/amounts';
import { hourlyScenarios, scenarios } from './smart-grants';

const HOUR = 3_600_000;
const GRANT = 336;
type Mode = 'daily' | 'hourly';
type Row = Record<string, string>;
type Reviews = Map<number, Map<string, Row> | null>;

/** Convert a signed natural amount or percentage to exact 18-place units. */
function units(value: string) {
  return value.startsWith('-') ? -BigInt(toCodec(value.slice(1), 18)) : BigInt(toCodec(value, 18));
}

/** Reconstruct a natural amount, preserving the sign of a negative result. */
function decimal(value: bigint) {
  return (value < 0n ? '-' : '') + fromCodec(String(value < 0n ? -value : value), 18);
}

/** Every count refers to a single grant with at most one attempt per hour. */
function count(value: string) {
  assert(/^(0|[1-9]\d{0,2})$/.test(value) && Number(value) <= GRANT, 'Invalid grant count');
  return Number(value);
}

/** Require the two literal booleans used in the source CSV. */
function flag(value: string) {
  assert(value === 'true' || value === 'false', 'Invalid grant flag');
  return value === 'true';
}

/** One accepted grant has an observation in each group. A rejection occupies just one source row. */
function readReviews(csv: string) {
  const [header, ...lines] = csv.trimEnd().split(/\r?\n/);
  const keys = header.split(',');
  assert(keys.length === new Set(keys).size && lines.length > 0, 'Empty or duplicate grant fields');
  const policies = new Map<string, Reviews>();
  const starts = new Set<number>();
  const depths = new Set<number>();
  for (const line of lines) {
    const cells = line.split(',');
    assert.equal(cells.length, keys.length, 'Malformed grant row');
    const row: Row = Object.fromEntries(keys.map((key, i) => [key, cells[i]]));
    const start = Date.parse(row.startUtc);
    assert(start % HOUR === 0 && new Date(start).toISOString() === row.startUtc, 'Expected an hourly UTC start');
    assert(/^smart-v[1-9]\d*$/.test(row.policy) && row.grantHours === String(GRANT), 'Unexpected Smart grant');
    starts.add(start);
    const reviews = policies.get(row.policy) ?? new Map<number, Map<string, Row> | null>();
    policies.set(row.policy, reviews);
    const previous = reviews.get(start);
    if (row.review !== 'accepted') {
      assert(
        ['impact-limit', 'insufficient-history-depth', 'unavailable-buy', 'unavailable-sell'].includes(row.review)
      );
      assert(previous === undefined && cells.slice(4).every((value) => !value), 'Conflicting refused review');
      reviews.set(start, null);
      continue;
    }
    assert(previous !== null && row.quoteMinute === '0', 'Conflicting review or nonhistorical quote');
    if (row.scenario === 'thin-exit') depths.add(Number(row.exitDepthPercent));
    const group = [row.scoredHours, row.scenario, row.exitDepthPercent].join(',');
    const entries = previous ?? new Map<string, Row>();
    assert(!entries.has(group), 'Duplicate grant outcome');
    entries.set(group, row);
    reviews.set(start, entries);
  }
  return { policies, depths, starts: [...starts].sort((a, b) => b - a) };
}

/** Select starts before filtering refusals. Gaps longer than one grant start a new panel. */
function disjointStarts(starts: number[], step: number) {
  let anchor = starts[0];
  return starts.filter((start, i) => {
    if (i > 0) {
      const gap = starts[i - 1] - start;
      if (gap > GRANT * HOUR) anchor = start;
      else assert(gap === step * HOUR, 'Missing grant start or wrong mode');
    }
    return (anchor - start) % (GRANT * HOUR) === 0;
  });
}

/** Divide by admitted starts only. Blank means there is no observation to average. */
function totals(reviews: Reviews, starts: number[], group: string) {
  let cash = 0n,
    marked = 0n,
    dd = 0n,
    worst = 0n,
    held = 0n,
    network = 0n,
    failed = 0n,
    pool = 0n;
  const c = {
    accepted: 0,
    idle: 0,
    zeroFills: 0,
    fills: 0,
    roundTrips: 0,
    losingTrips: 0,
    failedSwaps: 0,
    failedSessions: 0,
    missedCloses: 0,
    pending: 0,
    unsold: 0,
    cashLoss: 0,
    markedLoss: 0,
  };
  for (const start of starts) {
    const review = reviews.get(start);
    if (review === null) continue;
    const row = review?.get(group);
    assert(row, 'Missing grant outcome');
    const fills = count(row.fills),
      failures = count(row.failedSwaps),
      pending = flag(row.pending);
    const trips = count(row.roundTrips),
      losses = count(row.losingTrips);
    const change = units(row.cashChangeXor),
      equity = units(row.markedChangeXor);
    const drawdown = units(row.drawdownPercent),
      dai = units(row.heldDai);
    const fees = units(row.networkFeesXor),
      failedFees = units(row.failedFeesXor),
      poolFees = units(row.poolFeesXor);
    assert(losses <= trips && trips * 2 <= fills, 'Invalid round trips');
    assert(dai >= 0n && drawdown >= 0n && drawdown <= units('100'), 'Invalid holding or drawdown');
    assert(poolFees >= 0n && failedFees >= 0n && fees >= failedFees, 'Invalid fee totals');
    const cashLoss = change < 0n,
      markedLoss = equity < 0n;
    assert(flag(row.cashLoss) === cashLoss && flag(row.markedLoss) === markedLoss, 'Inconsistent loss');
    c.accepted++;
    c.idle += Number(!fills && !failures && !pending);
    c.zeroFills += Number(!fills);
    c.fills += fills;
    c.roundTrips += trips;
    c.losingTrips += losses;
    c.failedSwaps += failures;
    c.failedSessions += Number(failures > 0);
    c.missedCloses += count(row.missedCloses);
    c.pending += Number(pending);
    c.unsold += Number(dai > 0n);
    c.cashLoss += Number(cashLoss);
    c.markedLoss += Number(markedLoss);
    cash += change;
    marked += equity;
    dd += drawdown;
    if (drawdown > worst) worst = drawdown;
    held += dai;
    network += fees;
    failed += failedFees;
    pool += poolFees;
  }
  const mean = (total: bigint) => (c.accepted ? decimal(total / BigInt(c.accepted)) : '');
  return {
    reviews: starts.length,
    refused: starts.length - c.accepted,
    ...c,
    heldDai: decimal(held),
    meanCashChangeXor: mean(cash),
    meanMarkedChangeXor: mean(marked),
    maxDDPct: c.accepted ? decimal(worst) : '',
    meanDDPct: mean(dd),
    failedFeesXor: decimal(failed),
    networkFeesXor: decimal(network),
    poolFeesXor: decimal(pool),
    totalFeesXor: decimal(network + pool),
  };
}

/** Keep stressed and short outcomes in their original full-term, ordinary-liquidity cohort. */
function activityGroups(starts: number[], before: Reviews, after: Reviews) {
  const cohorts: Record<string, number[]> = {
    'both-active': [],
    'newly-active': [],
    'newly-idle': [],
    'both-idle': [],
  };
  const direct = `${GRANT},direct,100`;
  for (const start of starts) {
    const a = before.get(start);
    const b = after.get(start);
    if (a === null && b === null) continue;
    assert(a && b, 'Unmatched grant admission');
    const first = a.get(direct);
    const second = b.get(direct);
    assert(first && second, 'Missing direct full grant');
    const limit = first.impactLimit;
    assert(limit && /^([1-9]|[1-9]\d|100)$/.test(limit), 'Missing or invalid impact limit');
    for (const entries of [a, b]) {
      for (const row of entries.values()) assert.equal(row.impactLimit, limit, 'Unmatched impact limit');
    }
    const wasIdle = !count(first.fills) && !count(first.failedSwaps) && !flag(first.pending);
    const isIdle = !count(second.fills) && !count(second.failedSwaps) && !flag(second.pending);
    const cohort = wasIdle ? (isIdle ? 'both-idle' : 'newly-active') : isIdle ? 'newly-idle' : 'both-active';
    cohorts[cohort].push(start);
  }
  return Object.entries(cohorts).map(([activity, starts]) => ({ activity, starts }));
}

/** Produce separate first-week and full-grant statistics without combining stress scenarios. */
export function summarizeGrants(mode: Mode, csv: string, pair?: readonly string[]) {
  const { policies, starts, depths } = readReviews(csv);
  const disjoint = disjointStarts(starts, mode === 'daily' ? 24 : 1);
  const cases = mode === 'hourly' ? hourlyScenarios([...depths]) : scenarios;
  const groups = [168, GRANT].flatMap((scoredHours) =>
    cases.map((s) => ({
      scoredHours,
      scenario: typeof s === 'number' ? 'thin-exit' : s,
      exitDepthPercent: typeof s === 'number' ? s : 100,
    }))
  );
  let samples: { mode: Mode | 'nonoverlap'; starts: number[]; activity?: string }[] = [{ mode, starts }];
  let selected = [...policies];
  if (pair) {
    assert(pair.length === 2 && pair[0] !== pair[1], 'Expected two distinct policies');
    const before = policies.get(pair[0]);
    const after = policies.get(pair[1]);
    assert(before && after, 'Unknown policy in pair');
    selected = [
      [pair[0], before],
      [pair[1], after],
    ];
    samples = activityGroups(starts, before, after).map((bucket) => ({ mode, ...bucket }));
  } else if (mode === 'hourly') samples.push({ mode: 'nonoverlap', starts: disjoint });
  return samples.flatMap((sample) =>
    selected.flatMap(([policy, reviews]) => {
      assert.equal(reviews.size, starts.length, 'Missing policy review');
      for (const entries of reviews.values())
        if (entries) assert.equal(entries.size, groups.length, 'Incomplete grant scenarios');
      return groups.map((group) => ({
        mode: sample.mode,
        ...(sample.activity && { activity: sample.activity }),
        policy,
        ...group,
        ...totals(reviews, sample.starts, Object.values(group).join(',')),
      }));
    })
  );
}

/** Combine named offline sources into one CSV with a single header. */
export function grantSummaryCsv(args: string[]) {
  const modes = new Set<string>();
  const lines: string[] = [];
  const pair = args[0] === '--pair' ? args[1]?.split(',') : undefined;
  if (pair) args = args.slice(2);
  assert(args.length > 0 && args.length % 2 === 0, 'Expected --daily FILE and/or --hourly FILE');
  for (let i = 0; i < args.length; i += 2) {
    const flag = args[i];
    assert((flag === '--daily' || flag === '--hourly') && !modes.has(flag), 'Invalid or duplicate grant mode');
    modes.add(flag);
    const rows = summarizeGrants(flag === '--daily' ? 'daily' : 'hourly', readFileSync(args[i + 1], 'utf8'), pair);
    if (!lines.length) lines.push(Object.keys(rows[0]).join(','));
    for (const row of rows) lines.push(Object.values(row).join(','));
  }
  return lines.join('\n') + '\n';
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.stdout.write(grantSummaryCsv(process.argv.slice(2)));
}
