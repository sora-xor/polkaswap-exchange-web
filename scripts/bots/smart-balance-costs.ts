/** Post-score diagnostic only. Run smart-balance-costs.ts FORKS_JSON > costs.json.
 * No hindsight quote or fee adjustment from this module enters a decision. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { salePortion, stressedExitFloor } from '@/features/bot-trading/quote-target';
import type { balanceForks } from './smart-balance-forks';
import { quotedCredit } from './smart-cadence-audit';
import { HOUR, panelDigest, units, xor } from './smart-validation-replay';
import { comparisonPanels, smartTenForwardObservation } from './super-smart-compare';

type State = {
  cash: bigint;
  held: bigint;
  original: bigint;
  stressed: bigint;
  fee: bigint;
  misses: bigint;
  hoursLeft: number;
};

/** Freeze the actual post-miss state. Bound the single-sale opportunity
 * set if the account incurs no more costs until its next signature. The
 * timed premium, remaining budget and other checks can only narrow it.
 * Require both guaranteed profit and the full signed credit at inclusion. */
export function retryWindow(s: State, book: (hoursAfterMiss: number) => { t: bigint; credit: bigint }) {
  assert(
    s.original > s.held &&
      s.held > 0n &&
      s.fee > 0n &&
      s.misses > 0n &&
      s.stressed > 0n &&
      Number.isSafeInteger(s.hoursLeft) &&
      s.hoursLeft > 0
  );
  const paid = s.fee * s.misses;
  const floor = salePortion(s.stressed, s.held, s.original) + s.fee + paid;
  const profit = 1n + s.fee - s.cash;
  const need = floor > profit ? floor : profit;
  let capacity = 0,
    qualified = 0,
    survived = 0,
    withoutPriorFees = 0;
  let first: number | null = null,
    best: bigint | null = null;
  for (let h = 1; h + 1 < s.hoursLeft; h++) {
    const bid = book(h);
    if (bid.t < 19n * s.held) continue;
    capacity++;
    if (bid.credit >= need) qualified++;
    if (book(h + 1).credit < bid.credit) continue;
    const margin = bid.credit - need;
    if (best === null || margin > best) best = margin;
    if (margin + paid >= 0n) withoutPriorFees++;
    if (margin < 0n) continue;
    survived++;
    first ??= h + 1;
  }
  return {
    paidXor: xor(paid),
    floorXor: xor(floor),
    profitXor: xor(profit),
    hoursLeft: s.hoursLeft,
    capacity,
    qualified,
    survived,
    withoutPriorFees,
    firstReceiptHours: first,
    bestMarginXor: best === null ? null : xor(best),
  };
}

/** Reprice all recorded remainder misses on the same depleted hourly
 * books. Waiving only the previously charged balance fees is an accounting
 * sensitivity on the frozen state, never a simulated trading policy. */
export function balanceCosts(data: ReturnType<typeof balanceForks>) {
  const { older, recent } = comparisonPanels('smart-ten-forward');
  assert.equal(panelDigest(older), '25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9');
  assert.equal(panelDigest(recent), '15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd');
  assert.equal(recent.timestamps.at(-1), Date.UTC(2026, 11, 16, 6));
  const rates = smartTenForwardObservation().fees;
  const buyFee = units(rates.networkFeeXor),
    fee = units(rates.sellNetworkFeeXor ?? rates.networkFeeXor);
  const sell = units(rates.sellSwapFeePercent);
  assert.deepEqual(
    data.map((d) => d.depth),
    [25, 33]
  );
  return data.flatMap(({ depth, rows }) =>
    rows.flatMap((r) => {
      assert(r.panel === 'older' || r.panel === 'recent');
      const market = r.panel === 'older' ? older : recent;
      const start = market.timestamps.indexOf(r.at);
      const original = units(r.heldDai),
        basis = units(r.basisXor);
      const stressed = stressedExitFloor(basis - buyFee, buyFee);
      const end = r.remainingMs / HOUR;
      assert(start >= 0 && Number.isSafeInteger(end) && start + end <= market.timestamps.length);
      return (['base', 'alternative', 'selected'] as const).flatMap((arm) =>
        (['ordinary', 'stress'] as const).flatMap((mode) => {
          const out = r[arm][mode];
          let misses = 0n,
            number = 0;
          return out.attempts.flatMap((step) => {
            if (step.state === 'filled') misses = 0n;
            if (!step.balance || !(step.state === 'forced miss' || step.state === 'paid miss')) return [];
            misses++;
            number++;
            const hour = step.hour + 1,
              held = units(step.heldDai),
              sold = original - held;
            const book = (after: number) => {
              const i = start + hour + after;
              assert(i < start + end);
              const x = (market.xorReserves[i] * BigInt(depth)) / 100n,
                t = (market.tokenReserves[i] * BigInt(depth)) / 100n;
              return { t: t + sold, credit: quotedCredit('sell', held, (x * t) / (t + sold), t + sold, sell, 50n) };
            };
            if (step.inputDai === step.heldDai) assert.equal(xor(book(0).credit), step.inclusionXor);
            const state = { cash: units(step.cashXor), held, original, stressed, fee, misses, hoursLeft: end - hour };
            return [
              {
                depth,
                arm,
                mode,
                startMs: r.startMs,
                at: r.at,
                missAt: r.at + hour * HOUR,
                number,
                closed: out.closed,
                profitable: out.profit,
                ...retryWindow(state, book),
              },
            ];
          });
        })
      );
    })
  );
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 3);
  console.log(JSON.stringify(balanceCosts(JSON.parse(readFileSync(process.argv[2], 'utf8'))), null, 2));
}
