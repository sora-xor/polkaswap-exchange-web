// @vitest-environment node
/** Audit the fixed development ledgers and signed quotes without rerunning any market replay. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, it } from 'vitest';
import type { BidObservation } from '@/features/bot-trading/latency/observation';
import { tempoScorecard } from '../../../../scripts/bots/smart-tempo-scorecard';
import { toCodec } from '@/features/bot-trading/amounts';
import type { inventoryMetrics } from '../../../../scripts/bots/smart-recovery-inventory';
import type { ContinuationEvent } from '../../../../scripts/bots/smart-continuation-rule';
import type { recoveryAttribution } from '../../../../scripts/bots/smart-recovery-attribution';
import { regimeSources, regimeStudy } from '../../../../scripts/bots/smart-regime-ledger';
import { verifyOpportunityControls } from '../../../../scripts/bots/smart-opportunity-ledger';
import { regimeComparison, openingRegime } from '../../../../scripts/bots/smart-regime-comparison';

type Trace = Parameters<typeof recoveryAttribution>[0][number] & {
  events: ContinuationEvent[];
  history: BidObservation[];
  phase: number;
};
type Inventory = ReturnType<typeof inventoryMetrics>;
const root = 'docs/reports/smart-regime/';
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

const current = read('grants.csv');
const rowsOf = (csv: string) =>
  csv
    .trimEnd()
    .split('\n')
    .slice(1)
    .map((line) => line.split(','));
const prior = rowsOf(readFileSync('docs/reports/smart-wait/grants.csv', 'utf8'));
const grantRows = rowsOf(current);
const grants = new Map(grantRows.map((r) => [[r[0], r[2], r[3], r[4]].join(), r]));
const traces: Trace[] = JSON.parse(read('fills.json'));
const key = (t: Trace) => [new Date(t.startMs).toISOString(), t.phase, t.scenario, t.arm].join();

describe('Smart regime and liquidation evidence', () => {
  it('checks every paired control, source manifest, and the original three calendars', () => {
    assert.deepEqual(JSON.parse(read('summary.json')).files, regimeSources());
    verifyOpportunityControls(current);
    assert.throws(() => verifyOpportunityControls(current.replace(',control,', ',other,')));
    assert.throws(() => regimeStudy(root), /EEXIST/);
    assert.equal(grants.size, 6128);
    assert.equal(inventory.size, rows.length);
    assert.equal(inventory.size, grantRows.filter((r) => r[5] === 'accepted').length);
    assert.equal(grantRows.length, prior.length);
    for (const [i, row] of grantRows.entries()) {
      const id = [row[0], row[2], row[3], row[4]].join();
      assert.deepEqual(row.slice(0, 4), prior[i].slice(0, 4));
      assert.equal(row[4], prior[i][4] === 'control' ? 'control' : 'regime');
      assert.equal(row[5], prior[i][5]);
      assert.equal(inventory.has(id), row[5] === 'accepted');
    }
  });
  it('recomputes paired openings, risk criteria, bootstrap and all 1,200 simultaneous comparisons', () => {
    const paired = regimeComparison(current);
    assert.deepEqual(JSON.parse(read('comparison.json')), paired);
    const wait: Parameters<typeof openingRegime>[0] = JSON.parse(
      readFileSync('docs/reports/smart-wait/fills.json', 'utf8')
    );
    const margin: Parameters<typeof openingRegime>[0] = JSON.parse(
      readFileSync('docs/reports/smart-margin/fills.json', 'utf8')
    );
    assert(
      wait.every((t) => t.arm === 'wait') &&
        margin.every((t) => t.arm === 'margin') &&
        traces.every((t) => t.arm === 'regime')
    );
    const openings = {
      wait: openingRegime(wait, traces),
      margin: openingRegime(margin, traces),
    };
    assert.deepEqual(JSON.parse(read('openings.json')), openings);
    assert.deepEqual(JSON.parse(read('scorecard.json')), {
      wait: tempoScorecard(paired.wait, openings.wait),
      margin: tempoScorecard(paired.margin, openings.margin),
    });
    const family = JSON.parse(read('validation.json'));
    assert.equal(family.trials.length, 30);
    assert.equal(family.columns, 30 * 10 * 4);
    assert.equal(family.chronology.folds.length, 11);
    execFileSync(process.execPath, ['--import', 'tsx', 'tests/unit/scripts/bots/fixtures/smart-regime-family.ts']);
  }, 60000);

  it('reconstructs earlier successful and failed bids on the same disjoint path', () => {
    const last = new Map<string, Trace>();
    for (const t of [...traces].sort((a, b) => a.startMs - b.startMs)) {
      const chain = JSON.stringify([t.panel, t.phase, t.scenario]);
      const previous = last.get(chain);
      const expected: BidObservation[] = [];
      if (previous) {
        assert(previous.startMs + duration <= t.startMs, key(t));
        const receipts = [...previous.fills, ...previous.failed].sort((a, b) => a.timestamp - b.timestamp);
        for (const r of receipts) {
          if (r.side !== 'buy' || t.startMs - r.timestamp >= duration) continue;
          assert(r.quotedAt !== undefined && r.quotedAt >= previous.startMs && r.timestamp < t.startMs, key(t));
          expected.push({
            headAt: r.quotedAt,
            includedAt: r.timestamp,
            knownAt: r.timestamp + hour,
            failed: 'reason' in r,
          });
        }
      }
      assert.deepEqual(t.history, expected, key(t));
      last.set(chain, t);
    }
  });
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
    assert.equal(expected.size, 120 + 3 * 107);
    for (const t of traces) {
      const id = key(t);
      assert(expected.delete(id), id);
      const g = grants.get(id)!,
        m = inventory.get(id)!;
      assert.equal(t.panel, g[1], id);
      assert(m.pending === 0 || m.pending === 1, id);
      assert.equal(g[14], String(!!m.pending), id);
      const receipts = [...t.fills, ...t.failed].sort((a, b) => a.timestamp - b.timestamp);
      assert.equal(t.fills.length, Number(g[10]), id);
      assert.equal(t.failed.length, Number(g[13]), id);
      assert.equal(t.failed.filter((r) => r.side === 'buy').length, m.failedBuys, id);
      assert.equal(t.failed.filter((r) => r.side === 'sell').length, m.failedSells, id);
      const orders = t.events.filter((e) => e.action === 'submit');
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
        assert(t.startMs <= e.at && e.at < t.startMs + duration, id);
        assert.equal(e.side === 'buy', dai === 0n, id);
        if (i) assert(receipts[i - 1].timestamp < e.at, id);
        if (i === receipts.length) continue;
        const r = receipts[i],
          fee = units(r.fee);
        assert.deepEqual([r.quotedAt, r.side, fee], [e.at, e.side, BigInt(e.fee)], id);
        assert(e.at <= r.timestamp && r.timestamp < t.startMs + duration, id);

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
});
