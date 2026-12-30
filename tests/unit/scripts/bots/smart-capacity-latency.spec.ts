/** The ex-post shortfall bound must hold for every amount, including adverse rounding. */
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { guaranteedShortfall, latencyAudit } from '../../../../scripts/bots/smart-capacity-latency';

vi.unmock('@/lib/substrate/sdk/assets/consts');

const unit = 10n ** 20n;
type Book = Parameters<typeof guaranteedShortfall>[0];

/** Independently round every operation in the exact ledger's output path. */
function output(book: Book, u: bigint, rate: bigint) {
  const out = (book.output * u) / (book.input + u);
  return (((out * (unit - rate)) / unit) * (unit - book.slip)) / unit;
}

describe('Smart fixed-time slippage diagnostic', () => {
  it('cannot certify a failure on a favorable move, rounding tie, or interval spanning a crossing', () => {
    const quote = { input: 100n, output: 200n, slip: unit / 200n };
    expect(guaranteedShortfall(quote, quote, 0n, 1n, 50n)).toBe(0n);
    expect(guaranteedShortfall(quote, { ...quote, output: 199n }, 0n, 1n, 50n)).toBe(0n);
    expect(guaranteedShortfall(quote, { ...quote, output: 201n }, 0n, 1n, 50n)).toBe(0n);
    const crossing = { ...quote, input: 50n, output: 120n };
    expect(guaranteedShortfall(quote, crossing, 0n, 1n, 50n)).toBe(0n);
    expect(guaranteedShortfall(crossing, quote, 0n, 1n, 50n)).toBe(0n);
    expect(() => guaranteedShortfall(quote, quote, unit, 1n, 50n)).toThrow();
    expect(() => guaranteedShortfall(quote, quote, 0n, 50n, 49n)).toThrow();
  });
  it('understates or equals the exact shortfall for every size on synthetic books', () => {
    let certified = 0;
    for (const rate of [0n, 600000000000000018n])
      for (const slip of [unit / 200n, unit / 400n])
        for (const d of [1n, 10n, 1000n])
          for (const x of [40n, 90n, 150n])
            for (const y of [85n, 175n, 240n]) {
              const quote = { input: 100n, output: 200n * d, slip: unit / 200n };
              const paid = { input: x, output: y * d, slip };
              const bound = guaranteedShortfall(quote, paid, rate, 5n, 60n);
              if (!bound) continue;
              certified++;
              for (let j = 5n; j <= 60n; j++)
                expect(output(quote, j, rate) - output(paid, j, rate)).toBeGreaterThanOrEqual(bound);
            }
    expect(certified).toBeGreaterThan(20);
  });
  it('reconstructs every delayed slippage failure with the correct fee, impact and scenario assumptions', () => {
    const csv = latencyAudit();
    expect(csv).toBe(readFileSync('docs/reports/smart-capacity/latency.csv', 'utf8'));
    const rows = csv
      .trimEnd()
      .split('\n')
      .slice(1)
      .map((line) => line.split(','));
    expect(rows).toHaveLength(72);
    expect(rows.every((r) => BigInt(r[9]) > 0n)).toBe(true);
    expect(rows.filter((r) => r[1] === 'delay' && r[2] === 'capacity')).toHaveLength(12);
  });
});
