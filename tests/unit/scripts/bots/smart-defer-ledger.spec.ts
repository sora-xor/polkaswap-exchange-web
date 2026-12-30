// @vitest-environment node
/** Verify the frozen development outputs against the signed orders without rerunning the strategy. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'vitest';
import { toCodec } from '@/features/bot-trading/amounts';
import type { deferOpening } from '../../../../scripts/bots/smart-defer-rule';
import { MODES } from '../../../../scripts/bots/smart-defer-validation';
import { deferManifest, deferStudy, type withDeferLedger } from '../../../../scripts/bots/smart-defer-ledger';
import { verifyOpportunityControls } from '../../../../scripts/bots/smart-opportunity-ledger';

it('reproduces the pre-scoring source and protocol manifest', () => {
  const pinned = readFileSync('docs/reports/smart-defer/protocol.sha256', 'utf8');
  assert.equal(pinned.trimEnd().split('\n').length, 20);
  assert.equal(deferManifest(), pinned);
});

type Study = Parameters<Parameters<typeof withDeferLedger>[0]>[1];
type Trace = ReturnType<Study>['traces'][number];
describe.each(MODES)('Smart Defer %s grants', (mode) => {
  const root = 'docs/reports/smart-defer/' + mode + '/';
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
    assert.throws(() => deferStudy(root, mode), /EEXIST/);
    const summary = JSON.parse(read('summary.json'));
    assert(summary[mode]);
    assert.equal(Object.keys(summary.files).length, 696);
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
    for (const t of traces) {
      const id = [new Date(t.startMs).toISOString(), t.phase, t.scenario, t.arm].join();
      assert(expected.delete(id), id);
      const g = byStart.get(id)!,
        m = records.get(id)!;
      assert.equal(g[1], t.panel);
      const receipts = [...t.fills, ...t.failed].sort((a, b) => a.timestamp - b.timestamp);
      const orders = t.events!.filter((e) => e.action === 'submit');
      assert(t.events!.every((e) => e.action === 'submit'));
      for (const e of t.decisions!) {
        if (!('defer' in e)) continue;
        assert(e.action === 'opening' && e.at >= t.startMs && t.startMs + duration - e.at > 24 * hour);
        assert(!receipts.some((r) => r.quotedAt! < e.at));
        const signal = e.defer as { mode: string; add: boolean; veto: boolean; original: boolean };
        assert.equal(signal.mode, mode);
        assert(!(signal.add && signal.veto));
        if (mode === 'deferRisk') assert(!signal.add);
        if (mode === 'deferEntry') assert(!signal.veto);
        const risk = e.defer as {
          rapid: boolean;
          extreme: boolean;
          echo: boolean;
          previousExtremeBps: number;
          squares: number;
          days: number;
          examples: number;
          updates: number;
          stale: number;
          excess: number;
          hourBps: number;
          fillBps: number;
          stressBps: number;
          optimisticBps: number;
          updateBps: number;
          adverseBps: number;
        };
        assert.equal(risk.extreme, 24 * risk.hourBps ** 2 > 4 * Math.max(24 * 50 ** 2, risk.squares));
        assert.equal(risk.echo, risk.previousExtremeBps !== 0);
        if (risk.extreme || risk.echo) assert(risk.stressBps <= 10000 - risk.adverseBps);
        assert.equal(risk.rapid, Math.abs(risk.hourBps) > 50);
        assert(risk.examples >= risk.updates && risk.updates >= risk.days && risk.days <= 20 && risk.examples <= 476);
        assert(risk.stale + risk.excess <= risk.updates);
        assert(risk.stressBps <= risk.fillBps && risk.fillBps <= risk.optimisticBps);
        assert.equal(risk.adverseBps, Math.floor((10000 * (1 + risk.stale + risk.excess)) / (2 + risk.updates)));
        assert(Math.abs(10000 - risk.fillBps - (risk.adverseBps * risk.updateBps) / 10000) < 3);
        if (signal.add || signal.veto) assert(risk.days >= 3);
        if (signal.add) assert(risk.stressBps >= 5000);
        const choice = e.defer as Extract<ReturnType<typeof deferOpening>, { defer: unknown }>['defer'];
        assert(choice.paths > 0 && choice.paths <= 21);
        for (const depth of [choice.full, choice.half]) {
          assert(!(depth.enter && depth.wait));
          if (signal.add) assert(choice.active && choice.supported && depth.enter && BigInt(depth.robustNow) >= 0n);
          if (signal.veto) assert(choice.active && depth.wait && BigInt(depth.robustLater) >= 0n);
          assert.equal(depth.now.signedBps, 10000);
          assert.equal(depth.now.meanWaitMs, 0);
          assert(depth.later.meanWaitMs === null || depth.later.meanWaitMs >= hour);
          for (const action of [depth.now, depth.later]) {
            assert(action.winBps + action.openBps + action.missBps <= action.signedBps);
            assert(BigInt(action.cash) >= BigInt(action.trimmed));
            assert(BigInt(action.failedSaleFees) >= 0n);
          }
        }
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
  });
});
