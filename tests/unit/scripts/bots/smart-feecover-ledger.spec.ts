// @vitest-environment node
/** Reconcile Fee Cover grants with settled costs and the frozen Replacement and Last Chance ledgers. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, it } from 'vitest';
import { forecastMs, settledClock } from '../../../../scripts/bots/smart-continuation-rule';
import { verifyOpportunityControls } from '../../../../scripts/bots/smart-opportunity-ledger';
import { FEECOVER_INPUTS, feecoverStudy, withFeecoverLedger } from '../../../../scripts/bots/smart-feecover-ledger';
import type { FeecoverEvent } from '../../../../scripts/bots/smart-feecover-rule';
import type { LastchanceEvent } from '../../../../scripts/bots/smart-lastchance-rule';
import type { replacementSale } from '../../../../scripts/bots/smart-replacement-rule';
import { MODES, type FeecoverMode } from '../../../../scripts/bots/smart-feecover-validation';
import { HOUR, HOURS, units } from '../../../../scripts/bots/smart-validation-replay';

type Study = Parameters<Parameters<typeof withFeecoverLedger>[0]>[1];
type Row = ReturnType<Study>['traces'][number];
type Event = NonNullable<Row['events']>[number] & {
  feecover?: FeecoverEvent;
  calibration?: ReturnType<typeof replacementSale>;
};
type Trace = Omit<Row, 'events'> & { events: Event[] };
type PriorTrace = Omit<Trace, 'events'> & { events: (Event & { lastchance?: LastchanceEvent })[] };
const report = 'docs/reports/smart-feecover/';
const previous = 'docs/reports/smart-lastchance/';
const reference = 'docs/reports/smart-replacement/';
const manifest = readFileSync(report + 'protocol.sha256', 'utf8');
const pins = Object.fromEntries(
  manifest
    .trimEnd()
    .split('\n')
    .map((line) => [line.slice(66), line.slice(0, 64)])
);
const duration = HOURS * HOUR;
const termsAtDecision = [
  'at',
  'kind',
  'held',
  'original',
  'credit',
  'target',
  'fee',
  'failed',
  'basis',
  'proceeds',
  'lagMs',
  'remainingMs',
] as const;

it('binds the source overlays, pre-scoring plan and original replay ledgers to their exact digests', () => {
  const lines = manifest.trimEnd().split('\n');
  assert.equal(lines.length, 22);
  assert.equal(manifest, lines.join('\n') + '\n');
  assert.deepEqual(Object.keys(pins), FEECOVER_INPUTS);
  for (const line of lines) {
    assert.match(line, /^[a-f0-9]{64} {2}[A-Za-z0-9./_-]+$/);
    const path = line.slice(66);
    assert.equal(createHash('sha256').update(readFileSync(path)).digest('hex'), pins[path], path);
  }
  assert.deepEqual(MODES, ['feecoverScreen', 'feecoverValue', 'feecover']);
  assert.equal(FEECOVER_INPUTS.length, 22);
  assert(pins[previous + 'protocol.sha256'] && pins['scripts/bots/smart-feecover-ledger.patch']);
  for (const file of ['depth', 'forks', 'sweep']) assert(pins[previous + file + '.json']);
  for (const arm of ['lastchanceScreen', 'lastchanceValue', 'lastchance'])
    for (const file of ['grants.csv', 'fills.json', 'summary.json']) assert(pins[previous + arm + '/' + file]);
});

it('rejects inherited or unknown modes before loading a replay or creating output', () => {
  for (const bad of [
    'replacement',
    'remainder',
    'balance',
    'resubmit',
    'lastchanceScreen',
    'lastchanceValue',
    'lastchance',
    'feecoverWait',
    '',
  ] as const) {
    const mode = bad as FeecoverMode;
    assert.throws(() => feecoverStudy(report, mode), /Unknown feecover mode/i);
    assert.throws(() => withFeecoverLedger(() => assert.fail('Unexpected dispatch'), mode), /Unknown feecover mode/i);
  }
});

type Choice = Pick<
  FeecoverEvent,
  | 'at'
  | 'mode'
  | 'kind'
  | 'held'
  | 'original'
  | 'credit'
  | 'target'
  | 'failed'
  | 'fee'
  | 'lagMs'
  | 'remainingMs'
  | 'robust'
  | 'value'
  | 'wait'
  | 'basis'
  | 'proceeds'
>;

/** Reject a second decision or unsupported wait, including at the protection boundary. */
function checkRetry(s: Choice, mode: FeecoverMode, alreadyDecided: boolean, waited: boolean) {
  assert(!alreadyDecided && !waited);
  assert.equal(s.mode, mode);
  assert.equal(s.at % HOUR, 0);
  assert(BigInt(s.held) > 0n && BigInt(s.held) <= BigInt(s.original));
  assert.equal(s.kind, s.held === s.original ? 'whole' : 'balance');
  if (s.kind === 'whole') assert.equal(s.proceeds, '0');
  assert(BigInt(s.target) > 0n && BigInt(s.credit) >= BigInt(s.target));
  assert(BigInt(s.failed) > 0n && BigInt(s.fee) > 0n);
  assert(BigInt(s.credit) + BigInt(s.proceeds) > BigInt(s.basis) + BigInt(s.failed) + BigInt(s.fee));
  assert(s.remainingMs > 6 * HOUR && s.lagMs > 0 && s.lagMs <= HOUR);
  assert.equal(typeof s.robust, 'boolean');
  assert.equal(typeof s.value, 'boolean');
  assert.equal(s.wait, mode === 'feecoverValue' ? s.value : s.robust);
}

it('requires a profitable full retry, prior fee and fresh decision before deferring once', () => {
  const s: Choice = {
    at: 10 * HOUR,
    mode: 'feecover',
    kind: 'balance',
    basis: '1000',
    proceeds: '521',
    held: '450',
    original: '1000',
    credit: '500',
    target: '499',
    fee: '10',
    failed: '10',
    lagMs: HOUR,
    remainingMs: 8 * HOUR,
    value: true,
    robust: false,
    wait: false,
  };
  const whole: Choice = { ...s, kind: 'whole', held: '1000', proceeds: '0', credit: '1021' };
  checkRetry(whole, 'feecover', false, false);
  assert.throws(() => checkRetry({ ...whole, credit: '1020' }, 'feecover', false, false));
  assert.throws(() => checkRetry({ ...whole, proceeds: '1' }, 'feecover', false, false));
  for (const mode of ['feecover', 'feecoverScreen'] as const) {
    checkRetry({ ...s, mode }, mode, false, false);
    checkRetry({ ...s, mode, robust: true, wait: true }, mode, false, false);
    assert.throws(() => checkRetry({ ...s, mode, wait: true }, mode, false, false));
  }
  checkRetry({ ...s, mode: 'feecoverValue', wait: true }, 'feecoverValue', false, false);
  checkRetry({ ...s, mode: 'feecoverValue', value: false }, 'feecoverValue', false, false);
  assert.throws(() => checkRetry({ ...s, mode: 'feecoverValue' }, 'feecoverValue', false, false));
  for (const fields of [
    { at: s.at + 1 },
    { proceeds: '520' },
    { failed: '0' },
    { credit: '498', proceeds: '600' },
    { held: '1000' },
    { remainingMs: 6 * HOUR },
    { lagMs: 0 },
  ])
    assert.throws(() => checkRetry({ ...s, ...fields }, 'feecover', false, false));
  assert.throws(() => checkRetry(s, 'feecover', false, true));
  assert.throws(() => checkRetry(s, 'feecover', true, false));
});

describe.each(MODES)('Smart %s replay', (mode) => {
  const arm = mode === 'feecoverScreen' ? 'replacementScreen' : 'replacement';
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
    assert.throws(() => feecoverStudy(dir, mode), /EEXIST/);
    const summary = JSON.parse(read('summary.json'));
    const prior = JSON.parse(readFileSync(previous + 'lastchance/summary.json', 'utf8'));
    assert(summary[mode]);
    assert.equal(Object.keys(prior.files).length, 920);
    assert.equal(Object.keys(summary.files).length, 942);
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

  it.each([
    [arm, reference],
    [mode.replace('feecover', 'lastchance'), previous],
  ])('preserves %s terms and prior receipts until the first change of action', (baselineArm, folder) => {
    const ref: PriorTrace[] = JSON.parse(readFileSync(folder + baselineArm + '/fills.json', 'utf8'));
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
      assert.equal(other.arm, baselineArm);
      assert.equal(t.arm, mode);
      if (JSON.stringify(other.history) !== JSON.stringify(t.history)) continue;
      compared++;
      let stop = Infinity;
      for (const [i, e] of t.events.entries()) {
        assert(other.events[i]);
        const { lastchance, ...original } = other.events[i];
        const { feecover, ...terms } = e;
        if (folder === previous) {
          assert.equal(!!feecover, !!lastchance, 'Eligibility changed before the first differing action');
          if (feecover && lastchance) {
            for (const field of termsAtDecision) assert.equal(feecover[field], lastchance[field], field);
          }
        }
        const c = original.calibration;
        if (c) {
          assert(terms.calibration);
          terms.calibration = { ...terms.calibration, signal: c.signal, wait: c.wait };
        }
        assert.deepEqual({ ...terms, action: original.action }, original);
        if (e.action === original.action) continue;
        assert.equal(original.side, 'sell');
        assert.equal(original.action === 'wait', folder === previous ? !!lastchance?.wait : !!c?.wait);
        assert.equal(e.action === 'wait', !!feecover?.wait);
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
        original = 0n,
        proceeds = 0n,
        failed = 0n,
        canSplitAgain = false,
        cash = 0n,
        network = 0n,
        pool = 0n,
        dai = 0n;
      for (const e of t.events) {
        assert(e.at >= t.startMs && e.at < expiresAt && (!signed || receipts[signed - 1].timestamp < e.at));
        assert.equal(e.side === 'buy', dai === 0n);
        if (e.side === 'buy') decided = waited = false;
        assert(
          !('sizing' in e || 'balance' in e || 'resubmit' in e || 'lastchance' in e),
          'Earlier policies must remain inactive'
        );
        const s = e.feecover;
        const c = e.calibration;
        assert.equal(e.action === 'wait', !!s?.wait);
        if (c && e.at % HOUR === 0 && !decided) assert(s, 'Missing first whole-lot decision');
        if (s) {
          examined++;
          checkRetry(s, mode, decided, waited);
          decided = true;
          assert(e.side === 'sell' && failures > 0 && !canSplitAgain);
          assert.equal(!!c, s.kind === 'whole');
          assert(clock && clock.count === signed);
          assert.equal(s.lagMs, forecastMs(clock, e.at));
          assert.equal(s.at, e.at);
          assert.equal(s.remainingMs, expiresAt - e.at);
          assert.equal(BigInt(s.held), dai);
          assert.deepEqual([e.input, e.minimum, e.originalTarget, e.fee], [s.held, s.credit, s.target, s.fee]);
          assert.equal(s.wait, e.action === 'wait');
          assert(network + 2n * BigInt(e.fee) <= units('2'));
          assert.deepEqual([s.original, s.basis, s.proceeds, s.failed].map(BigInt), [
            original,
            basis,
            proceeds,
            failed,
          ]);
        }
        if (c) {
          assert(e.side === 'sell' && e.score && failures > 0 && dai === original);
          assert.equal(c.mode, arm);
          assert.equal(c.misses, failures);
          assert(clock && clock.count === signed && clock.lastMs === e.lagMs);
          assert.equal(c.lagMs, forecastMs(clock, e.at));
          assert.equal(BigInt(e.input), dai);
          assert.equal(BigInt(c.feeBasis), basis + failed);
          assert(BigInt(e.minimum) > basis + failed + BigInt(e.fee));
          assert.equal(BigInt(c.available), units('2') - network);
          assert.equal(c.forecast.remainingMs, expiresAt - e.at);
          assert.equal(c.previousWait, waited);
          assert.equal(c.signal, !!s?.wait);
          assert.equal(c.wait, !!s?.wait);
          assert.equal(c.wait, e.action === 'wait');
        }
        if (e.action === 'wait') {
          assert(s?.wait && !waited && !receipts.some((r) => r.quotedAt === e.at));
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
          if (r.side === 'sell') failures++;
          failed += units(r.fee);
          continue;
        }
        failures = 0;
        pool += units(r.swapFeeXor!);
        const input = units(r.input),
          output = units(r.output);
        assert(input === BigInt(e.input) && output >= BigInt(e.minimum));
        if (r.side === 'buy') {
          basis = input + units(r.fee);
          original = output;
          canSplitAgain = false;
          proceeds = 0n;
          cash -= input;
          dai += output;
        } else {
          cash += output;
          canSplitAgain = !!r.partial && dai === original && input < original / 2n;
          proceeds += output - units(r.fee) - failed;
          failed = 0n;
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
