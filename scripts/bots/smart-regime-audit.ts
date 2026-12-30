/**
 * Pair Wait and Regime accounts and reconcile all paid attempts against both development ledgers.
 * Each clock has a disjoint and a daily calendar. omitEither leaves out one first-quote hour
 * at a time. omitFailedReceipt repeats that check for a failed first bid's inclusion hour.
 * node --import tsx scripts/bots/smart-regime-audit.ts > docs/reports/smart-regime/regime-audit.json
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { fromCodec, toCodec } from '@/features/bot-trading/amounts';
import { saleEpisodes } from './smart-expiry-audit';

export { saleEpisodes };

const hour = 3_600_000;
const clocks = ['direct', 'delay', 'delayHalf'] as const;
const header =
  'startUtc,panel,phase,scenario,arm,review,cashXor,markedXor,feesXor,drawdownBps,fills,losingTrips,unsold,failures,pending';
type Arm = 'wait' | 'regime';
type Trace = Parameters<typeof saleEpisodes>[0];
type Evidence = { csv: string; inventory: string; traces: Trace[] };
const units = (s: string) => BigInt(toCodec(s, 18));
const xor = (n: bigint) => (n < 0n ? '-' : '') + fromCodec(String(n < 0n ? -n : n), 18);
const utc = (ms: number) => new Date(ms).toISOString();
const wanted = (s: string) => clocks.some((name) => s === name);

type Session = ReturnType<typeof saleEpisodes> & { opening: ReturnType<typeof openingBid>; fills: number };

/** Attribute a bid to its own signed quote even when a later replacement fills. A pending
 * submission consumes no fee and counts as neither an idle account nor a receipt.
 */
function openingBid(t: Trace) {
  const order = t.events.find((e) => e.action === 'submit');
  if (!order) return;
  assert.equal(order.side, 'buy');
  const failed = t.failed.find((r) => r.quotedAt === order.at);
  const filled = t.fills.find((r) => r.quotedAt === order.at);
  const receipt = failed ?? filled;
  const fill = t.fills.find((r) => r.side === 'buy');
  return {
    startUtc: utc(t.startMs),
    quoteUtc: utc(order.at),
    receiptUtc: receipt ? utc(receipt.timestamp) : null,
    lagMs: receipt ? receipt.timestamp - order.at : null,
    outcome: failed ? 'failed' : filled ? 'filled' : 'pending',
    feeXor: receipt?.fee ?? '0',
    laterFill: !!failed && !!fill,
  };
}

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
      session = { ...saleEpisodes(t), opening: openingBid(t), fills: t.fills.length };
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

/** Count paid failures from receipts, including failed first bids later replaced successfully.
 * Pool charges are already reflected in receipt amounts and stay separate from network fees.
 */
function summarize(sessions: Session[]) {
  const openings = sessions.flatMap((s) => (s.opening ? [s.opening] : []));
  const misses = openings.filter((o) => o.outcome === 'failed');
  const episodes = sessions.flatMap((s) => s.episodes);
  const failedRetries = episodes.flatMap((e) => e.retries.filter((r) => ['failed', 'stale'].includes(r.outcome)));
  const failedSales = episodes.length + failedRetries.length;
  const failedBuys = sessions.reduce((a, s) => a + s.failedBuys, 0);
  const network = sessions.reduce((a, s) => a + s.network, 0n);
  const pool = sessions.reduce((a, s) => a + s.pool, 0n);
  return {
    fills: sessions.reduce((a, s) => a + s.fills, 0),
    idle: sessions.length - openings.length,
    feeOnly: sessions.filter((s) => !s.fills && s.network > 0n).length,
    submittedFirstBids: openings.length,
    filledFirstBids: openings.filter((o) => o.outcome === 'filled').length,
    pendingFirstBids: openings.filter((o) => o.outcome === 'pending').length,
    failedFirstBids: misses.length,
    laterFilled: misses.filter((o) => o.laterFill).length,
    failures: failedBuys + failedSales,
    failedBuys,
    failedSales,
    exposureHours: episodes.reduce((a, e) => a + e.exposureHours, 0),
    networkFeesXor: xor(network),
    poolFeesXor: xor(pool),
    totalFeesXor: xor(network + pool),
    failedFirstBidFeesXor: xor(misses.reduce((a, o) => a + units(o.feeXor), 0n)),
    failedBidFeesXor: xor(sessions.reduce((a, s) => a + s.failedBuysFee, 0n)),
    failedSaleFeesXor: xor(
      episodes.reduce((a, e) => a + units(e.firstFeeXor), 0n) + failedRetries.reduce((a, r) => a + units(r.feeXor), 0n)
    ),
    cashXor: xor(sessions.reduce((a, s) => a + s.cash, 0n)),
  };
}

/** Leave out the full pair whenever either policy used that quote or failed at that hour.
 * Refused starts stay at zero. The same pair can contribute to two different omissions.
 */
export function compareRegime(wait: Evidence, regime: Evidence) {
  const a = ledger('wait', wait),
    b = ledger('regime', regime);
  assert.equal(a.size, b.size);
  const pairs = [...a]
    .map(([key, before]) => {
      const after = b.get(key);
      assert(after && before.control === after.control, 'Different controls');
      const openings = [before.session, after.session].flatMap((s) => (s?.opening ? [s.opening] : []));
      return {
        ...before,
        wait: before.session,
        regime: after.session,
        quotes: openings.map((o) => o.quoteUtc),
        failures: openings.flatMap((o) => (o.outcome === 'failed' && o.receiptUtc ? [o.receiptUtc] : [])),
      };
    })
    .sort((x, y) => Date.parse(x.startUtc) - Date.parse(y.startUtc));
  return clocks.flatMap((scenario) =>
    [false, true].map((daily) => {
      const rows = pairs.filter((p) => p.scenario === scenario && (daily || !p.phase));
      const sessions = (arm: Arm, subset: typeof rows) => subset.flatMap((r) => (r[arm] ? [r[arm]] : []));
      const delta = (subset: typeof rows) =>
        xor(subset.reduce((s, r) => s + (r.regime?.cash ?? 0n) - (r.wait?.cash ?? 0n), 0n));
      const omit = (group: 'quotes' | 'failures') =>
        [...new Set(rows.flatMap((s) => s[group]))].sort().map((hourUtc) => {
          const kept = rows.filter((s) => !s[group].includes(hourUtc));
          return {
            hourUtc,
            removed: rows.length - kept.length,
            kept: kept.length,
            wait: summarize(sessions('wait', kept)),
            regime: summarize(sessions('regime', kept)),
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
        wait: summarize(sessions('wait', rows)),
        regime: summarize(sessions('regime', rows)),
        cashDeltaXor: delta(rows),
        openings: rows.flatMap((r) =>
          r.wait?.opening || r.regime?.opening
            ? [{ startUtc: r.startUtc, wait: r.wait?.opening ?? null, regime: r.regime?.opening ?? null }]
            : []
        ),
        omitEither: omit('quotes'),
        omitFailedReceipt: omit('failures'),
      };
    })
  );
}

/** Read the two completed study outputs. No market inputs or replay code are loaded. */
export function regimeAudit(read: (path: string, encoding: 'utf8') => string = readFileSync) {
  const load = (arm: Arm): Evidence => {
    const root = 'docs/reports/smart-' + arm + '/';
    return {
      csv: read(root + 'grants.csv', 'utf8'),
      inventory: read(root + 'inventory.csv', 'utf8'),
      traces: JSON.parse(read(root + 'fills.json', 'utf8')),
    };
  };
  const report = compareRegime(load('wait'), load('regime'));
  for (const row of report) {
    assert.equal(row.scheduled, row.daily ? 177 : 14);
    assert.equal(row.accepted, row.daily ? 117 : 10);
  }
  return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 2);
  process.stdout.write(JSON.stringify(regimeAudit(), null, 2) + '\n');
}
