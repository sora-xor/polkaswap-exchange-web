/** Post-score verification. Reconstruct the pre-entry size and both sale forecasts from the recorded quote hour.
 * Run smart-sizing-forecast.ts STUDY after completing all three development ledgers.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { BidObservation } from '@/features/bot-trading/latency/observation';
import { firstCash, openingCap } from './smart-bid-access';
import { bidRisk } from './smart-latency-rule';
import { trailingBid } from './smart-patience-rule';
import { exitSupport } from './smart-resilience-rule';
import { liquidityLoad, protectsExits, sizingTarget } from './smart-sizing-model';
import { repeatableExit, type sizeOpening } from './smart-sizing-rule';
import { MODES } from './smart-sizing-validation';
import { unwindForecast } from './smart-unwind-model';
import { HOUR, HOURS, PRIOR, panelDigest, units, xor } from './smart-validation-replay';
import { comparisonPanels, smartTenForwardObservation } from './super-smart-compare';

type Choice = ReturnType<typeof sizeOpening>['opening'];
type Opening = Choice & {
  sizing: ReturnType<typeof sizingTarget> & {
    mode: (typeof MODES)[number];
    original: string;
    originalMinimum: string;
    originalAdmitted: boolean;
    reason: string;
    base: string;
    steps: string;
  };
  unwind: Forecast;
};
type Trace = Parameters<typeof firstCash>[1] & {
  panel: 'older' | 'recent';
  startMs: number;
  scenario: string;
  arm: string;
  phase: number;
  history: BidObservation[];
  decisions: Choice[];
};
type Forecast = ReturnType<typeof unwindForecast>;

/** Only a new signature or a replaced unsigned watch can use the smaller amount. */
export function checkSizingChoice(
  bid: Pick<Opening, 'input' | 'admitted' | 'at'> & {
    timing: Pick<Opening['timing'], 'from' | 'action'>;
    sizing: Pick<Opening['sizing'], 'original' | 'proposed' | 'originalAdmitted' | 'reason'>;
  },
  before: Forecast,
  after: Forecast,
  supported: boolean
) {
  const { sizing: s, timing } = bid;
  assert(
    [
      'watch',
      'resize',
      'confirmed',
      'release',
      'weak',
      'preserve',
      'timing',
      'unsupported',
      'floor',
      'unavailable',
    ].includes(s.reason),
    'Unknown decision'
  );
  const changed = ['watch', 'resize', 'confirmed', 'release'].includes(s.reason);
  assert.equal(bid.input, changed ? s.proposed : s.original, 'Different selected amount');
  if (!changed) {
    assert.equal(bid.admitted, s.originalAdmitted, 'Silent admission change');
    return;
  }
  assert(BigInt(s.proposed) < BigInt(s.original), 'Missing reduction');
  if (s.reason === 'resize') {
    assert(bid.admitted && s.originalAdmitted && protectsExits(before, after), 'Lost historical recovery');
  } else {
    assert(!s.originalAdmitted && repeatableExit(after, supported), 'Insufficient repeated exits');
    if (s.reason === 'watch') assert(!bid.admitted && timing.action === 'watch');
    else
      assert(bid.admitted && timing.action === 'confirmed' && timing.from === bid.at - HOUR, 'Missing earlier watch');
  }
}

/** Rebuild the size evidence from the exact earlier books, excluding the realized fill and stress label. */
export function sizingForecast(root: string) {
  const panels = comparisonPanels('smart-ten-forward');
  assert.equal(panelDigest(panels.older), '25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9');
  assert.equal(panelDigest(panels.recent), '15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd');
  const r = smartTenForwardObservation().fees;
  const costs = {
    buyFee: units(r.networkFeeXor),
    sellFee: units(r.sellNetworkFeeXor),
    buyRate: units(r.swapFeePercent),
    sellRate: units(r.sellSwapFeePercent),
    slip: 5n * 10n ** 17n,
  };
  const low = 5n * (costs.buyFee + costs.sellFee);
  return MODES.flatMap((arm) => {
    const traces: Trace[] = JSON.parse(readFileSync(join(root, arm, 'fills.json'), 'utf8'));
    return ['direct', 'delay', 'delayHalf'].map((scenario) => {
      const sessions = traces.filter((t) => t.scenario === scenario);
      assert.equal(sessions.length, 117);
      assert.equal(new Set(sessions.map((t) => t.startMs)).size, 117);
      const reasons: Record<string, number> = {};
      const rows = sessions.flatMap((t) => {
        const market = panels[t.panel];
        const start = market.timestamps.indexOf(t.startMs);
        assert(t.arm === arm && start >= PRIOR && start + HOURS <= market.timestamps.length);
        const decisions = t.decisions.filter((d) => d.action === 'opening' && 'sizing' in d) as Opening[];
        return decisions.flatMap((d) => {
          const s = d.sizing;
          assert.equal(s.mode, arm);
          reasons[s.reason] = (reasons[s.reason] ?? 0) + 1;
          const i = start + (d.at - t.startMs) / HOUR;
          assert(market.timestamps[i] === d.at && i >= start && i < start + HOURS - 24);
          const xs = market.xorReserves.slice(i - 502, i + 1),
            ts = market.tokenReserves.slice(i - 502, i + 1);
          const q = BigInt(s.original);
          const terms = {
            x: xs[502],
            t: ts[502],
            costs,
            available: units('2'),
            ceiling: q,
            maximum: q,
            lotCap: openingCap(market.closeUnits[start]),
            opening: true,
            gain: 0n,
            limitBps: 500n,
            remainingMs: (start + HOURS - i) * HOUR,
          };
          const held = trailingBid(q, terms.x, terms.t, costs);
          assert.equal(held, BigInt(s.originalMinimum));
          assert.equal(BigInt(d.fee), costs.buyFee);
          const lag = bidRisk(d.at, t.history).estimateMs;
          assert.equal(lag, d.estimateMs);
          const prior = unwindForecast(q, held, xs, ts, terms);
          const target = sizingTarget(
            arm,
            q,
            low,
            BigInt(s.base),
            BigInt(s.steps),
            lag,
            liquidityLoad(q, terms, xs, ts),
            prior
          );
          assert.deepEqual(target, {
            target: s.target,
            proposed: s.proposed,
            reliabilityBps: s.reliabilityBps,
            loadBps: s.loadBps,
          });
          const input = BigInt(d.input),
            minimum = trailingBid(input, terms.x, terms.t, costs);
          assert.equal(minimum, BigInt(d.minimum));
          const next = q === input ? prior : unwindForecast(input, minimum, xs, ts, terms);
          assert('unwind' in d);
          assert.deepEqual({ full: d.unwind.full, half: d.unwind.half }, next);
          checkSizingChoice(d, prior, next, !!exitSupport(input, minimum, costs, xs, ts, 0n, false, 500n));
          if (!d.admitted) return [];
          const result = scenario === 'direct' ? null : firstCash(d, t);
          const outcome = result
            ? result.stale
              ? 'stale'
              : result.open
                ? 'open'
                : result.profit
                  ? 'profitable'
                  : 'closedLoss'
            : null;
          const compact = ({ ordinary, recent }: Forecast['half']) => ({
            sold: ordinary.sold,
            paths: ordinary.paths,
            failures: ordinary.failures,
            episodes: ordinary.episodes,
            recent,
          });
          return [
            {
              startMs: t.startMs,
              phase: t.phase,
              at: d.at,
              state: d.timing.state,
              action: d.timing.action,
              reason: s.reason,
              lag,
              originalXor: xor(q),
              inputXor: xor(input),
              feesBps: Number(((costs.buyFee + costs.sellFee) * 10000n) / input),
              loadBps: s.loadBps,
              reliabilityBps: s.reliabilityBps,
              prior: compact(prior.half),
              selected: compact(next.half),
              outcome,
              firstCashXor: result ? xor(result.cash) : null,
            },
          ];
        });
      });
      const signed = sessions.flatMap((t) => t.decisions.filter((d) => d.action === 'opening' && d.admitted));
      assert.equal(signed.length, rows.length + signed.filter((d) => !('sizing' in d)).length);
      return {
        arm,
        scenario,
        reasons,
        untouched: signed.length - rows.length,
        quoteHours: new Set(rows.map((r) => r.at)).size,
        rows,
      };
    });
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2]);
  process.stdout.write(JSON.stringify(sizingForecast(process.argv[2]), null, 2) + '\n');
}
