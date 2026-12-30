/** Post-score checks only. Compare frozen forecasts with outcomes by the end of the same account.
 * Actual inclusion books and stress identifiers here must never be decision inputs.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import type { ExpiryOffer, firstExit } from './smart-expiry-rule';
import { saleWindows } from './smart-retry-windows';
import { quotedCredit } from './smart-cadence-audit';
import { HOUR, HOURS, panelDigest, units, xor } from './smart-validation-replay';
import { comparisonPanels, smartTenForwardObservation } from './super-smart-compare';
import type { expiryAudit, saleEpisodes } from './smart-expiry-audit';

const root = 'docs/reports/smart-expiry/';
const SCALE = 10n ** 18n;
type Trace = Parameters<typeof saleEpisodes>[0] & {
  decisions: (
    | ExpiryOffer
    | {
        action: 'advance' | 'repeat' | 'retry' | 'recovery';
        at: number;
        minimum: string;
        projection?: ReturnType<typeof firstExit>;
      }
  )[];
};
type Counts = { paths: number; recovered: number };
type Observation = { at: number; estimate: Counts; outcome: 'recovered' | 'loss' | 'open' };

/** Report unweighted and equal-quote-hour errors. Censored holdings are known failures
 * for the specified event of recovery inside this grant, independent of any later sale.
 */
export function calibration(rows: readonly Observation[]) {
  const grouped = new Map<number, { probability: bigint; count: bigint; success: bigint; square: bigint }>();
  for (const {
    at,
    estimate: { paths, recovered },
    outcome,
  } of rows) {
    assert([at, paths, recovered].every(Number.isSafeInteger) && paths > 0 && recovered >= 0 && recovered <= paths);
    const p = (BigInt(recovered) * SCALE) / BigInt(paths);
    const y = outcome === 'recovered' ? SCALE : 0n;
    const group = grouped.get(at) ?? { probability: 0n, count: 0n, success: 0n, square: 0n };
    group.probability += p;
    group.success += y;
    group.square += (p - y) * (p - y);
    group.count++;
    grouped.set(at, group);
  }
  const rates = (equalHours: boolean) => {
    let total = 0n,
      expected = 0n,
      actual = 0n,
      squared = 0n;
    for (const r of grouped.values()) {
      const d = equalHours ? r.count : 1n;
      total += r.count / d;
      expected += r.probability / d;
      actual += r.success / d;
      squared += r.square / d;
    }
    return total
      ? { expected: xor(expected / total), actual: xor(actual / total), brier: xor(squared / (SCALE * total)) }
      : null;
  };
  return {
    observations: rows.length,
    uniqueHours: grouped.size,
    recovered: rows.filter((r) => r.outcome === 'recovered').length,
    loss: rows.filter((r) => r.outcome === 'loss').length,
    open: rows.filter((r) => r.outcome === 'open').length,
    byStart: rates(false),
    byQuoteHour: rates(true),
  };
}

/** Score only the actual first opening fill, never a later replacement or a repeat trade.
 * Accumulate each paid sale failure until closing. A later round trip cannot rescue this one.
 */
export function openingResult(t: Trace) {
  const opening = t.decisions.find((d): d is ExpiryOffer => d.action === 'opening' && d.admitted);
  if (!opening) return;
  const sizing = opening.sizing;
  assert(sizing && sizing.remainingMs === t.startMs + HOURS * HOUR - opening.at);
  const selected = sizing.reduced ? sizing.smaller : sizing.original;
  assert(selected && opening.input === (sizing.reduced ? sizing.proposed : sizing.originalInput));
  const info = {
    at: opening.at,
    remainingHours: sizing.remainingMs / HOUR,
    originalInput: sizing.originalInput,
    proposed: sizing.proposed,
    input: opening.input,
    reduced: sizing.reduced,
    requalified: !!sizing.smaller,
    additional: !!opening.supportedToExpiry,
  };
  const buy = t.fills.find((r) => r.quotedAt === opening.at);
  if (!buy) {
    assert(t.failed.some((r) => r.quotedAt === opening.at && r.side === 'buy'));
    return info;
  }
  assert(
    buy.side === 'buy' && units(buy.input) === BigInt(opening.input) && units(buy.output) >= BigInt(opening.minimum)
  );
  const sale = t.fills.find((r) => r.timestamp > buy.timestamp);
  const failed = t.failed.filter((r) => r.timestamp > buy.timestamp && (!sale || r.timestamp < sale.timestamp));
  assert(failed.every((r) => r.side === 'sell'));
  assert(!sale || (sale.side === 'sell' && !sale.partial && sale.input === buy.output));
  const cash =
    (sale ? units(sale.output) - units(sale.fee) : 0n) -
    units(buy.input) -
    units(buy.fee) -
    failed.reduce((v, r) => v + units(r.fee), 0n);
  const outcome: Observation['outcome'] = !sale ? 'open' : cash >= 0n ? 'recovered' : 'loss';
  const depth = t.scenario === 'delayHalf' ? selected.half : selected.full;
  return {
    ...info,
    observed: { outcome, failures: failed.length, cashXor: xor(cash), ordinary: depth.ordinary, forced: depth.failed },
  };
}

/** Reconcile candidate forecasts with the observed first-sale decisions and the fee ledger. */
export function expiryCalibration() {
  const panels = comparisonPanels('smart-ten-forward');
  assert.equal(panelDigest(panels.older), '25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9');
  assert.equal(panelDigest(panels.recent), '15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd');
  const rates = smartTenForwardObservation().fees;
  const fee = units(rates.sellNetworkFeeXor),
    rate = units(rates.sellSwapFeePercent);
  const traces: Trace[] = JSON.parse(readFileSync(root + 'fills.json', 'utf8'));
  const reports: ReturnType<typeof expiryAudit> = JSON.parse(readFileSync(root + 'expiry-audit.json', 'utf8'));
  return reports
    .filter((r) => r.scenario !== 'direct')
    .map(({ scenario, daily, accepted, expiry }) => {
      const selected = traces.filter((t) => t.scenario === scenario && (daily || !t.phase));
      assert.equal(selected.length, accepted);
      const divisor = scenario === 'delayHalf' ? 2n : 1n;
      const rows = selected.map((t) => {
        assert(t.arm === 'expiry' && (t.panel === 'older' || t.panel === 'recent'));
        const m = panels[t.panel],
          start = m.timestamps.indexOf(t.startMs);
        assert(start >= 0 && start + HOURS <= m.timestamps.length);
        // The old window audit asserts the actual number of prior failures for the current position.
        // Any expiry projection made after a failed sale must fail that check.
        const decisions = t.decisions.flatMap((d) =>
          d.action === 'advance' && d.projection
            ? [{ at: d.at, minimum: d.minimum, projection: { action: d.projection.action, failures: 0 } }]
            : []
        );
        const windows = saleWindows(
          { ...t, decisions },
          (at, held) => {
            const i = start + (at - t.startMs) / HOUR;
            assert.equal(m.timestamps[i], at);
            const x = m.xorReserves[i] / divisor,
              y = m.tokenReserves[i] / divisor;
            return { legal: 19n * held <= y, out: quotedCredit('sell', held, x, y, rate, 50n) };
          },
          fee
        );
        return { startUtc: new Date(t.startMs).toISOString(), opening: openingResult(t), ...windows };
      });
      const totals = rows
        .map((r) => r.tally)
        .reduce((a, b) => {
          const sum = { ...a };
          for (const key of Object.keys(a) as (keyof typeof a)[]) sum[key] += b[key];
          return sum;
        });
      assert.equal(totals.exposed, expiry.exposureHours);
      const actions = rows.flatMap((r) => r.actions);
      const groups = Object.fromEntries(
        ['advance', 'defer', 'skip', 'submit', 'unchanged'].map((key) => {
          const matches = actions.filter((a) => a.action === key);
          return [
            key,
            {
              count: matches.length,
              uniqueHours: new Set(matches.map((a) => a.at)).size,
              clear: matches.filter((a) => a.wouldClear).length,
            },
          ];
        })
      );
      const orders = rows.flatMap((r) => (r.opening ? [r.opening] : []));
      const observations = orders.flatMap((o) => ('observed' in o && o.observed ? [{ at: o.at, ...o.observed }] : []));
      const ordinary = calibration(observations.map((o) => ({ ...o, estimate: o.ordinary })));
      const afterFailure = calibration(
        observations.filter((o) => o.failures > 0).map((o) => ({ ...o, estimate: o.forced }))
      );
      return {
        scenario,
        daily,
        submitted: orders.length,
        additional: orders.filter((o) => o.additional).length,
        proposed: orders.filter((o) => o.proposed !== o.originalInput).length,
        requalified: orders.filter((o) => o.requalified).length,
        reduced: orders.filter((o) => o.reduced).length,
        ordinary,
        afterFailure,
        totals,
        groups,
        rows: rows.filter((r) => r.opening || r.actions.length),
      };
    });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 2);
  process.stdout.write(JSON.stringify(expiryCalibration(), null, 2) + '\n');
}
