// @vitest-environment node
/** Audit the fixed development ledgers and signed quotes without rerunning any market replay. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, it } from 'vitest';
import type { BidObservation } from '@/features/bot-trading/latency/observation';
import { bidRisk } from '../../../../scripts/bots/smart-latency-rule';
import { tempoScorecard } from '../../../../scripts/bots/smart-tempo-scorecard';
import { toCodec } from '@/features/bot-trading/amounts';
import type { inventoryMetrics } from '../../../../scripts/bots/smart-recovery-inventory';
import type { TempoEvent } from '../../../../scripts/bots/smart-tempo-rule';
import type { ContinuationEvent } from '../../../../scripts/bots/smart-continuation-rule';
import type { recoveryAttribution } from '../../../../scripts/bots/smart-recovery-attribution';
import { latencySources, latencyStudy } from '../../../../scripts/bots/smart-latency-ledger';
import { verifyOpportunityControls } from '../../../../scripts/bots/smart-opportunity-ledger';
import { tempoComparison, openingTempo } from '../../../../scripts/bots/smart-tempo-comparison';

type Trace = Parameters<typeof recoveryAttribution>[0][number] & {
  events: ContinuationEvent[];
  decisions: (TempoEvent & { failedSamples?: number })[];
  history: BidObservation[];
  phase: number;
};
type Inventory = ReturnType<typeof inventoryMetrics>;
const root = 'docs/reports/smart-latency/';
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
const tempoCsv = readFileSync('docs/reports/smart-tempo/grants.csv', 'utf8');
const prior = rowsOf(tempoCsv);
const grantRows = rowsOf(current);
const grants = new Map(grantRows.map((r) => [[r[0], r[2], r[3], r[4]].join(), r]));
const traces: Trace[] = JSON.parse(read('fills.json'));
const key = (t: Trace) => [new Date(t.startMs).toISOString(), t.phase, t.scenario, t.arm].join();

describe('Smart bid latency and liquidation evidence', () => {
  it('checks every paired control, source manifest, and the original three calendars', () => {
    assert.deepEqual(JSON.parse(read('summary.json')).files, latencySources());
    verifyOpportunityControls(current);
    assert.throws(() => verifyOpportunityControls(current.replace(',control,', ',other,')));
    assert.throws(() => latencyStudy(root), /EEXIST/);
    assert.equal(grants.size, 6128);
    assert.equal(grantRows.length, prior.length);
    for (const [i, row] of grantRows.entries()) {
      const id = [row[0], row[2], row[3], row[4]].join();
      assert.deepEqual(row.slice(0, 4), prior[i].slice(0, 4));
      assert.equal(row[4], prior[i][4] === 'control' ? 'control' : 'latency');
      assert.equal(row[5], prior[i][5]);
      assert.equal(inventory.has(id), row[5] === 'accepted');
    }
  });
  it('recomputes paired openings, participation, risk criteria, bootstrap and all 960 simultaneous comparisons', () => {
    // Map named references to the frozen paired scorer's slots without changing any control or result.
    const paired = tempoComparison(current.replaceAll(',latency,', ',tempo,'), {
      arrival: readFileSync('docs/reports/smart-arrival/grants.csv', 'utf8'),
      resilience: tempoCsv.replaceAll(',tempo,', ',resilience,'),
      patience: readFileSync('docs/reports/smart-resilience/grants.csv', 'utf8').replaceAll(
        ',resilience,',
        ',patience,'
      ),
    });
    assert.deepEqual(JSON.parse(read('comparison.json')), {
      arrival: paired.arrival,
      tempo: paired.resilience,
      resilience: paired.patience,
      v22: paired.v22,
    });
    const tempo: Parameters<typeof openingTempo>[0] = JSON.parse(
      readFileSync('docs/reports/smart-tempo/fills.json', 'utf8')
    );
    const arrival: Parameters<typeof openingTempo>[0] = JSON.parse(
      readFileSync('docs/reports/smart-arrival/fills.json', 'utf8')
    );
    assert(tempo.every((t) => t.arm === 'tempo') && traces.every((t) => t.arm === 'latency'));
    const treatment = traces.map((t) => ({ ...t, arm: 'tempo' }));
    const openings = {
      arrival: openingTempo(arrival, treatment),
      tempo: openingTempo(
        tempo.map((t) => ({ ...t, arm: 'resilience' })),
        treatment
      ),
    };
    assert.deepEqual(JSON.parse(read('openings.json')), openings);
    assert.deepEqual(JSON.parse(read('scorecard.json')), {
      arrival: tempoScorecard(paired.arrival, openings.arrival),
      tempo: tempoScorecard(paired.resilience, openings.tempo),
    });
    execFileSync(process.execPath, ['--import', 'tsx', 'tests/unit/scripts/bots/fixtures/smart-latency-family.ts']);
  }, 60000);

  it('reconstructs the full prior history from earlier purchases on the same disjoint path', () => {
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
      assert.equal(g[14], String(!!m.pending), id);
      const receipts = [...t.fills, ...t.failed].sort((a, b) => a.timestamp - b.timestamp);
      assert.equal(t.fills.length, Number(g[10]), id);
      assert.equal(t.failed.length, Number(g[13]), id);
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
    for (const t of traces) {
      assert.equal(t.events.length, t.fills.length + t.failed.length + inventory.get(key(t))!.pending);
      assert.equal(t.decisions.filter((d) => d.action === 'opening' && d.admitted).length, Number(t.events.length > 0));
      const retry = t.decisions.filter((d) => d.action === 'retry' && d.admitted);
      assert(retry.length <= 1);
      for (const d of t.decisions) {
        if (d.action === 'recovery') {
          const f = t.failed.find((f) => f.timestamp === d.at);
          assert(f && f.side === 'buy' && f.quotedAt !== undefined);
          if (d.admitted) assert(f.reason === 'slippage' && f.timestamp - f.quotedAt > 300000);
          continue;
        }
        if (d.action === 'opening') {
          assert(d.elapsedMs > 0 && d.elapsedMs <= hour);
          const prior = BigInt(d.prior),
            earlier = BigInt(d.earlier);
          const num = BigInt(d.minimum) * earlier * BigInt(hour);
          const den = prior * (earlier * BigInt(hour) + (prior > earlier ? prior - earlier : 0n) * BigInt(d.elapsedMs));
          const unexpected = num > den ? BigInt(d.input) * (num - den) : 0n;
          assert.equal(BigInt(d.surprise), (unexpected + den - 1n) / den);
          const risk = bidRisk(d.at, t.history);
          const available = t.history.filter((r) => r.knownAt < d.at && d.at - r.includedAt < duration);
          assert.deepEqual(risk, bidRisk(d.at, available));
          assert.equal(d.samples, risk.samples);
          assert.equal(d.failedSamples, risk.failed);
          assert.equal(d.estimateMs, risk.estimateMs);
          if (!available.length) assert.equal(d.estimateMs, hour);
          assert(BigInt(d.minimum) >= BigInt(d.floor));
          const gap = BigInt(d.minimum) - BigInt(d.target!);
          const headroom = gap > 0n ? (BigInt(d.input) * gap) / BigInt(d.minimum) : 0n;
          const cost = BigInt(d.surprise);
          assert.equal(BigInt(d.credit), headroom < cost ? headroom : cost);
          assert.equal(
            d.admitted,
            cost * BigInt(d.estimateMs) <= BigInt(d.fee) * BigInt(hour) + BigInt(d.credit) * BigInt(hour - d.estimateMs)
          );
          if (!d.admitted) assert(!t.events.length || t.events[0].at > d.at);
        }
        const e = t.events.find((e) => e.at === d.at);
        assert.equal(!!e, d.admitted);
        if (!e) continue;
        assert.equal(e.minimum, d.minimum);
        assert.equal(e.input, d.input);
        if (d.action === 'opening') {
          assert(e === t.events[0] && e.side === 'buy' && d.span >= 24 && d.span < 502);
          assert(d.confirmed >= 0 && d.confirmed <= 168);
          assert(BigInt(d.input) <= BigInt(d.limit!));
          assert.equal(d.alternative, BigInt(d.minimum) < BigInt(d.target!));
          if (d.alternative) {
            assert(d.route !== 'standard');
            if (d.route === 'quartile') assert(d.confirmed >= 42 && BigInt(d.minimum) >= BigInt(d.floor));
            else {
              assert(d.confirmed >= 2 && d.span < 168);
              assert(BigInt(d.minimum) >= BigInt(d.prior) && BigInt(d.minimum) * 200n <= BigInt(d.prior) * 201n);
            }
            const fill = t.fills.find((f) => f.quotedAt === d.at);
            if (fill) assert.equal(fill.smartBid, undefined);
          }
          continue;
        }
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
