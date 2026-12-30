/**
 * Post-score diagnosis of failed sales on the two primary one-hour clocks only.
 * This reads later reserves. Never import it into a decision or alter the scored policy from it.
 * node --import tsx scripts/bots/smart-trapped-attribution.ts > NEW_FILE.json
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import type { QuantReplay } from '@/features/bot-trading/quant-loop';
import { quotedCredit } from './smart-cadence-audit';
import { withOpeningLedger } from './smart-opening-ledger';
import { withTrappedLedger } from './smart-trapped-ledger';
import {
  boundedMarket,
  calendar,
  HOUR,
  HOURS,
  PRIOR,
  units,
  validationCandidate,
  xor,
} from './smart-validation-replay';
import { comparisonPanels, smartTenForwardObservation } from './super-smart-compare';
import { launchReview } from './super-smart-forward';

type Arm = 'control' | 'opening' | 'trapped';
type RecordTrace = Pick<QuantReplay, 'fills'> & {
  failed: NonNullable<QuantReplay['failedFills']>;
  startMs: number;
  scenario: string;
  arm: Arm;
};

/** Partition the hours of one unsplit position. Reprice hypothetical sales independently, without reinvestment. */
export function attributeHours(
  replay: QuantReplay,
  timestamps: readonly number[],
  reserves: readonly bigint[],
  quote: (index: number, held: bigint) => bigint,
  fee: bigint
) {
  assert(timestamps.length === reserves.length && timestamps.length > 0 && fee > 0n);
  const failures = replay.failedFills?.filter((f) => f.side === 'sell') ?? [];
  if (!failures.length) return;
  for (const r of [...failures, ...replay.fills]) assert.equal(r.timestamp, (r.quotedAt ?? NaN) + HOUR);
  const [buy, sale] = replay.fills;
  // A later failed repurchase cannot affect the closed trade's fee reserve.
  for (const f of replay.failedFills ?? []) if (f.side === 'buy') assert(sale && f.timestamp > sale.timestamp);
  assert(buy.side === 'buy' && buy.timestamp < failures[0].timestamp && replay.fills.length <= 2);
  const held = units(buy.output);
  if (sale) assert(sale.side === 'sell' && !sale.partial && units(sale.input) === held);
  const initial = units(buy.input) + units(buy.fee);
  const first = timestamps.indexOf(failures[0].timestamp);
  const end = sale ? timestamps.indexOf(sale.timestamp) : timestamps.length;
  assert(first >= 0 && end > first);
  const marks = new Map(replay.equity.map((p) => [p.timestamp, p.liquidation]));
  let paid = 0,
    noFullCapacity = 0,
    zeroCredit = 0,
    underwater = 0,
    unavailableClock = 0,
    stale = 0,
    settled = 0,
    submitted = 0,
    shortfall = 0n;
  for (let i = first; i < end; i++) {
    const at = timestamps[i];
    if (i > first) assert.equal(at - timestamps[i - 1], HOUR);
    const receipt = failures[paid];
    const justFailed = receipt?.timestamp === at;
    if (justFailed) {
      assert.equal(units(receipt.fee), fee);
      paid++;
    }
    const mark = marks.get(at);
    assert(mark && BigInt(mark.heldDaiCodec) === held);
    const credit = BigInt(mark.creditedXorCodec);
    // Every independent repricing must have budget for the additional attempt.
    assert(units(buy.fee) + BigInt(paid + 1) * fee <= units('2'));
    const basis = initial + BigInt(paid) * fee;
    if (credit === 0n) zeroCredit++;
    if (credit < basis) shortfall += basis - credit;
    if (19n * held > reserves[i]) {
      assert.equal(credit, 0n);
      noFullCapacity++;
      continue;
    }
    assert.equal(mark.quotedDaiCodec, undefined);
    const signed = quote(i, held);
    assert.equal(credit, signed - fee);
    if (signed < basis + fee) underwater++;
    else if (justFailed || i + 1 === timestamps.length) unavailableClock++;
    else if (quote(i + 1, held) < signed) stale++;
    else {
      settled++;
      if (sale?.quotedAt === at) submitted++;
    }
  }
  assert.equal(paid, failures.length);
  assert.equal(noFullCapacity + underwater + unavailableClock + stale + settled, end - first);
  return {
    hours: end - first,
    unresolved: !sale,
    failures: paid,
    noFullCapacity,
    underwater,
    unavailableClock,
    stale,
    settled,
    submitted,
    zeroCredit,
    shortfallXorHours: xor(shortfall),
  };
}

/** Reconcile the exact submitted receipts and liquidation marks before interpreting the paired durations. */
export function attributeStudy() {
  const read = (arm: string, file: string) => readFileSync('docs/reports/smart-' + arm + '/' + file, 'utf8');
  const traces: RecordTrace[] = JSON.parse(read('trapped', 'fills.json'));
  const prior: RecordTrace[] = JSON.parse(read('opening', 'fills.json'));
  traces.push(...prior.filter((t) => t.arm === 'opening'));
  const durations = read('trapped', 'durations.csv')
    .trimEnd()
    .split('\n')
    .map((r) => r.split(','));
  const strategy = validationCandidate('smart-v22');
  const rates = { ...smartTenForwardObservation().fees, slippagePercent: '0.5' };
  const fee = units(rates.sellNetworkFeeXor);
  const poolRate = units(rates.sellSwapFeePercent);
  const panels = comparisonPanels('smart-ten-forward');
  return withTrappedLedger((run) =>
    withOpeningLedger((previous) => {
      const rows: (NonNullable<ReturnType<typeof attributeHours>> & {
        startUtc: string;
        scenario: string;
        arm: Arm;
      })[] = [];
      for (const market of [panels.older, panels.recent]) {
        for (const { index } of calendar(market).filter((c) => !c.phase)) {
          const review = launchReview(boundedMarket(market, index - PRIOR, index + 1), strategy, rates);
          if (review.rejection !== undefined) continue;
          const win = boundedMarket(market, index - PRIOR, index + HOURS);
          const startMs = market.timestamps[index];
          const startUtc = new Date(startMs).toISOString();
          for (const scenario of ['delay', 'delayHalf']) {
            const depth = scenario === 'delay' ? 100n : 50n;
            const reserve = (v: bigint) => (v * depth) / 100n;
            const ts = win.tokenReserves.slice(PRIOR).map(reserve);
            const xs = win.xorReserves.slice(PRIOR).map(reserve);
            for (const arm of ['control', 'opening', 'trapped'] as const) {
              const ref = traces.find((t) => t.startMs === startMs && t.scenario === scenario && t.arm === arm);
              assert(ref);
              const replay = (arm === 'opening' ? previous : run)(
                win,
                strategy,
                PRIOR,
                PRIOR + HOURS,
                rates,
                undefined,
                {
                  production: { grantHours: HOURS, quoteMinute: 0, inclusionMinutes: 60 },
                  exitDepthPercent: depth,
                  impactLimit: BigInt(review.impactLimit),
                  conservativeMarks: true,
                  fillSlippageBps: 50n,
                  opportunity: arm !== 'control',
                }
              );
              assert.deepEqual(replay.fills, ref.fills);
              assert.deepEqual(replay.failedFills, ref.failed);
              const d = attributeHours(
                replay,
                win.timestamps.slice(PRIOR),
                ts,
                (i, h) => quotedCredit('sell', h, xs[i], ts[i], poolRate, 50n),
                fee
              );
              const line = durations.find(([s, p, n, a]) => s === startUtc && p === '0' && n === scenario && a === arm);
              assert(line);
              assert.deepEqual(
                line.slice(4).map(Number),
                d
                  ? [1, Number(d.unresolved), d.hours * HOUR, d.zeroCredit * HOUR, 0, d.hours * HOUR]
                  : [0, 0, 0, 0, 0, 0]
              );
              if (d) rows.push({ startUtc, scenario, arm, ...d });
            }
          }
        }
      }
      return rows;
    })
  );
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  process.stdout.write(JSON.stringify(attributeStudy(), null, 2) + '\n');
