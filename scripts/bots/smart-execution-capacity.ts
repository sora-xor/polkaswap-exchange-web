/**
 * Necessary liquidity bound for clearing a whole position at one common pool price.
 * Offline only. Run after the execution study with the archived input directory fixed.
 * node --import tsx scripts/bots/smart-execution-capacity.ts > NEW_FILE.csv
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { comparisonPanels, smartTenForwardObservation } from './super-smart-compare';
import { panelDigest, units, xor } from './smart-validation-replay';
import { toCodec } from '@/features/bot-trading/amounts';

const SCALE = 10n ** 20n;
const steps = 25600n;

/** Fixed costs in XOR base units and fractional rates scaled by 10^20 (18 decimal places of percent precision). */
export interface CapacityCosts {
  buyFee: bigint;
  sellFee: bigint;
  buyRate: bigint;
  sellRate: bigint;
  slip: bigint;
}

/** A static preflight scenario. A repeat cannot split. Depth is the retained fraction in basis points. */
export interface CapacityProbe {
  x: bigint;
  t: bigint;
  base: bigint;
  preferred: bigint;
  costs: CapacityCosts;
  remainingBps: bigint;
  opening: boolean;
  retry: boolean;
}

/** Invert a downward rounded percentage debit, including the last fractional base unit. */
function beforeCharge(net: bigint, rate: bigint) {
  assert(net > 0n && rate >= 0n && rate < SCALE);
  return (net * SCALE + SCALE - rate - 1n) / (SCALE - rate);
}

/**
 * Each legal sale multiplies the token reserve by at most 20/19.
 * For n pieces, h=(20/19)^n−1, clearing Q requires Y >= Q/h. At invariant K and
 * a common pre-sale book the gross output is at most K h² / [Q(1+h)].
 * Ignore integer dust and per-leg restrictions optimistically. Round required K up.
 */
export function requiredInvariant(q: bigint, held: bigint, parts: 1 | 2 | 3, retry: boolean, costs: CapacityCosts) {
  assert(q > 0n && held > 0n && costs.buyFee >= 0n && costs.sellFee >= 0n && [1, 2, 3].includes(parts));
  const cover = q + costs.buyFee + (BigInt(parts) + (retry ? 1n : 0n)) * costs.sellFee;
  const gross = beforeCharge(beforeCharge(cover, costs.slip), costs.sellRate);
  const a = 20n ** BigInt(parts),
    b = 19n ** BigInt(parts);
  const d = (a - b) ** 2n;
  return (gross * held * a * b + d - 1n) / d;
}

/** Lower bound on units bought at the signed minimum, using exact directional fee rounding. */
export function minimumInventory(q: bigint, p: CapacityProbe) {
  const { buyRate, slip } = p.costs;
  assert(q >= 0n && p.x > 0n && p.t > 0n && buyRate >= 0n && buyRate < SCALE && slip >= 0n && slip < SCALE);
  const input = (q * (SCALE - buyRate)) / SCALE;
  return (((input * p.t) / (p.x + input)) * (SCALE - slip)) / SCALE;
}

/**
 * Upper bound on economic principal on the finest v22 grid. Required K is nondecreasing
 * in both units bought and total fee-inclusive principal, for each permitted leg count.
 * This is a rejection test. A positive bound never approves a transaction.
 */
export function capacityCeiling(p: CapacityProbe) {
  const { x, t, base, preferred, costs, remainingBps, retry } = p;
  assert(x > 0n && t > 0n && base >= 2n && preferred >= 0n && preferred <= base);
  assert(remainingBps >= 0n && remainingBps <= 10000n && costs.buyFee >= 0n && costs.sellFee >= 0n);
  const k = ((x * remainingBps) / 10000n) * ((t * remainingBps) / 10000n);
  const choices = p.opening ? ([1, 2, 3] as const) : ([1] as const);
  let lo = steps / 2n,
    hi = steps,
    ceiling = 0n;
  while (lo <= hi) {
    const j = (lo + hi) / 2n;
    const q = (base * j) / steps;
    const held = minimumInventory(q, p);
    if (q <= preferred && (!held || choices.some((n) => requiredInvariant(q, held, n, retry, costs) <= k))) {
      ceiling = q;
      lo = j + 1n;
    } else hi = j - 1n;
  }
  return ceiling >= 5n * (costs.buyFee + costs.sellFee) && minimumInventory(ceiling, p) > 0n ? ceiling : 0n;
}

/** Audit the original order book at each ordinary v22 buy. Do not replay a new trading policy. */
export function capacityAudit() {
  const folder = 'docs/reports/smart-execution/';
  const raw: {
    panel: 'older' | 'recent';
    startMs: number;
    scenario: string;
    arm: string;
    fills: { input: string; output: string; timestamp: number; side: string }[];
  }[] = JSON.parse(readFileSync(folder + 'fills.json', 'utf8'));
  const source = JSON.parse(readFileSync(folder + 'summary.json', 'utf8'));
  const panels = comparisonPanels('smart-ten-forward');
  const rates = { ...smartTenForwardObservation().fees, slippagePercent: '0.5' };
  assert.deepEqual(rates, source.rates);
  const rate = (percent: string) => BigInt(toCodec(percent, 18));
  const costs = {
    buyFee: units(rates.networkFeeXor),
    sellFee: units(rates.sellNetworkFeeXor),
    buyRate: rate(rates.swapFeePercent),
    sellRate: rate(rates.sellSwapFeePercent),
    slip: rate(rates.slippagePercent),
  };
  const lines = ['grantUtc,decisionUtc,lot,originalXor,depthPercent,retry,upperBoundXor'];
  for (const row of raw) {
    if (row.scenario !== 'direct' || row.arm !== 'control') continue;
    const market = panels[row.panel];
    assert.equal(panelDigest(market), source.hourly.find((h: { name: string }) => h.name === row.panel).sha256);
    for (const [j, f] of row.fills.filter((f) => f.side === 'buy').entries()) {
      const index = market.timestamps.indexOf(f.timestamp);
      assert(index >= 0);
      for (const depth of [100, 50, 25, 14, 10]) {
        for (const retry of [false, true]) {
          const p = {
            x: market.xorReserves[index],
            t: market.tokenReserves[index],
            base: units('2'),
            preferred: units(f.input),
            costs,
            opening: j === 0,
            remainingBps: BigInt(depth) * 100n,
            retry,
          };
          assert.equal(minimumInventory(p.preferred, p), units(f.output));
          lines.push(
            [
              new Date(row.startMs).toISOString(),
              new Date(f.timestamp).toISOString(),
              j + 1,
              f.input,
              depth,
              retry,
              xor(capacityCeiling(p)),
            ].join(',')
          );
        }
      }
    }
  }
  assert.equal(lines.length, 191);
  return lines.join('\n') + '\n';
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.stdout.write(capacityAudit());
