// @vitest-environment node
/** Independent small-integer examples for the post-score whole-sale opportunity bound. */
import { describe, expect, it } from 'vitest';
import { availabilityReport, saleAvailability } from '../../../../scripts/bots/smart-patience-availability';

const costs = { principal: 95n, buyFee: 2n, saleFee: 3n, saleRate: 0n };
// At the 5% boundary 1 DAI unit yields floor(x/20), then the signed 50 bp haircut.
const pool = (gross: bigint) => ({ x: 20n * gross, t: 19n });
const purchase = pool(900n);
describe('whole-sale availability after a purchase', () => {
  it('counts each remaining lot once per calendar even with multiple possible hours', () => {
    const report = availabilityReport();
    expect(report.map((r) => r.scenario)).toEqual(['delay', 'delayHalf']);
    for (const row of report) {
      expect(row.daily.accepted).toBe(117);
      expect(row.primary.accepted).toBe(10);
      expect(row.daily.unsold).toBe(row.lots.length);
      expect(row.primary.unsold).toBe(row.lots.filter((l) => l.phase === 0).length);
      for (const group of [row.daily, row.primary]) {
        expect(group.settledPositiveQuotes.lots).toBeLessThanOrEqual(group.positiveQuotes.lots);
        expect(group.settledPositiveQuotes.hours).toBeLessThanOrEqual(group.profitableSettlements.hours);
        expect(group.positiveQuotes.hours).toBeLessThanOrEqual(group.withinImpact.hours);
        expect(group.withinImpact.hours).toBeLessThanOrEqual(group.eligibleClock.hours);
      }
    }
  });
  it('requires both a fresh hour and a later observed receipt', () => {
    expect(saleAvailability([purchase, purchase], 1n, costs, 1n).hours).toBe(0);
    expect(saleAvailability([purchase, pool(102n), pool(102n)], 1n, costs, 1n)).toEqual({
      hours: 1,
      withinImpact: 1,
      positiveQuotes: 1,
      settledPositiveQuotes: 1,
      profitableSettlements: 1,
    });
  });
  it('excludes exact break-even after both network fees and separates unexpected upside', () => {
    expect(saleAvailability([purchase, pool(101n), pool(102n)], 1n, costs, 1n)).toMatchObject({
      positiveQuotes: 0,
      settledPositiveQuotes: 0,
      profitableSettlements: 1,
    });
    expect(
      saleAvailability([purchase, pool(102n), pool(102n)], 1n, { ...costs, saleRate: 10n ** 18n }, 1n)
        .profitableSettlements
    ).toBe(0);
  });
  it('rejects a stale profitable offer even when proceeds would cover costs', () => {
    expect(saleAvailability([purchase, pool(103n), pool(102n)], 1n, costs, 1n)).toMatchObject({
      positiveQuotes: 1,
      settledPositiveQuotes: 0,
      profitableSettlements: 0,
    });
  });
  it('applies half reserves at both clocks and the 5% limit only when quoting', () => {
    const quote = { x: 4080n, t: 38n };
    const next = { x: 4080n, t: 37n };
    expect(saleAvailability([purchase, quote, next, quote], 1n, costs, 2n)).toMatchObject({
      hours: 2,
      withinImpact: 1,
      positiveQuotes: 1,
      settledPositiveQuotes: 1,
    });
    expect(() => saleAvailability([purchase, quote], 0n, costs, 2n)).toThrow();
  });
});
