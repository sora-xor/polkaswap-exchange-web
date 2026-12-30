/** Post-score diagnostics only. Rebuild signed terms before inspecting any subsequent prices. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { bidImpactLimit } from '@/features/bot-trading/quote-target';
import { quotedCredit } from './smart-cadence-audit';
import {
  boundedMarket,
  HOUR,
  HOURS,
  PRIOR,
  panelDigest,
  units,
  validationCandidate,
  xor,
} from './smart-validation-replay';
import { comparisonPanels, smartTenForwardObservation } from './super-smart-compare';
import { launchReview } from './super-smart-forward';
import { type WaitOpening, waitAdvantage, actionValue } from './smart-wait-rule';
import type { RecoveryTerms } from './smart-recovery-model';

type Book = { x: bigint; t: bigint };
type Trace = {
  startMs: number;
  panel: 'older' | 'recent';
  phase: number;
  scenario: string;
  decisions: ({ action: string } | WaitOpening)[];
};
const rate = 10n ** 20n;

/** Price independently with signed quotes and accumulate cash changes one timestamp at a time.
 * Reconcile the path against the event-weighted calculation used during selection.
 */
export function verifyAction(
  books: Book[],
  q: bigint,
  target: bigint,
  terms: RecoveryTerms,
  start: 0 | 1,
  lag: 0 | 1,
  depth: 1n | 2n
) {
  const { costs: c } = terms;
  assert.equal(c.slip, rate / 200n);
  const deltas = Array<bigint>(25).fill(0n);
  const buy = (i: number, slip = 50n) => quotedCredit('buy', q, books[i].x, books[i].t, c.buyRate, slip);
  const input = q - (q * c.buyRate + rate - 1n) / rate;
  const limit = terms.limitBps * BigInt(bidImpactLimit('smart-v22', q, c.buyFee + c.sellFee));
  const allowed = input * 1000000n <= (books[start].x + input) * limit;
  let state: ReturnType<typeof actionValue>['state'] = 'idle';
  if (allowed && (!start || terms.remainingMs > 25 * HOUR) && buy(start) >= target && buy(start, 0n) <= terms.lotCap) {
    const b = start + lag,
      held = buy(b);
    deltas[b] -= c.buyFee;
    if (held < buy(start)) state = 'stale';
    else {
      state = 'held';
      deltas[b] -= q;
      const sell = (i: number) => quotedCredit('sell', held, books[i].x / depth, books[i].t / depth, c.sellRate, 50n);
      if (held <= terms.lotCap)
        for (let i = b + 1; i <= 24 - lag; i++) {
          if (held * 19n > books[i].t / depth || sell(i) + deltas[b] <= c.sellFee) continue;
          deltas[i + lag] -= c.sellFee;
          if (sell(i + lag) < sell(i)) state = 'failedSale';
          else {
            state = 'sold';
            deltas[i + lag] += sell(i + lag);
          }
          break;
        }
    }
  }
  let cash = 0n,
    area = 0n;
  for (const delta of deltas) {
    cash += delta;
    area += cash;
  }
  const value = { cash, area, state, failures: Number(state === 'failedSale' || state === 'stale') };
  assert.deepEqual(value, actionValue(books, q, target, terms, start, lag, depth));
  return value;
}

/** Recreate the selected analogues and audit the forecast separately from realized 24-hour paths. */
export function waitOutcomes() {
  const panels = comparisonPanels('smart-ten-forward');
  assert.equal(panelDigest(panels.older), '25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9');
  assert.equal(panelDigest(panels.recent), '15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd');
  const { fees } = smartTenForwardObservation();
  const strategy = validationCandidate('smart-v22');
  const costs = {
    buyFee: units(fees.networkFeeXor),
    sellFee: units(fees.sellNetworkFeeXor),
    buyRate: units(fees.swapFeePercent),
    sellRate: units(fees.sellSwapFeePercent),
    slip: rate / 200n,
  };
  const traces: Trace[] = JSON.parse(readFileSync('docs/reports/smart-wait/fills.json', 'utf8'));
  const limits = new Map<number, bigint>();
  return ['direct', 'delay', 'delayHalf'].map((scenario) => {
    const scheduled = traces.filter((t) => t.scenario === scenario);
    assert.equal(scheduled.length, 117);
    const quotes = scheduled.flatMap((t) => {
      const m = panels[t.panel],
        base = m.timestamps.indexOf(t.startMs);
      assert(base >= PRIOR && base + HOURS <= m.timestamps.length && m.asset.decimals === 18);
      return t.decisions.flatMap((d) => {
        if (!('waiting' in d) || !d.waiting) return [];
        const at = m.timestamps.indexOf(d.at),
          q = BigInt(d.input),
          target = BigInt(d.target!);
        assert(at >= base && at + 24 < base + HOURS && !d.alternative);
        const pool = (i: number) => ({ x: m.xorReserves[i], t: m.tokenReserves[i] });
        if (!limits.has(t.startMs)) {
          const check = launchReview(boundedMarket(m, base - PRIOR, base + 1), strategy, {
            ...fees,
            slippagePercent: '0.5',
          });
          assert(check.rejection === undefined);
          limits.set(t.startMs, BigInt(check.impactLimit) * 100n);
        }
        const terms: RecoveryTerms = {
          ...pool(at),
          costs,
          available: units('2'),
          ceiling: q,
          maximum: units(strategy.amount),
          lotCap: ((10n * 10n ** 36n * 10n ** 36n) / m.closeUnits[base] + 10n ** 18n - 1n) / 10n ** 18n,
          opening: true,
          gain: 0n,
          limitBps: limits.get(t.startMs)!,
          remainingMs: (base + HOURS - at) * HOUR,
        };
        const previous = Array.from({ length: 503 }, (_, k) => {
          const { x, t } = pool(at - 502 + k);
          return quotedCredit('buy', q, x, t, costs.buyRate, 50n);
        });
        const [a, b] = previous.slice(-2);
        assert.equal(b, BigInt(d.minimum));
        assert.equal(a, BigInt(d.prior));
        assert(a !== b);
        const offsets: number[] = [];
        for (let j = 1; j <= 477; j++) {
          const left = previous[j] * a,
            right = previous[j - 1] * b;
          if (b > a ? left < right : left > right) continue;
          offsets.push(502 - j);
          j += 25;
        }
        assert.deepEqual(offsets, d.waiting.offsets);
        const pair = (books: Book[], lag: 0 | 1, depth: 1n | 2n) => ({
          now: verifyAction(books, q, target, terms, 0, lag, depth),
          later: verifyAction(books, q, target, terms, 1, lag, depth),
        });
        for (const depth of [1n, 2n] as const) {
          const signals = offsets.map((offset) => {
            const origin = pool(at - offset);
            assert(at - offset + 24 < at);
            const books = Array.from({ length: 25 }, (_, k) => {
              const shock = pool(at - offset + k);
              return { x: (terms.x * shock.x) / origin.x, t: (terms.t * shock.t) / origin.t };
            });
            return { instant: pair(books, 0, depth), delayed: pair(books, 1, depth) };
          });
          assert.deepEqual(
            waitAdvantage(signals, d.estimateMs, costs.buyFee),
            depth === 1n ? d.waiting.full : d.waiting.half
          );
        }
        // From here onward the analysis observes actual future books for attribution only.
        const observed = Array.from({ length: 25 }, (_, j) => pool(at + j));
        const { now, later } = pair(observed, scenario === 'direct' ? 0 : 1, scenario === 'delayHalf' ? 2n : 1n);
        return [
          {
            startUtc: new Date(t.startMs).toISOString(),
            phase: t.phase,
            atUtc: new Date(d.at).toISOString(),
            inputs: offsets.length,
            previousVote: d.confirm!.reason,
            submit: d.admitted,
            principalXor: xor(q),
            now: now.state,
            later: later.state,
            nowCashXor: xor(now.cash),
            laterCashXor: xor(later.cash),
            costOfWaitXor: xor(now.cash - later.cash),
            costOfWaitXorHours: xor(now.area - later.area),
          },
        ];
      });
    });
    return { scenario, quotes };
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 2);
  process.stdout.write(JSON.stringify(waitOutcomes(), null, 2) + '\n');
}
