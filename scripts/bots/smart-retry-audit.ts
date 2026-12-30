/**
 * Attribute paid exit failures after scoring using only completed development reports.
 * node --import tsx scripts/bots/smart-retry-audit.ts > NEW_FILE.json
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { codec, fromCodec, toCodec } from '@/features/bot-trading/amounts';
import type { QuantFailedFill, QuantFill } from '@/features/bot-trading/quant-loop';
import type { CadenceEvent } from './smart-cadence-rule';

const hour = 3_600_000;
const clocks = ['direct', 'delay', 'delayHalf'] as const;
const header =
  'startUtc,panel,phase,scenario,arm,review,cashXor,markedXor,feesXor,drawdownBps,fills,losingTrips,unsold,failures,pending';
type Arm = 'wait' | 'retry';
type Trace = {
  startMs: number;
  phase: number;
  scenario: string;
  arm: string;
  panel: string;
  heldDai: string;
  events: Pick<CadenceEvent, 'side' | 'action' | 'at' | 'minimum' | 'fee' | 'input'>[];
  fills: Pick<QuantFill, 'side' | 'timestamp' | 'quotedAt' | 'input' | 'output' | 'partial' | 'fee' | 'swapFeeXor'>[];
  failed: Pick<QuantFailedFill, 'side' | 'timestamp' | 'quotedAt' | 'fee' | 'reason'>[];
};
type Evidence = { csv: string; inventory: string; traces: Trace[] };
type Failure = 'stale' | 'failed';
type Outcome = 'recovered' | 'soldAtLoss' | 'censored';
type Attempt = { submittedUtc: string; outcome: Failure | 'partial' | 'closed' | 'pending'; feeXor: string };
const units = (s: string) => BigInt(toCodec(s, 18));
const xor = (n: bigint) => (n < 0n ? '-' : '') + fromCodec(String(n < 0n ? -n : n), 18);
const utc = (ms: number) => new Date(ms).toISOString();
const wanted = (s: string) => clocks.some((name) => s === name);

/**
 * A paid slippage failure means the signed minimum went stale. An explicit execution failure
 * is distinct. Skipped quotes spend nothing. Include pending submissions in time to first retry
 * but charge only receipts. A partial sale never resets exposure or the position's cost basis.
 */
export function saleEpisodes(t: Trace) {
  const end = t.startMs + 336 * hour;
  const lag = t.scenario === 'direct' ? 0 : hour;
  assert(wanted(t.scenario) && Number.isSafeInteger(end) && t.startMs % hour === 0);
  const receipts = [...t.fills, ...t.failed].sort((a, b) => a.timestamp - b.timestamp);
  const submitted = t.events.filter((e) => e.action === 'submit');
  const pending = submitted.length - receipts.length;
  assert(pending === 0 || pending === 1, 'Unmatched submission');
  let held = 0n,
    cash = 0n,
    net = 0n,
    network = 0n,
    pool = 0n,
    failedBuys = 0,
    failedBuysFee = 0n;
  let active: { at: number; cause: Failure; fee: bigint; retries: Attempt[] } | undefined;
  const finish = (at: number, outcome: Outcome) => {
    assert(active);
    const { retries } = active;
    return {
      startUtc: utc(t.startMs),
      phase: t.phase,
      firstFailureUtc: utc(active.at),
      cause: active.cause,
      firstFeeXor: xor(active.fee),
      retries,
      firstRetryHours: retries.length ? (Date.parse(retries[0].submittedUtc) - active.at) / hour : null,
      outcome,
      exposureHours: (at - active.at) / hour,
      closedNetXor: outcome === 'censored' ? null : xor(net),
    };
  };
  const episodes: ReturnType<typeof finish>[] = [];
  for (const [i, e] of submitted.entries()) {
    const r = receipts[i];
    const input = codec(e.input),
      minimum = codec(e.minimum),
      fee = codec(e.fee);
    assert(input > 0n && fee > 0n && minimum > 0n);
    assert(e.side === 'buy' ? held === 0n : e.side === 'sell' && input <= held, 'Invalid inventory');
    assert(
      e.at >= t.startMs && e.at < end && e.at % hour === 0 && (!i || e.at > receipts[i - 1].timestamp),
      'Invalid submission clock'
    );
    const attempt = (outcome: Attempt['outcome']) =>
      active?.retries.push({
        submittedUtc: utc(e.at),
        outcome,
        feeXor: r ? r.fee : '0',
      });
    if (!r) {
      assert(e.at + lag >= end, 'Missing receipt');
      attempt('pending');
      continue;
    }
    assert(
      r.quotedAt === e.at && r.side === e.side && r.timestamp === e.at + lag && r.timestamp < end,
      'Unmatched receipt'
    );
    assert.equal(units(r.fee), fee);
    cash -= fee;
    net -= fee;
    network += fee;
    if ('reason' in r) {
      assert(r.reason === 'failed' || r.reason === 'slippage');
      const cause = r.reason === 'slippage' ? 'stale' : 'failed';
      if (r.side === 'buy') {
        failedBuys++;
        failedBuysFee += fee;
      } else if (!active) active = { at: r.timestamp, cause, fee, retries: [] };
      else attempt(cause);
      continue;
    }
    assert.equal(units(r.input), input);
    const output = units(r.output);
    assert(output >= minimum, 'Below signed minimum');
    pool += units(r.swapFeeXor!);
    if (r.side === 'buy') {
      held = output;
      cash -= input;
      net -= input;
      continue;
    }
    held -= input;
    assert.equal(!!r.partial, held > 0n, 'Partial mismatch');
    cash += output;
    net += output;
    attempt(held ? 'partial' : 'closed');
    if (!held) {
      if (active) episodes.push(finish(r.timestamp, net >= 0n ? 'recovered' : 'soldAtLoss'));
      active = undefined;
      // Failed bids while flat are charged to the next acquired position, as in inventory.csv.
      net = 0n;
    }
  }
  if (active) episodes.push(finish(end, 'censored'));
  assert.equal(units(t.heldDai), held, 'Held DAI mismatch');
  return { episodes, cash, network, pool, failedBuys, failedBuysFee, pending };
}
type Session = ReturnType<typeof saleEpisodes>;

/** Independently check exposure through the exclusive cutoff, including each final hourly mark. */
function checkInventory(session: Session, fields: Record<string, string>) {
  const { episodes } = session;
  const recovered = episodes.filter((e) => e.outcome === 'recovered');
  const duration = (items: typeof episodes) => items.reduce((s, e) => s + e.exposureHours * hour, 0);
  const expected = {
    episodes: episodes.length,
    unresolved: episodes.filter((e) => e.outcome === 'censored').length,
    exposedMs: duration(episodes),
    postFailureLongestMs: Math.max(0, ...episodes.map((e) => e.exposureHours * hour)),
    postFailureRecovered: recovered.length,
    postFailureRecoveryMs: duration(recovered),
    postFailureSoldAtLoss: episodes.filter((e) => e.outcome === 'soldAtLoss').length,
    failedBuys: session.failedBuys,
    failedSells: episodes.reduce(
      (s, e) => s + 1 + e.retries.filter((r) => r.outcome === 'failed' || r.outcome === 'stale').length,
      0
    ),
    pending: session.pending,
  };
  for (const [key, value] of Object.entries(expected))
    assert.equal(fields[key], String(value), 'Inventory mismatch ' + key);
}

/** Match both files to the same grants and reject orphaned receipts and nonzero refused starts. */
function ledger(arm: Arm, { csv, inventory, traces }: Evidence) {
  const items = new Map<string, Trace>(),
    metrics = new Map<string, Record<string, string>>();
  for (const t of traces) {
    if (!wanted(t.scenario)) continue;
    const key = [utc(t.startMs), t.phase, t.scenario].join();
    assert(t.arm === arm && !items.has(key), 'Mislabeled or duplicate trace');
    items.set(key, t);
  }
  const [names, ...values] = inventory
    .trimEnd()
    .split('\n')
    .map((s) => s.split(','));
  assert.deepEqual(names.slice(0, 4), ['startUtc', 'phase', 'scenario', 'arm']);
  for (const v of values) {
    if (!wanted(v[2]) || v[3] === 'control') continue;
    const key = v.slice(0, 3).join();
    assert(v.length === names.length && v[3] === arm && !metrics.has(key), 'Mislabeled or duplicate inventory');
    metrics.set(key, Object.fromEntries(names.map((key, i) => [key, v[i]])));
  }
  const [title, ...lines] = csv.trimEnd().split('\n');
  assert.equal(title, header);
  assert.equal(lines.length % 2, 0);
  const rows = new Map<
    string,
    { control: string; phase: number; scenario: string; startUtc: string; session?: Session }
  >();
  for (let i = 0; i < lines.length; i += 2) {
    const control = lines[i].split(','),
      fields = lines[i + 1].split(',');
    const [startUtc, panel, phase, scenario, label, review] = control;
    if (!wanted(scenario)) continue;
    const key = [startUtc, phase, scenario].join();
    assert(
      control.length === 15 && fields.length === 15 && label === 'control' && !rows.has(key),
      'Invalid or duplicate grant'
    );
    assert.deepEqual(fields.slice(0, 6), [startUtc, panel, phase, scenario, arm, review]);
    assert(/^(?:[0-9]|1[0-3])$/.test(phase) && utc(Date.parse(startUtc)) === startUtc && review && panel);
    const t = items.get(key),
      m = metrics.get(key);
    let session: Session | undefined;
    if (review === 'accepted') {
      assert(t && t.panel === panel && m, 'Missing evidence');
      session = saleEpisodes(t);
      checkInventory(session, m);
      assert.equal(fields[6], xor(session.cash), 'Cash mismatch');
      assert.equal(units(fields[8]), session.network + session.pool, 'Fee mismatch');
      assert.equal(fields[10], String(t.fills.length));
      assert.equal(fields[12], String(units(t.heldDai) > 0n));
      assert.equal(fields[13], String(t.failed.length));
      assert.equal(fields[14], String(!!session.pending));
      items.delete(key);
      metrics.delete(key);
    } else {
      assert.equal(fields.slice(6).join(), '0,0,0,0,0,0,false,0,false');
      assert.deepEqual(fields.slice(6), control.slice(6));
    }
    rows.set(key, { control: lines[i], phase: Number(phase), scenario, startUtc, session });
  }
  assert.equal(items.size + metrics.size, 0, 'Orphaned evidence');
  return rows;
}

/**
 * Finite-cohort bounds through a fixed horizon. An earlier loss closes the lot permanently.
 * Only earlier censoring leaves the outcome unknown. Holding time stops at any sale.
 * No assumptions about independent censoring or independent overlapping starts are needed.
 */
export function recoveryBounds(
  episodes: readonly Pick<Session['episodes'][number], 'outcome' | 'exposureHours'>[],
  hours: number
) {
  assert(Number.isSafeInteger(hours) && hours > 0);
  let recovered = 0,
    lost = 0,
    unknown = 0,
    observed = 0,
    unobserved = 0;
  for (const e of episodes) {
    assert(Number.isSafeInteger(e.exposureHours) && e.exposureHours >= 0);
    observed += Math.min(e.exposureHours, hours);
    if (e.exposureHours > hours) continue;
    if (e.outcome === 'recovered') recovered++;
    else if (e.outcome === 'soldAtLoss') lost++;
    else if (e.exposureHours < hours) {
      unknown++;
      unobserved += hours - e.exposureHours;
    }
  }
  return {
    hours,
    episodes: episodes.length,
    lost,
    unknown,
    minimumRecoveries: recovered,
    maximumRecoveries: recovered + unknown,
    minimumHoldingHours: observed,
    maximumHoldingHours: observed + unobserved,
  };
}

/** Totals are per scheduled cohort, with each episode's fees and duration counted once. */
function summarize(sessions: Session[]) {
  const episodes = sessions.flatMap((s) => s.episodes);
  const retries = episodes.flatMap((e) => e.retries);
  const counts = (outcome: Attempt['outcome']) => retries.filter((r) => r.outcome === outcome).length;
  const byOutcome = (outcome: Outcome) => {
    const rows = episodes.filter((e) => e.outcome === outcome);
    return { count: rows.length, hours: rows.reduce((n, e) => n + e.exposureHours, 0) };
  };
  const retryFailures = counts('stale') + counts('failed');
  const failedSales = episodes.length + retryFailures;
  const failedBuys = sessions.reduce((s, r) => s + r.failedBuys, 0);
  const firstFees = episodes.reduce((n, e) => n + units(e.firstFeeXor), 0n);
  const retryFees = retries.reduce((n, e) => n + units(e.feeXor), 0n);
  const failedRetryFees = retries.reduce(
    (n, e) => n + (['stale', 'failed'].includes(e.outcome) ? units(e.feeXor) : 0n),
    0n
  );
  const observed = episodes.filter((e) => e.firstRetryHours !== null);
  return {
    failures: failedBuys + failedSales,
    failedBuys,
    failedSales,
    episodes: episodes.length,
    bounds: [24, 72, 168].map((h) => recoveryBounds(episodes, h)),
    firstStale: episodes.filter((e) => e.cause === 'stale').length,
    firstFailed: episodes.filter((e) => e.cause === 'failed').length,
    retries: {
      submitted: retries.length,
      stale: counts('stale'),
      failed: counts('failed'),
      partial: counts('partial'),
      closed: counts('closed'),
      pending: counts('pending'),
    },
    firstRetry: {
      observed: observed.length,
      hours: observed.reduce((n, e) => n + e.firstRetryHours!, 0),
      censored: episodes.length - observed.length,
    },
    recovered: byOutcome('recovered'),
    soldAtLoss: byOutcome('soldAtLoss'),
    censored: byOutcome('censored'),
    exposureHours: episodes.reduce((n, e) => n + e.exposureHours, 0),
    longestHours: Math.max(0, ...episodes.map((e) => e.exposureHours)),
    totalFeesXor: xor(sessions.reduce((s, r) => s + r.network + r.pool, 0n)),
    failedBidFeesXor: xor(sessions.reduce((s, r) => s + r.failedBuysFee, 0n)),
    firstFailureFeesXor: xor(firstFees),
    retryNetworkFeesXor: xor(retryFees),
    failedRetryFeesXor: xor(failedRetryFees),
    failedSaleFeesXor: xor(firstFees + failedRetryFees),
    cashXor: xor(sessions.reduce((s, r) => s + r.cash, 0n)),
  };
}

/** Remove all paired starts matching either arm's first failure hour, retaining refusals at zero. */
export function compareRetries(wait: Evidence, retry: Evidence) {
  const a = ledger('wait', wait),
    b = ledger('retry', retry);
  assert.equal(a.size, b.size);
  const pairs = [...a]
    .map(([key, before]) => {
      const after = b.get(key);
      assert(after && before.control === after.control, 'Different controls');
      const hours = [before.session, after.session].flatMap((s) => s?.episodes.map((e) => e.firstFailureUtc) ?? []);
      return { ...before, wait: before.session, retry: after.session, hours };
    })
    .sort((x, y) => Date.parse(x.startUtc) - Date.parse(y.startUtc));
  return clocks.flatMap((scenario) =>
    [false, true].map((daily) => {
      const rows = pairs.filter((s) => s.scenario === scenario && (daily || s.phase === 0));
      const sessions = (arm: Arm, subset: typeof rows) => subset.flatMap((r) => (r[arm] ? [r[arm]] : []));
      const delta = (subset: typeof rows) =>
        xor(subset.reduce((s, r) => s + (r.retry?.cash ?? 0n) - (r.wait?.cash ?? 0n), 0n));
      const side = (arm: Arm) => {
        const all = sessions(arm, rows);
        return { ...summarize(all), details: all.flatMap((s) => s.episodes) };
      };
      const hours = [...new Set(rows.flatMap((s) => s.hours))].sort();
      const omitEither = hours.map((firstFailureUtc) => {
        const kept = rows.filter((s) => !s.hours.includes(firstFailureUtc));
        const remaining = (arm: Arm) => {
          const { failures, failedSales, exposureHours } = summarize(sessions(arm, kept));
          return { failures, failedSales, exposureHours };
        };
        return {
          firstFailureUtc,
          removed: rows.length - kept.length,
          kept: kept.length,
          wait: remaining('wait'),
          retry: remaining('retry'),
          cashDeltaXor: delta(kept),
        };
      });
      const accepted = sessions('wait', rows).length;
      return {
        scenario,
        daily,
        scheduled: rows.length,
        accepted,
        refused: rows.length - accepted,
        wait: side('wait'),
        retry: side('retry'),
        cashDeltaXor: delta(rows),
        omitEither,
      };
    })
  );
}

/** Read the two completed study outputs. No market inputs or replay code are loaded. */
export function retryAudit() {
  const load = (arm: Arm): Evidence => {
    const root = 'docs/reports/smart-' + arm + '/';
    return {
      csv: readFileSync(root + 'grants.csv', 'utf8'),
      inventory: readFileSync(root + 'inventory.csv', 'utf8'),
      traces: JSON.parse(readFileSync(root + 'fills.json', 'utf8')),
    };
  };
  const report = compareRetries(load('wait'), load('retry'));
  for (const row of report) {
    assert.equal(row.scheduled, row.daily ? 177 : 14);
    assert.equal(row.accepted, row.daily ? 117 : 10);
  }
  return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 2);
  process.stdout.write(JSON.stringify(retryAudit(), null, 2) + '\n');
}
