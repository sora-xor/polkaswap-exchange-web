/** Post-score decomposition. Separate the guaranteed inventory assumption from the subsequent price path.
 * node --import tsx scripts/bots/smart-window-misses.ts STUDY > STUDY/misses.json
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { quotedCredit } from './smart-cadence-audit';
import type { windowForecast } from './smart-window-forecast';
import { HOURS, panelDigest, units } from './smart-validation-replay';
import { comparisonPanels, smartTenForwardObservation } from './super-smart-compare';

type Trace = {
  startMs: number;
  scenario: string;
  panel: 'older' | 'recent';
  events: unknown[];
  decisions: {
    action: string;
    at: number;
    input: string;
    minimum: string;
    fee: string;
    timing: { state: string; action: string };
  }[];
};
type Example = {
  at: number;
  start: number;
  phase: number;
  possible: boolean;
  early: boolean;
  floorPossible: boolean;
  signedPositive: boolean;
  quiet: boolean;
  passed: boolean;
  basic: boolean;
  signal: boolean;
};

/** One quote may occur across many overlapping starts. Never sum cash from hypothetical alternatives. */
export function missedWindows(rows: Example[]) {
  const summarize = (sample: Example[]) => ({
    orders: sample.length,
    hours: new Set(sample.map((r) => r.at)).size,
    starts: new Set(sample.map((r) => r.start)).size,
    attainableAtFloor: sample.filter((r) => r.floorPossible).length,
    positiveEstimate: sample.filter((r) => r.signedPositive).length,
    quiet: sample.filter((r) => r.quiet).length,
    passedOver: sample.filter((r) => r.passed).length,
    entrySignals: sample.filter((r) => r.basic).length,
    windowSignals: sample.filter((r) => r.signal).length,
  });
  return {
    feasible: summarize(rows.filter((r) => r.possible)),
    earlyProfitable: summarize(rows.filter((r) => r.early)),
    added: summarize(rows.filter((r) => r.signal)),
    feasibleOnlyWithBetterFill: summarize(rows.filter((r) => r.possible && !r.floorPossible)),
  };
}

/** For bids that settle, hold the sale books fixed and substitute only the amount of DAI received. */
export function windowMisses(root: string) {
  const audit: ReturnType<typeof windowForecast> = JSON.parse(readFileSync(join(root, 'forecast.json'), 'utf8'));
  const bytes = readFileSync('docs/reports/smart-unwind/screen/fills.json');
  assert.equal(
    createHash('sha256').update(bytes).digest('hex'),
    'b1cfbdacae4588fc257c0de787b09fe20444ab1bbad750ecdb307aaf0ec7218d'
  );
  const screen: Trace[] = JSON.parse(bytes.toString('utf8'));
  const panels = comparisonPanels('smart-ten-forward');
  assert.equal(panelDigest(panels.older), '25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9');
  assert.equal(panelDigest(panels.recent), '15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd');
  const rates = smartTenForwardObservation().fees;
  const rate = units(rates.sellSwapFeePercent),
    fee = units(rates.sellNetworkFeeXor);
  return audit.original.map(({ scenario, grants }) => {
    const depth = scenario === 'delay' ? 1n : 2n;
    const rows = grants.flatMap((g) => {
      const t = screen.find((v) => v.scenario === scenario && v.startMs === g.start);
      assert(t && !t.events.length);
      const m = panels[t.panel],
        start = m.timestamps.indexOf(t.startMs);
      assert(start >= 0 && start + HOURS <= m.timestamps.length);
      return g.rows.map((r) => {
        const d = t.decisions.find((v) => v.action === 'opening' && v.at === r.at);
        assert(d);
        const i = m.timestamps.indexOf(r.at);
        assert(i >= start + 24 && i < start + HOURS - 24);
        const amount = BigInt(d.input),
          signed = BigInt(d.minimum);
        const actual = quotedCredit(
          'buy',
          amount,
          m.xorReserves[i + 1],
          m.tokenReserves[i + 1],
          units(rates.swapFeePercent),
          50n
        );
        assert.equal(r.status === 'stale', actual < signed);
        const feasible = (held: bigint) => {
          if (actual < signed || r.status === 'excess') return false;
          const credit = (j: number) =>
            quotedCredit('sell', held, m.xorReserves[j] / depth, m.tokenReserves[j] / depth, rate, 50n);
          for (let j = i + 2; j + 1 < start + HOURS; j++) {
            if (19n * held > m.tokenReserves[j] / depth) continue;
            const minimum = credit(j);
            if (minimum > amount + BigInt(d.fee) + fee && credit(j + 1) >= minimum) return true;
          }
          return false;
        };
        const possible = feasible(actual);
        assert.equal(possible, r.status === 'possible');
        return {
          at: r.at,
          start: r.start,
          phase: r.phase,
          possible,
          early: units(r.early) > 0n,
          floorPossible: feasible(signed),
          signedPositive: units(r.predicted) > 0n,
          quiet: d.timing.state === 'quiet',
          passed: d.timing.action === 'pass',
          basic: r.basic,
          signal: r.signal,
        };
      });
    });
    return { scenario, disjoint: missedWindows(rows.filter((r) => !r.phase)), daily: missedWindows(rows) };
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2]);
  process.stdout.write(JSON.stringify(windowMisses(process.argv[2]), null, 2) + '\n');
}
