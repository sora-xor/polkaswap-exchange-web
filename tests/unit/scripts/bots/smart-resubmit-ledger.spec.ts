// @vitest-environment node
/** Independently reconcile each frozen Resubmit grant with its signed terms, settled costs and prior Replacement ledger. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, it } from 'vitest';
import { forecastMs, settledClock } from '../../../../scripts/bots/smart-continuation-rule';
import { verifyOpportunityControls } from '../../../../scripts/bots/smart-opportunity-ledger';
import { RESUBMIT_INPUTS, resubmitStudy, withResubmitLedger } from '../../../../scripts/bots/smart-resubmit-ledger';
import type { ResubmitEvent } from '../../../../scripts/bots/smart-resubmit-rule';
import type { replacementSale } from '../../../../scripts/bots/smart-replacement-rule';
import { MODES, type ResubmitMode } from '../../../../scripts/bots/smart-resubmit-validation';
import { HOUR, HOURS, units } from '../../../../scripts/bots/smart-validation-replay';

type Study = Parameters<Parameters<typeof withResubmitLedger>[0]>[1];
type Row = ReturnType<Study>['traces'][number];
type Event = NonNullable<Row['events']>[number] & {
  resubmit?: ResubmitEvent;
  calibration?: ReturnType<typeof replacementSale>;
};
type Trace = Omit<Row, 'events'> & { events: Event[] };
const report = 'docs/reports/smart-resubmit/';
const previous = 'docs/reports/smart-balance/';
const reference = 'docs/reports/smart-replacement/';
const manifest = readFileSync(report + 'protocol.sha256', 'utf8');
const pins = Object.fromEntries(
  manifest
    .trimEnd()
    .split('\n')
    .map((line) => [line.slice(66), line.slice(0, 64)])
);
const duration = HOURS * HOUR;

it('binds the source overlays, pre-scoring plan and original replay ledgers to their exact digests', () => {
  const lines = manifest.trimEnd().split('\n');
  assert.equal(lines.length, 23);
  assert.equal(manifest, lines.join('\n') + '\n');
  assert.deepEqual(Object.keys(pins), RESUBMIT_INPUTS);
  for (const line of lines) {
    assert.match(line, /^[a-f0-9]{64} {2}[A-Za-z0-9./_-]+$/);
    const path = line.slice(66);
    assert.equal(createHash('sha256').update(readFileSync(path)).digest('hex'), pins[path], path);
  }
  assert.deepEqual(MODES, ['resubmitScreen', 'resubmitWait', 'resubmit']);
  assert.equal(RESUBMIT_INPUTS.length, 23);
  assert(pins[previous + 'protocol.sha256'] && pins['scripts/bots/smart-resubmit-ledger.patch']);
  for (const file of ['depth', 'forks', 'skip', 'costs']) assert(pins[previous + file + '.json']);
  for (const arm of ['balanceScreen', 'balanceFees', 'balance'])
    for (const file of ['grants.csv', 'fills.json', 'summary.json']) assert(pins[previous + arm + '/' + file]);
});

it('rejects inherited or unknown modes before loading a replay or creating output', () => {
  for (const bad of [
    'replacement',
    'remainder',
    'balanceScreen',
    'balanceFees',
    'balance',
    'resubmitFees',
    '',
  ] as const) {
    const mode = bad as ResubmitMode;
    assert.throws(() => resubmitStudy(report, mode), /Unknown resubmit mode/i);
    assert.throws(() => withResubmitLedger(() => assert.fail('Unexpected dispatch'), mode), /Unknown resubmit mode/i);
  }
});

type Choice = Pick<
  ResubmitEvent,
  'mode' | 'held' | 'original' | 'credit' | 'target' | 'failed' | 'fee' | 'lagMs' | 'remainingMs' | 'robust' | 'wait'
>;

/** Reject a second decision or unsupported wait, including at the protection boundary. */
function checkRetry(s: Choice, mode: ResubmitMode, alreadyDecided: boolean, waited: boolean) {
  assert(!alreadyDecided && !waited);
  assert.equal(s.mode, mode);
  assert(BigInt(s.held) > 0n && BigInt(s.held) < BigInt(s.original));
  assert(BigInt(s.target) > 0n && BigInt(s.credit) >= BigInt(s.target));
  assert(BigInt(s.failed) > 0n && BigInt(s.fee) > 0n);
  assert(s.remainingMs > 6 * HOUR && s.lagMs > 0 && s.lagMs <= HOUR);
  assert.equal(typeof s.robust, 'boolean');
  assert.equal(s.wait, mode === 'resubmitWait' || s.robust);
}

it('requires a legal balance retry, prior fee and fresh decision before deferring once', () => {
  const s: Choice = {
    mode: 'resubmit',
    held: '450',
    original: '1000',
    credit: '500',
    target: '499',
    fee: '10',
    failed: '10',
    lagMs: HOUR,
    remainingMs: 8 * HOUR,
    robust: false,
    wait: false,
  };
  for (const mode of ['resubmit', 'resubmitScreen'] as const) {
    checkRetry({ ...s, mode }, mode, false, false);
    checkRetry({ ...s, mode, robust: true, wait: true }, mode, false, false);
    assert.throws(() => checkRetry({ ...s, mode, wait: true }, mode, false, false));
  }
  checkRetry({ ...s, mode: 'resubmitWait', wait: true }, 'resubmitWait', false, false);
  assert.throws(() => checkRetry({ ...s, mode: 'resubmitWait' }, 'resubmitWait', false, false));
  for (const fields of [{ failed: '0' }, { credit: '498' }, { held: '1000' }, { remainingMs: 6 * HOUR }, { lagMs: 0 }])
    assert.throws(() => checkRetry({ ...s, ...fields }, 'resubmit', false, false));
  assert.throws(() => checkRetry(s, 'resubmit', false, true));
  assert.throws(() => checkRetry(s, 'resubmit', true, false));
});

describe.each(MODES)('Smart %s replay', (mode) => {
  const arm = mode === 'resubmitScreen' ? 'replacementScreen' : 'replacement';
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
    assert.throws(() => resubmitStudy(dir, mode), /EEXIST/);
    const summary = JSON.parse(read('summary.json'));
    const prior = JSON.parse(readFileSync(previous + 'balance/summary.json', 'utf8'));
    assert(summary[mode]);
    assert.equal(Object.keys(prior.files).length, 875);
    assert.equal(Object.keys(summary.files).length, 898);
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

  it('preserves Replacement entries, sale sizes and all prior receipts until the first deferred remainder', () => {
    const ref: Trace[] = JSON.parse(readFileSync(reference + arm + '/fills.json', 'utf8'));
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
      assert.equal(other.arm, arm);
      assert.equal(t.arm, mode);
      if (JSON.stringify(other.history) !== JSON.stringify(t.history)) continue;
      compared++;
      let stop = Infinity;
      for (const [i, e] of t.events.entries()) {
        const original = other.events[i];
        assert(original);
        const { resubmit, ...terms } = e;
        if (!resubmit) {
          assert.deepEqual(terms, original);
          continue;
        }
        assert.equal(original.side, 'sell');
        assert.equal(original.action, 'submit');
        assert.deepEqual({ ...terms, action: 'submit' }, original);
        if (!resubmit.wait) continue;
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

  it('charges each signed fee once and reconstructs sale decisions from prior receipts', () => {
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
      let decided = false,
        waited = false,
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
        if (e.side === 'buy') decided = waited = false;
        assert(!('sizing' in e || 'balance' in e), 'Earlier resizing must remain inactive');
        const s = e.resubmit;
        if (s) {
          checkRetry(s, mode, decided, waited);
          decided = true;
          assert(e.side === 'sell' && !e.calibration && failures > 0);
          assert(clock && clock.count === signed && clock.lastMs > 0);
          assert.equal(s.lagMs, forecastMs(clock, e.at));
          assert.equal(s.at, e.at);
          assert.equal(s.remainingMs, expiresAt - e.at);
          assert.equal(BigInt(s.held), dai);
          assert.deepEqual([e.input, e.minimum, e.originalTarget, e.fee], [s.held, s.credit, s.target, s.fee]);
          assert.equal(s.wait, e.action === 'wait');
          assert(network + 2n * BigInt(e.fee) <= units('2'));
          const earlier = receipts.slice(0, signed);
          const entry = earlier.findLast((r) => r.side === 'buy' && !('reason' in r));
          assert(entry && !('reason' in entry));
          assert.equal(BigInt(s.original), units(entry.output));
          assert.equal(BigInt(s.basis), units(entry.input) + units(entry.fee));
          const lastPartial = earlier.findLast((r) => r.side === 'sell' && !('reason' in r) && r.partial);
          assert(lastPartial && lastPartial.timestamp > entry.timestamp);
          const missesSincePartial = earlier.filter((r) => r.timestamp > lastPartial.timestamp);
          assert(
            missesSincePartial.length === failures &&
              missesSincePartial.every((r) => r.side === 'sell' && 'reason' in r)
          );
          assert.equal(
            BigInt(s.failed),
            missesSincePartial.reduce((sum, r) => sum + units(r.fee), 0n)
          );
          const completed = earlier.filter(
            (r) => r.side === 'sell' && r.timestamp > entry.timestamp && r.timestamp <= lastPartial.timestamp
          );
          const legs = completed.filter((r) => 'input' in r);
          assert(legs.length === 1 || legs.length === 2);
          assert(legs.every((r) => r.partial));
          assert.equal(legs.length === 2, units(legs[0].input) < BigInt(s.original) / 2n, 'Balance can still split');
          const proceeds = completed.reduce(
            (sum, r) => sum + ('reason' in r ? 0n : units(r.output)) - units(r.fee),
            0n
          );
          const priorBuyMisses = earlier
            .filter((r) => r.timestamp < entry.timestamp && r.side === 'buy' && 'reason' in r)
            .reduce((sum, r) => sum + units(r.fee), 0n);
          assert.equal(BigInt(s.proceeds), proceeds - priorBuyMisses);
        }
        const c = e.calibration;
        if (c) {
          examined++;
          assert(e.side === 'sell' && e.score && e.lagMs > 0 && failures > 0);
          assert.equal(c.mode, arm);
          assert.equal(c.misses, failures);
          assert(clock && clock.count === signed && clock.lastMs === e.lagMs);
          assert.equal(c.lagMs, forecastMs(clock, e.at));
          assert.equal(BigInt(e.input), dai);
          assert.equal(BigInt(c.feeBasis), basis);
          assert(BigInt(e.minimum) > basis + BigInt(e.fee));
          assert.equal(BigInt(c.available), units('2') - network);
          assert.equal(c.forecast.remainingMs, expiresAt - e.at);
          assert.equal(c.previousWait, waited);
          assert.equal(c.signal, c.value && c.replacement.worthwhile);
          assert.equal(c.wait, c.signal && !waited);
          assert.equal(c.wait, e.action === 'wait');
        }
        if (e.action === 'wait') {
          assert((c?.wait || s?.wait) && !waited && !receipts.some((r) => r.quotedAt === e.at));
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
      assert.equal(Number(b.failedBuys), t.failed.filter((r) => r.side === 'buy').length);
      assert.equal(Number(b.failedSells), t.failed.filter((r) => r.side === 'sell').length);
      assert.equal(Number(b.idle), Number(signed === 0));
      assert.equal(g[12], String(dai > 0n));
      assert.equal(g[14], String(b.pending === '1'));
    }
    assert(examined > 0);
    assert.equal(recorded.size, 0);
  });
});
