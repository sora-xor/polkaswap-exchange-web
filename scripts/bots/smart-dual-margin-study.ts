/** Development only. In a calibration snapshot run with OUTPUT [PART COUNT].
 * Use --manifest to print the protocol digest before running either arm. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { priceCohortOrder } from './smart-cohort-book';
import { withCarryReplay } from './smart-cohort-carry';
import type { WalletLedger } from './smart-cohort-ledger';
import { cohortPanels } from './smart-cohort-panels';
import { phaseReplay } from './smart-cohort-phase';
import { dualForecast, NETWORK, SELL_RATE } from './smart-dual-margin-model';
import { firstControls, type firstTrial, withFirstLedger } from './smart-first-group-study';
import type { nextOpening } from './smart-next-rule';
import { auditQueue } from './smart-queue-audit';
import type { Draft } from './smart-queue-reservations';
import { queueStudy } from './smart-queue-study';
import { advanceRegime, regimeOdds, watchRegime } from './smart-regime-odds-model';
import type { RequoteCheck } from './smart-requote-study';
import { auditRequote } from './smart-requote-audit';
import { exitSupport } from './smart-resilience-rule';
import { entryCases, entryParts, entryReferences } from './smart-second-entry-study';
import { CAPITAL, HOUR, HOURS, PRIOR, units } from './smart-validation-replay';

const dir = 'docs/reports/smart-dual-margin/';
type Trial = ReturnType<typeof firstTrial>['trial'];
type Params = Parameters<typeof firstTrial>;
type Arm = 'expand' | 'screen' | 'shadow';
type Source = 'extra' | 'incumbent' | 'ordinary';
export type Decision = {
  startMs: number;
  wallet: number;
  at: number;
  source: Source;
  cash: string;
  available: string;
  gross: string;
  held: string;
  x: string;
  t: string;
  signed: boolean;
  forecast: ReturnType<typeof dualForecast>;
};

/** Freeze both rules and their reference before scoring the development schedules. */
export function dualManifest() {
  return [
    dir + 'protocol.md',
    'docs/reports/smart-wallet-earnings/evidence.sha256',
    'docs/reports/smart-wallet-earnings/replay.ndjson.gz',
    'docs/reports/smart-second-entry/replay.ndjson.gz',
    'docs/reports/smart-first-group/protocol.sha256',
    ...[
      'dual-margin-study',
      'dual-margin-model',
      'dual-margin-metrics',
      'expiry-model',
      'first-group-study',
      'regime-odds-model',
      'second-entry-study',
      'cohort-panels',
      'cohort-book',
      'cohort-carry',
      'queue-reservations',
      'wallet-earnings-metrics',
      'wallet-earnings-report',
      'admission-economics',
      'validation-replay',
    ].map((f) => 'scripts/bots/smart-' + f + '.ts'),
  ]
    .map((f) => createHash('sha256').update(readFileSync(f)).digest('hex') + '  ' + f + '\n')
    .join('');
}

/** Expand only before the first group signature. In the strict arm the same
 * test also applies to every original bid, including repeats and retries. */
export function allowBid(arm: Arm, source: Source, enter: boolean) {
  if (source === 'extra') return arm !== 'shadow' && enter;
  return arm !== 'screen' || enter;
}

/** Recreate the incumbent first-watch rule inside the original shared queue.
 * Model calls see historical reserves, the proposed terms and this wallet's
 * receipts. The realized clock and settlement stress stay inside the replay. */
export function dualTrial(
  play: Params[0],
  run: WalletLedger,
  data: Params[2],
  design: Params[3],
  labels: Params[4],
  arm: Arm
) {
  const { schedule: s } = design;
  assert(design.policy === 'guard' && design.mode === 'spaced');
  const groups = new Map(
    data.grants.map(({ startMs, panel, phase }) => [
      startMs,
      { panel, phase, next: 0, busy: false, started: false, used: false, hour: -1 },
    ])
  );
  const checks: Trial['checks'] = [],
    decisions: Decision[] = [];
  const monitor: WalletLedger = function* (m, c, from, to, r, p, v, opts) {
    const startMs = m.timestamps[from],
      last = m.timestamps[to - 1];
    assert.equal(last, startMs + (HOURS - 1) * HOUR);
    const group = groups.get(startMs)!;
    const wallet = group.next++,
      { panel, phase } = group;
    assert(wallet < s.users);
    const past = labels.filter((l) => l.panel === panel && l.startMs + HOURS * HOUR <= startMs);
    const reserve = (opts as typeof opts & { reserveOutput: (d: Draft) => boolean }).reserveOutput;
    assert.equal(typeof reserve, 'function');
    let checked = false,
      cash = CAPITAL,
      available = units('2'),
      candidate: Decision | undefined;
    const assess = (source: Source, at: number, gross: bigint, held: bigint, x: bigint, t: bigint) => {
      const i = from + Math.floor((at - startMs) / HOUR);
      assert(i < to && m.timestamps[i] <= at && m.timestamps[i] + HOUR > at);
      const bid = {
        cash,
        available,
        gross,
        held,
        timeLeftMs: last - at,
        capitalX: m.xorReserves[from],
        capitalT: m.tokenReserves[from],
      };
      const forecast = dualForecast(
        bid,
        m.xorReserves.slice(i - PRIOR, i + 1),
        m.tokenReserves.slice(i - PRIOR, i + 1)
      );
      const row = {
        startMs,
        wallet,
        at,
        source,
        cash: String(cash),
        available: String(available),
        gross: String(gross),
        held: String(held),
        x: String(x),
        t: String(t),
        forecast,
        signed: false,
      };
      decisions.push(row);
      if (!allowBid(arm, source, forecast.enter)) return false;
      candidate = row;
      return true;
    };
    const advanceWatch = (
      offer: ReturnType<typeof nextOpening>,
      xs: readonly bigint[],
      ts: readonly bigint[],
      terms: Parameters<typeof nextOpening>[4]
    ) => {
      if (group.busy) return false;
      const { at, input, minimum, fee, timing } = offer;
      assert('next' in offer && offer.next && !offer.admitted && timing.from === undefined);
      assert((timing.action === 'watch' || timing.action === 'pass') && terms.opening && terms.remainingMs > 25 * HOUR);
      assert.equal(BigInt(fee), NETWORK);
      const { x, t, costs } = terms;
      const gross = BigInt(input),
        held = BigInt(minimum);
      let original = false,
        watch: Trial['checks'][number] | undefined;
      if (!checked && timing.action === 'watch') {
        const state = watchRegime(xs, ts, x, t),
          odds = regimeOdds(past, panel, startMs, state.regime);
        const supported = !offer.next.veto && !!exitSupport(gross, held, costs, xs, ts, 0n, false, 500n)?.confirmed;
        original = advanceRegime(odds, supported, group.used, 'regime');
        watch = {
          startMs,
          panel,
          phase,
          wallet,
          at,
          input,
          minimum,
          fee,
          quoteX: String(x),
          quoteT: String(t),
          state,
          supported,
          advanced: false,
          forecast: { ...odds, advance: false },
        };
        checks.push(watch);
        checked = true;
      }
      if (!original) {
        const hour = Math.floor((at - startMs) / HOUR);
        if (
          group.started ||
          group.used ||
          hour === group.hour ||
          offer.next.veto ||
          ('unwind' in offer && offer.unwind?.decision === 'veto')
        )
          return false;
        group.hour = hour;
      }
      const advance = assess(original ? 'incumbent' : 'extra', at, gross, held, x, t);
      if (advance) group.used = true;
      if (watch) watch.advanced = watch.forecast.advance = advance;
      return advance;
    };
    const reserveOutput = (d: Draft) => {
      if (d.side === 'sell' || group.busy) return reserve(d);
      assert.equal(d.fee, NETWORK);
      if (candidate?.at !== d.at) {
        // Net buys on this sizing grid can be inverted exactly. Verify the
        // reconstructed debit against the wallet's receipts at completion.
        const gross = (d.input * 1000n + 993n) / 994n;
        if (!assess('ordinary', d.at, gross, d.minimum, d.quoteX, d.quoteT)) return false;
      }
      assert(
        candidate &&
          candidate.at === d.at &&
          BigInt(candidate.held) === d.minimum &&
          (BigInt(candidate.gross) * 994n) / 1000n === d.input
      );
      return reserve(d);
    };
    const options = { ...opts, advanceWatch, reserveOutput };
    const actor = run(m, c, from, to, r, p, v, options);
    let step = actor.next();
    while (!step.done) {
      const event = step.value;
      if (event.kind === 'order' && event.side === 'buy') {
        assert(!group.busy && candidate && candidate.at === event.at && !candidate.signed);
        candidate.signed = group.started = group.busy = true;
      }
      const receipt = yield event;
      if (event.kind === 'order' && receipt) {
        // Reproduce only the wallet's own settled balance. The decision
        // functions never receive the execution profile or impending delay.
        const fill = priceCohortOrder(receipt, event, { depth: s.depth, haircut: s.haircut, sellRate: SELL_RATE });
        cash -= event.fee;
        available -= event.fee;
        if (event.side === 'buy') {
          if (fill.filled) cash -= BigInt(candidate!.gross);
          group.busy = false;
          candidate = undefined;
        } else if (fill.filled) cash += fill.output;
      }
      step = actor.next(receipt);
    }
    assert.equal(
      cash,
      step.value.fills.reduce(
        (n, f) => n + (f.side === 'sell' ? units(f.output) : -units(f.input)) - units(f.fee),
        CAPITAL
      ) - units(step.value.failedFeesXor ?? '0')
    );
    return step.value;
  };
  const trial: Trial = { ...queueStudy(play, monitor, data, design), checks, arm: 'regime', mode: 'active' };
  auditQueue(trial.replay, trial.denials);
  // Only forecast.advance is consumed by the clock and order audit.
  const verify = auditRequote as (
    trial: ReturnType<typeof queueStudy> & {
      mode: 'active' | 'shadow';
      checks: (Omit<RequoteCheck, 'forecast'> & { forecast: { advance: boolean } })[];
    }
  ) => void;
  verify(trial);
  assert(decisions.every((d) => d.signed === allowBid(arm, d.source, d.forecast.enter)));
  return { trial, decisions };
}

/** Partition complete schedule histories. A no-intervention replay must
 * reproduce every receipt and watch in the sealed one-entry comparison. */
export function runDual(out: string, part = 0, count = 1) {
  const indices = entryParts(count)[part];
  assert(indices && Number.isInteger(part));
  const seal = dualManifest();
  assert.equal(seal, readFileSync(dir + 'protocol.sha256', 'utf8'));
  const cases = entryCases(),
    refs = entryReferences(),
    controls = firstControls(),
    data = cohortPanels();
  assert.equal(units(data.rates.sellSwapFeePercent), SELL_RATE);
  assert.equal(units(data.rates.networkFeeXor), NETWORK);
  mkdirSync(out, { recursive: true });
  withFirstLedger((run) =>
    withCarryReplay((carry) => {
      for (const i of indices) {
        const { base, kind, design } = cases[i];
        const market = kind === 'rolling' ? { ...data, grants: data.grants.filter((g) => g.phase !== 0) } : data;
        const simulate = (arm: Arm) =>
          dualTrial(design.carry ? carry : phaseReplay, run, market, design, refs[base].labels, arm);
        const expand = simulate('expand');
        const changed = expand.decisions.some((d) => d.signed && d.source === 'extra');
        const shadow = changed ? simulate('shadow') : expand;
        assert.deepEqual(shadow.trial, controls[i], 'Reference diverged');
        const screen = simulate('screen');
        writeFileSync(join(out, i + '.json'), JSON.stringify({ kind, expand, screen }) + '\n', { flag: 'wx' });
      }
    })
  );
  assert.equal(dualManifest(), seal);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === '--manifest') process.stdout.write(dualManifest());
  else {
    assert(args.length === 1 || args.length === 3);
    runDual(args[0], ...args.slice(1).map(Number));
  }
}
