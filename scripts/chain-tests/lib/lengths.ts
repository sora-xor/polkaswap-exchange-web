/**
 * Test c: orders of different encoded length, and the plan of a block that is full by bytes. Amount, direction and
 * number of hops do not change the length, because the runtime encodes amounts with a fixed width. The era, the tip and
 * the list of liquidity sources do. A source may be named more than once, so the list can have any length.
 */
import { DAI, ETH, parseAmount, UNIT, XOR } from './amounts';
import { compactBytes, swapBytes } from './encoding';
import type { SwapOrder } from './orders';
import { ANY_OUTPUT } from './setup';

export interface LengthCase {
  id: string;
  title: string;
  order: SwapOrder;
  /** Era in blocks, `0` for none. */
  period: number;
  tip: bigint;
}

const purchase = (exactIn: bigint, sources?: string[], filter?: SwapOrder['filter']): SwapOrder => ({
  assetIn: XOR,
  assetOut: DAI,
  amount: { exactIn, minOut: ANY_OUTPUT },
  ...(sources ? { sources, filter } : {}),
});
const LOT = parseAmount('0.05');
const DIRECT = ['XYKPool', 'MulticollateralBondingCurvePool', 'OrderBook'];
/** Sources that do not exist on this chain. Forbidding them changes the length and not the route. */
const ABSENT = ['BondingCurvePool', 'MockPool', 'MockPool2', 'MockPool3', 'MockPool4'];
const BIG_TIP = parseAmount('0.001');
/** The absent sources, named again and again until the list has `count` entries. */
const absent = (count: number): string[] => Array.from({ length: count }, (_, index) => ABSENT[index % ABSENT.length]);
const forbidding = (count: number) => ({
  id: `${count}-forbidden`,
  title: `List of ${count} forbidden sources, with repetitions`,
  order: purchase(LOT, absent(count), 'ForbidSelected'),
});

/** The orders of test c, all from T. */
export const LENGTH_CASES: readonly LengthCase[] = [
  { id: 'small', title: 'Small amount, one hop', order: purchase(parseAmount('0.001')) },
  { id: 'large', title: 'Large amount, one hop', order: purchase(UNIT) },
  {
    id: 'exact-output',
    title: 'Exact output instead of exact input',
    order: { assetIn: XOR, assetOut: DAI, amount: { exactOut: parseAmount('0.5'), maxIn: UNIT } },
  },
  {
    id: 'two-hops',
    title: 'Two hops: DAI to XOR to ETH',
    order: { assetIn: DAI, assetOut: ETH, amount: { exactIn: UNIT, minOut: ANY_OUTPUT } },
  },
  { id: 'no-expiry', title: 'Without an expiry', order: purchase(LOT), period: 0 },
  { id: 'one-source', title: 'One allowed source', order: purchase(LOT, DIRECT.slice(0, 1), 'AllowSelected') },
  { id: 'two-sources', title: 'Two allowed sources', order: purchase(LOT, DIRECT.slice(0, 2), 'AllowSelected') },
  { id: 'three-sources', title: 'Three allowed sources', order: purchase(LOT, DIRECT, 'AllowSelected') },
  { id: 'four-forbidden', title: 'Four forbidden sources', order: purchase(LOT, ABSENT.slice(0, 4), 'ForbidSelected') },
  { id: 'five-forbidden', title: 'Five forbidden sources', order: purchase(LOT, ABSENT, 'ForbidSelected') },
  ...[6, 7, 40, 63, 200].map(forbidding),
  { id: 'tip-1', title: 'Tip of one base unit', order: purchase(LOT), tip: 1n },
  { id: 'tip-1000', title: 'Tip of 1,000 base units', order: purchase(LOT), tip: 1_000n },
  {
    id: 'sources-and-tip',
    title: 'Three allowed sources and a tip of 1,000,000 base units',
    order: purchase(LOT, DIRECT, 'AllowSelected'),
    tip: 1_000_000n,
  },
  { id: 'tip-large', title: 'Tip of 0.001 XOR', order: purchase(LOT), tip: BIG_TIP },
].map((entry) => ({ period: 64, tip: 0n, ...entry }));

/** Encoded length of a case, from the transaction format. */
export const caseBytes = ({ order, period, tip }: LengthCase, nonce: number): number =>
  swapBytes({ nonce, mortal: period > 0, tip, sources: order.sources?.length ?? 0 });

/** Where the bytes of a case come from. The parts add up to its encoded length. */
export function lengthParts({ order, period, tip }: LengthCase, nonce: number): { bytes: number; from: string }[] {
  const count = order.sources?.length ?? 0;
  const parts = [
    { bytes: swapBytes({ nonce: 0, mortal: false }), from: 'swap without expiry, tip and source list' },
    { bytes: period ? 1 : 0, from: `expiry after ${period} blocks` },
    { bytes: compactBytes(BigInt(nonce)) - 1, from: `nonce ${nonce}` },
    { bytes: compactBytes(tip) - 1, from: `tip of ${tip} base units` },
    { bytes: count, from: `${count} entries in the source list` },
    { bytes: compactBytes(BigInt(count)) - 1, from: 'longer count of the source list' },
  ];
  return parts.filter(({ bytes }) => bytes > 0);
}

/** Room for ordinary transactions in one block, in encoded bytes (75% of 7 MiB). */
export const NORMAL_BLOCK_BYTES = 5_505_024;
/** Bytes left free for the inherent transactions, the swap and the envelopes of the fillers. */
const RESERVE = 4_000;
const FILLER = 1_000_000;

/** Content lengths of the filler transactions that go into the block before and after the swap. */
export function fillers(room = NORMAL_BLOCK_BYTES): { before: number[]; after: number[] } {
  const count = Math.floor((room - RESERVE) / FILLER);
  const rest = room - RESERVE - count * FILLER;
  return { before: Array<number>(count).fill(FILLER), after: rest > 0 ? [rest] : [] };
}
