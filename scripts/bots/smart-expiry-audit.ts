/**
 * Compare spent sale fees and time to recovery by hours left at the first failed receipt.
 * node --import tsx scripts/bots/smart-expiry-audit.ts > docs/reports/smart-expiry/expiry-audit.json
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { fromCodec, toCodec } from '@/features/bot-trading/amounts';
import { recoveryBounds, saleEpisodes as reconstruct } from './smart-retry-audit';

const hour = 3_600_000;
const clocks = ['direct', 'delay', 'delayHalf'] as const;
const header =
  'startUtc,panel,phase,scenario,arm,review,cashXor,markedXor,feesXor,drawdownBps,fills,losingTrips,unsold,failures,pending';
type Arm = 'wait' | 'expiry';
type Trace = Parameters<typeof reconstruct>[0];
type Evidence = { csv: string; inventory: string; traces: Trace[] };
type Episode = ReturnType<typeof saleEpisodes>['episodes'][number];
const units = (s: string) => BigInt(toCodec(s, 18));
const xor = (n: bigint) => (n < 0n ? '-' : '') + fromCodec(String(n < 0n ? -n : n), 18);
const utc = (ms: number) => new Date(ms).toISOString();
const wanted = (s: string) => clocks.some((name) => s === name);

/** An episode begins on the first paid sale failure, with the final observed hour included. */
export function saleEpisodes(t: Trace) {
  const session = reconstruct(t);
  const end = t.startMs + 336 * hour;
  const episodes = session.episodes.map((e) => {
    const remainingHours = (end - Date.parse(e.firstFailureUtc)) / hour;
    assert(Number.isSafeInteger(remainingHours) && remainingHours >= e.exposureHours && remainingHours <= 336);
    if (e.outcome === 'censored') assert.equal(remainingHours, e.exposureHours);
    return { ...e, remainingHours };
  });
  return { ...session, episodes };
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

/** Include empty groups so sparse late failures remain visible on every calendar. */
function outcomes(episodes: Episode[]) {
  const byOutcome = (outcome: Episode['outcome']) => {
    const rows = episodes.filter((e) => e.outcome === outcome);
    return { count: rows.length, hours: rows.reduce((n, e) => n + e.exposureHours, 0) };
  };
  return {
    episodes: episodes.length,
    remainingHours: episodes.reduce((n, e) => n + e.remainingHours, 0),
    exposureHours: episodes.reduce((n, e) => n + e.exposureHours, 0),
    recovered: byOutcome('recovered'),
    soldAtLoss: byOutcome('soldAtLoss'),
    censored: byOutcome('censored'),
  };
}

/** Classify once on the measured time left before expiry, independent of the subsequent outcome. */
export function byRemainingHours(episodes: Episode[]) {
  return {
    '<=24': outcomes(episodes.filter((e) => e.remainingHours <= 24)),
    '25-72': outcomes(episodes.filter((e) => e.remainingHours > 24 && e.remainingHours <= 72)),
    '73-168': outcomes(episodes.filter((e) => e.remainingHours > 72 && e.remainingHours <= 168)),
    '>168': outcomes(episodes.filter((e) => e.remainingHours > 168)),
  };
}

/** Totals are per scheduled cohort, with each episode's fees and duration counted once. */
function summarize(sessions: Session[]) {
  const episodes = sessions.flatMap((s) => s.episodes);
  const retries = episodes.flatMap((e) => e.retries);
  const counts = (outcome: Episode['retries'][number]['outcome']) =>
    retries.filter((r) => r.outcome === outcome).length;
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
    ...outcomes(episodes),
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
export function compareExpiry(wait: Evidence, expiry: Evidence) {
  const a = ledger('wait', wait),
    b = ledger('expiry', expiry);
  assert.equal(a.size, b.size);
  const pairs = [...a]
    .map(([key, before]) => {
      const after = b.get(key);
      assert(after && before.control === after.control, 'Different controls');
      const hours = [before.session, after.session].flatMap((s) => s?.episodes.map((e) => e.firstFailureUtc) ?? []);
      return { ...before, wait: before.session, expiry: after.session, hours };
    })
    .sort((x, y) => Date.parse(x.startUtc) - Date.parse(y.startUtc));
  return clocks.flatMap((scenario) =>
    [false, true].map((daily) => {
      const rows = pairs.filter((s) => s.scenario === scenario && (daily || s.phase === 0));
      const sessions = (arm: Arm, subset: typeof rows) => subset.flatMap((r) => (r[arm] ? [r[arm]] : []));
      const delta = (subset: typeof rows) =>
        xor(subset.reduce((s, r) => s + (r.expiry?.cash ?? 0n) - (r.wait?.cash ?? 0n), 0n));
      const side = (arm: Arm) => {
        const all = sessions(arm, rows);
        const details = all.flatMap((s) => s.episodes);
        return { ...summarize(all), details, byRemainingHours: byRemainingHours(details) };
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
          expiry: remaining('expiry'),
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
        expiry: side('expiry'),
        cashDeltaXor: delta(rows),
        omitEither,
      };
    })
  );
}

/** Read the two completed study outputs. No market inputs or replay code are loaded. */
export function expiryAudit(read: (path: string, encoding: 'utf8') => string = readFileSync) {
  const load = (arm: Arm): Evidence => {
    const root = 'docs/reports/smart-' + arm + '/';
    return {
      csv: read(root + 'grants.csv', 'utf8'),
      inventory: read(root + 'inventory.csv', 'utf8'),
      traces: JSON.parse(read(root + 'fills.json', 'utf8')),
    };
  };
  const report = compareExpiry(load('wait'), load('expiry'));
  for (const row of report) {
    assert.equal(row.scheduled, row.daily ? 177 : 14);
    assert.equal(row.accepted, row.daily ? 117 : 10);
  }
  return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 2);
  process.stdout.write(JSON.stringify(expiryAudit(), null, 2) + '\n');
}
