/**
 * Post-score diagnosis only. Uses subsequent pool observations for independent hypothetical
 * receipts, including quotes the strategy could decline. Never use these results for sizing.
 */
import assert from 'node:assert/strict';
import { QUANT_FEE_BUDGET_XOR, type QuantFill, type QuantFailedFill } from '@/features/bot-trading/quant-loop';
import { quotedCredit } from './smart-cadence-audit';
import { calendar, HOUR, HOURS, panelDigest, units } from './smart-validation-replay';
import { comparisonPanels, smartTenForwardObservation } from './super-smart-compare';

interface Trace {
  arm: string;
  panel: string;
  scenario: string;
  startMs: number;
  fills: readonly QuantFill[];
  failed: readonly QuantFailedFill[];
  heldDai?: string;
}

/** The four receipt outcomes partition signed quotes. Actual full sales are a subset of settlements. */
function counts() {
  return { hours: 0, unavailableClock: 0, stale: 0, settlesBelow: 0, settlesCovered: 0, actuallySold: 0 };
}

/**
 * Read accepted primary delay traces from fills.json. At every post-failure hour, compare
 * the signed whole-sale minimum and its one-hour receipt separately against the same cost.
 * Each trial starts with the actual inventory and fees. It never alters the next trial.
 * Expose split remainders separately because our earlier sale has depleted that pool.
 */
export function recoveryAttribution(traces: readonly Trace[]) {
  const panels = comparisonPanels('smart-ten-forward');
  assert.equal(panelDigest(panels.older), '25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9');
  assert.equal(panelDigest(panels.recent), '15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd');
  const primary = new Set(
    [panels.older, panels.recent].flatMap((market) =>
      calendar(market)
        .filter((c) => !c.phase)
        .map((c) => market.timestamps[c.index])
    )
  );
  const rates = smartTenForwardObservation().fees;
  const fee = units(rates.sellNetworkFeeXor);
  const poolRate = units(rates.sellSwapFeePercent);
  const budget = units(QUANT_FEE_BUDGET_XOR);
  const starts = new Set<number>();
  const arms = new Set<string>();
  const seen = new Set<string>();
  const rows = traces
    .filter((t) => t.scenario === 'delay' || t.scenario === 'delayHalf')
    .map((t) => {
      const { startMs, panel, arm, scenario } = t;
      assert(panel === 'older' || panel === 'recent');
      assert(arm === 'control' || arm === 'trapped' || arm === 'recovery');
      assert(primary.has(startMs), 'Not a primary start');
      const key = [startMs, scenario, arm].join(',');
      assert(!seen.has(key), 'Duplicate primary trace');
      seen.add(key);
      starts.add(startMs);
      arms.add(arm);
      const market = panels[panel];
      const first = market.timestamps.indexOf(startMs);
      assert(first >= 0 && first + HOURS <= market.timestamps.length);
      const divisor = scenario === 'delay' ? 1n : 2n;
      const quote = (i: number, held: bigint) =>
        quotedCredit('sell', held, market.xorReserves[i] / divisor, market.tokenReserves[i] / divisor, poolRate, 50n);
      const receipts = new Map<number, QuantFill | QuantFailedFill>();
      for (const r of [...t.fills, ...t.failed]) {
        assert(r.timestamp >= startMs && r.timestamp < startMs + HOURS * HOUR && r.timestamp % HOUR === 0);
        assert.equal(r.timestamp, (r.quotedAt ?? NaN) + HOUR);
        assert(!receipts.has(r.timestamp), 'Duplicate receipt');
        receipts.set(r.timestamp, r);
      }
      const row = {
        startUtc: new Date(startMs).toISOString(),
        panel,
        scenario,
        arm,
        episodes: 0,
        unresolved: 0,
        failures: 0,
        hours: 0,
        noFullCapacity: 0,
        splitHours: 0,
        insufficientFees: 0,
        actualFullSales: 0,
        actualPartialSales: 0,
        below: counts(),
        covered: counts(),
      };
      let held = 0n,
        cost = 0n,
        paid = 0n,
        split = false,
        exposed = false;
      for (let i = first; i < first + HOURS; i++) {
        const at = market.timestamps[i];
        const r = receipts.get(at);
        if (r) {
          const charge = units(r.fee);
          assert.equal(charge, r.side === 'buy' ? units(rates.networkFeeXor) : fee);
          cost += charge;
          paid += charge;
          if (r.side === 'buy') {
            assert.equal(held, 0n);
            if (!('reason' in r)) {
              held = units(r.output);
              assert(held > 0n);
              cost += units(r.input);
            }
          } else {
            assert(held > 0n);
            if ('reason' in r) {
              row.failures++;
              if (!exposed) row.episodes++;
              exposed = true;
            } else {
              const sold = units(r.input);
              assert(sold > 0n && sold <= held);
              held -= sold;
              assert.equal(!!r.partial, held > 0n);
              if (exposed) {
                if (held) row.actualPartialSales++;
                else row.actualFullSales++;
              }
              split = held > 0n;
              cost -= units(r.output);
              if (!held) {
                cost = 0n;
                exposed = false;
              }
            }
          }
        }
        if (!exposed) continue;
        row.hours++;
        if (split) row.splitHours++;
        else if (19n * held > market.tokenReserves[i] / divisor) row.noFullCapacity++;
        else if (paid + fee > budget) row.insufficientFees++;
        else {
          const minimum = quote(i, held);
          const target = cost + fee;
          const bucket = minimum < target ? row.below : row.covered;
          bucket.hours++;
          if (r || i + 1 === first + HOURS) {
            bucket.unavailableClock++;
            continue;
          }
          const received = quote(i + 1, held);
          if (received < minimum) bucket.stale++;
          else if (received < target) bucket.settlesBelow++;
          else bucket.settlesCovered++;
          const next = receipts.get(at + HOUR);
          if (next && !('reason' in next) && !next.partial) {
            assert(next.side === 'sell' && units(next.input) === held && received >= minimum);
            assert.equal(received, units(next.output), 'Sale receipt mismatch');
            bucket.actuallySold++;
          }
        }
      }
      row.unresolved = Number(exposed);
      if (t.heldDai !== undefined) assert.equal(held, units(t.heldDai));
      assert.equal(row.episodes, row.actualFullSales + row.unresolved);
      assert.equal(
        row.hours,
        row.splitHours + row.noFullCapacity + row.insufficientFees + row.below.hours + row.covered.hours
      );
      return row;
    });
  assert.equal(starts.size, 10, 'Missing accepted primary start');
  assert.equal(rows.length, starts.size * arms.size * 2, 'Missing paired delay trace');
  return rows;
}
