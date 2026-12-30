// @vitest-environment node
/** Reprice the saved orders and recompute all scores from the development archives. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { priceCohortOrder } from '../../../../scripts/bots/smart-cohort-book';
import type { carryStudy } from '../../../../scripts/bots/smart-cohort-carry';
import type { phaseComparison } from '../../../../scripts/bots/smart-cohort-phase';
import { cohortReport } from '../../../../scripts/bots/smart-cohort-report';
import { cohortSchedules, type cohortStudy } from '../../../../scripts/bots/smart-cohort-study';
import { units } from '../../../../scripts/bots/smart-validation-replay';

const folder = 'docs/reports/smart-cohort/';
const read = (path: string) => JSON.parse(readFileSync(folder + path + '.json', 'utf8'));
type Pair = ReturnType<typeof cohortStudy>;

it('rebuilds every scheduled comparison from paired receipts and keeps the diagnostic ineligible', () => {
  const report = cohortReport(folder + 'paired', folder + 'fixed');
  expect(report).toEqual(read('summary'));
  expect(report).toMatchObject({
    scenarios: 81,
    controls: 61,
    primary: 24,
    qualifies: false,
    spread: { passes: 0 },
    exploratory: { eligible: false },
  });
  expect(report.all.fixed).toMatchObject({
    paths: 2520,
    accepted: 1800,
    filledWallets: 288,
    newlyIdleAfterFees: 308,
    newlyIdleAfterFill: 71,
    fixedTiming: { pathsPerRank: 336 },
  });
  expect(report.all.sync.offers.confirmed).toBe(2828);
  expect(report.all.spread.offers.confirmed).toBe(0);
  expect(report.all.fixed.offers.confirmed).toBe(2644);
}, 30000);

it('recomputes the persistence stress separately and checks all matching calendar phases', () => {
  const report = cohortReport(folder + 'carry');
  expect(report).toEqual(read('persistence'));
  expect(report).toMatchObject({
    scenarios: 60,
    controls: 0,
    primary: 24,
    replenishment: 'changedReserves',
    qualifies: false,
  });
}, 30000);

it('reproduces each signature and settlement from its recorded reserves at exact integer precision', () => {
  const { rates } = JSON.parse(readFileSync('docs/reports/smart-execution/summary.json', 'utf8'));
  let receipts = 0;
  for (const s of cohortSchedules()) {
    const p: Pair = read('paired/' + s.name);
    const f: ReturnType<typeof phaseComparison> = read('fixed/' + s.name);
    const all = [...p.sync, ...p.spread, ...f.fixed.outcomes];
    if (s.primary || s.isolated || s.calendar === 'daily' || (s.calendar === 'quarter' && s.users === 5)) {
      const stress: ReturnType<typeof carryStudy> = read('carry/' + s.name);
      for (const arm of [stress.sync, stress.spread, stress.fixed]) all.push(...arm.outcomes);
    }
    for (const { rows, traces } of all) {
      const balances = rows.map(() => ({ beforeFees: 0n, inventory: 0n, network: 0n }));
      for (const r of traces) {
        receipts++;
        const order = {
          kind: 'order',
          at: r.quotedAt,
          side: r.side,
          minimum: BigInt(r.minimum),
          input: BigInt(r.input),
          fee: BigInt(r.fee),
          sold: BigInt(r.sold),
        } as const;
        const basis = { depth: s.depth, sellRate: units(rates.sellSwapFeePercent) };
        assert.equal(order.fee, units(r.side === 'sell' ? rates.sellNetworkFeeXor : rates.networkFeeXor));
        const quote = priceCohortOrder({ x: BigInt(r.quoteX), t: BigInt(r.quoteT) }, order, { ...basis, haircut: 50 });
        assert.equal(quote.output, order.minimum);
        if (r.status === 'pending') {
          assert.equal(r.inclusionX, '');
          assert.equal(r.inclusionT, '');
          continue;
        }
        assert(r.due <= Date.UTC(2026, 11, 16, 6));
        const settled = priceCohortOrder({ x: BigInt(r.inclusionX), t: BigInt(r.inclusionT) }, order, {
          ...basis,
          haircut: s.haircut,
        });
        assert.equal(settled.filled ? 'filled' : 'failed', r.status);
        assert.equal(r.output, settled.filled ? String(settled.output) : null);
        const book = balances[r.wallet];
        book.network += order.fee;
        if (!settled.filled) continue;
        if (r.side === 'buy') {
          book.beforeFees -= order.input;
          book.inventory += settled.output;
        } else {
          // Inputs to the book are net on buys. Add sale pool fees back
          // once to derive the matching pre-fee balance from actual credits.
          const poolFee = settled.gross - (settled.gross * (10n ** 20n - basis.sellRate)) / 10n ** 20n;
          book.beforeFees += settled.output + poolFee;
          book.inventory -= order.input;
          assert(book.inventory >= 0n);
        }
      }
      for (const r of rows) {
        const book = balances[r.wallet];
        assert.equal(book.inventory > 0n, r.open);
        assert(book.network <= units(r.feesXor) && book.network <= units('2'));
        assert.equal(book.beforeFees - units(r.feesXor), units(r.cashXor));
      }
    }
  }
  expect(receipts).toBe(16954);
}, 30000);
