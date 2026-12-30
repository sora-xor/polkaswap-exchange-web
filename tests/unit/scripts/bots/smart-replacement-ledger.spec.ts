// @vitest-environment node
/** Independently reconcile each frozen Replacement account with its receipts and original Relapse decisions. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'vitest';
import { forecastMs, settledClock } from '../../../../scripts/bots/smart-continuation-rule';
import { verifyOpportunityControls } from '../../../../scripts/bots/smart-opportunity-ledger';
import {
  REPLACEMENT_INPUTS,
  replacementManifest,
  replacementStudy,
  type withReplacementLedger,
} from '../../../../scripts/bots/smart-replacement-ledger';
import type { replacementSale } from '../../../../scripts/bots/smart-replacement-rule';
import { MODES } from '../../../../scripts/bots/smart-replacement-validation';
import { HOUR, HOURS, PRIOR, units } from '../../../../scripts/bots/smart-validation-replay';

type Study = Parameters<Parameters<typeof withReplacementLedger>[0]>[1];
type Row = ReturnType<Study>['traces'][number];
type Event = NonNullable<Row['events']>[number] & { calibration?: ReturnType<typeof replacementSale> };
type Trace = Omit<Row, 'events'> & { events: Event[] };
const report = 'docs/reports/smart-replacement/';
const previous = 'docs/reports/smart-retarget/';
const comparison = 'docs/reports/smart-relapse/';
const manifest = readFileSync(report + 'protocol.sha256', 'utf8');
const pins = Object.fromEntries(
  manifest
    .trimEnd()
    .split('\n')
    .map((line) => [line.slice(66), line.slice(0, 64)])
);
const duration = HOURS * HOUR;

it('binds the source overlays, pre-scoring plan and original replay ledgers to their exact digests', () => {
  assert.equal(replacementManifest(), manifest);
  assert.deepEqual(Object.keys(pins), REPLACEMENT_INPUTS);
  assert.equal(REPLACEMENT_INPUTS.length, 19);
  assert(pins[previous + 'protocol.sha256'] && pins['scripts/bots/smart-replacement-ledger.patch']);
  for (const arm of ['retargetScreen', 'retargetOdds', 'retarget'])
    for (const file of ['grants.csv', 'fills.json', 'summary.json']) assert(pins[previous + arm + '/' + file]);
});

describe.each(MODES)('Smart %s replay', (mode) => {
  const dir = report + mode + '/';
  const read = (name: string) => readFileSync(dir + name, 'utf8');
  const rows = (name: string) =>
    read(name)
      .trimEnd()
      .split('\n')
      .map((line) => line.split(','));
  const [, ...grants] = rows('grants.csv');
  const [fields, ...inventory] = rows('inventory.csv');
  const balances = new Map(
    inventory.map((r) => [r.slice(0, 4).join(), Object.fromEntries(fields.map((f, i) => [f, r[i]]))])
  );
  const byKey = new Map(grants.map((g) => [[g[0], g[2], g[3], g[4]].join(), g]));
  const traces: Trace[] = JSON.parse(read('fills.json'));

  it('keeps every original input, launch refusal and control and refuses to overwrite output', () => {
    assert.throws(() => replacementStudy(dir, mode), /EEXIST/);
    const summary = JSON.parse(read('summary.json'));
    const prior = JSON.parse(readFileSync(previous + 'retarget/summary.json', 'utf8'));
    assert(summary[mode]);
    assert.deepEqual(summary.files, { ...prior.files, ...pins });
    verifyOpportunityControls(read('grants.csv'));
    assert.equal(grants.length, 2 * 3064);
    assert.equal(byKey.size, grants.length);
    assert.equal(balances.size, inventory.length);
    assert.equal(inventory.length, grants.filter((g) => g[5] === 'accepted').length);
    for (const [i, g] of grants.entries()) {
      assert.equal(g[4], i % 2 ? mode : 'control');
      if (i % 2) {
        assert.deepEqual(g.slice(0, 4), grants[i - 1].slice(0, 4));
        assert.equal(g[5], grants[i - 1][5]);
      }
      assert.equal(balances.has([g[0], g[2], g[3], g[4]].join()), g[5] === 'accepted');
      if (g[5] !== 'accepted') assert.equal(g.slice(6).join(), '0,0,0,0,0,0,false,0,false');
    }
  });

  it('uses the same observed history, quote and size until the first veto of a Relapse wait', () => {
    const arm = mode === 'replacementScreen' ? 'relapseScreen' : 'relapse';
    const ref: Trace[] = JSON.parse(readFileSync(comparison + arm + '/fills.json', 'utf8'));
    const key = (t: Trace) => [t.startMs, t.phase, t.scenario].join();
    const baseline = new Map(ref.map((t) => [key(t), t]));
    const last = new Map<string, Trace>();
    let compared = 0;
    for (const t of [...traces].sort((a, b) => a.startMs - b.startMs)) {
      const chain = [t.panel, t.phase, t.scenario].join();
      const prior = last.get(chain);
      if (prior) assert(prior.startMs + duration <= t.startMs);
      const buys = prior
        ? [...prior.fills, ...prior.failed]
            .sort((a, b) => a.timestamp - b.timestamp)
            .filter((r) => r.side === 'buy' && t.startMs - r.timestamp < duration)
        : [];
      assert.deepEqual(
        t.history,
        buys.map((r) => ({
          headAt: r.quotedAt,
          includedAt: r.timestamp,
          knownAt: r.timestamp + HOUR,
          failed: 'reason' in r,
        }))
      );
      last.set(chain, t);
      const other = baseline.get(key(t));
      assert(other);
      if (JSON.stringify(other.history) !== JSON.stringify(t.history)) continue;
      compared++;
      let stop = Infinity;
      for (const [i, e] of t.events.entries()) {
        const original = other.events[i];
        assert(original);
        const { calibration, action, ...quote } = e;
        const { calibration: source, action: priorAction, ...same } = original;
        assert.deepEqual(quote, same);
        assert.equal(!!calibration, !!source);
        if (calibration && source) {
          assert.deepEqual(calibration.pairs, source.pairs);
          assert.equal(calibration.fillBps, source.fillBps);
          assert.equal(calibration.value, source.value);
        }
        if (action === priorAction) continue;
        assert.equal(priorAction, 'wait');
        assert(action === 'submit' && e.side === 'sell' && calibration?.value);
        stop = e.at;
        break;
      }
      if (stop === Infinity) assert.equal(t.events.length, other.events.length);
      for (const type of ['failed', 'fills'] as const) {
        const earlier = (q: Trace) => q[type].filter((r) => r.timestamp < stop);
        assert.deepEqual(earlier(t), earlier(other));
      }
    }
    assert(compared >= 117);
  });

  it('charges only signed attempts and measures time to expiry from each eligible decision', () => {
    const recorded = new Set(
      grants
        .filter(
          (g) =>
            g[4] === mode &&
            g[5] === 'accepted' &&
            !g[3].startsWith('depth') &&
            (g[2] === '0' || ['direct', 'delay', 'delayHalf'].includes(g[3]))
        )
        .map((g) => [g[0], g[2], g[3], g[4]].join())
    );
    assert.equal(recorded.size, 441);
    let examined = 0;
    for (const t of traces) {
      const id = [new Date(t.startMs).toISOString(), t.phase, t.scenario, t.arm].join();
      assert(recorded.delete(id));
      const g = byKey.get(id)!,
        b = balances.get(id)!;
      const expiresAt = t.startMs + duration;
      const receipts = [...t.fills, ...t.failed].sort((a, b) => a.timestamp - b.timestamp);
      let clock: ReturnType<typeof settledClock> | undefined;
      let waited = false,
        signed = 0,
        failures = 0;
      let basis = 0n,
        cash = 0n,
        network = 0n,
        pool = 0n,
        dai = 0n;
      for (const e of t.events) {
        assert(e.at >= t.startMs && e.at < expiresAt && (!signed || receipts[signed - 1].timestamp < e.at));
        assert.equal(e.side === 'buy', dai === 0n);
        if (e.side === 'buy') waited = false;
        const c = e.calibration;
        if (c) {
          examined++;
          const f = c.forecast;
          assert(e.side === 'sell' && e.score && e.lagMs > 0 && failures > 0);
          assert.equal(c.mode, mode);
          assert.equal(c.misses, failures);
          assert(clock && clock.count === signed && clock.lastMs === e.lagMs);
          assert.equal(c.lagMs, forecastMs(clock, e.at), 'Only completed receipts can contribute to the modeled delay');
          assert(e.originalTarget && BigInt(e.originalTarget) > 0n && BigInt(e.minimum) >= BigInt(e.originalTarget));
          assert.equal(BigInt(e.input), dai);
          assert.equal(BigInt(c.feeBasis), basis);
          assert(BigInt(e.minimum) > basis + BigInt(e.fee));
          assert.equal(BigInt(c.available), units('2') - network);
          assert(BigInt(c.available) >= 2n * BigInt(e.fee));
          assert.equal(f.remainingMs, expiresAt - e.at);
          assert(f.remainingMs > 6 * HOUR);
          assert(
            !f.later || f.later.msToProfitOrExpiry >= HOUR,
            'Waiting defers the next signature by at least one hour'
          );
          const first = receipts[signed - failures];
          assert(first.side === 'sell' && 'reason' in first && first.quotedAt !== undefined);
          const cutoff = PRIOR - Math.ceil((e.at - first.quotedAt) / HOUR);
          assert.equal(c.pairs.cutoff, cutoff);
          const last = Math.floor((f.remainingMs - 1) / HOUR);
          for (const [i, origin] of f.indices.entries()) {
            assert(origin >= 24 && origin + last < cutoff, 'Incomplete or contaminated path');
            assert(f.indices.slice(0, i).every((k) => Math.abs(k - origin) >= 24));
          }
          for (const branch of [f.now, f.later]) {
            assert.equal(!!branch, f.indices.length > 0);
            if (!branch) continue;
            assert(branch.msToProfitOrExpiry >= 0 && branch.msToProfitOrExpiry <= f.remainingMs);
            assert(branch.profitableBps >= 0 && branch.profitableBps <= 10000);
            assert(BigInt(branch.failedFees) >= 0n && BigInt(branch.failedFees) <= BigInt(c.available));
            assert(BigInt(branch.cappedCash) <= BigInt(branch.netCash));
          }
          if (f.robust) {
            assert(f.majority && f.later && f.now && f.indices.length >= 2);
            assert(f.later.profitableBps >= f.now.profitableBps);
            assert(BigInt(f.later.failedFees) <= BigInt(f.now.failedFees));
          }
          const { orders, now, later } = c.replacement;
          for (const [index, o] of orders.entries()) {
            assert(o.index >= 24 && o.index + 25 < cutoff, 'Replacement path crosses the first paid failure');
            assert(orders.slice(0, index).every((v) => Math.abs(o.index - v.index) > 25));
            if (o.hour === null) assert(o.survives === null && o.impactBps === null);
            else {
              assert(o.hour >= 1 && o.hour <= 24 && o.hour * HOUR < f.remainingMs);
              assert(o.impactBps !== null && o.impactBps >= 0 && o.impactBps <= 500);
              assert.equal(o.survives === null, (o.hour + 1) * HOUR >= f.remainingMs);
            }
          }
          const bps = (n: number, d = orders.length) => (d ? Number((10000n * BigInt(n)) / BigInt(d * HOUR)) : null);
          const signedOrders = orders.filter((v) => v.hour !== null);
          const missMass = signedOrders.filter((v) => v.survives === false).length * c.lagMs;
          const pendingMass = signedOrders.filter((v) => v.survives === null).length * c.lagMs;
          const fillMass = signedOrders.length * HOUR - missMass - pendingMass;
          assert.equal(now.fillBps, bps(orders.length * HOUR - orders.filter((v) => !v.nowSurvives).length * c.lagMs));
          assert.equal(later.signBps, bps(signedOrders.length * HOUR));
          assert.equal(later.missBps, bps(missMass));
          assert.equal(later.pendingBps, bps(pendingMass));
          assert.equal(later.fillBps, bps(fillMass));
          assert.equal(later.fillGivenSignatureBps, bps(fillMass, signedOrders.length));
          if (c.replacement.worthwhile)
            assert(f.majority && c.replacement.saved && c.replacement.protectedProfit && c.replacement.safer);
          assert.equal(typeof c.replacement.safer, 'boolean');
          assert.equal(typeof c.replacement.worthwhile, 'boolean');
          assert.equal(c.previousWait, waited);
          assert.equal(
            c.signal,
            c.value && (mode === 'replacementRisk' ? c.replacement.safer : c.replacement.worthwhile)
          );
          assert.equal(c.wait, c.signal && !waited);
          assert.equal(c.wait, e.action === 'wait');
        }
        if (e.action === 'wait') {
          assert(c && !waited && !receipts.some((r) => r.quotedAt === e.at));
          waited = true;
          continue;
        }
        const r = receipts[signed++];
        if (!r) continue;
        assert.deepEqual([r.quotedAt, r.side, units(r.fee)], [e.at, e.side, BigInt(e.fee)]);
        assert(r.timestamp >= e.at && r.timestamp < expiresAt);
        clock = settledClock(clock, e.at, r.timestamp);
        network += units(r.fee);
        cash -= units(r.fee);
        if ('reason' in r) {
          if (r.side === 'sell') {
            failures++;
            basis += units(r.fee);
          }
          continue;
        }
        failures = 0;
        pool += units(r.swapFeeXor!);
        const input = units(r.input),
          output = units(r.output);
        assert(input === BigInt(e.input) && output >= BigInt(e.minimum));
        if (r.side === 'buy') {
          basis = input + units(r.fee);
          cash -= input;
          dai += output;
        } else {
          cash += output;
          dai -= input;
          assert(dai >= 0n);
          assert.equal(!!r.partial, dai > 0n);
        }
      }
      assert(network <= units('2'));
      assert.equal(signed, receipts.length + Number(b.pending));
      assert.deepEqual([cash, dai, network + pool], [units(g[6]), units(t.heldDai), units(g[8])]);
      assert.equal(t.fills.length, Number(g[10]));
      assert.equal(t.failed.length, Number(g[13]));
      assert.equal(g[12], String(dai > 0n));
      assert.equal(g[14], String(b.pending === '1'));
    }
    assert(examined > 0);
    assert.equal(recorded.size, 0);
  });
});
