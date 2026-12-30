// @vitest-environment node
/** Audit only the fixed development ledgers and signed quotes. No strategy, replay or market loader runs here. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'vitest';
import { toCodec } from '@/features/bot-trading/amounts';
import type { anchorChecks } from '../../../../scripts/bots/smart-anchor-ledger';
import type { timingChecks } from '../../../../scripts/bots/smart-timing-ledger';
import type { timingOrder } from '../../../../scripts/bots/smart-timing-rule';
import type { ContinuationEvent } from '../../../../scripts/bots/smart-continuation-rule';
import type { recoveryAttribution } from '../../../../scripts/bots/smart-recovery-attribution';
import type { recoveryCalibration } from '../../../../scripts/bots/smart-recovery-calibration';
import type { inventoryMetrics } from '../../../../scripts/bots/smart-recovery-inventory';
import type { stressLifecycle } from '../../../../scripts/bots/smart-recovery-lifecycle';

type Trace = Parameters<typeof recoveryAttribution>[0][number] & {
  events?: (ContinuationEvent & { recovery?: ReturnType<typeof timingOrder>['forecast'] })[];
};
type Inventory = ReturnType<typeof inventoryMetrics>;
type TimingChecks = ReturnType<typeof timingChecks>;
type Life<Arm extends 'timing' | 'anchor'> = Omit<ReturnType<typeof stressLifecycle>[number], 'arm'> & {
  arm: 'control' | Arm;
};
const read = (name: string, study: 'timing' | 'anchor' = 'timing') =>
  readFileSync('docs/reports/smart-' + study + '/' + name, 'utf8');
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
const grants = new Map(
  read('grants.csv')
    .trimEnd()
    .split('\n')
    .slice(1)
    .map((line) => {
      const r = line.split(',');
      return [[r[0], r[2], r[3], r[4]].join(), r] as const;
    })
);
const all: Trace[] = JSON.parse(read('fills.json'));
const traces = all.filter((t) => t.arm === 'timing');
const key = (t: Trace) => [new Date(t.startMs).toISOString(), 0, t.scenario, t.arm].join();

/** Check each submitted buy against only the cost evidence for the actual signed amount. */
function ownCost(e: NonNullable<Trace['events']>[number]) {
  const f = e.recovery;
  assert(f && !f.veto && f.origins >= 2);
  assert.match(f.rho, /^(0|[1-9]\d*)$/);
  assert(BigInt(f.rho) <= 10n ** 18n);
  assert(f.eligible.includes(e.input));
  const selected = f.alternatives.filter((a) => a.input === e.input);
  assert.equal(selected.length, 1);
  const [{ branches }] = selected;
  assert.equal(branches.length, 4);
  assert(branches.some((b) => b.recovered > 0 && BigInt(b.bestOmission) > 0n));
  for (const b of branches) {
    assert(b.failedBuys + b.open + b.recovered <= f.origins);
    // Removing the lowest return cannot lower the mean.
    assert(BigInt(b.bestOmission) * BigInt(f.origins) >= BigInt(b.net) * BigInt(f.origins - 1));
  }
  assert(BigInt(e.input) > 0n && BigInt(e.input) <= BigInt(e.preferred!));
}

describe('Smart timing receipts and activity', () => {
  it('reproduces the three common arms, all accepted inventories and the four duplicate depth checks', () => {
    assert.equal(grants.size, 2 * 3064);
    assert.equal(inventory.size, 4 * (117 * 10 + 20 + 91 * 10));
    assert.equal(inventory.size, rows.length);
    const [oldHeader, ...prior] = read('inventory.csv', 'anchor').trimEnd().split('\n');
    assert.equal(header, oldHeader);
    assert.deepEqual(
      rows.filter((r) => !r.includes(',timing,')).sort(),
      prior.filter((r) => !r.includes(',recovery,')).sort()
    );
    const aliases: Record<string, string> = {
      depth14: 'thin',
      depth25: 'quarter',
      depth50: 'half',
      depth100: 'direct',
    };
    for (const [id, g] of grants) {
      const m = inventory.get(id);
      assert.equal(!!m, g[5] === 'accepted', id);
      if (!m) continue;
      if (aliases[g[3]]) assert.deepEqual(m, inventory.get([g[0], g[2], aliases[g[3]], g[4]].join()), id);
      const fills = Number(g[10]);
      assert.deepEqual(
        [m.open, m.pending, m.failedBuys + m.failedSells],
        [Number(g[12] === 'true'), Number(g[14] === 'true'), Number(g[13])],
        id
      );
      assert.equal(m.positions, m.open + m.recovered + m.soldAtLoss, id);
      assert.equal(m.positions > 0, fills > 0, id);
      assert(fills >= 2 * m.positions - m.open, id);
      assert.equal(m.feeOnly, Number(!fills && m.failedBuys > 0), id);
      assert.equal(m.idle, Number(!fills && !m.pending && !m.feeOnly), id);
      if (!fills) assert.deepEqual([units(g[6]), units(g[7]), m.failedSells], [-units(g[8]), -units(g[8]), 0], id);
      assert.equal(m.episodes, m.postFailureRecovered + m.postFailureSoldAtLoss + m.unresolved, id);
      assert(m.unresolved <= m.open && m.episodes <= m.failedSells, id);
      assert(m.blockedMs + m.partialMs <= m.holdingMs && m.holdingMs <= duration, id);
      assert(m.postFailureBlockedMs + m.postFailurePartialMs <= m.exposedMs && m.exposedMs <= m.holdingMs, id);
    }
  });

  it('matches every order to its own forecast and reconstructs cash, both fees, DAI and time trapped', () => {
    const old: Trace[] = JSON.parse(read('fills.json', 'anchor'));
    assert.deepEqual(
      all.filter((t) => t.arm === 'control'),
      old.filter((t) => t.arm === 'control')
    );
    const expected = new Set(
      [...inventory.keys()].filter((id) => id.endsWith(',timing') && id.split(',')[1] === '0' && !id.includes(',depth'))
    );
    assert.equal(expected.size, 120);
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
      let lag = 0n,
        network = 0n,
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
        if (e.side === 'buy') {
          ownCost(e);
          assert.equal(BigInt(e.recovery!.lagMass), lag + BigInt(hour) / 2n, id);
          assert.equal(BigInt(e.recovery!.totalMass), BigInt(hour) * BigInt(i + 1), id);
        }
        if (i === receipts.length) continue;
        const r = receipts[i],
          fee = units(r.fee);
        assert.deepEqual([r.quotedAt, r.side, fee], [e.at, e.side, BigInt(e.fee)], id);
        assert(t.startMs <= e.at && e.at <= r.timestamp && r.timestamp < t.startMs + duration, id);
        assert.equal(r.side === 'buy', dai === 0n, id);
        if (i) assert(receipts[i - 1].timestamp <= e.at, id);
        lag += BigInt(r.timestamp - e.at);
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

  it('checks the opening comparison on identical accepted starts and separates failed-only attempts from fills', () => {
    const { criteria, results }: TimingChecks = JSON.parse(read('checks.json'));
    const old: ReturnType<typeof anchorChecks> = JSON.parse(read('checks.json', 'anchor'));
    assert.equal(results.length, 20);
    for (const [i, r] of results.entries()) {
      const { scenario, daily, opening: a, timing: b } = r;
      const prev = old.results[i];
      assert.deepEqual([scenario, daily, a], [prev.scenario, prev.daily, prev.opening]);
      const rows = [...grants].filter(
        ([, g]) => g[4] === 'timing' && g[3] === scenario && (daily || g[2] === '0') && g[5] === 'accepted'
      );
      assert.equal(rows.length, daily ? 117 : 10);
      const total = (col: number) => rows.reduce((n, [, g]) => n + units(g[col]), 0n);
      assert.deepEqual([BigInt(b.cashCodec), BigInt(b.feesCodec)], [total(6), total(8)]);
      assert.equal(b.filled, rows.filter(([, g]) => Number(g[10]) > 0).length);
      assert.equal(b.worst, Math.max(...rows.map(([, g]) => Number(g[9]))));
      const measures = ['feeOnly', 'idle', 'open', 'unresolved', 'holdingMs', 'blockedMs'] as const;
      for (const k of [...measures, 'soldAtLoss'] as const)
        assert.equal(
          b[k],
          rows.reduce((n, [id]) => n + inventory.get(id)![k], 0)
        );
      const changes = [a.filled - b.filled, ...measures.map((k) => b[k] - a[k])];
      assert.equal(r.improvement, Math.max(...changes) <= 0 && Math.min(...changes) < 0);
    }
    const get = (name: string, daily = false) => results.find((r) => r.scenario === name && r.daily === daily)!;
    const { opening, timing } = get('direct', true);
    assert.deepEqual(criteria, {
      timelyRecovery: get('delay').improvement,
      thinRecovery: get('delayHalf').improvement,
      activity: timing.filled >= opening.filled && get('direct').timing.filled >= get('direct').opening.filled,
      dailyCash: BigInt(timing.cashCodec) >= BigInt(opening.cashCodec),
      dailyWorst: timing.worst <= opening.worst,
      dailyLoss: timing.soldAtLoss <= opening.soldAtLoss,
    });
  });

  it('retains the full forecast denominators and partitions every hour after a failed sale', () => {
    const calibration: ReturnType<typeof recoveryCalibration> = JSON.parse(read('calibration.json'));
    assert.deepEqual(
      calibration.map((r) => r.scenario),
      ['direct', 'half', 'delay', 'delayHalf']
    );
    for (const r of calibration) {
      const group = traces.filter((t) => t.scenario === r.scenario);
      const orders = group.flatMap((t) => t.events!.filter((e) => e.side === 'buy' && e.action === 'submit'));
      assert.equal(r.allBuyOrders, orders.length);
      assert(r.allSizesPassed && !r.rejectedByOwnCostCheck.length);
      assert.equal(
        r.submitted,
        group.filter((t) => t.events!.some((e) => e.action === 'submit' && e.side === 'buy')).length
      );
      assert.equal(r.submitted + r.skipped, 10);
    }
    const attribution: ReturnType<typeof recoveryAttribution> = JSON.parse(read('attribution.json'));
    const expected = new Set(
      [...inventory.keys()].filter(
        (id) =>
          id.split(',')[1] === '0' && ['delay', 'delayHalf'].includes(id.split(',')[2]) && !id.endsWith(',opening')
      )
    );
    assert.equal(expected.size, 60);
    for (const r of attribution) {
      const id = [r.startUtc, 0, r.scenario, r.arm].join();
      assert(expected.delete(id), id);
      const m = inventory.get(id)!;
      assert.deepEqual(
        [r.hours * hour, r.episodes, r.unresolved, r.failures],
        [m.exposedMs, m.episodes, m.unresolved, m.failedSells],
        id
      );
      assert.equal(r.hours, r.below.hours + r.covered.hours + r.noFullCapacity + r.splitHours + r.insufficientFees, id);
      for (const b of [r.below, r.covered])
        assert.equal(b.hours, b.unavailableClock + b.stale + b.settlesBelow + b.settlesCovered, id);
      assert.equal(r.covered.settlesBelow, 0, id);
    }
    assert.equal(expected.size, 0);
  });

  it('keeps unresolved broadcasts outside settled cash, marks and drawdown', () => {
    const life: Life<'timing'>[] = JSON.parse(read('lifecycle.json'));
    const old: Life<'anchor'>[] = JSON.parse(read('lifecycle.json', 'anchor'));
    assert.equal(life.length, 14 * 2 * 2 * 9);
    for (const [i, r] of life.entries()) {
      const p = old[i];
      assert.deepEqual(
        [r.startUtc, r.side, r.scenario, r.review, r.arm],
        [p.startUtc, p.side, p.scenario, p.review, p.arm === 'control' ? 'control' : 'timing']
      );
      if (r.arm === 'control') assert.deepEqual(r, p);
      if (r.pending) {
        assert(r.attention && r.receipt === 'pending' && !r.unbroadcast);
        assert.deepEqual([r.cashXor, r.markedXor, r.drawdownBps, r.open], [null, null, null, null]);
      } else assert.equal(r.cashXor, r.confirmedCashXor);
      if (r.scenario === 'normal' || r.targetMs === null) {
        const g = grants.get([r.startUtc, 0, 'direct', r.arm].join())!;
        assert.deepEqual(
          [r.cashXor, r.markedXor, r.drawdownBps, r.fills, r.open],
          [g[6], g[7], Number(g[9]), Number(g[10]), g[12] === 'true']
        );
      }
    }
  });
});
