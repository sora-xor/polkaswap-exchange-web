/**
 * Post-score development report. Run with node --import tsx scripts/bots/smart-recheck-attribution.ts <study>.
 * Amounts are totals for paired scheduled starts. Each comparison is candidate minus baseline.
 * The four signed components of cashXor are closedXor, openXor, feeOnlyXor and trailingFeesXor.
 * Gained and lost report the active side of an idle transition, with the original sign of that account.
 * Overlapping starts can share the same first bid, failed receipt or profitable exit.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { fromCodec, toCodec } from '@/features/bot-trading/amounts';
import { attributeBid } from './smart-bid-attribution';

const arms = ['wait', 'now', 'hour', 'recheck'] as const;
type Arm = (typeof arms)[number];
type Evidence = Parameters<typeof attributeBid>[0];
type Trace = Evidence['traces'][number];
type Audit = ReturnType<typeof attributeBid>[number];
const units = (s: string) => BigInt(toCodec(s, 18));
const signed = (s: string) => (s.startsWith('-') ? -units(s.slice(1)) : units(s));
const xor = (n: bigint) => (n < 0n ? '-' : '') + fromCodec(String(n < 0n ? -n : n), 18);

/** Translate only validated treatment labels. Preserve the original controls and receipt fields. */
function slot(arm: Arm, data: Evidence, label: 'wait' | 'bid'): Evidence {
  const rows = data.csv.trimEnd().split('\n');
  for (let i = 2; i < rows.length; i += 2) {
    const row = rows[i].split(',');
    assert.equal(row[4], arm, 'Unexpected grant arm');
    row[4] = label;
    rows[i] = row.join();
  }
  const traces = data.traces.map((t) => {
    assert.equal(t.arm, arm, 'Unexpected receipt arm');
    return { ...t, arm: label };
  });
  return { csv: rows.join('\n'), traces };
}

/** Charge all failed fees through a completed liquidation to that lot. Keep net proceeds from any
 * partial sales together with the residual open lot. Fees spent while flat after closing stay separate.
 */
function account(t: Trace) {
  let closed = 0n,
    current = 0n;
  const order = t.events.find((e) => e.action === 'submit');
  const exits: number[] = [];
  for (const receipt of [...t.fills, ...t.failed].sort((a, b) => a.timestamp - b.timestamp)) {
    current -= units(receipt.fee);
    if ('reason' in receipt) continue;
    current += receipt.side === 'buy' ? -units(receipt.input) : units(receipt.output);
    if (receipt.side === 'sell' && !receipt.partial) {
      closed += current;
      if (current > 0n) exits.push(receipt.timestamp);
      current = 0n;
    }
  }
  const unsold = units(t.heldDai) > 0n;
  const feeOnly = !t.fills.length && t.failed.length > 0;
  const cash = closed + current;
  const result = () => {
    if (!order) return 'idle';
    if (feeOnly) return 'feeOnly';
    if (!t.fills.length) return 'pending';
    if (unsold) return 'unsold';
    return cash > 0n ? 'profitable' : cash < 0n ? 'loss' : 'flat';
  };
  return {
    start: t.startMs,
    first: order?.at,
    exits,
    failedFirst: !!order && t.failed.some((r) => r.quotedAt === order.at),
    result: result(),
    cash,
    closed,
    open: unsold ? current : 0n,
    feeOnly: feeOnly ? current : 0n,
    trailing: !unsold && !feeOnly ? current : 0n,
    fills: t.fills.length,
    failures: t.failed.length,
  };
}
type Account = ReturnType<typeof account>;

/** Count each newly active account exactly once, even after a failed initial bid and a successful retry. */
function activated(prior: Account[], next: Account[]) {
  const idle = new Set(prior.filter((s) => s.result === 'idle').map((s) => s.start));
  const active = next.filter((s) => idle.has(s.start) && s.result !== 'idle');
  const profitable = active.filter((s) => s.result === 'profitable');
  const count = (result: Account['result']) => active.filter((s) => s.result === result).length;
  return {
    accounts: active.length,
    profitable: profitable.length,
    feeOnly: count('feeOnly'),
    unsold: count('unsold'),
    pendingOnly: count('pending'),
    flat: count('flat'),
    loss: count('loss'),
    cashXor: xor(active.reduce((s, a) => s + a.cash, 0n)),
    quoteHours: new Set(active.map((a) => a.first)).size,
    profitableQuoteHours: new Set(profitable.map((a) => a.first)).size,
    profitableExitHours: new Set(profitable.flatMap((a) => a.exits)).size,
  };
}

/** Report the extremes of leave-one-hour-out cash across both arms. Ties use the earliest UTC event. */
function sensitivity({ rows, ...signs }: Audit['omitFirstQuote']) {
  let minimum: (typeof rows)[number] | null = null;
  let maximum: (typeof rows)[number] | null = null;
  for (const row of rows) {
    const cash = signed(row.cashDeltaXor);
    if (!minimum || cash < signed(minimum.cashDeltaXor)) minimum = row;
    if (!maximum || cash > signed(maximum.cashDeltaXor)) maximum = row;
  }
  return { ...signs, hours: rows.length, minimum, maximum };
}

/** Equal-weight scheduled totals, with refused grants carried at zero and no inventory credited to spendable cash. */
function totals(rows: Account[], worstDrawdownBps: number) {
  const amount = (key: 'cash' | 'closed' | 'open' | 'feeOnly' | 'trailing') =>
    xor(rows.reduce((n, r) => n + r[key], 0n));
  const count = (result: Account['result']) => rows.filter((r) => r.result === result).length;
  return {
    cashXor: amount('cash'),
    closedXor: amount('closed'),
    openXor: amount('open'),
    feeOnlyXor: amount('feeOnly'),
    trailingFeesXor: amount('trailing'),
    fills: rows.reduce((n, r) => n + r.fills, 0),
    failures: rows.reduce((n, r) => n + r.failures, 0),
    idle: count('idle'),
    firstFailures: rows.filter((r) => r.failedFirst).length,
    firstQuoteHours: new Set(rows.flatMap((r) => (r.first === undefined ? [] : [r.first]))).size,
    feeOnly: count('feeOnly'),
    unsold: count('unsold'),
    profitable: count('profitable'),
    worstDrawdownBps,
  };
}

/** Compare all unordered arm pairs once, preserving the three principal clocks and disjoint/daily calendars. */
export function attributeRecheck(evidence: Record<Arm, Evidence>) {
  const pairs = arms.flatMap((candidate, i) =>
    arms.slice(0, i).map((baseline) => ({
      baseline,
      candidate,
      audit: attributeBid(slot(baseline, evidence[baseline], 'wait'), slot(candidate, evidence[candidate], 'bid')),
    }))
  );
  return pairs[0].audit.map(({ scenario, daily, scheduled, refused }, index) => {
    const select = (arm: Arm) =>
      evidence[arm].traces.filter((t) => t.scenario === scenario && (daily || !t.phase)).map(account);
    const sessions = new Map(arms.map((arm) => [arm, select(arm)]));
    const drawdowns = new Map<Arm, number>();
    const comparisons = pairs.map(({ baseline, candidate, audit }) => {
      const { total, firstAttempt, paidBuys, paidSales, omitFirstQuote, omitSale, omitFailedReceipt } = audit[index];
      const { waitDrawdownBps, bidDrawdownBps, ...delta } = total;
      drawdowns.set(baseline, waitDrawdownBps);
      drawdowns.set(candidate, bidDrawdownBps);
      const a = sessions.get(baseline)!,
        b = sessions.get(candidate)!;
      const gained = activated(a, b),
        lost = activated(b, a);
      assert.equal(gained.accounts, firstAttempt.gained?.accounts ?? 0);
      assert.equal(lost.accounts, firstAttempt.lost?.accounts ?? 0);
      assert.equal(gained.cashXor, firstAttempt.gained?.cashDeltaXor ?? '0');
      assert.equal(signed(lost.cashXor), -signed(firstAttempt.lost?.cashDeltaXor ?? '0'));
      const change = (key: 'cash' | 'closed') =>
        b.reduce((n, r) => n + r[key], 0n) - a.reduce((n, r) => n + r[key], 0n);
      assert.equal(change('cash'), signed(delta.cashDeltaXor));
      assert.equal(change('closed'), signed(delta.closedCashDeltaXor));
      return {
        baseline,
        candidate,
        delta,
        gained,
        lost,
        paidBuys,
        paidSales,
        omitFirstQuote: sensitivity(omitFirstQuote),
        omitSale: sensitivity(omitSale),
        omitFailedReceipt: sensitivity(omitFailedReceipt),
      };
    });
    const summary = Object.fromEntries(
      arms.map((arm) => [arm, totals(sessions.get(arm)!, drawdowns.get(arm)!)] as const)
    );
    return { scenario, daily, scheduled, refused, summary, comparisons };
  });
}

/** Restrict input to six scored files and the archived Wait grants and receipts. */
export function recheckAttribution(root: string, read: (file: string, encoding: 'utf8') => string = readFileSync) {
  const load = (arm: Arm): Evidence => {
    const dir = arm === 'wait' ? 'docs/reports/smart-wait' : join(root, arm);
    const csv = read(join(dir, 'grants.csv'), 'utf8');
    const fills = read(join(dir, 'fills.json'), 'utf8');
    if (arm === 'wait') {
      const hash = (s: string) => createHash('sha256').update(s).digest('hex');
      assert.equal(
        hash(csv),
        '4665273feff1d6252970957cbc7a5c4dabbef76c57c1c289c666e6d4916bb40e',
        'Changed Wait grants'
      );
      assert.equal(
        hash(fills),
        'a2a031417935eac08a9c34d6f8cd4c43cd604c959bbd7245f26139c418aac247',
        'Changed Wait receipts'
      );
    }
    return { csv, traces: JSON.parse(fills) };
  };
  const result = attributeRecheck({
    wait: load('wait'),
    now: load('now'),
    hour: load('hour'),
    recheck: load('recheck'),
  });
  for (const r of result) {
    assert.equal(r.scheduled, r.daily ? 177 : 14);
    assert.equal(r.refused, r.daily ? 60 : 4);
  }
  return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 3, 'Expected one scored study directory');
  process.stdout.write(JSON.stringify(recheckAttribution(process.argv[2]), null, 2) + '\n');
}
