/**
 * Independent ex-post audit. Never import this module into a timing decision.
 * node --import tsx scripts/bots/smart-cadence-audit.ts > NEW_FILE.json
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import type { QuantFill, QuantFailedFill } from '@/features/bot-trading/quant-loop';
import { toCodec } from '@/features/bot-trading/amounts';
import type { CadenceEvent } from './smart-cadence-rule';
import { comparisonPanels, smartTenForwardObservation } from './super-smart-compare';
import { HOUR, HOURS, panelDigest, units, xor } from './smart-validation-replay';

const RATE = 10n ** 20n;
const root = 'docs/reports/smart-cadence/';
const tests = ['delay', 'delayHalf', 'delayHeadroom', 'mixed'];
interface Trace {
  arm: 'control' | 'cadence';
  panel: 'older' | 'recent';
  startMs: number;
  scenario: string;
  events?: CadenceEvent[];
  fills: QuantFill[];
  failed: QuantFailedFill[];
  heldDai: string;
}

/** Reconstruct spendable cash without double charging pool costs already embedded in swap outputs. */
export function cashFlows(trace: Pick<Trace, 'fills' | 'failed' | 'heldDai'>) {
  let buys = 0n,
    sales = 0n,
    fees = 0n,
    failedFees = 0n,
    held = 0n;
  for (const f of trace.fills) {
    fees += units(f.fee);
    if (f.side === 'buy') {
      buys += units(f.input);
      held += units(f.output);
    } else {
      sales += units(f.output);
      held -= units(f.input);
      assert(held >= 0n);
    }
  }
  for (const f of trace.failed) failedFees += units(f.fee);
  assert.equal(held, units(trace.heldDai));
  return { buys, sales, fees, failedFees, cash: sales - buys - fees - failedFees };
}

/** Reprice the exact proposed input on one known pool. Do not chain hypothetical fills together. */
export function quotedCredit(
  side: CadenceEvent['side'],
  amount: bigint,
  x: bigint,
  t: bigint,
  poolRate: bigint,
  haircutBps: bigint
) {
  assert(
    x > 0n && t > 0n && amount > 0n && poolRate >= 0n && poolRate < RATE && haircutBps >= 0n && haircutBps <= 10000n
  );
  const charge = (v: bigint) => (v * (RATE - poolRate)) / RATE;
  const paid = side === 'buy' ? charge(amount) : amount;
  const gross = side === 'buy' ? (paid * t) / (x + paid) : (paid * x) / (t + paid);
  const afterPool = side === 'buy' ? gross : charge(gross);
  return (afterPool * (10000n - haircutBps)) / 10000n;
}

/** Verify all submitted terms, then value each deferred quote independently at its hypothetical inclusion. */
export function cadenceAudit() {
  const file = readFileSync(root + 'fills.json');
  assert.equal(
    createHash('sha256').update(file).digest('hex'),
    '3a8539d47c941c2129c568adf441372346812c2dfe4f95173370289e8058ff0a'
  );
  const traces: Trace[] = JSON.parse(file.toString());
  const panels = comparisonPanels('smart-ten-forward');
  assert.equal(panelDigest(panels.older), '25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9');
  assert.equal(panelDigest(panels.recent), '15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd');
  const costs = smartTenForwardObservation().fees;
  const csv = readFileSync(root + 'grants.csv', 'utf8')
    .trimEnd()
    .split('\n')
    .slice(1)
    .map((line) => line.split(','));
  const cash = new Map(csv.filter((row) => row[2] === '0').map((row) => [[row[0], row[3], row[4]].join(','), row[6]]));
  return tests.map((scenario) => {
    const rows = traces.filter((t) => t.scenario === scenario);
    const totals = (arm: Trace['arm']) => {
      const entries = rows
        .filter((t) => t.arm === arm)
        .map((t) => {
          const flows = cashFlows(t);
          assert.equal(xor(flows.cash), cash.get([new Date(t.startMs).toISOString(), scenario, arm].join(',')));
          return flows;
        });
      assert.equal(entries.length, 10);
      const sum = (field: keyof ReturnType<typeof cashFlows>) => xor(entries.reduce((n, r) => n + r[field], 0n));
      return {
        buys: sum('buys'),
        sales: sum('sales'),
        fees: sum('fees'),
        failedFees: sum('failedFees'),
        cash: sum('cash'),
      };
    };
    const observations = rows
      .filter((t) => t.arm === 'cadence')
      .flatMap((t) => {
        assert(t.events && !t.fills.some((f) => f.partial), 'Requires non-staged fills');
        const panel = panels[t.panel];
        const receipts = new Map([...t.fills, ...t.failed].map((f) => [f.quotedAt, f]));
        const seen = new Set<number>();
        const values = t.events.map((e) => {
          assert(!seen.has(e.at));
          seen.add(e.at);
          const delay = scenario === 'mixed' && Math.floor(e.at / (24 * HOUR)) % 2 === 1 ? 0 : HOUR;
          const inclusion = e.at + delay;
          const depth = e.side === 'sell' && scenario === 'delayHalf' ? 2n : 1n;
          const rate = BigInt(toCodec(e.side === 'sell' ? costs.sellSwapFeePercent : costs.swapFeePercent, 18));
          const credit = (at: number, bps: bigint) => {
            const i = panel.timestamps.indexOf(at);
            assert(i >= 0 && at >= t.startMs && at < t.startMs + HOURS * HOUR);
            return quotedCredit(
              e.side,
              BigInt(e.input),
              panel.xorReserves[i] / depth,
              panel.tokenReserves[i] / depth,
              rate,
              bps
            );
          };
          assert.equal(credit(e.at, 50n), BigInt(e.minimum));
          const amount =
            inclusion < t.startMs + HOURS * HOUR
              ? credit(inclusion, scenario === 'delayHeadroom' ? 25n : 50n)
              : undefined;
          const status = amount === undefined ? 'pending' : amount < BigInt(e.minimum) ? 'failed' : 'filled';
          const receipt = receipts.get(e.at);
          if (e.action === 'wait' || status === 'pending') assert(!receipt);
          else {
            assert(receipt);
            receipts.delete(e.at);
            assert.equal(receipt.timestamp, inclusion);
            assert.equal(receipt.side, e.side);
            assert.equal(units(receipt.fee), BigInt(e.fee));
            if ('reason' in receipt) {
              assert.equal(receipt.reason, 'slippage');
              assert.equal(status, 'failed');
            } else {
              assert.equal(status, 'filled');
              assert.equal(units(receipt.input), BigInt(e.input));
              assert.equal(units(receipt.output), amount);
            }
          }
          const originalSale =
            e.originalTarget === undefined ? undefined : BigInt(e.minimum) >= BigInt(e.originalTarget);
          const resized = e.preferred === undefined ? undefined : BigInt(e.preferred) > BigInt(e.input);
          return {
            start: new Date(t.startMs).toISOString(),
            quote: new Date(e.at).toISOString(),
            side: e.side,
            action: e.action,
            originalSale,
            resized,
            status,
          };
        });
        assert.equal(receipts.size, 0);
        return values;
      });
    return { scenario, control: totals('control'), cadence: totals('cadence'), observations };
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  process.stdout.write(JSON.stringify(cadenceAudit(), null, 2) + '\n');
