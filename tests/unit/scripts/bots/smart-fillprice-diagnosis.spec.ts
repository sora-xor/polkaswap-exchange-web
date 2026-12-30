import { describe, expect, it } from 'vitest';
import type { ArchivedOffer, Start } from '../../../../scripts/bots/smart-fillprice-data';
import {
  adverseSelection,
  ages,
  attribution,
  decompose,
  liquidityMoves,
  peerImpact,
  reversionTest,
  selectionContrast,
  staleness,
} from '../../../../scripts/bots/smart-fillprice-diagnosis';
import { FEE, STANDARD } from '../../../../scripts/bots/smart-fillprice-labels';
import { logPrice, purchaseMinimum, shifted, type Pool } from '../../../../scripts/bots/smart-fillprice-model';
import { generator, mean, revertingPath } from '../../../../scripts/bots/smart-fillprice-stats';
import { HOUR, HOURS, PRIOR } from '../../../../scripts/bots/smart-validation-replay';

const UNIT = 10n ** 18n;
const QUOTE: Pool = { x: 86n * UNIT, t: 424n * UNIT };
const S0 = 1700000 * HOUR;

/** Contiguous disjoint sessions cut from one long simulated path. */
function starts(count: number, label: string, halfLife?: number, size = 0.05): Start[] {
  const random = generator(label);
  const z = [0];
  while (z.length < PRIOR + count * HOURS) z.push(z.at(-1)! + (random() < 0.4 ? (random() - 0.5) * 2 * size : 0));
  const path = halfLife ? revertingPath(z, halfLife, random) : z;
  const books = Array.from(path, (v) => shifted(QUOTE, v));
  return Array.from({ length: count }, (_, i) => ({
    startMs: S0 + i * HOURS * HOUR,
    panel: 'test',
    approved: true,
    books: books.slice(i * HOURS, i * HOURS + PRIOR + HOURS),
  }));
}
const offerAt = (s: Start, hour: number): ArchivedOffer => ({
  startMs: s.startMs,
  hour,
  hours: HOURS - 1 - hour,
  gross: STANDARD,
  held: purchaseMinimum(s.books[PRIOR + hour], STANDARD),
  available: 2n * UNIT,
  quote: s.books[PRIOR + hour],
  sources: new Set(['ordinary']),
  count: 1,
});

describe('fillprice diagnosis', () => {
  it('finds no reversion in random walks and finds it in reverting series', () => {
    const walks = Array.from({ length: 40 }, (_, i) => reversionTest(starts(6, `walk/${i}`), 199, 1));
    // Nominal false-alarm rate is about 5%. More than six of 40 would then have a 0.3% chance.
    expect(walks.filter((r) => r.detected).length).toBeLessThanOrEqual(6);
    for (const r of walks.filter((w) => !w.detected)) expect(r.supported).toBe(true);
    // The corrected slope is centred on zero, in units of its null spread.
    const score = walks.map((r) => r.slopes[3].corrected / r.slopes[3].nullSd);
    expect(Math.abs(mean(score))).toBeLessThan(0.5);
    const pulled = reversionTest(starts(6, 'ou', 24), 120, 8);
    expect(pulled.detected).toBe(true);
    expect(pulled.slopes[3].corrected).toBeGreaterThan(0.6);
    expect(pulled.ratios[3].ratio).toBeLessThan(0.7);
    expect(pulled.power[0].either).toBeGreaterThanOrEqual(0.5);
    // A raw slope above zero is normal without reversion. The null shows how much.
    const bias = mean(walks.map((r) => r.slopes[3].nullMean));
    expect(bias).toBeGreaterThan(0.03);
    expect(Math.abs(mean(walks.map((r) => r.slopes[3].slope)) - bias)).toBeLessThan(0.06);
  }, 60_000);

  it('counts hours since the last change', () => {
    const b = shifted(QUOTE, 0.1);
    expect(ages([QUOTE, QUOTE, b, b, b, QUOTE])).toEqual([0, 1, 0, 1, 2, 0]);
  });

  it('separates a planted selection from arbitrary clustered hours', () => {
    const random = generator('select');
    const groups = Array.from({ length: 9 }, (_, i) => {
      const values = Array.from({ length: 312 }, () => random());
      const selected = new Set(Array.from({ length: 10 }, (_, k) => 40 + 7 * i + k));
      return { startMs: S0 + i, values, selected };
    });
    const none = selectionContrast(groups, 'none', 400);
    expect(none.pLower).toBeGreaterThan(0.025);
    expect(none.pHigher).toBeGreaterThan(0.025);
    const planted = groups.map((g) => ({ ...g, values: g.values.map((v, e) => (g.selected.has(e) ? v - 0.5 : v)) }));
    const found = selectionContrast(planted, 'planted', 400);
    expect(found.pLower).toBeLessThan(0.01);
    expect(found.interval.high).toBeLessThan(0);
    expect(found.interval.starts).toBe(9);
    // Starts without offers and hours without a sale are left out, not set to zero.
    const sparse = selectionContrast(
      [
        { startMs: 1, values: [1, null, 3, 5], selected: new Set([1, 2]) },
        { startMs: 2, values: [1, 1, 1, 1], selected: new Set<number>() },
      ],
      'sparse',
      50
    );
    expect(sparse.byStart).toHaveLength(1);
    expect(sparse.interval.value).toBe(0);
  });

  it('labels offers chosen before rises as adverse', () => {
    const list = starts(9, 'adverse');
    const hours = new Map(
      list.map((s) => {
        const z = s.books.map(logPrice);
        const worst = Array.from({ length: 300 }, (_, e) => e).sort(
          (a, b) => z[PRIOR + b + 24] - z[PRIOR + b] - (z[PRIOR + a + 24] - z[PRIOR + a])
        );
        return [s.startMs, new Set(worst.slice(0, 8))];
      })
    );
    const result = adverseSelection(list, hours);
    expect(result.verdict).toBe('supported');
    expect(result.fall24h.selected).toBeLessThan(result.fall24h.all);
    expect(result).toMatchObject({ starts: 9, hours: 72 });
  });

  it('sees no staleness effect when updates have no memory', () => {
    const list = starts(10, 'stale');
    const tape = new Map<number, [bigint, bigint]>();
    const last = list.at(-1)!;
    for (let i = 0; i <= 4 * (HOURS - 1); i++) {
      const b = last.books[PRIOR + Math.floor(i / 4)];
      tape.set(last.startMs + (i * HOUR) / 4, [b.x, b.t]);
    }
    const r = staleness(list, tape as unknown as Parameters<typeof staleness>[1]);
    expect(r.supported).toEqual({ purchase: false, sale: false });
    expect(r.subhour.delays.map((d) => d.minutes)).toEqual([15, 30, 45, 60]);
    for (const d of r.subhour.delays) {
      expect(d.purchase).toBeGreaterThanOrEqual(1 - d.update);
      expect(d.sale).toBeGreaterThanOrEqual(1 - d.update);
    }
  });

  it('splits the proceeds error exactly into level, move and depth', () => {
    const list = starts(2, 'parts', undefined, 0.02);
    let checked = 0;
    for (const s of list)
      for (const hour of [0, 50, 200]) {
        const { row } = decompose(s, hour, purchaseMinimum(s.books[PRIOR + hour], STANDARD));
        if (!row) continue;
        checked++;
        expect(row.level + row.move + row.depth).toBeCloseTo(row.total, 9);
        expect(Math.abs(row.liquidityDrift)).toBeLessThan(1e-9); // swaps only
      }
    expect(checked).toBe(6);
  });

  it('reports a level premise that never pays as all level and no offset', () => {
    // Prices jump up two hours after launch and then wander without returning.
    const list = starts(4, 'premise', undefined, 0.01).map((s) => ({
      ...s,
      books: s.books.map((b, i) => (i < PRIOR + 2 ? shifted(b, -0.4) : b)),
    }));
    const result = attribution(
      list,
      list.flatMap((s) => [offerAt(s, 2), offerAt(s, 3)])
    );
    const { parts } = result.eligible;
    expect(parts.level.value!).toBeGreaterThan(0.35);
    expect(Math.abs(parts.move.value!)).toBeLessThan(0.15);
    expect(parts.level.value! + parts.move.value! + parts.depth.value!).toBeCloseTo(parts.total.value!, 9);
    expect(result.selection.byStart).toHaveLength(4);
    expect(result.selection.errorAll.value!).toBeGreaterThan(0);
  });

  it('distinguishes liquidity changes from swaps', () => {
    const swaps = starts(3, 'liquidity');
    const none = liquidityMoves(swaps);
    expect(none.shareOfUpdates.value).toBe(0);
    expect(none.shareOfVariance.value!).toBeLessThan(1e-12);
    const added = swaps.map((s) => ({
      ...s,
      books: s.books.map((b, i) => (i > PRIOR + 100 ? { x: 2n * b.x, t: 2n * b.t } : b)),
    }));
    const some = liquidityMoves(added);
    expect(some.sessionDrift.value!).toBeCloseTo(Math.LN2, 12);
    expect(some.byStart[0].largest).toBeCloseTo(Math.LN2, 1);
  });

  it('measures only the gap between the inclusion pool and the observed book', () => {
    const [s] = starts(1, 'peer');
    const book = s.books[PRIOR + 5];
    const moved = shifted(book, 0.02);
    const trace = (pool: Pool, status = 'settled') => ({
      side: 'sell',
      status,
      due: s.startMs + 5 * HOUR,
      input: String(5n * UNIT),
      sold: '0',
      fee: String(FEE),
      inclusionX: String(pool.x),
      inclusionT: String(pool.t),
    });
    const control = (carry: boolean, pool: Pool) => ({
      replay: {
        carry,
        schedule: { depth: 100, haircut: 50 },
        outcomes: [{ startMs: s.startMs, traces: [trace(pool), trace(pool, 'pending')] }],
      },
    });
    const r = peerImpact([s], [control(false, book), control(true, moved)] as unknown as Parameters<
      typeof peerImpact
    >[1]);
    expect(r.hourly.sell).toMatchObject({ orders: 1, affected: 0 });
    expect(r.hourly.sell.gap.value).toBe(0);
    expect(r.persistent.sell.gap.value!).toBeLessThan(-0.015); // XOR became dearer
    expect(r.hourly.buy.orders).toBe(0);
    expect(r.peersMaterial).toBe(true);
  });
});
