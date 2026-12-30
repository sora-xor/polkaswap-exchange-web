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
import type { PatienceEvent } from '../../../../scripts/bots/smart-patience-rule';
import type { retryTiming } from '../../../../scripts/bots/smart-retry-opening';
import type { exitProjection, retryBid } from '../../../../scripts/bots/smart-retry-rule';
import type { ContinuationEvent } from '../../../../scripts/bots/smart-continuation-rule';
import type { recoveryAttribution } from '../../../../scripts/bots/smart-recovery-attribution';
import { retrySources, retryStudy } from '../../../../scripts/bots/smart-retry-ledger';
import { verifyOpportunityControls } from '../../../../scripts/bots/smart-opportunity-ledger';
import { retryComparison, openingRetry } from '../../../../scripts/bots/smart-retry-comparison';

type Opening = ReturnType<typeof retryTiming> & Pick<NonNullable<ReturnType<typeof retryBid>>, 'recoveryDays'>;
type Trace = Parameters<typeof recoveryAttribution>[0][number] & {
  events: ContinuationEvent[];
  decisions: ((PatienceEvent & { projection?: ReturnType<typeof exitProjection> }) | Opening)[];
  history: BidObservation[];
  phase: number;
};
type Inventory = ReturnType<typeof inventoryMetrics>;
const root = 'docs/reports/smart-retry/';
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

describe('Smart retry and liquidation evidence', () => {
  it('checks every paired control, source manifest, and the original three calendars', () => {
    assert.deepEqual(JSON.parse(read('summary.json')).files, retrySources());
    verifyOpportunityControls(current);
    assert.throws(() => verifyOpportunityControls(current.replace(',control,', ',other,')));
    assert.throws(() => retryStudy(root), /EEXIST/);
    assert.equal(grants.size, 6128);
    assert.equal(grantRows.length, prior.length);
    for (const [i, row] of grantRows.entries()) {
      const id = [row[0], row[2], row[3], row[4]].join();
      assert.deepEqual(row.slice(0, 4), prior[i].slice(0, 4));
      assert.equal(row[4], prior[i][4] === 'control' ? 'control' : 'retry');
      assert.equal(row[5], prior[i][5]);
      assert.equal(inventory.has(id), row[5] === 'accepted');
    }
  });
  it('recomputes paired openings, risk criteria, bootstrap and all 1,120 simultaneous comparisons', () => {
    const paired = retryComparison(current);
    assert.deepEqual(JSON.parse(read('comparison.json')), paired);
    const wait: Parameters<typeof openingRetry>[0] = JSON.parse(
      readFileSync('docs/reports/smart-wait/fills.json', 'utf8')
    );
    const margin: Parameters<typeof openingRetry>[0] = JSON.parse(
      readFileSync('docs/reports/smart-margin/fills.json', 'utf8')
    );
    assert(
      wait.every((t) => t.arm === 'wait') &&
        margin.every((t) => t.arm === 'margin') &&
        traces.every((t) => t.arm === 'retry')
    );
    const openings = {
      wait: openingRetry(wait, traces),
      margin: openingRetry(margin, traces),
    };
    assert.deepEqual(JSON.parse(read('openings.json')), openings);
    assert.deepEqual(JSON.parse(read('scorecard.json')), {
      wait: tempoScorecard(paired.wait, openings.wait),
      margin: tempoScorecard(paired.margin, openings.margin),
    });
    const family = JSON.parse(read('validation.json'));
    assert.equal(family.trials.length, 28);
    assert.equal(family.columns, 28 * 10 * 4);
    assert.equal(family.chronology.folds.length, 11);
    execFileSync(process.execPath, ['--import', 'tsx', 'tests/unit/scripts/bots/fixtures/smart-retry-family.ts']);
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

  it('matches every margin decision to its permitted size, signed minimum and both exit comparisons', () => {
    for (const t of traces) {
      for (const d of t.decisions) {
        if (d.action !== 'opening' || d.margin === undefined) continue;
        const { original, originalHeld, reduced, reducedHeld, preferredCap, reason, evidence } = d.margin;
        const cap = BigInt(preferredCap);
        const originalSize = BigInt(original);
        const { risk, denominator } = bidRisk(d.at, t.history);
        const withheld = (BigInt(d.fee) * risk + denominator - 1n) / denominator;
        assert(cap > 0n && originalSize > cap && originalSize - cap <= withheld && BigInt(originalHeld) > 0n, key(t));
        const depths = [evidence.full, evidence.half];
        for (const { pairs, lost, raised, extraFeeSpan } of depths) {
          assert([pairs, lost, raised, extraFeeSpan].every(Number.isSafeInteger), key(t));
          // 503 observed books give at most 502 transitions, with at most 501 hours between them.
          assert(pairs >= 0 && pairs <= 502 && extraFeeSpan >= 0 && extraFeeSpan <= 501, key(t));
          assert(lost >= 0 && lost <= pairs && raised >= 0 && raised <= pairs, key(t));
          if (extraFeeSpan) assert(pairs >= 2, key(t));
        }
        if (reduced === undefined) {
          assert.equal(reducedHeld, undefined);
          assert.equal(reason, 'restored');
          assert(
            depths.every((s) => s.extraFeeSpan >= 24 && !s.lost && !s.raised),
            key(t)
          );
        } else {
          assert(reducedHeld !== undefined && BigInt(reduced) > 0n && BigInt(reduced) <= cap, key(t));
          assert(BigInt(reducedHeld) > 0n && BigInt(reducedHeld) <= BigInt(originalHeld), key(t));
          assert.equal(
            reason,
            depths.some((s) => s.lost) ? 'lost' : depths.some((s) => s.raised) ? 'raised' : 'preserved',
            key(t)
          );
        }
        if (reason === 'preserved') {
          assert.deepEqual([d.input, d.minimum, d.limit], [reduced, reducedHeld, preferredCap], key(t));
        } else {
          assert.deepEqual([d.input, d.minimum], [original, originalHeld], key(t));
        }
        if (!d.admitted) {
          assert(!t.events.some((e) => e.at === d.at), key(t));
          continue;
        }
        const bid = t.events[0];
        assert.equal(bid.side, 'buy');
        assert.deepEqual([bid.at, bid.input, bid.minimum], [d.at, d.input, d.minimum], key(t));
      }
    }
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
          const value = cost * BigInt(d.estimateMs);
          const allowed = (credit: bigint) => BigInt(d.fee) * BigInt(hour) + credit * BigInt(hour - d.estimateMs);
          if (d.fastCredit !== undefined) {
            assert(d.fastHistory && value > allowed(BigInt(d.credit)));
            assert.equal(BigInt(d.fastCredit), headroom);
          }
          if (d.fastHistory) {
            const weight = risk.denominator - BigInt(duration) * BigInt(hour);
            assert(risk.samples && !risk.failed && !d.alternative && weight > 0n);
            assert(risk.risk <= 300000n * (weight / BigInt(hour)));
          }
          const economic = value <= allowed(BigInt(d.fastCredit ?? d.credit));
          if (d.early !== undefined) {
            assert(!economic && d.fastHistory);
            assert.equal(d.early, String(headroom));
            assert(
              headroom >= BigInt(d.fee) && headroom * BigInt(hour - d.estimateMs) > BigInt(d.fee) * BigInt(d.estimateMs)
            );
            assert.equal(d.fastCredit, undefined);
          }
          const priceAccepted = economic || d.early !== undefined;
          if (!d.confirm) assert.equal(d.admitted, priceAccepted);
          else {
            assert(priceAccepted);
            const { cleared, stale, reason } = d.confirm;
            assert([cleared, stale].every((c) => Number.isSafeInteger(c) && c >= 0) && cleared + stale <= 501);
            const small = (a: bigint, b: bigint, e: number) => {
              const lo = a < b ? a : b;
              return 200n * (a + b - 2n * lo) * BigInt(d.estimateMs) <= lo * BigInt(e);
            };
            const quiet = small(prior, BigInt(d.minimum), d.elapsedMs);
            if (d.fastHistory) assert.equal(reason, 'fast');
            else if (d.alternative && (!quiet || !small(earlier, prior, hour))) assert.equal(reason, 'unconfirmed');
            else if (quiet) assert.equal(reason, 'stable');
            else assert.equal(reason, cleared * hour > (stale + 1) * d.estimateMs ? 'supported' : 'reversal');
            if (!['reversal', 'supported'].includes(reason)) assert.equal(cleared + stale, 0);
            if (reason === 'reversal' || reason === 'supported') {
              assert(d.waiting && !d.alternative && !d.fastHistory);
              const { offsets, full, half, preferWait } = d.waiting;
              assert(
                offsets.every(
                  (v, i) => Number.isSafeInteger(v) && v >= 25 && v <= 501 && (!i || offsets[i - 1] >= v + 26)
                )
              );
              for (const s of [full, half]) {
                assert(BigInt(s.robustCash) <= BigInt(s.cash) && BigInt(s.robustArea) <= BigInt(s.area));
                for (const sold of [s.nowSold, s.laterSold])
                  assert(BigInt(sold) >= 0n && BigInt(sold) <= BigInt(offsets.length * hour));
                for (const side of [s.now, s.later]) {
                  const weight = BigInt(offsets.length * hour);
                  assert(BigInt(side.fees) >= 0n && BigInt(side.failedSales) >= 0n);
                  assert(
                    BigInt(side.retries) >= BigInt(side.retried) && BigInt(side.retried) >= BigInt(side.recovered)
                  );
                  assert(BigInt(side.censored) >= 0n && BigInt(side.censored) <= BigInt(side.failedSales));
                  assert(BigInt(side.recovered) >= 0n && BigInt(side.recovered) + BigInt(side.censored) <= weight);
                  assert(BigInt(side.exposedHours) >= 0n && BigInt(side.exposedHours) <= 24n * weight);
                }
                assert.equal(
                  s.preferWait,
                  BigInt(s.robustCash) > BigInt(d.fee) * BigInt(hour) &&
                    BigInt(s.robustArea) > 0n &&
                    BigInt(s.failures) <= 0n &&
                    BigInt(s.laterSold) > 0n &&
                    BigInt(s.laterSold) >= BigInt(s.nowSold) &&
                    BigInt(s.later.exposedHours) <= BigInt(s.now.exposedHours)
                );
                if (offsets.length < 2) assert.equal(s.preferWait, false);
              }
              assert.equal(preferWait, full.preferWait && half.preferWait);
              assert.equal(d.admitted, !preferWait);
            } else {
              assert.equal(d.waiting, undefined);
              assert.equal(d.admitted, reason !== 'unconfirmed');
            }
          }
          if (d.stableEntry)
            assert(d.alternative && d.span >= 24 && d.span < 502 && d.confirmed >= 2 && d.confirmed <= 502);
          if (d.recoveryDays) {
            const days = d.recoveryDays;
            assert(d.alternative && !d.stableEntry && d.route === 'steady', key(t));
            assert(days.length >= 4 && days.length <= 7 && days[0] === 0, key(t));
            assert(
              days.every((v, i) => Number.isSafeInteger(v) && v < 7 && (!i || days[i - 1] < v)),
              key(t)
            );
            assert.equal(d.confirmed, days.length, key(t));
            assert.equal(d.span, 24 * days[days.length - 1], key(t));
          }
          if (!d.admitted) assert(!t.events.length || t.events[0].at > d.at);
        }
        if (d.action === 'advance') {
          assert(BigInt(d.minimum) > BigInt(d.floor!) && d.lagMs > 0, key(t));
          if (d.projection) {
            assert(t.startMs + duration - d.at > 6 * hour, key(t));
            const { action, failures } = d.projection;
            assert(['submit', 'defer', 'advance', 'skip'].includes(action), key(t));
            assert(Number.isSafeInteger(failures) && failures >= 0, key(t));
            assert.equal(d.admitted, action === 'submit' || action === 'advance', key(t));
          }
        }
        const e = t.events.find((e) => e.at === d.at);
        assert.equal(!!e, d.admitted);
        if (!e) continue;
        assert.equal(e.minimum, d.minimum);
        assert.equal(e.input, d.input);
        if (d.action === 'opening') {
          assert(e === t.events[0] && e.side === 'buy');
          if (d.stableEntry || d.recoveryDays) assert.equal(d.route, 'steady');
          else {
            assert(d.span >= 24 && d.span < 502);
            assert(d.confirmed >= 0 && d.confirmed <= 168);
          }
          assert(BigInt(d.input) <= BigInt(d.limit!));
          assert.equal(d.alternative, BigInt(d.minimum) < BigInt(d.target!));
          if (d.alternative) {
            assert(d.route !== 'standard');
            if (d.route === 'quartile') assert(d.confirmed >= 42 && BigInt(d.minimum) >= BigInt(d.floor));
            else if (!d.stableEntry && !d.recoveryDays) {
              assert(d.confirmed >= 2 && d.span < 168);
              assert(BigInt(d.minimum) >= BigInt(d.prior) && BigInt(d.minimum) * 200n <= BigInt(d.prior) * 201n);
            }
            const fill = t.fills.find((f) => f.quotedAt === d.at);
            if (fill) assert.equal(fill.smartBid, undefined);
          }
          continue;
        }
        if (d.action === 'advance') {
          assert.equal(e.side, 'sell');
        } else {
          const now = BigInt(d.minimum),
            previous = BigInt(d.prior!);
          const lo = now < previous ? now : previous;
          assert((now + previous - 2n * lo) * BigInt(d.lagMs) * 200n <= lo * BigInt(hour));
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
