/** Post-score only. Distinguish protected partial signatures from ordinary
 * retries, even on a failed order with no partial fill record.
 * Run smart-replacement-coverage.ts > coverage.json in the replay snapshot.
 */
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { quotedCredit } from './smart-cadence-audit';
import { GrantHistory } from './smart-latency-history';
import type { OpportunityEvent } from './smart-opportunity-rule';
import { withReplacementLedger } from './smart-replacement-ledger';
import {
  boundedMarket,
  calendar,
  HOUR,
  HOURS,
  panelDigest,
  PRIOR,
  units,
  xor,
  validationCandidate,
} from './smart-validation-replay';
import { comparisonPanels, smartTenForwardObservation } from './super-smart-compare';
import { launchReview } from './super-smart-forward';

type Run = Parameters<Parameters<typeof withReplacementLedger>[0]>[0];
type Offer = { at: number; partial: boolean; blocked: boolean; credit: bigint };
type Event = OpportunityEvent & { calibration?: unknown; forecastMs?: number };

/** Assign one reason per retry. The pre-signing observation identifies a
 * partial sale whether or not it subsequently receives a fill.
 */
export function protectionReason(
  hours: number,
  partial: boolean,
  remainder: boolean,
  input: bigint,
  t: bigint,
  ordinary: bigint,
  eligible: boolean
) {
  assert(Number.isSafeInteger(hours) && hours > 0 && input > 0n && t > 0n && ordinary > 0n && ordinary <= 500n);
  if (hours <= 6) return 'expiry';
  if (partial) return 'partial';
  if (remainder) return 'remainder';
  if (input * 10000n > ordinary * (input + t)) return 'impact';
  return eligible ? 'eligible' : 'other';
}

type Leg = { input: bigint; sold: bigint; rate: bigint; depth: bigint };

/** Replay the original depletion before pricing the remaining DAI. Apply the
 * historical shock to the reserves first. A prior partial sale is a fixed
 * token input and must not scale with the shock.
 */
export function remainingCredit(leg: Leg, x: bigint, t: bigint) {
  assert(x > 0n && t > 0n && leg.depth > 0n && leg.depth <= 100n && leg.input > 0n && leg.sold >= 0n);
  const a = (x * leg.depth) / 100n,
    b = (t * leg.depth) / 100n;
  assert(a > 0n && b > 0n);
  return quotedCredit('sell', leg.input, (a * b) / (b + leg.sold), b + leg.sold, leg.rate, 50n);
}

/** Exploratory comparison only. Transport the one-hour moves at the same UTC
 * hour on previous days, with follow-up strictly before the first paid miss.
 * The function can access only the 503 books through the signing timestamp.
 */
export function signedRisk(
  leg: Leg,
  xs: readonly bigint[],
  ts: readonly bigint[],
  minimum: bigint,
  gap: number,
  lag: number
) {
  assert(xs.length === 503 && ts.length === 503 && xs.every((x) => x > 0n) && ts.every((t) => t > 0n));
  assert(Number.isSafeInteger(gap) && gap > 0 && Number.isSafeInteger(lag) && lag >= 0 && lag <= HOUR);
  assert.equal(remainingCredit(leg, xs[502], ts[502]), minimum);
  let days = 0,
    misses = 0;
  for (let i = 502 - 24; i >= 0; i -= 24) {
    if (i + 1 >= 502 - gap) continue;
    const x = (xs[502] * xs[i + 1]) / xs[i],
      t = (ts[502] * ts[i + 1]) / ts[i];
    if (remainingCredit(leg, x, t) < minimum) misses++;
    days++;
  }
  const odds = (ms: number) =>
    days ? Number((10000n * (BigInt(days * HOUR) - BigInt(misses * ms))) / BigInt(days * HOUR)) : null;
  return { days, misses, lag, fillBps: odds(lag), delayedBps: odds(HOUR) };
}

/** Keep multiple approvals in the same market hour from dominating the diagnostic. */
export function gradeSignatures(rows: readonly { at: number; status: string; risk: ReturnType<typeof signedRisk> }[]) {
  const observed = rows.filter((r) => r.risk.fillBps !== null && ['filled', 'failed'].includes(r.status));
  if (!observed.length) return null;
  const groups = [...Map.groupBy(observed, (r) => r.at).values()];
  const avg = (f: (r: (typeof observed)[number]) => number) =>
    groups.reduce((s, g) => s + g.reduce((v, r) => v + f(r), 0) / g.length, 0) / groups.length;
  const y = (r: (typeof observed)[number]) => Number(r.status === 'filled');
  return {
    orders: observed.length,
    hours: groups.length,
    observed: avg(y),
    predicted: avg((r) => r.risk.fillBps! / 10000),
    brier: avg((r) => (r.risk.fillBps! / 10000 - y(r)) ** 2),
    delayedBrier: avg((r) => (r.risk.delayedBps! / 10000 - y(r)) ** 2),
  };
}

/** Audit the same independent histories and approved calendar as the depth
 * check. Inspect orders at signing and read the outcome from the receipt.
 */
export function replacementCoverage() {
  const panels = comparisonPanels('smart-ten-forward');
  assert.equal(panelDigest(panels.older), '25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9');
  assert.equal(panelDigest(panels.recent), '15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd');
  const rates = { ...smartTenForwardObservation().fees, slippagePercent: '0.5' };
  const strategy = validationCandidate('smart-v22');
  const launches = Object.entries(panels)
    .filter(([key]) => key === 'older' || key === 'recent')
    .flatMap(([panel, m]) =>
      calendar(m).flatMap(({ index, phase }) => {
        const check = launchReview(boundedMarket(m, index - PRIOR, index + 1), strategy, rates);
        if (check.rejection !== undefined) return [];
        return [
          {
            panel,
            phase,
            start: m.timestamps[index],
            market: boundedMarket(m, index - PRIOR, index + HOURS),
            limit: BigInt(check.impactLimit),
          },
        ];
      })
    );
  assert.equal(launches.length, 117);
  return withReplacementLedger((run: Run) =>
    [25, 33, 50, 75, 100].map((depth) => {
      const history = new GrantHistory();
      const rows = launches.flatMap(({ panel, phase, start, market, limit }) => {
        const chain = history.open(panel, phase, 'depth' + depth, start);
        const events: Event[] = [],
          targets: Offer[] = [];
        const options = {
          production: { grantHours: HOURS, quoteMinute: 0, inclusionMinutes: 60 } as const,
          fillSlippageBps: 50n,
          exitDepthPercent: BigInt(depth),
          impactLimit: limit,
          opportunity: true,
          conservativeMarks: true,
          bidObservations: chain.history,
          observeOpportunity: (e: Event) => events.push(e),
          observeReplacement: (e: Offer) => targets.push(e),
        };
        const result = run(market, strategy, PRIOR, PRIOR + HOURS, rates, undefined, options);
        chain.close(result);
        const receipts = [...result.fills, ...(result.failedFills ?? [])];
        return events.flatMap((e) => {
          if (e.side !== 'sell') return [];
          const prior = receipts.filter((r) => r.timestamp < e.at).sort((a, b) => a.timestamp - b.timestamp);
          const last = prior.at(-1);
          if (!last || last.side !== 'sell' || !('reason' in last)) return [];
          const buy = prior.findLast((r) => r.side === 'buy' && !('reason' in r));
          assert(buy);
          const remainder = prior.some((r) => r.timestamp > buy.timestamp && r.side === 'sell' && !('reason' in r));
          const target = targets.find((r) => r.at === e.at);
          assert(target && !target.blocked && target.credit === BigInt(e.minimum));
          const i = market.timestamps.indexOf(e.at);
          assert(i >= PRIOR);
          const t = (market.tokenReserves[i] * BigInt(depth)) / 100n;
          const hours = (start + HOURS * HOUR - e.at) / HOUR;
          const reason = protectionReason(
            hours,
            target.partial,
            remainder,
            BigInt(e.input),
            t,
            limit > 5n ? 500n : 100n * limit,
            !!e.calibration
          );
          assert.equal(!!e.calibration, reason === 'eligible');
          const sold = prior.reduce(
            (n, r) => (r.timestamp > buy.timestamp && r.side === 'sell' && !('reason' in r) ? n + units(r.input) : n),
            0n
          );
          const first = prior.find((r) => r.timestamp > buy.timestamp && r.side === 'sell' && 'reason' in r);
          assert(first?.quotedAt !== undefined && e.forecastMs !== undefined);
          const leg = { input: BigInt(e.input), sold, depth: BigInt(depth), rate: units(rates.sellSwapFeePercent) };
          const risk = signedRisk(
            leg,
            market.xorReserves.slice(i - 502, i + 1),
            market.tokenReserves.slice(i - 502, i + 1),
            BigInt(e.minimum),
            (e.at - first.quotedAt) / HOUR,
            e.forecastMs
          );
          const receipt = receipts.find((r) => r.quotedAt === e.at);
          assert.equal(!!receipt, e.action === 'submit' && hours > 1);
          if (receipt) {
            const gross = remainingCredit(leg, market.xorReserves[i + 1], market.tokenReserves[i + 1]);
            assert.equal('reason' in receipt, gross < BigInt(e.minimum));
            if (!('reason' in receipt)) assert.equal(units(receipt.output), gross);
          }
          const status =
            e.action === 'wait' ? 'wait' : !receipt ? 'pending' : 'reason' in receipt ? 'failed' : 'filled';
          return [
            {
              start,
              phase,
              at: e.at,
              hours,
              reason,
              status,
              partial: target.partial,
              remainder,
              risk,
              chargedXor: receipt ? xor(units(receipt.fee)) : '0',
            },
          ];
        });
      });
      const counts = Object.fromEntries(
        [...Map.groupBy(rows, (r) => r.reason)].map(([reason, g]) => {
          const failed = g.filter((r) => r.status === 'failed');
          return [
            reason,
            {
              signature: gradeSignatures(g),
              orders: g.length,
              failures: failed.length,
              failedHours: new Set(failed.map((r) => r.at)).size,
              feesOnFailuresXor: xor(failed.reduce((s, r) => s + units(r.chargedXor), 0n)),
            },
          ];
        })
      );
      return { depth, counts, rows };
    })
  );
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 2);
  console.log(JSON.stringify(replacementCoverage(), null, 2));
}
