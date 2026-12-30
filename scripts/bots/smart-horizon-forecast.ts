/** Post-score calibration. Only the frozen development panels and original single-bid
 * labels are inputs. Run smart-horizon-forecast.ts STUDY > STUDY/forecast.json.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { openingCap } from './smart-bid-access';
import { expiryBook, type Liquidation } from './smart-expiry-model';
import { horizonFiles } from './smart-horizon-attribution';
import { horizonOpening } from './smart-horizon-rule';
import { MODES, type HorizonMode } from './smart-horizon-validation';
import { bidRisk } from './smart-latency-rule';
import { addedReceipt, type reboundEntry } from './smart-rebound-entry';
import { HOUR, HOURS, panelDigest, PRIOR, units, xor } from './smart-validation-replay';
import { sellWindow } from './smart-window-model';
import { comparisonPanels, smartTenForwardObservation } from './super-smart-compare';

type Offer = Parameters<typeof horizonOpening>[1];
type Signal = Extract<ReturnType<typeof horizonOpening>, { horizon: unknown }>['horizon'];
type Trace = Parameters<typeof addedReceipt>[1] & {
  startMs: number;
  scenario: string;
  phase: number;
  panel: 'older' | 'recent';
  arm: string;
  events: { at: number }[];
  decisions: (Offer & { horizon?: Signal })[];
  history: Parameters<typeof bidRisk>[1];
};
type Proposal = ReturnType<typeof reboundEntry>['rows'][number];
type Observation = {
  at: number;
  start: number;
  outcome: Proposal['outcome'];
  actualXor: string;
  openBps: number;
  strictBps: number;
  debit: string;
  expected: string;
};

/** Counterfactual with no discounted settlement. The signatures, fees, purchase size
 * and complete historical windows are otherwise identical to the entry forecast. */
export function strictRisk(book: ReturnType<typeof expiryBook>, q: Liquidation) {
  const hours = Math.ceil(q.remainingMs / HOUR);
  assert(hours >= 24 && hours <= 336 && book.length === 502);
  let paths = 0,
    open = 0;
  for (let end = book.length; end >= hours; end -= 24) {
    paths++;
    if (sellWindow(book, q, end - hours, end, 0n).sign === null) open++;
  }
  return { paths, openBps: Math.floor((open * 10000) / paths) };
}

/** A missed bid never earns an empty-inventory success. Only the spendable comparison
 * includes its fee. For hourly scores average errors within each hour before pooling.
 */
export function gradeHorizon(rows: readonly Observation[]) {
  const filled = rows.filter((r) => r.outcome !== 'stale');
  const groups = Map.groupBy(filled, (r) => r.at);
  const calculate = (bins: Observation[][]) => {
    if (!bins.length) return null;
    const mean = (fn: (r: Observation) => number) =>
      bins.reduce((n, g) => n + g.reduce((s, r) => s + fn(r), 0) / g.length, 0) / bins.length;
    const amount = (fn: (r: Observation) => bigint) =>
      xor(bins.reduce((n, g) => n + g.reduce((s, r) => s + fn(r), 0n) / BigInt(g.length), 0n) / BigInt(bins.length));
    const observed = (r: Observation) => Number(r.outcome === 'open');
    const loss = (key: 'openBps' | 'strictBps') => mean((r) => (r[key] / 10000 - observed(r)) ** 2);
    return {
      observed: mean(observed),
      predicted: mean((r) => r.openBps / 10000),
      strict: mean((r) => r.strictBps / 10000),
      brier: loss('openBps'),
      strictBrier: loss('strictBps'),
      debitXor: amount((r) => BigInt(r.debit)),
      actualDebitXor: amount((r) => (r.outcome === 'open' ? -units(r.actualXor) : 0n)),
    };
  };
  const money = (fn: (r: Observation) => bigint) =>
    rows.length ? xor(rows.reduce((s, r) => s + fn(r), 0n) / BigInt(rows.length)) : null;
  return {
    bids: rows.length,
    starts: new Set(rows.map((r) => r.start)).size,
    filled: filled.length,
    hours: groups.size,
    open: filled.filter((r) => r.outcome === 'open').length,
    won: filled.filter((r) => r.outcome === 'won').length,
    lost: filled.filter((r) => r.outcome === 'lost').length,
    stale: rows.length - filled.length,
    expectedXor: money((r) => BigInt(r.expected)),
    actualXor: money((r) => units(r.actualXor)),
    perBid: calculate(filled.map((r) => [r])),
    perHour: calculate([...groups.values()]),
  };
}

/** Reconstruct each signal first, then attach the archived Screen outcomes. The quote
 * timestamp and already settled lag history determine the decision, never the label.
 */
export function horizonForecast(root: string) {
  const panels = comparisonPanels('smart-ten-forward');
  assert.equal(panelDigest(panels.older), '25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9');
  assert.equal(panelDigest(panels.recent), '15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd');
  const rates = smartTenForwardObservation().fees;
  const costs = {
    buyFee: units(rates.networkFeeXor),
    sellFee: units(rates.sellNetworkFeeXor),
    buyRate: units(rates.swapFeePercent),
    sellRate: units(rates.sellSwapFeePercent),
    slip: 5n * 10n ** 17n,
  };
  const delayed = ['delay', 'delayHalf'];
  const key = (t: string, start: number, at: number) => [t, start, at].join();
  const bytes = readFileSync('docs/reports/smart-rebound/entry.json');
  assert.equal(
    createHash('sha256').update(bytes).digest('hex'),
    '78735ed580b147914f0c36f23d68289abef0d616d4e5105ef0a1f500507e2d2c'
  );
  const archive: ReturnType<typeof reboundEntry> = JSON.parse(bytes.toString('utf8'));
  const labels = new Map(archive.rows.map((r) => [key(r.scenario, r.start, r.at), r]));
  assert.equal(labels.size, archive.rows.length);
  const traces = (arm: 'screen' | HorizonMode) => {
    const rows: Trace[] = JSON.parse(horizonFiles(root, arm).fills);
    assert(rows.length === 441 && rows.every((r) => r.arm === arm));
    const result = rows.filter((t) => delayed.includes(t.scenario));
    for (const s of delayed) assert.equal(result.filter((t) => t.scenario === s).length, 117);
    return result;
  };
  const decision = (t: Trace, d: Offer, mode: HorizonMode) => {
    const market = panels[t.panel],
      i = market.timestamps.indexOf(d.at),
      j = market.timestamps.indexOf(t.startMs);
    assert(j >= PRIOR && i >= j && i < j + HOURS - 24 && d.elapsedMs === HOUR);
    assert.equal(bidRisk(d.at, t.history).estimateMs, d.estimateMs);
    const xs = market.xorReserves.slice(i - PRIOR, i + 1),
      ts = market.tokenReserves.slice(i - PRIOR, i + 1);
    const input = BigInt(d.input),
      remainingMs = t.startMs + HOURS * HOUR - d.at;
    const terms = {
      costs,
      x: xs[PRIOR],
      t: ts[PRIOR],
      remainingMs,
      available: units('2'),
      ceiling: input,
      maximum: input,
      lotCap: openingCap(market.closeUnits[j]),
      opening: true,
      gain: 0n,
      limitBps: 500n,
    };
    const result = horizonOpening(mode, d, xs, ts, terms);
    assert('horizon' in result);
    return { result, xs, ts, terms };
  };
  const rows = traces('screen').flatMap((t) => {
    const order = t.events[0];
    const proposals = t.decisions.filter((d) => d.action === 'opening' && (!order || d.at === order.at));
    if (order) assert.equal(proposals.length, 1);
    return proposals.map((d) => {
      assert(!d.horizon && !!d.admitted === !!order);
      const { result, xs, ts, terms } = decision(t, d, 'horizon');
      const { add, veto, full, half, fillBps } = result.horizon;
      const selected = t.scenario === 'delay' ? full : half;
      const position = {
        held: BigInt(d.minimum),
        cost: BigInt(d.input) + costs.buyFee,
        fee: costs.sellFee,
        available: terms.available - costs.buyFee,
        sellRate: costs.sellRate,
        remainingMs: terms.remainingMs,
      };
      const strict = strictRisk(expiryBook(position, xs, ts, t.scenario === 'delay' ? 1n : 2n), position);
      assert.equal(strict.paths, selected.paths);
      const id = key(t.scenario, t.startMs, d.at),
        r = labels.get(id);
      assert(r && labels.delete(id) && r.phase === t.phase && r.panel === t.panel && !!order === (r.gate === 'signed'));
      assert.equal(fillBps, r.fillBps);
      if (order) {
        const actual = addedReceipt(d, t);
        assert.deepEqual([actual.outcome, actual.actualXor, actual.closeAt], [r.outcome, r.actualXor, r.closeAt]);
      }
      return {
        scenario: t.scenario,
        start: t.startMs,
        phase: t.phase,
        at: d.at,
        signed: !!order,
        add,
        veto,
        fillBps,
        ...selected,
        strictBps: strict.openBps,
        outcome: r.outcome,
        actualXor: r.actualXor,
        closeAt: r.closeAt,
      };
    });
  });
  assert.equal(labels.size, 0);
  const checked = MODES.map((arm) => {
    let tested = 0,
      adds = 0,
      vetoes = 0;
    for (const t of traces(arm)) {
      for (const d of t.decisions) {
        if (d.action !== 'opening' || !d.horizon) continue;
        const { result } = decision(t, { ...d, admitted: d.horizon.original }, arm);
        assert.deepEqual(result.horizon, d.horizon);
        assert.equal(result.admitted, d.admitted);
        tested++;
        adds += Number(result.horizon.add);
        vetoes += Number(result.horizon.veto);
      }
    }
    return { arm, tested, adds, vetoes };
  });
  const summary = delayed.flatMap((scenario) =>
    [false, true].map((daily) => {
      const sample = rows.filter((r) => r.scenario === scenario && (daily || !r.phase));
      const signed = sample.filter((r) => r.signed),
        idle = sample.filter((r) => !r.signed);
      const signals = idle.filter((r) => r.add).sort((a, b) => a.at - b.at);
      const first = [...Map.groupBy(signals, (r) => r.start).values()].map((g) => g[0]);
      return {
        scenario,
        daily,
        signed: gradeHorizon(signed),
        idle: gradeHorizon(idle),
        wouldVeto: gradeHorizon(signed.filter((r) => r.veto)),
        wouldAdd: gradeHorizon(signals),
        first: gradeHorizon(first),
      };
    })
  );
  return { summary, checked, rows };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2]);
  process.stdout.write(JSON.stringify(horizonForecast(process.argv[2]), null, 2) + '\n');
}
