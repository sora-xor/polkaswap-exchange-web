/**
 * Audit completed Latency and Margin ledgers only. No quote, policy or market loader is called.
 * Run node --import tsx scripts/bots/smart-margin-audit.ts > NEW_FILE.json
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { codec, fromCodec, toCodec } from '@/features/bot-trading/amounts';
import type { QuantFill, QuantFailedFill } from '@/features/bot-trading/quant-loop';
import type { CadenceEvent } from './smart-cadence-rule';

const scenarios = ['direct', 'delay', 'delayHalf'] as const;
const hour = 3_600_000;
const header =
  'startUtc,panel,phase,scenario,arm,review,cashXor,markedXor,feesXor,drawdownBps,fills,losingTrips,unsold,failures,pending';
type Arm = 'latency' | 'margin';
type Status = 'idle' | 'failed' | 'pending' | 'closed' | 'unsold';
type Trace = {
  startMs: number;
  panel: string;
  scenario: string;
  phase: number;
  arm: string;
  heldDai: string;
  events: Pick<CadenceEvent, 'action' | 'at' | 'side' | 'input' | 'minimum' | 'fee'>[];
  fills: Pick<QuantFill, 'side' | 'timestamp' | 'quotedAt' | 'input' | 'output' | 'fee' | 'swapFeeXor' | 'partial'>[];
  failed: Pick<QuantFailedFill, 'side' | 'timestamp' | 'quotedAt' | 'fee' | 'reason'>[];
};
type Evidence = { csv: string; traces: Trace[] };

const units = (s: string) => BigInt(toCodec(s, 18));
const signed = (s: string) => (s.startsWith('-') ? -units(s.slice(1)) : units(s));
const natural = (n: bigint) => (n < 0n ? '-' : '') + fromCodec(String(n < 0n ? -n : n), 18);

/** Independently reconcile all signed terms, net cash and remaining DAI in receipt order. */
function reconcile(t: Trace, fields: string[]) {
  const receipts = [...t.fills, ...t.failed].sort((a, b) => a.timestamp - b.timestamp);
  const submitted = t.events.filter((e) => e.action === 'submit');
  const end = t.startMs + 336 * hour;
  const pending = fields[14] === 'true';
  assert.equal(fields[14], String(pending));
  assert.equal(submitted.length, receipts.length + Number(pending), 'Unmatched submission');
  let cash = 0n,
    held = 0n,
    network = 0n,
    pool = 0n,
    failedFees = 0n;
  let lastBuyUtc: string | null = null,
    lastSaleUtc: string | null = null;
  for (const [i, e] of submitted.entries()) {
    const input = codec(e.input),
      minimum = codec(e.minimum),
      fee = codec(e.fee);
    assert(input > 0n && minimum > 0n && fee > 0n);
    assert(Number.isSafeInteger(e.at) && e.at >= t.startMs && e.at < end && (!i || receipts[i - 1].timestamp < e.at));
    assert(e.side === 'buy' ? held === 0n : e.side === 'sell' && held >= input, 'Invalid inventory');
    if (i === receipts.length) continue;
    const r = receipts[i];
    assert.equal(r.side, e.side);
    assert.equal(r.quotedAt, e.at);
    assert.equal(r.timestamp, e.at + (t.scenario === 'direct' ? 0 : hour));
    assert(r.timestamp < end);
    assert.equal(units(r.fee), fee);
    network += fee;
    cash -= fee;
    if ('reason' in r) {
      failedFees += fee;
      continue;
    }
    assert.equal(units(r.input), input);
    const received = units(r.output);
    assert(received >= minimum, 'Below signed minimum');
    // Pool charges are embedded in the natural outputs and appear separately in the fee column.
    pool += units(r.swapFeeXor!);
    if (e.side === 'buy') {
      lastBuyUtc = new Date(r.timestamp).toISOString();
      held += received;
      cash -= input;
    } else {
      held -= input;
      cash += received;
      assert.equal(Boolean(r.partial), held > 0n);
      if (!held) lastSaleUtc = new Date(r.timestamp).toISOString();
    }
  }
  assert.equal(held, units(t.heldDai), 'Held DAI mismatch');
  assert.equal(signed(fields[6]), cash, 'Cash mismatch');
  assert.equal(units(fields[8]), network + pool, 'Fee mismatch');
  assert.equal(fields[10], String(t.fills.length));
  assert.equal(fields[12], String(held > 0n), 'Unsold mismatch');
  assert.equal(fields[13], String(t.failed.length));
  const status: Status = held
    ? 'unsold'
    : t.fills.length
      ? 'closed'
      : pending
        ? 'pending'
        : t.failed.length
          ? 'failed'
          : 'idle';
  return {
    status,
    heldDai: t.heldDai,
    cashXor: natural(cash),
    markedXor: natural(signed(fields[7])),
    fills: t.fills.length,
    failedBuys: t.failed.filter((r) => r.side === 'buy').length,
    failedSales: t.failed.filter((r) => r.side === 'sell').length,
    failedFeesXor: natural(failedFees),
    pending,
    lastBuyUtc,
    lastSaleUtc,
  };
}

/** Pair by calendar coordinates. Keep refused grants separate from idle approvals. */
function ledger(arm: Arm, { csv, traces }: Evidence) {
  const [columns, ...lines] = csv.trimEnd().split('\n');
  assert.equal(columns, header);
  assert.equal(lines.length % 2, 0);
  const wanted = (s: string) => scenarios.some((name) => name === s);
  const index = new Map<string, Trace>();
  for (const t of traces) {
    if (!wanted(t.scenario)) continue;
    const key = [new Date(t.startMs).toISOString(), t.panel, t.phase, t.scenario].join();
    assert(t.arm === arm && !index.has(key), 'Duplicate or mislabeled trace');
    index.set(key, t);
  }
  const grants = new Map<
    string,
    {
      control: string;
      scenario: string;
      phase: number;
      startUtc: string;
      panel: string;
      outcome?: ReturnType<typeof reconcile>;
    }
  >();
  for (let i = 0; i < lines.length; i += 2) {
    const base = lines[i].split(','),
      fields = lines[i + 1].split(',');
    const [startUtc, panel, alignment, scenario, , review] = base;
    if (!wanted(scenario)) continue;
    assert(base.length === 15 && fields.length === 15 && base[4] === 'control' && fields[4] === arm);
    assert.deepEqual(fields.slice(0, 4), base.slice(0, 4));
    assert.equal(fields[5], review);
    const phase = Number(alignment);
    assert(panel && review && Number.isInteger(phase) && phase >= 0 && phase < 14);
    const key = base.slice(0, 4).join();
    assert(!grants.has(key), 'Duplicate grant');
    const t = index.get(key);
    assert.equal(Boolean(t), review === 'accepted', 'Trace and review disagree');
    if (!t) assert.deepEqual(fields.slice(6), ['0', '0', '0', '0', '0', '0', 'false', '0', 'false']);
    grants.set(key, { control: lines[i], scenario, phase, startUtc, panel, outcome: t && reconcile(t, fields) });
    index.delete(key);
  }
  assert.equal(index.size, 0, 'Orphaned trace');
  return grants;
}

/** Split disappearing unsold positions into completed sales and starts without any purchase. */
export function compareInventory(latency: Evidence, margin: Evidence) {
  const old = ledger('latency', latency),
    next = ledger('margin', margin);
  assert.equal(old.size, next.size);
  const pairs = [...old].map(([key, b]) => {
    const m = next.get(key);
    assert(m && b.control === m.control, 'Mismatched control');
    return {
      scenario: b.scenario,
      phase: b.phase,
      startUtc: b.startUtc,
      panel: b.panel,
      baseline: b.outcome,
      candidate: m.outcome,
    };
  });
  return scenarios.flatMap((scenario) =>
    [false, true].map((daily) => {
      const cohort = pairs.filter((p) => p.scenario === scenario && (daily || p.phase === 0));
      const accepted = cohort.flatMap(({ phase, startUtc, panel, baseline, candidate }) => {
        if (!baseline || !candidate) return [];
        return [
          {
            startUtc,
            panel,
            phase,
            baseline,
            candidate,
            cashDeltaXor: natural(signed(candidate.cashXor) - signed(baseline.cashXor)),
            markedDeltaXor: natural(signed(candidate.markedXor) - signed(baseline.markedXor)),
          },
        ];
      });
      const counts = () => ({ idle: 0, failed: 0, pending: 0, closed: 0, unsold: 0 });
      const baseline = counts(),
        candidate = counts();
      const transitions = { idle: counts(), failed: counts(), pending: counts(), closed: counts(), unsold: counts() };
      for (const { baseline: b, candidate: m } of accepted) {
        baseline[b.status]++;
        candidate[m.status]++;
        transitions[b.status][m.status]++;
      }
      const open = accepted.filter((r) => r.baseline.status === 'unsold');
      const recovered = open.filter((r) => r.candidate.status === 'closed');
      const avoided = open.filter((r) => !r.candidate.fills);
      const persistent = open.filter((r) => r.candidate.status === 'unsold');
      const newlyUnsold = accepted.filter((r) => r.baseline.status !== 'unsold' && r.candidate.status === 'unsold');
      assert.equal(baseline.unsold, recovered.length + avoided.length + persistent.length);
      assert.equal(candidate.unsold, newlyUnsold.length + persistent.length);
      return {
        scenario,
        daily,
        scheduled: cohort.length,
        accepted: accepted.length,
        baseline,
        candidate,
        transitions,
        newlyUnsold,
        recovered,
        avoided,
        persistent,
      };
    })
  );
}

/** Load only the two named development reports and require both calendars in every scenario. */
export function marginAudit() {
  const load = (arm: Arm): Evidence => {
    const root = 'docs/reports/smart-' + arm + '/';
    return {
      csv: readFileSync(root + 'grants.csv', 'utf8'),
      traces: JSON.parse(readFileSync(root + 'fills.json', 'utf8')),
    };
  };
  const rows = compareInventory(load('latency'), load('margin'));
  for (const r of rows) {
    assert.equal(r.scheduled, r.daily ? 177 : 14);
    assert.equal(r.accepted, r.daily ? 117 : 10);
  }
  return rows;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 2);
  process.stdout.write(JSON.stringify(marginAudit(), null, 2) + '\n');
}
