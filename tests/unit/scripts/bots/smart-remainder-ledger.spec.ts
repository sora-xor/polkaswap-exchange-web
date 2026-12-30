// @vitest-environment node
/** Independently reconcile each frozen Remainder grant with its signed terms, settled costs and prior Replacement ledger. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, it } from 'vitest';
import { stagedSaleFees } from '@/features/bot-trading/quote-target';
import { forecastMs, settledClock } from '../../../../scripts/bots/smart-continuation-rule';
import { verifyOpportunityControls } from '../../../../scripts/bots/smart-opportunity-ledger';
import {
  REMAINDER_INPUTS,
  remainderManifest,
  remainderStudy,
  withRemainderLedger,
} from '../../../../scripts/bots/smart-remainder-ledger';
import type { RemainderEvent } from '../../../../scripts/bots/smart-remainder-rule';
import type { replacementSale } from '../../../../scripts/bots/smart-replacement-rule';
import { MODES, type RemainderMode } from '../../../../scripts/bots/smart-remainder-validation';
import { HOUR, HOURS, PRIOR, units } from '../../../../scripts/bots/smart-validation-replay';

type Study = Parameters<Parameters<typeof withRemainderLedger>[0]>[1];
type Row = ReturnType<Study>['traces'][number];
type Event = NonNullable<Row['events']>[number] & {
  sizing?: RemainderEvent;
  calibration?: ReturnType<typeof replacementSale>;
};
type Trace = Omit<Row, 'events'> & { events: Event[] };
const report = 'docs/reports/smart-remainder/';
const previous = 'docs/reports/smart-replacement/';
const manifest = readFileSync(report + 'protocol.sha256', 'utf8');
const pins = Object.fromEntries(
  manifest
    .trimEnd()
    .split('\n')
    .map((line) => [line.slice(66), line.slice(0, 64)])
);
const duration = HOURS * HOUR;

it('binds the source overlays, pre-scoring plan and original replay ledgers to their exact digests', () => {
  assert.equal(
    createHash('sha256').update(manifest).digest('hex'),
    'a4dd6a1d88e594d3514b727d3015cf5872f412bdf20becdc120e4dc0dcc1c479'
  );
  assert.equal(remainderManifest(), manifest);
  assert.deepEqual(MODES, ['remainderScreen', 'remainderSize', 'remainder']);
  assert.deepEqual(Object.keys(pins), REMAINDER_INPUTS);
  assert.equal(REMAINDER_INPUTS.length, 19);
  assert(pins[previous + 'protocol.sha256'] && pins['scripts/bots/smart-remainder-ledger.patch']);
  for (const arm of ['replacementScreen', 'replacementRisk', 'replacement'])
    for (const file of ['grants.csv', 'fills.json', 'summary.json']) assert(pins[previous + arm + '/' + file]);
});

it('rejects inherited or unknown modes before loading a replay or creating output', () => {
  for (const bad of ['replacement', 'replacementScreen', 'remainderRisk', ''] as const) {
    const mode = bad as RemainderMode;
    assert.throws(() => remainderStudy(report, mode), /Unknown remainder mode/);
    assert.throws(() => withRemainderLedger(() => assert.fail('Unexpected dispatch'), mode), /Unknown remainder mode/);
  }
});

/** Reconcile the actual choice with both the economic and size-only gates. */
function checkSizing(s: RemainderEvent, mode: RemainderMode) {
  assert.equal(s.mode, mode);
  const f = s.forecast,
    held = BigInt(s.held),
    first = BigInt(s.first),
    proposed = BigInt(f.proposed);
  assert(first > 0n && proposed >= first && proposed < held);
  assert.equal(f.changed, proposed !== first);
  assert.equal(s.selected, mode === 'remainderSize' || f.robust ? f.proposed : s.first);
  assert(stagedSaleFees('smart-v22', held, proposed) <= stagedSaleFees('smart-v22', held, first));
  assert(BigInt(s.credit) >= BigInt(s.minimum) && BigInt(s.selectedCredit) >= BigInt(s.selectedMinimum));
  if (s.selected === s.first) assert.deepEqual([s.selectedCredit, s.selectedMinimum], [s.credit, s.minimum]);
  for (const branch of [f.base, f.alternative]) {
    assert.equal(!!branch, !!f.indices.length);
    if (!branch) continue;
    assert(
      branch.profitBps >= 0 &&
        branch.profitBps <= branch.closedBps &&
        branch.closedBps <= branch.firstFillBps &&
        branch.firstFillBps <= 10000
    );
    assert(BigInt(branch.meanOpenDai) >= 0n && BigInt(branch.meanOpenDai) <= held);
    assert(BigInt(branch.failedFees) >= 0n && BigInt(branch.capped) <= BigInt(branch.cash));
    assert(branch.msToCloseOrLimit >= 0 && branch.msToCloseOrLimit <= Math.min(s.remainingMs, 25 * HOUR));
  }
  if (f.robust) {
    const a = f.base,
      b = f.alternative;
    assert(f.changed && f.indices.length >= 2 && a && b && f.trimmedGain !== null);
    assert(b.firstFillBps >= a.firstFillBps && b.closedBps >= a.closedBps && b.profitBps >= a.profitBps);
    assert(BigInt(b.failedFees) <= BigInt(a.failedFees) && BigInt(b.meanOpenDai) <= BigInt(a.meanOpenDai));
    // Display averages truncate to codec units. The actual comparison uses unrounded totals.
    assert(BigInt(b.cash) >= BigInt(a.cash) && BigInt(f.trimmedGain) >= 0n);
  }
}

it('requires support for a forecast-driven increase, while the size comparator can use a legal proposal alone', () => {
  const s: RemainderEvent = {
    mode: 'remainder',
    at: 1000 * HOUR,
    lagMs: HOUR,
    remainingMs: 12 * HOUR,
    fee: '10',
    held: '1000',
    basis: '800',
    failed: '0',
    first: '550',
    minimum: '450',
    credit: '500',
    selected: '550',
    selectedMinimum: '450',
    selectedCredit: '500',
    forecast: {
      indices: [],
      base: null,
      alternative: null,
      changed: true,
      robust: false,
      proposed: '575',
      trimmedGain: null,
    },
  };
  checkSizing(s, 'remainder');
  const changed = { ...s, selected: '575', selectedMinimum: '470', selectedCredit: '520' };
  assert.throws(() => checkSizing(changed, 'remainder'));
  assert.throws(() => checkSizing({ ...changed, forecast: { ...s.forecast, robust: true } }, 'remainder'));
  checkSizing({ ...changed, mode: 'remainderSize' }, 'remainderSize');
  assert.throws(() => checkSizing({ ...changed, mode: 'remainderSize', selectedCredit: '469' }, 'remainderSize'));
});

describe.each(MODES)('Smart %s replay', (mode) => {
  const arm = mode === 'remainderScreen' ? 'replacementScreen' : 'replacement';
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
    assert.throws(() => remainderStudy(dir, mode), /EEXIST/);
    const summary = JSON.parse(read('summary.json'));
    const prior = JSON.parse(readFileSync(previous + arm + '/summary.json', 'utf8'));
    assert(summary[mode]);
    assert.equal(Object.keys(summary.files).length, 856);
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

  it('preserves the corresponding Replacement entries, whole-lot actions and receipts until the first resized sale', () => {
    const ref: Trace[] = JSON.parse(readFileSync(previous + arm + '/fills.json', 'utf8'));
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
        const { sizing, ...terms } = e;
        if (!sizing) {
          assert.deepEqual(terms, original);
          continue;
        }
        assert.equal(original.side, 'sell');
        assert.equal(original.action, 'submit');
        assert.deepEqual(
          {
            ...terms,
            input: sizing.first,
            minimum: sizing.credit,
            originalTarget: sizing.minimum,
          },
          original
        );
        if (sizing.first === sizing.selected) continue;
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

  it('accounts for signed fees, inventory and every approved staged sale using prior receipts only', () => {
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
        const s = e.sizing;
        if (s) {
          checkSizing(s, mode);
          assert(e.side === 'sell' && e.action === 'submit' && !e.calibration);
          assert(clock && clock.count === signed && clock.lastMs > 0);
          assert.equal(s.lagMs, forecastMs(clock, e.at));
          assert.equal(s.at, e.at);
          assert.equal(s.remainingMs, expiresAt - e.at);
          assert(s.remainingMs > 6 * HOUR);
          assert.equal(BigInt(s.held), dai);
          assert.deepEqual(
            [e.input, e.minimum, e.originalTarget, e.fee],
            [s.selected, s.selectedCredit, s.selectedMinimum, s.fee]
          );
          const completed = t.fills.filter((r) => r.timestamp < e.at);
          assert.equal(completed.length, 1);
          const [entry] = completed;
          assert(entry.side === 'buy' && entry.timestamp < e.at);
          assert.equal(BigInt(s.basis), units(entry.input) + units(entry.fee));
          const cutoff = PRIOR - Math.ceil((e.at - entry.timestamp) / HOUR) - 1;
          for (const [i, k] of s.forecast.indices.entries()) {
            assert(Number.isSafeInteger(k) && k >= 24 && k + 25 < cutoff);
            assert(s.forecast.indices.slice(0, i).every((origin) => Math.abs(origin - k) > 25));
          }
          const missed = t.failed
            .filter((r) => r.side === 'sell' && r.timestamp < e.at)
            .reduce((n, r) => n + units(r.fee), 0n);
          assert(BigInt(s.failed) >= missed && BigInt(s.failed) <= network - units(entry.fee));
          assert(network + stagedSaleFees('smart-v22', dai, BigInt(s.selected)) * BigInt(e.fee) <= units('2'));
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
