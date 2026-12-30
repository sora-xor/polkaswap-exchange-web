/**
 * Postscore diagnostic for Smart opening forecasts. Run after generating the development fills report.
 * node --import tsx scripts/bots/smart-regime-calibration.ts
 *
 * One forecast per first submitted bid. Declines, mismatched signed terms, missing labels and
 * empty analogue sets never get a made-up outcome or probability. The instant clock cannot
 * validate a one-hour forecast. Overlapping starts are descriptive and are reported separately.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { codec, toCodec } from '@/features/bot-trading/amounts';
import type { QuantFailedFill, QuantFill } from '@/features/bot-trading/quant-loop';
import type { CadenceEvent } from './smart-cadence-rule';

const hour = 3_600_000;
const clocks = ['delay', 'delayHalf'] as const;
type Counts = { stale: number; sold: number; failures: number; cash: string; robust: string };
type Forecast = {
  state: { hour: number; day: number; week: number; rank: number };
  offsets: number[];
  full: Counts;
  half: Counts;
  horizon: number;
};
type Decision = {
  action: string;
  at: number;
  admitted?: boolean;
  staleVeto?: boolean;
  matchedEntry?: boolean;
  sizing?: { reduced: boolean };
  input?: string;
  minimum?: string;
  fee?: string;
  forecast?: Forecast;
};
type Event = Pick<CadenceEvent, 'action' | 'side' | 'input' | 'minimum' | 'fee' | 'at'>;
type Trace = {
  startMs: number;
  phase: number;
  arm: string;
  scenario: string;
  events: Event[];
  decisions: Decision[];
  fills: Pick<QuantFill, 'timestamp' | 'quotedAt' | 'side' | 'fee' | 'input' | 'output' | 'partial' | 'swapFeeXor'>[];
  failed: Pick<QuantFailedFill, 'timestamp' | 'quotedAt' | 'side' | 'fee' | 'reason'>[];
};
type Label = { stale: boolean | null; profitable: boolean | null };
type Sample = { prediction: { stale: number; profitable: number }; label: Label; day: number };
const units = (s: string) => BigInt(toCodec(s, 18));

/**
 * Only the submitted lot is followed, through the inclusive receipt deadline or full liquidation.
 * The fill's output already reflects pool charges. Subtract every paid network fee exactly once,
 * including failed sales. A later successful retry of the first buy belongs to a different lot.
 */
function outcome(t: Trace, orders: Event[], horizon: number): Label {
  const end = t.startMs + 336 * hour;
  const deadline = orders[0].at + horizon * hour;
  const due = (timestamp: number) => timestamp < end && timestamp <= deadline;
  const receipts = [...t.fills, ...t.failed].filter((r) => due(r.timestamp)).sort((a, b) => a.timestamp - b.timestamp);
  const submitted = orders.filter((o) => due(o.at + hour));
  assert.equal(receipts.length, submitted.length, 'Unmatched receipt');
  let held = 0n,
    net = 0n;
  for (const [i, event] of submitted.entries()) {
    const at = event.at + hour;
    const r = receipts[i];
    assert(r && r.quotedAt === event.at && r.timestamp === at && r.side === event.side, 'Unmatched receipt');
    assert(
      i === 0 ? event.side === 'buy' : event.side === 'sell' && event.at > receipts[i - 1].timestamp,
      'Overlapping lot'
    );
    const input = codec(event.input),
      fee = codec(event.fee),
      minimum = codec(event.minimum);
    assert(input > 0n && fee > 0n && minimum > 0n && (!i || input <= held), 'Invalid signed order');
    assert.equal(units(r.fee), fee, 'Fee mismatch');
    net -= fee;
    if ('reason' in r) {
      if (!i) return { stale: true, profitable: false };
      continue;
    }
    assert.equal(units(r.input), input, 'Input mismatch');
    const output = units(r.output);
    assert(output >= minimum, 'Below signed floor');
    if (!i) {
      held = output;
      net -= input;
    } else {
      net += output;
      held -= input;
      assert.equal(!!r.partial, held > 0n, 'Partial mismatch');
      if (!held) return { stale: false, profitable: net > 0n };
    }
  }
  if (!held) return { stale: null, profitable: null };
  return { stale: false, profitable: deadline < end ? false : null };
}

/** Use the same observable labels for the model and a fixed Bernoulli(1/2) baseline. */
function score(samples: Sample[], event: keyof Label) {
  let n = 0,
    positives = 0,
    predicted = 0,
    error = 0;
  for (const sample of samples) {
    const label = sample.label[event];
    if (label === null) continue;
    const p = sample.prediction[event];
    n++;
    positives += Number(label);
    predicted += p;
    error += (p - Number(label)) ** 2;
  }
  return {
    n,
    positives,
    observed: n ? positives / n : null,
    predicted: n ? predicted / n : null,
    brier: n ? error / n : null,
    baselineBrier: n ? 0.25 : null,
  };
}

/** Compare first-bid risks using full and halved sale depth on their respective one-hour clocks. */
export function calibrateFirst(traces: readonly Trace[]) {
  const keys = new Set<string>();
  for (const t of traces) {
    if (!clocks.some((s) => s === t.scenario)) continue;
    const key = [t.startMs, t.phase, t.scenario].join();
    assert(t.arm === 'regime' && !keys.has(key), 'Mislabeled or duplicate trace');
    assert(Number.isSafeInteger(t.startMs) && Number.isInteger(t.phase) && t.phase >= 0 && t.phase < 14);
    keys.add(key);
  }
  return clocks.flatMap((scenario) =>
    [false, true].map((daily) => {
      const depth = scenario === 'delay' ? 'full' : 'half';
      const rows = traces.filter((t) => t.scenario === scenario && (daily || t.phase === 0));
      const samples: Sample[] = [];
      let forecasts = 0,
        declined = 0,
        matched = 0,
        submitted = 0,
        noSupport = 0,
        missingReceipt = 0,
        censored = 0;
      for (const t of rows) {
        const orders = t.events.filter((e) => e.action === 'submit').sort((a, b) => a.at - b.at);
        const first = orders[0];
        if (first) {
          assert(first.side === 'buy' && first.at >= t.startMs && first.at < t.startMs + 336 * hour);
          submitted++;
        }
        let used = false;
        for (const d of t.decisions) {
          if (d.action !== 'opening' || !d.forecast) continue;
          forecasts++;
          if (d.admitted === false) {
            declined++;
            continue;
          }
          if (
            !first ||
            d.at !== first.at ||
            d.input !== first.input ||
            d.minimum !== first.minimum ||
            d.fee !== first.fee
          )
            continue;
          assert(!used, 'Multiple matching forecasts');
          used = true;
          matched++;
          const { offsets, horizon, state } = d.forecast;
          const { stale, sold } = d.forecast[depth];
          const n = offsets.length;
          assert(Number.isSafeInteger(horizon) && horizon > 0 && horizon <= 336);
          assert(Number.isFinite(state.day) && Number.isSafeInteger(stale) && Number.isSafeInteger(sold));
          assert(stale >= 0 && sold >= 0 && stale + sold <= n, 'Invalid path counts');
          if (!n) {
            noSupport++;
            continue;
          }
          const label = outcome(t, orders, horizon);
          if (label.stale === null) missingReceipt++;
          else if (label.profitable === null) censored++;
          samples.push({ prediction: { stale: stale / n, profitable: sold / n }, label, day: state.day });
        }
      }
      const metrics = (items: Sample[]) => ({ stale: score(items, 'stale'), profitable: score(items, 'profitable') });
      return {
        scenario,
        daily,
        depth,
        traces: rows.length,
        submitted,
        forecasts,
        declined,
        matched,
        unmatched: forecasts - matched,
        unmatchedWithoutDecline: forecasts - matched - declined,
        unforecastedBids: submitted - matched,
        noSupport,
        missingReceipt,
        censored,
        ...metrics(samples),
        byDay: {
          negative: metrics(samples.filter((s) => s.day < 0)),
          flat: metrics(samples.filter((s) => s.day === 0)),
          positive: metrics(samples.filter((s) => s.day > 0)),
        },
      };
    })
  );
}

/** Read only the completed development trace. Tests inject the file reader. */
export function regimeCalibration(read: (path: string, encoding: 'utf8') => string = readFileSync) {
  return calibrateFirst(JSON.parse(read('docs/reports/smart-regime/fills.json', 'utf8')));
}

/** Match a veto to a bid actually signed by Wait. Count the subsequent Wait
 * outcome only for identical time, input, fee and minimum on the same grant.
 * A different size or clock cannot be used to label the withheld bid.
 */
export function vetoEvidence(prior: readonly Trace[], current: readonly Trace[]) {
  const key = (t: Trace) => [t.startMs, t.phase, t.scenario].join();
  const history = new Map(prior.map((t) => [key(t), t]));
  assert(history.size === prior.length && prior.length === current.length);
  assert(current.length === new Set(current.map(key)).size);
  return clocks.flatMap((scenario) =>
    [false, true].map((daily) => {
      const rows = current.filter((t) => t.scenario === scenario && (daily || !t.phase));
      const samples: Sample[] = [];
      const hours = new Set<number>();
      let vetoes = 0,
        proposals = 0,
        added = 0,
        reduced = 0,
        laterFailure = 0,
        stayedIdle = 0;
      for (const t of rows) {
        const wait = history.get(key(t));
        assert(wait?.arm === 'wait' && t.arm === 'regime');
        const orders = wait.events.filter((e) => e.action === 'submit');
        const first = orders[0];
        const next = t.events.find((e) => e.action === 'submit');
        const matches = (d: Decision, b?: Event) =>
          b && d.at === b.at && d.input === b.input && d.minimum === b.minimum && d.fee === b.fee;
        const opening = t.decisions.filter((d) => d.action === 'opening');
        if (opening.some((d) => d.matchedEntry)) proposals++;
        if (opening.some((d) => d.admitted && d.matchedEntry && matches(d, next))) added++;
        if (opening.some((d) => d.admitted && d.sizing?.reduced && matches(d, next))) reduced++;
        const declines = opening.filter((d) => d.staleVeto);
        vetoes += declines.length;
        const rejected = declines.filter((d) => matches(d, first));
        if (!rejected.length) continue;
        const { forecast, admitted } = rejected[0];
        assert(forecast && admitted === false && rejected.length === 1);
        assert(!next || next.at > first.at);
        if (!next) stayedIdle++;
        else if (t.failed.some((r) => r.quotedAt === next.at)) laterFailure++;
        const n = forecast.offsets.length;
        const { stale, sold } = scenario === 'delay' ? forecast.full : forecast.half;
        assert(n > 0 && stale >= 0 && sold >= 0 && stale + sold <= n);
        hours.add(first.at);
        samples.push({
          day: forecast.state.day,
          prediction: { stale: stale / n, profitable: sold / n },
          label: outcome(wait, orders, forecast.horizon),
        });
      }
      return {
        scenario,
        daily,
        proposals,
        added,
        reduced,
        vetoes,
        matched: samples.length,
        distinctHours: hours.size,
        stayedIdle,
        laterFailure,
        waitStale: score(samples, 'stale'),
        waitProfitable: score(samples, 'profitable'),
      };
    })
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv[2] === '--vetoes') {
    assert.equal(process.argv.length, 3);
    const load = (arm: 'wait' | 'regime'): Trace[] =>
      JSON.parse(readFileSync('docs/reports/smart-' + arm + '/fills.json', 'utf8'));
    process.stdout.write(JSON.stringify(vetoEvidence(load('wait'), load('regime')), null, 2) + '\n');
  } else {
    assert.equal(process.argv.length, 2);
    process.stdout.write(JSON.stringify(regimeCalibration(), null, 2) + '\n');
  }
}
