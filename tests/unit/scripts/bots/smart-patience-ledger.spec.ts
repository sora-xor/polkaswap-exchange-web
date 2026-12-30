// @vitest-environment node
/** Audit only the fixed development ledgers and signed quotes. No strategy, replay or market loader runs here. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'vitest';
import { toCodec } from '@/features/bot-trading/amounts';
import type { inventoryMetrics } from '../../../../scripts/bots/smart-recovery-inventory';
import type { PatienceEvent } from '../../../../scripts/bots/smart-patience-rule';
import type { ContinuationEvent } from '../../../../scripts/bots/smart-continuation-rule';
import type { recoveryAttribution } from '../../../../scripts/bots/smart-recovery-attribution';
import { patienceSources, patienceStudy, verifyPatienceControls } from '../../../../scripts/bots/smart-patience-ledger';
import { execFileSync } from 'node:child_process';
import { patienceComparison } from '../../../../scripts/bots/smart-patience-comparison';

type Trace = Parameters<typeof recoveryAttribution>[0][number] & {
  events: ContinuationEvent[];
  decisions: PatienceEvent[];
  phase: number;
};
type Inventory = ReturnType<typeof inventoryMetrics>;
const root = 'docs/reports/smart-patience/';
const read = (name: string) => readFileSync(root + name, 'utf8');
const units = (s: string) => (s.startsWith('-') ? -BigInt(toCodec(s.slice(1), 18)) : BigInt(toCodec(s, 18)));
const hour = 3_600_000;
const duration = 336 * hour;
const [header, ...rows] = read('inventory.csv').trimEnd().split('\n');
const inventory = new Map<string, Inventory>();
const metrics = header.split(',').slice(4);
for (const line of rows) {
  const fields = line.split(',');
  assert.equal(fields.length, metrics.length + 4);
  const values = fields.slice(4).map((s, i) => {
    assert.match(s, /^(0|[1-9]\d*)$/);
    assert(Number.isSafeInteger(Number(s)));
    return [metrics[i], Number(s)];
  });
  inventory.set(fields.slice(0, 4).join(), Object.fromEntries(values) as Inventory);
}

const current = read('grants.csv'),
  prior = read('nativeNow.csv');
const grants = new Map(
  [current, prior].flatMap((csv) =>
    csv
      .trimEnd()
      .split('\n')
      .slice(1)
      .map((line) => {
        const r = line.split(',');
        return [[r[0], r[2], r[3], r[4]].join(), r] as const;
      })
  )
);
const all: { nativeNow: Trace[]; patience: Trace[] } = JSON.parse(read('fills.json'));
const traces = [...all.nativeNow, ...all.patience];
const key = (t: Trace) => [new Date(t.startMs).toISOString(), t.phase, t.scenario, t.arm].join();

describe('Smart trade timing evidence', () => {
  it('checks every paired control, source manifest, and the original three calendars', () => {
    assert.deepEqual(JSON.parse(read('summary.json')).files, patienceSources());
    verifyPatienceControls(current, prior);
    assert.throws(() => verifyPatienceControls(current.replace(',control,', ',other,'), prior));
    assert.throws(() => verifyPatienceControls(current, prior.replace(',nativeNow,', ',edited,')));
    assert.throws(() => patienceStudy(root), /EEXIST/);
    for (const [id, row] of grants) {
      if (row[4] !== 'patience') continue;
      const base = grants.get(id.replace(/,patience$/, ',nativeNow'))!;
      assert.deepEqual(row.slice(0, 4), base.slice(0, 4));
      assert.equal(row[5], base[5]);
      if (row[3] === 'direct') assert.deepEqual(row.slice(5), base.slice(5));
      if (row[5] !== 'accepted') assert(!inventory.has(id));
      else assert(inventory.has(id));
    }
  });
  it('recomputes participation, bootstrap and all 800 simultaneous comparisons', () => {
    assert.deepEqual(JSON.parse(read('comparison.json')), patienceComparison(current));
    execFileSync(process.execPath, ['--import', 'tsx', 'tests/unit/scripts/bots/fixtures/smart-patience-family.ts']);
  }, 30000);
  it('accounts for every submitted and pending order, both fees and the full time held', () => {
    const expected = new Set(
      [...inventory.keys()].filter((id) => {
        const [, phase, name, arm] = id.split(',');
        return (
          arm !== 'control' &&
          !name.startsWith('depth') &&
          (phase === '0' || ['direct', 'delay', 'delayHalf'].includes(name))
        );
      })
    );
    assert.equal(expected.size, 2 * (120 + 3 * 107));
    for (const t of traces) {
      const id = key(t);
      assert(expected.delete(id), id);
      const g = grants.get(id)!,
        m = inventory.get(id)!;
      const receipts = [...t.fills, ...t.failed].sort((a, b) => a.timestamp - b.timestamp);
      assert.equal(t.fills.length, Number(g[10]), id);
      assert.equal(t.failed.filter((r) => r.side === 'buy').length, m.failedBuys, id);
      assert.equal(t.failed.filter((r) => r.side === 'sell').length, m.failedSells, id);
      const orders = t.events!.filter((e) => e.action === 'submit');
      assert.equal(orders.length, receipts.length + m.pending, id);
      let network = 0n,
        pool = 0n,
        cash = 0n,
        dai = 0n,
        basis = 0n;
      let opened = 0,
        failed = 0,
        held = 0,
        exposed = 0,
        recovered = 0,
        episodes = 0;
      for (const [i, e] of orders.entries()) {
        assert.equal(e.settled, i, id);
        assert(e.action === 'submit' && BigInt(e.input) > 0n && BigInt(e.minimum) > 0n);
        if (e.side === 'buy') assert(BigInt(e.input) <= BigInt(e.preferred!));
        if (i === receipts.length) continue;
        const r = receipts[i],
          fee = units(r.fee);
        assert.deepEqual([r.quotedAt, r.side, fee], [e.at, e.side, BigInt(e.fee)], id);
        assert(t.startMs <= e.at && e.at <= r.timestamp && r.timestamp < t.startMs + duration, id);
        assert.equal(r.side === 'buy', dai === 0n, id);
        if (i) assert(receipts[i - 1].timestamp < e.at, id);

        network += fee;
        cash -= fee;
        basis += fee;
        if ('reason' in r) {
          if (fee > 0n && r.side === 'sell' && !failed) {
            failed = r.timestamp;
            episodes++;
          }
          continue;
        }
        // Pool fees are already in the swap receipts. Deduct only the separately charged network fees.
        pool += units(r.swapFeeXor!);
        assert.equal(units(r.input), BigInt(e.input), id);
        assert(units(r.output) >= BigInt(e.minimum), id);
        if (r.side === 'buy') {
          opened = r.timestamp;
          cash -= units(r.input);
          basis += units(r.input);
          dai = units(r.output);
        } else {
          cash += units(r.output);
          basis -= units(r.output);
          dai -= units(r.input);
          assert(dai >= 0n, id);
          assert.equal(!!r.partial, dai > 0n, id);
          if (!dai) {
            held += r.timestamp - opened;
            if (failed) exposed += r.timestamp - failed;
            if (basis <= 0n) recovered++;
            opened = failed = 0;
            basis = 0n;
          }
        }
      }
      if (opened) held += t.startMs + duration - opened;
      if (failed) exposed += t.startMs + duration - failed;
      assert(network <= units('2'), id);
      assert.deepEqual([cash, network + pool, dai], [units(g[6]), units(g[8]), units(t.heldDai!)], id);
      assert.deepEqual([held, exposed, recovered, episodes], [m.holdingMs, m.exposedMs, m.recovered, m.episodes], id);
    }
    assert.equal(expected.size, 0);
  });

  it('requires receipt evidence, dominance and strict fee coverage for every newly submitted order', () => {
    for (const t of all.patience) {
      assert.equal(t.events.length, t.fills.length + t.failed.length + inventory.get(key(t))!.pending);
      const retry = t.decisions.filter((d) => d.action === 'retry' && d.admitted);
      assert(retry.length <= 1);
      for (const d of t.decisions) {
        if (d.action === 'recovery') {
          const f = t.failed.find((f) => f.timestamp === d.at);
          assert(f && f.side === 'buy' && f.quotedAt !== undefined);
          if (d.admitted) assert(f.reason === 'slippage' && f.timestamp - f.quotedAt > 300000);
          continue;
        }
        const e = t.events.find((e) => e.at === d.at);
        assert.equal(!!e, d.admitted);
        if (!e) continue;
        assert.equal(e.minimum, d.minimum);
        assert.equal(e.input, d.input);
        const now = BigInt(d.minimum),
          previous = BigInt(d.prior!);
        const lo = now < previous ? now : previous;
        assert((now + previous - 2n * lo) * BigInt(d.lagMs) * 200n <= lo * BigInt(hour));
        if (d.action === 'advance') {
          assert.equal(e.side, 'sell');
          assert(now > BigInt(d.floor!) && now < BigInt(d.target!) && previous > BigInt(d.floor!));
          assert(t.startMs + duration - d.at > 6 * hour);
        } else {
          assert.equal(e.side, 'buy');
          assert(BigInt(d.input) <= BigInt(d.limit!));
          if (d.action === 'retry') {
            const first = t.events[0];
            assert(t.failed[0].quotedAt === first.at && t.failed[0].timestamp < d.at);
            assert(BigInt(d.input) + BigInt(d.fee) <= BigInt(first.input) && now >= BigInt(first.minimum));
          }
        }
      }
    }
  });
});
