/**
 * Postscore only. Match first bids to settled cash changes without loading any market history.
 * node --import tsx scripts/bots/smart-confirm-audit.ts > NEW_FILE.json
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { fromCodec, toCodec } from '@/features/bot-trading/amounts';
import type { openingConfirm } from './smart-confirm-comparison';

const hour = 3_600_000;
const columns =
  'startUtc,panel,phase,scenario,arm,review,cashXor,markedXor,feesXor,drawdownBps,fills,losingTrips,unsold,failures,pending';
const zero = '0,0,0,0,0,0,false,0,false';
type Cohort = ReturnType<typeof openingConfirm>[number];
type Opening = Cohort['starts'][number]['baseline'];
const units = (s: string) => (s.startsWith('-') ? -BigInt(toCodec(s.slice(1), 18)) : BigInt(toCodec(s, 18)));
const xor = (v: bigint) => (v < 0n ? '-' : '') + fromCodec(String(v < 0n ? -v : v), 18);
const mean = (sum: bigint, n: number) => (n ? xor(sum / BigInt(n)) : null);

/** Select all scheduled starts for this clock and alignment, keeping rejected reviews at zero. */
function grants(csv: string, arm: 'margin' | 'confirm', scenario: string, daily: boolean) {
  const [header, ...lines] = csv.trimEnd().split('\n');
  assert.equal(header, columns);
  assert.equal(lines.length % 2, 0);
  const rows = new Map<string, { control: string; fields: string[] }>();
  for (let i = 0; i < lines.length; i += 2) {
    const base = lines[i].split(',');
    const [utc, panel, phase, name, label, review] = base;
    if (name !== scenario || (!daily && phase !== '0')) continue;
    const fields = lines[i + 1].split(',');
    assert(fields.length === 15 && base.length === 15 && label === 'control' && panel && review);
    assert(/^(?:[0-9]|1[0-3])$/.test(phase) && new Date(utc).toISOString() === utc);
    assert.deepEqual(fields.slice(0, 6), [utc, panel, phase, name, arm, review]);
    if (review !== 'accepted') {
      assert.equal(fields.slice(6).join(), zero);
      assert.equal(base.slice(6).join(), zero);
    }
    assert(!rows.has(utc), 'Duplicate start');
    rows.set(utc, { control: lines[i], fields });
  }
  return rows;
}

/** A failed first bid followed by a successful retry does not count as a fee-only start. */
function reconcile(opening: Opening, fields: string[], lag: number) {
  const { bid, purchase, outcome } = opening;
  const cash = units(fields[6]),
    fees = BigInt(toCodec(fields[8], 18));
  for (const i of [10, 13]) assert.match(fields[i], /^(0|[1-9]\d{0,2})$/);
  assert.match(fields[14], /^(true|false)$/);
  const fills = Number(fields[10]),
    failures = Number(fields[13]),
    pending = fields[14] === 'true';
  assert.equal(Boolean(purchase), fills > 0);
  assert.equal(bid === null, outcome === 'idle');
  assert.equal(outcome === 'idle', !pending && !fills && !failures);
  assert.equal(outcome === 'pending', pending && !fills && !failures);
  if (!fills) assert.equal(cash, -fees, 'Unexplained cash with no fills');
  if (outcome === 'failed') assert(failures > 0 && fees > 0n);
  const start = Date.parse(fields[0]),
    end = start + 336 * hour;
  if (bid) {
    assert(Number.isSafeInteger(bid.at) && bid.at >= start && bid.at < end && bid.at % hour === 0);
    assert(units(bid.xor) > 0n && units(bid.minimumDai) > 0n);
    if (outcome === 'filled') {
      assert(purchase && purchase.at === bid.at + lag && units(purchase.xor) === units(bid.xor));
      assert(units(purchase.receivedDai) >= units(bid.minimumDai));
    } else if (purchase) assert(outcome === 'failed' && purchase.at > bid.at + lag);
    if (purchase) assert(purchase.at < end);
  }
  return { cash, fees, fills, failures, feeOnly: !fills && failures > 0 };
}

/**
 * Assign changed starts once to the earlier first submission, even when only one policy bids.
 * Deleting either side's matching hour as a separate check can remove additional starts.
 * These are descriptive sensitivity checks. Refused starts stay in every denominator.
 */
export function compareTiming(cohort: Pick<Cohort, 'scenario' | 'daily' | 'starts'>, margin: string, confirm: string) {
  const { scenario, daily, starts } = cohort;
  const before = grants(margin, 'margin', scenario, daily),
    after = grants(confirm, 'confirm', scenario, daily);
  assert.equal(before.size, after.size);
  const linked = new Map(starts.map((s) => [s.startUtc, s]));
  assert.equal(linked.size, starts.length, 'Duplicate opening');
  const pairs = [...before].flatMap(([utc, b]) => {
    const c = after.get(utc);
    assert(c && c.control === b.control, 'Different paired controls');
    const start = linked.get(utc);
    if (b.fields[5] !== 'accepted') {
      assert(!start, 'Refused opening');
      return [];
    }
    assert(start && String(start.phase) === b.fields[2], 'Missing or misaligned opening');
    const { baseline: x, candidate: y } = start;
    const lag = scenario === 'direct' ? 0 : hour;
    const prior = reconcile(x, b.fields, lag),
      current = reconcile(y, c.fields, lag);
    const delta = current.cash - prior.cash;
    const a = x.bid?.at,
      z = y.bid?.at;
    const timing =
      a === undefined
        ? z === undefined
          ? 'neither'
          : 'gained'
        : z === undefined
          ? 'lost'
          : a === z
            ? 'same'
            : z < a
              ? 'earlier'
              : 'later';
    const termsChanged = x.bid?.xor !== y.bid?.xor || x.bid?.minimumDai !== y.bid?.minimumDai;
    const changed =
      a !== z ||
      termsChanged ||
      x.outcome !== y.outcome ||
      prior.fills !== current.fills ||
      prior.failures !== current.failures ||
      prior.fees !== current.fees ||
      delta !== 0n;
    const first = a === undefined ? z : z === undefined ? a : Math.min(a, z);
    assert(!changed || first !== undefined, 'Changed outcome without a bid');
    return [{ ...start, prior, current, delta, timing, changed, first }] as const;
  });
  const scheduled = before.size,
    accepted = pairs.length;
  assert.equal(accepted, starts.length, 'Unmatched opening');
  const sum = (group: typeof pairs) => group.reduce((s, r) => s + r.delta, 0n);
  const total = sum(pairs);
  const counts = () => ({ idle: 0, failed: 0, filled: 0, pending: 0 });
  const transitions = { idle: counts(), failed: counts(), filled: counts(), pending: counts() };
  const timing = { earlier: 0, later: 0, same: 0, gained: 0, lost: 0, neither: 0 };
  for (const r of pairs) {
    transitions[r.baseline.outcome][r.candidate.outcome]++;
    timing[r.timing]++;
  }
  const stats = (side: 'baseline' | 'candidate') => {
    const attempts = pairs.filter((r) => r[side].bid);
    const failures = attempts.filter((r) => r[side].outcome === 'failed');
    const only = failures.filter((r) => (side === 'baseline' ? r.prior : r.current).feeOnly);
    const hours = (rows: typeof pairs) => new Set(rows.map((r) => r[side].bid!.at)).size;
    return {
      submitted: attempts.length,
      quoteHours: hours(attempts),
      failedFirst: failures.length,
      failedHours: hours(failures),
      feeOnly: only.length,
      feeOnlyHours: hours(only),
    };
  };
  const changed = pairs.filter((r) => r.changed);
  const remaining = (removed: typeof pairs) => {
    const removedCash = sum(removed);
    const kept = scheduled - removed.length;
    return {
      removed: removed.length,
      removedCashDeltaXor: xor(removedCash),
      kept,
      meanCashDeltaXor: mean(total - removedCash, kept),
    };
  };
  const groups = [...new Set(changed.map((r) => r.first!))]
    .sort((a, b) => a - b)
    .map((at) => {
      const matched = changed.filter((r) => r.first === at);
      const either = pairs.filter((r) => r.baseline.bid?.at === at || r.candidate.bid?.at === at);
      return {
        quoteUtc: new Date(at).toISOString(),
        omit: remaining(matched),
        omitEither: remaining(either),
        starts: matched.map((r) => ({
          startUtc: r.startUtc,
          phase: r.phase,
          timing: r.timing,
          baseline: r.baseline.outcome,
          candidate: r.candidate.outcome,
          baselineFeeOnly: r.prior.feeOnly,
          candidateFeeOnly: r.current.feeOnly,
          cashDeltaXor: xor(r.delta),
        })),
      };
    });
  assert.equal(
    groups.reduce((s, g) => s + units(g.omit.removedCashDeltaXor), 0n),
    total
  );
  return {
    scenario,
    daily,
    scheduled,
    accepted,
    refused: scheduled - accepted,
    transitions,
    timing,
    baseline: stats('baseline'),
    candidate: stats('candidate'),
    feeOnlyGained: pairs.filter((r) => !r.prior.feeOnly && r.current.feeOnly).length,
    feeOnlyAvoided: pairs.filter((r) => r.prior.feeOnly && !r.current.feeOnly).length,
    totalCashDeltaXor: xor(total),
    meanCashDeltaXor: mean(total, scheduled),
    changedStarts: changed.length,
    changedHours: groups.length,
    groups,
  };
}

/** Verify the six paired development calendars and cross-check the original first-bid counts. */
export function timingAudit() {
  const root = 'docs/reports/smart-confirm/';
  const { margin }: { margin: Cohort[] } = JSON.parse(readFileSync(root + 'openings.json', 'utf8'));
  const prior = readFileSync('docs/reports/smart-margin/grants.csv', 'utf8');
  const current = readFileSync(root + 'grants.csv', 'utf8');
  assert.equal(margin.length, 6);
  return (['direct', 'delay', 'delayHalf'] as const).flatMap((scenario) =>
    [false, true].map((daily) => {
      const row = margin.find((r) => r.scenario === scenario && r.daily === daily);
      assert(row);
      const result = compareTiming(row, prior, current);
      assert.equal(result.scheduled, daily ? 177 : 14);
      assert.equal(result.accepted, daily ? 117 : 10);
      assert.equal(result.accepted, row.accepted);
      assert.deepEqual(result.transitions, row.transitions);
      assert.equal(result.timing.earlier, row.firstBid.earlier);
      assert.equal(result.timing.later, row.firstBid.later);
      assert.equal(result.timing.same, row.firstBid.sameTime);
      return result;
    })
  );
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 2);
  process.stdout.write(JSON.stringify(timingAudit(), null, 2) + '\n');
}
