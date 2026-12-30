/**
 * Post-score hindsight bound. Run with node --import tsx scripts/bots/smart-sizing-access.ts STUDY.
 * Pair two sizes at the same quote and receipt hours. Comparisons grant no authorization.
 * Perfect exit timing ignores skipped fees and omits staged sales and later purchases.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { codec } from '@/features/bot-trading/amounts';
import { openingCap } from './smart-bid-access';
import { quotedCredit } from './smart-cadence-audit';
import { bestExit } from './smart-recheck-exits';
import { delayedWindow } from './smart-regime-idle';
import { saleEpisodes } from './smart-retry-audit';
import { HOUR, HOURS, panelDigest, PRIOR, units } from './smart-validation-replay';
import { comparisonPanels, smartTenForwardObservation } from './super-smart-compare';

type Costs = Parameters<typeof delayedWindow>[3] & { buyFee: bigint };
type Books = Parameters<typeof delayedWindow>[1];
type Opening = Parameters<typeof delayedWindow>[0] & {
  at: number;
  action: string;
  admitted: boolean;
  sizing?: {
    mode: string;
    reason: string;
    original: string;
    originalMinimum: string;
    proposed: string;
    originalAdmitted: boolean;
  };
};
type Trace = Parameters<typeof saleEpisodes>[0] & { decisions: Opening[] };
const submitted = ['resize', 'confirmed', 'release'];
const idleReasons = ['weak', 'timing', 'unsupported', 'watch'];

/** Evaluate a single 336-hour grant. Only a successful reprice records a reason eligible for the pair.
 * Unselected alternatives retain the proposed input alone. Recover its minimum from the same book.
 */
export function accessForStart(t: Trace, books: Books, lotCap: bigint, costs: Costs) {
  assert(t.arm === 'sized' && ['delay', 'delayHalf'].includes(t.scenario) && books.length === HOURS && lotCap > 0n);
  assert(costs.buyFee > 0n && costs.sellFee > 0n);
  saleEpisodes(t);
  const orders = t.events.filter((e) => e.action === 'submit');
  for (const order of orders)
    assert.equal(codec(order.fee), order.side === 'buy' ? costs.buyFee : costs.sellFee, 'Wrong order fee');
  const openings = t.decisions.filter((d) => d.action === 'opening');
  const signed = openings.filter((d) => d.admitted);
  assert.equal(signed.length, Number(orders.length > 0), 'Unmatched opening');
  const idle = !signed.length;
  const depth = t.scenario === 'delay' ? 1n : 2n;
  const buy = (input: bigint, b: Books[number]) => quotedCredit('buy', input, b.x, b.t, costs.buyRate, 50n);
  const pairs = (idle ? openings : signed).flatMap((d) => {
    const size = d.sizing;
    if (idle && (!size || ['floor', 'unavailable'].includes(size.reason))) return [];
    const i = (d.at - t.startMs) / HOUR;
    assert(Number.isInteger(i) && i >= 0 && i < HOURS - 24, 'Invalid quote hour');
    assert.equal(codec(d.fee), costs.buyFee, 'Wrong opening fee');
    const input = codec(d.input),
      minimum = codec(d.minimum);
    assert(minimum > 0n && minimum <= lotCap && minimum === buy(input, books[i]), 'Incorrect opening minimum');
    if (!idle) {
      const first = orders[0];
      assert(first.at === d.at && first.side === 'buy', 'Wrong submission');
      for (const k of ['input', 'minimum', 'fee'] as const) assert.equal(first[k], d[k], 'Wrong submitted ' + k);
      const receipt = buy(input, books[i + 1]);
      const fill = t.fills.find((r) => r.quotedAt === d.at);
      if (receipt < minimum)
        assert(
          t.failed.some((r) => r.quotedAt === d.at && r.reason === 'slippage'),
          'Missing stale receipt'
        );
      else {
        assert(fill && units(fill.output) === receipt && receipt <= lotCap, 'Invalid purchase receipt');
        const percent = 10n ** 20n;
        const net = (input * (percent - costs.buyRate)) / percent;
        assert.equal(units(fill.swapFeeXor!), input - net, 'Wrong opening pool fee');
      }
    }
    if (!size) return [];
    assert.equal(size.mode, 'sized');
    const original = codec(size.original),
      proposed = codec(size.proposed);
    assert.equal(codec(size.originalMinimum), buy(original, books[i]), 'Incorrect original minimum');
    if (!idle && !submitted.includes(size.reason)) {
      assert(
        ['floor', 'unavailable', 'preserve', 'unsupported'].includes(size.reason) &&
          size.originalAdmitted &&
          input === original,
        'Unrecognized signed size'
      );
      return [];
    }
    assert((idle ? idleReasons : submitted).includes(size.reason), 'Unsupported comparison');
    assert(
      proposed > 0n && proposed < original && size.originalAdmitted === (size.reason === 'resize'),
      'Invalid size pair'
    );
    assert.equal(input, !idle || size.reason === 'watch' ? proposed : original, 'Wrong selected amount');
    const window = books.slice(i);
    const evaluate = (q: bigint) => {
      const floor = buy(q, window[0]);
      assert(floor > 0n && floor <= lotCap && buy(q, window[1]) <= lotCap, 'Outside approved lot');
      const result = delayedWindow({ input: String(q), minimum: String(floor), fee: d.fee }, window, depth, costs);
      return { status: result.status, exitAt: result.status === 'possible' ? d.at + result.receipt * HOUR : null };
    };
    return [{ at: d.at, reason: size.reason, original: evaluate(original), smaller: evaluate(proposed) }];
  });
  return { startMs: t.startMs, phase: t.phase, idle, pairs };
}
type Start = ReturnType<typeof accessForStart>;

/** Best outcomes are per start and can occur on different hours. Same-hour gains count starts with
 * at least one paired quote where only the smaller size could complete a profitable full sale.
 */
export function accessSummary(starts: Start[]) {
  const pairs = starts.flatMap((r) => r.pairs);
  const rows = starts.map(({ pairs }) => ({
    original: bestExit(pairs.map((p) => p.original.status)),
    smaller: bestExit(pairs.map((p) => p.smaller.status)),
    smallerOnly: pairs.some((p) => p.smaller.status === 'possible' && p.original.status !== 'possible'),
    originalOnly: pairs.some((p) => p.original.status === 'possible' && p.smaller.status !== 'possible'),
  }));
  const count = (side: 'original' | 'smaller') =>
    Object.fromEntries(
      ['absent', 'stale', 'belowCost', 'reversed', 'possible'].map((k) => [k, rows.filter((r) => r[side] === k).length])
    );
  const exits = (side: 'original' | 'smaller') =>
    new Set(pairs.map((p) => p[side].exitAt).filter((at) => at !== null)).size;
  return {
    starts: rows.length,
    quotes: pairs.length,
    quoteHours: new Set(pairs.map((p) => p.at)).size,
    original: count('original'),
    smaller: count('smaller'),
    originalExitHours: exits('original'),
    smallerExitHours: exits('smaller'),
    smallerOnlySameHour: rows.filter((r) => r.smallerOnly).length,
    originalOnlySameHour: rows.filter((r) => r.originalOnly).length,
    smallerOnlyStart: rows.filter((r) => r.smaller === 'possible' && r.original !== 'possible').length,
    originalOnlyStart: rows.filter((r) => r.original === 'possible' && r.smaller !== 'possible').length,
  };
}

/** Restrict the replay to the pinned development panels and the scored Sized receipts. */
export function sizingAccess(root: string) {
  const panels = comparisonPanels('smart-ten-forward');
  assert.equal(panelDigest(panels.older), '25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9');
  assert.equal(panelDigest(panels.recent), '15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd');
  const fees = smartTenForwardObservation().fees;
  const costs = {
    buyRate: units(fees.swapFeePercent),
    sellRate: units(fees.sellSwapFeePercent),
    buyFee: units(fees.networkFeeXor),
    sellFee: units(fees.sellNetworkFeeXor),
  };
  const traces: Trace[] = JSON.parse(readFileSync(join(root, 'sized', 'fills.json'), 'utf8'));
  return ['delay', 'delayHalf'].flatMap((scenario) => {
    const accounts = traces
      .filter((t) => t.scenario === scenario)
      .map((t) => {
        assert(t.panel === 'older' || t.panel === 'recent');
        const m = panels[t.panel],
          start = m.timestamps.indexOf(t.startMs);
        assert(start >= PRIOR && start + HOURS <= m.timestamps.length);
        const books = Array.from({ length: HOURS }, (_, j) => {
          assert.equal(m.timestamps[start + j], t.startMs + j * HOUR);
          return { x: m.xorReserves[start + j], t: m.tokenReserves[start + j] };
        });
        return accessForStart(t, books, openingCap(m.closeUnits[start]), costs);
      });
    assert.equal(new Set(accounts.map((a) => a.startMs)).size, 117);
    return [false, true].map((daily) => {
      const starts = accounts.filter((a) => daily || !a.phase);
      assert.equal(starts.length, daily ? 117 : 10);
      const signed = starts.filter((a) => !a.idle && a.pairs.length);
      const idle = starts.filter((a) => a.idle);
      return {
        scenario,
        daily,
        accepted: starts.length,
        submitted: starts.length - idle.length,
        signed: accessSummary(signed),
        byReason: Object.fromEntries(
          submitted.map((reason) => [reason, accessSummary(signed.filter((a) => a.pairs[0].reason === reason))])
        ),
        idle: accessSummary(idle),
      };
    });
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 3, 'Expected scored study directory');
  process.stdout.write(JSON.stringify(sizingAccess(process.argv[2]), null, 2) + '\n');
}
