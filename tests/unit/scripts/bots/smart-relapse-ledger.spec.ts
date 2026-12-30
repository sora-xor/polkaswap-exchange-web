// @vitest-environment node
/** Verify the frozen development outputs against the signed orders without rerunning the strategy. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'vitest';
import { toCodec } from '@/features/bot-trading/amounts';
import type { nextOpening } from '../../../../scripts/bots/smart-next-rule';
import type { relapseSale } from '../../../../scripts/bots/smart-relapse-rule';
import { MODES } from '../../../../scripts/bots/smart-relapse-validation';
import { relapseManifest, relapseStudy, type withRelapseLedger } from '../../../../scripts/bots/smart-relapse-ledger';
import { verifyOpportunityControls } from '../../../../scripts/bots/smart-opportunity-ledger';

it('reproduces the pre-scoring source and protocol manifest', () => {
  const pinned = readFileSync('docs/reports/smart-relapse/protocol.sha256', 'utf8');
  assert.equal(pinned.trimEnd().split('\n').length, 19);
  assert.equal(relapseManifest(), pinned);
  assert(pinned.includes('  docs/reports/smart-calibrate/protocol.sha256\n'));
  assert(pinned.includes('  scripts/bots/smart-relapse-rule.ts\n'));
});

type Study = Parameters<Parameters<typeof withRelapseLedger>[0]>[1];
type Trace = ReturnType<Study>['traces'][number];
describe.each(MODES)('Smart Relapse %s grants', (mode) => {
  const root = 'docs/reports/smart-relapse/' + mode + '/';
  const read = (file: string) => readFileSync(root + file, 'utf8');
  const csv = (file: string) =>
    read(file)
      .trimEnd()
      .split('\n')
      .map((line) => line.split(','));
  const units = (s: string): bigint => (s.startsWith('-') ? -units(s.slice(1)) : BigInt(toCodec(s, 18)));
  const traces: Trace[] = JSON.parse(read('fills.json'));
  const [, ...grants] = csv('grants.csv');
  const [metrics, ...inventory] = csv('inventory.csv');
  const key = (r: string[]) => [r[0], r[2], r[3], r[4]].join();
  const byStart = new Map(grants.map((g) => [key(g), g]));
  const records = new Map(
    inventory.map((r) => [r.slice(0, 4).join(), Object.fromEntries(metrics.map((m, i) => [m, r[i]]))])
  );
  const hour = 3600000;
  const duration = 336 * hour;

  it('keeps all 3,064 paired controls including every refusal, stress and start phase', () => {
    assert.throws(() => relapseStudy(root, mode), /EEXIST/);
    const summary = JSON.parse(read('summary.json'));
    assert(summary[mode]);
    assert.equal(Object.keys(summary.files).length, 780);
    verifyOpportunityControls(read('grants.csv'));
    assert.equal(byStart.size, 2 * 3064);
    assert.equal(byStart.size, grants.length);
    assert.equal(records.size, inventory.length);
    assert.equal(records.size, grants.filter((r) => r[5] === 'accepted').length);
    for (const [i, g] of grants.entries()) {
      assert.equal(g[4], i % 2 ? mode : 'control');
      if (i % 2) {
        assert.deepEqual(g.slice(0, 4), grants[i - 1].slice(0, 4));
        assert.equal(g[5], grants[i - 1][5]);
      }
      if (g[5] !== 'accepted') assert.equal(g.slice(6).join(), '0,0,0,0,0,0,false,0,false');
      assert.equal(records.has(key(g)), g[5] === 'accepted');
    }
  });

  it('matches clock history to earlier paid and successful buys on the same calendar', () => {
    const last = new Map<string, Trace>();
    for (const t of [...traces].sort((a, b) => a.startMs - b.startMs)) {
      const chain = [t.panel, t.phase, t.scenario].join();
      const previous = last.get(chain);
      if (previous) assert(previous.startMs + duration <= t.startMs);
      const eligible = previous
        ? [...previous.fills, ...previous.failed]
            .sort((a, b) => a.timestamp - b.timestamp)
            .filter((r) => r.side === 'buy' && t.startMs - r.timestamp < duration)
        : [];
      assert.deepEqual(
        t.history,
        eligible.map((r) => ({
          headAt: r.quotedAt,
          includedAt: r.timestamp,
          knownAt: r.timestamp + hour,
          failed: 'reason' in r,
        }))
      );
      last.set(chain, t);
    }
  });

  it('preserves the original orders until a sale fails on an identical history', () => {
    const ref = mode === 'relapseScreen' ? 'smart-unwind/screen' : 'smart-next/next';
    const archived: Trace[] = JSON.parse(readFileSync('docs/reports/' + ref + '/fills.json', 'utf8'));
    const match = (t: Trace) => [t.startMs, t.phase, t.scenario].join();
    const prior = new Map(archived.map((t) => [match(t), t]));
    let checked = 0;
    for (const t of traces) {
      const baseline = prior.get(match(t));
      assert(baseline);
      if (JSON.stringify(t.history) !== JSON.stringify(baseline.history)) continue;
      const until = baseline.failed.find((r) => r.side === 'sell')?.timestamp ?? Infinity;
      const orders = (r: Trace) => r.events!.filter((e) => e.at <= until);
      assert.deepEqual(orders(t), orders(baseline));
      assert.deepEqual(
        t.fills.filter((f) => f.timestamp <= until),
        baseline.fills.filter((f) => f.timestamp <= until)
      );
      assert.deepEqual(
        t.failed.filter((f) => f.timestamp <= until),
        baseline.failed.filter((f) => f.timestamp <= until)
      );
      checked++;
    }
    assert(checked >= 117, 'Missing comparable order histories');
  });

  it('reconstructs cash, DAI, both fees and failed-sale exposure from all recorded submissions', () => {
    const expected = new Set(
      grants
        .filter(
          (g) =>
            g[4] === mode &&
            g[5] === 'accepted' &&
            !g[3].startsWith('depth') &&
            (g[2] === '0' || ['direct', 'delay', 'delayHalf'].includes(g[3]))
        )
        .map(key)
    );
    assert.equal(expected.size, 441);
    let checked = 0,
      sales = 0;
    for (const t of traces) {
      const id = [new Date(t.startMs).toISOString(), t.phase, t.scenario, t.arm].join();
      assert(expected.delete(id), id);
      const g = byStart.get(id)!,
        m = records.get(id)!;
      assert.equal(g[1], t.panel);
      const receipts = [...t.fills, ...t.failed].sort((a, b) => a.timestamp - b.timestamp);
      const orders = t.events!.filter((e) => e.action === 'submit');
      let waited = false;
      for (const e of t.events!) {
        if (e.side === 'buy') waited = false;
        if ('calibration' in e) {
          sales++;
          assert(e.side === 'sell' && 'score' in e && e.score && e.lagMs > 0);
          assert(t.startMs + duration - e.at > 6 * hour);
          const retry = e.calibration as ReturnType<typeof relapseSale>;
          assert.equal(retry.mode, mode);
          assert.equal(retry.previousWait, waited);
          assert.equal(retry.signal, mode === 'relapseRisk' ? retry.risk : retry.value);
          assert.equal(retry.wait, retry.signal && !waited);
          assert.equal(retry.wait, e.action === 'wait');
          const buy = t.fills.filter((f) => f.side === 'buy' && f.timestamp < e.at).at(-1);
          assert(buy && units(buy.output) === BigInt(e.input), 'Expected a whole lot');
          const previous = receipts.filter((r) => r.timestamp < e.at);
          const spent = previous.reduce((sum, r) => sum + units(r.fee), 0n);
          assert(units('2') - spent >= 2n * BigInt(e.fee));
          assert.equal(BigInt(retry.available), units('2') - spent);
          const failures = previous.filter((r) => r.timestamp > buy.timestamp);
          assert(failures.length > 0, 'Sale intervention before a failure on this lot');
          assert.equal(retry.misses, failures.length);
          assert(failures.every((r) => 'reason' in r && r.side === 'sell'));
          const basis = units(buy.input) + units(buy.fee) + failures.reduce((sum, r) => sum + units(r.fee), 0n);
          assert.equal(BigInt(retry.feeBasis), basis);
          assert(BigInt(e.minimum) > basis + BigInt(e.fee));
        }
        if (e.action !== 'wait') continue;
        assert('calibration' in e && e.calibration);
        assert(!receipts.some((r) => r.quotedAt === e.at), 'Unsigned quote produced a receipt');
        assert(!waited, 'Repeated deferral on a held lot');
        waited = true;
      }
      for (const e of t.decisions!) {
        assert(!('relapse' in e || 'split' in e || 'calibrate' in e || 'defer' in e), 'Unexpected policy marker');
        if (!('next' in e)) continue;
        assert.notEqual(mode, 'relapseScreen');
        checked++;
        assert(e.action === 'opening' && e.at >= t.startMs && t.startMs + duration - e.at > 24 * hour);
        assert(!receipts.some((r) => r.quotedAt! < e.at));
        const signal = e.next as Extract<ReturnType<typeof nextOpening>, { next: unknown }>['next'];
        assert.equal(signal.mode, 'next');
        assert(!(signal.add && signal.veto));
        if (signal.add) assert(signal.active && signal.supported && signal.full.enter && signal.half.enter);
        if (signal.veto) assert(signal.active && signal.full.wait && signal.half.wait);
        if (signal.add) assert(!signal.original);
        if (signal.veto) assert(signal.original);
        assert.equal(signal.rapid, Math.abs(signal.hourBps) > 50);
        assert.equal(e.admitted, signal.add || (signal.original && !signal.veto));
        assert.equal(
          orders.some((o) => o.at === e.at),
          e.admitted
        );
        if (e.admitted)
          assert.partialDeepStrictEqual(orders[0], {
            at: e.at,
            side: 'buy',
            input: e.input,
            minimum: e.minimum,
            fee: e.fee,
          });
      }
      assert.equal(orders.length, receipts.length + Number(m.pending), id);
      assert.equal(g[14], String(m.pending === '1'));
      assert.equal(g[10], String(t.fills.length));
      assert.equal(g[13], String(t.failed.length));
      assert.equal(m.failedBuys, String(t.failed.filter((r) => r.side === 'buy').length));
      assert.equal(m.failedSells, String(t.failed.filter((r) => r.side === 'sell').length));
      let cash = 0n,
        dai = 0n,
        network = 0n,
        pool = 0n;
      let exposed = 0,
        failedAt = 0;
      for (const [i, order] of orders.entries()) {
        assert(
          order.at >= t.startMs && order.at < t.startMs + duration && (!i || order.at > receipts[i - 1].timestamp),
          id
        );
        assert.equal(order.side === 'buy', dai === 0n);
        const r = receipts[i];
        if (!r) continue;
        const fee = units(r.fee);
        assert.deepEqual([r.quotedAt, r.side, fee], [order.at, order.side, BigInt(order.fee)]);
        assert(r.timestamp >= order.at && r.timestamp < t.startMs + duration);
        network += fee;
        cash -= fee;
        if ('reason' in r) {
          if (r.side === 'sell' && fee > 0n) failedAt ||= r.timestamp;
          continue;
        }
        pool += units(r.swapFeeXor!);
        const input = units(r.input),
          output = units(r.output);
        assert(input === BigInt(order.input) && output >= BigInt(order.minimum), id);
        if (r.side === 'buy') {
          cash -= input;
          dai += output;
        } else {
          cash += output;
          dai -= input;
          assert(dai >= 0n);
          assert.equal(Boolean(r.partial), dai > 0n);
          if (!dai && failedAt) {
            exposed += r.timestamp - failedAt;
            failedAt = 0;
          }
        }
      }
      if (failedAt) exposed += t.startMs + duration - failedAt;
      assert(network <= units('2'));
      assert.deepEqual(
        [cash, dai, network + pool, exposed],
        [units(g[6]), units(t.heldDai), units(g[8]), Number(m.exposedMs)],
        id
      );
    }
    assert.equal(expected.size, 0);
    assert.equal(checked > 0, mode !== 'relapseScreen', 'Unexpected Next forecast coverage');
    assert(sales > 0, 'Missing sale forecasts');
  });
});
