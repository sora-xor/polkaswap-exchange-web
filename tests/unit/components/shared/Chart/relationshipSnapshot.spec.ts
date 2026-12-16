import BigNumber from 'bignumber.js';
import { ref } from 'vue';
import { expect, it, vi } from 'vitest';

import { changeVolatility, volatilityWindows } from '@/components/shared/Chart/changeVolatility';
import { jointShocks } from '@/components/shared/Chart/jointShocks';
import { outlierFences } from '@/components/shared/Chart/outlierFences';
import { analyzeRelationship } from '@/components/shared/Chart/relationship';
import { closedSeries, matchIntervals } from '@/components/shared/Chart/relationshipSources';
import { rollingCorrelations } from '@/components/shared/Chart/rollingCorrelation';
import { shockAnalysis } from '@/components/shared/Chart/shockAnalysis';
import { analyzeTimeTrend } from '@/components/shared/Chart/timeTrend';
import { volatilityShifts } from '@/components/shared/Chart/volatilityShifts';
import { NETWORK_STATS_FILTERS } from '@/consts/snapshots';
import { fetchData } from '@/indexer/queries/network/volume';
import { FPNumber } from '@/lib/substrate/math';
import { SnapshotTypes } from '@/lib/soraneo-wallet/src/services/indexer/types';

const { fetchEntities } = vi.hoisted(() => ({ fetchEntities: vi.fn() }));
vi.mock('@/lib/soraneo-wallet/src/services/indexer', () => ({
  getCurrentIndexer: () => ({ services: { explorer: { fetchEntities } } }),
}));

// Pi NetworkChartFlows, UTC 2026-12-16 04:36:20. Public hourly aggregates only.
// Block timestamp, inclusive calendar start, exclusive end, natural USD volume, XOR codec fees.
const rows = [
  [1797395754, 1797393600, 1797395781, '0', '0'],
  [1797393432, 1797390000, 1797393600, '0', '0'],
  [1797389976, 1797386400, 1797390000, '12.94801306', '100021012589707326'],
  [1797386382, 1797382800, 1797386400, '0', '0'],
  [1797382728, 1797379200, 1797382800, '43.1824696', '340119562805004906'],
  [1797379068, 1797375600, 1797379200, '4.05937607', '100020712589707326'],
  [1797375450, 1797372000, 1797375600, '938.11280507', '4830664948082863846'],
  [1797371814, 1797368400, 1797372000, '90.77972893', '1300079263666195239'],
  [1797368346, 1797364800, 1797368400, '15.35240635', '100020812589707326'],
  [1797364776, 1797361200, 1797364800, '0', '0'],
  [1797361116, 1797357600, 1797361200, '0', '40057125035882928'],
  [1797357534, 1797354000, 1797357600, '65.44344974', '600128775538243956'],
  [1797353880, 1797350400, 1797354000, '128.99602949', '1330121307443107435'],
  [1797350394, 1797346800, 1797350400, '0', '1000015925897073261'],
  [1797346680, 1797343200, 1797346800, '0', '0'],
  [1797343110, 1797339600, 1797343200, '0', '0'],
  [1797339474, 1797336000, 1797339600, '0', '0'],
  [1797335862, 1797332400, 1797336000, '0', '0'],
  [1797332376, 1797328800, 1797332400, '0', '0'],
  [1797328740, 1797325200, 1797328800, '0', '0'],
  [1797325068, 1797321600, 1797325200, '11.46958131', '100021012589707326'],
  [1797321594, 1797318000, 1797321600, '0', '0'],
  [1797317976, 1797314400, 1797318000, '0', '0'],
  [1797314316, 1797310800, 1797314400, '0', '0'],
  [1797310626, 1797309381, 1797310800, '0', '0'],
] as const;

/** Run the captured aggregates through the same amount decoders and UTC matcher as the charts. */
async function capturedWindow() {
  const from = 1797395780;
  const to = 1797309380;
  fetchEntities.mockClear().mockResolvedValue({
    pageInfo: { hasNextPage: false, endCursor: null },
    edges: rows.map(([timestamp, flowBucketStart, flowBucketEnd, volumeUSD, fees]) => ({
      node: { timestamp, flowBucketStart, flowBucketEnd, flowAggregation: 'CALENDAR', volumeUSD, fees },
    })),
  });
  const volume = await fetchData(false, from, to, SnapshotTypes.HOUR);
  const fees = await fetchData(true, from, to, SnapshotTypes.HOUR);
  const window = { filter: ref(NETWORK_STATS_FILTERS[0]), requestedAt: from * 1000, step: 3600000, loading: false };
  const sources = {
    volume: { ...window, points: volume, unit: { currency: '$', rate: 1 } },
    fees: { ...window, points: fees, unit: { token: 'XOR' } },
  };
  return { volume, fees, sources, matched: matchIntervals(sources, 'volume', 'fees')! };
}

/** Compare directly to the independently rounded 20-place Python Decimal reference. */
function decimal(value: FPNumber | null) {
  return value?.value.toFixed(20, BigNumber.ROUND_HALF_EVEN);
}

it('reproduces the independent decimal reference from a captured 24-hour response without a network call', async () => {
  const { volume, fees, matched } = await capturedWindow();
  const { pairs, slots } = matched;
  expect(volume.reduce((total, p) => total.add(p.value!), FPNumber.ZERO).toString()).toBe('1310.34385962');
  expect(fees.reduce((total, p) => total.add(p.value!), FPNumber.ZERO).toString()).toBe('9.841270458827200875');
  expect(slots).toBe(23);
  expect(pairs).toHaveLength(23);
  expect(pairs.filter(({ x, y }) => x.isZero() && y.isZero())).toHaveLength(12);
  // Computed separately with Python Decimal, centered deviations and midranks from pairwise comparisons.
  const result = analyzeRelationship(pairs)!;
  expect(decimal(result.pearson)).toBe('0.96161787229057943464');
  expect(decimal(result.spearman)).toBe('0.87348183817228435562');
  expect(decimal(result.rSquared)).toBe('0.92470893230866113926');
  expect(decimal(result.rank.rSquared)).toBe('0.76297052161683275524');
  expect(fetchEntities).toHaveBeenCalledTimes(2);
});

it('matches independently centered hourly windows with ties and flat stretches of zero activity', async () => {
  const { matched } = await capturedWindow();
  // Python recomputed the average ranks within each complete window from scratch.
  const short = rollingCorrelations(matched, 3);
  const medium = rollingCorrelations(matched, 6);
  const long = rollingCorrelations(matched, 12);
  expect([short, medium, long].map((windows) => windows.filter(Boolean).length)).toEqual([15, 16, 12]);
  expect(short.slice(6, 11)).toEqual(Array(5).fill(null));
  expect(medium.slice(9, 11)).toEqual([null, null]);
  expect([short[11], medium[11], long[11], long[22]].map((v) => [decimal(v!.pearson), decimal(v!.spearman)])).toEqual([
    ['0.69197449920207685765', '0.86602540378443864676'],
    ['0.75556472153029845558', '0.77459666924148337704'],
    ['0.77568450705019006516', '0.77615052570633286112'],
    ['0.97885005349726755396', '0.98213563209749355947'],
  ]);
});

it('fits each metric against elapsed hours in its original units, including the unclipped endpoint', async () => {
  const { matched } = await capturedWindow();
  // Python fitted each line with an intercept and used the 23 explicit residuals for RMSE and R².
  const volume = analyzeTimeTrend(matched, 'x')!;
  expect(decimal(volume.slope)).toBe('6.54251721306324110672');
  expect(decimal(volume.rSquared)).toBe('0.05175513765162463748');
  expect(decimal(volume.rmse)).toBe('185.76107999210737962707');
  expect(decimal(volume.fitted(0))).toBe('-14.99621718630434782609');
  expect(decimal(volume.fitted(22))).toBe('128.93916150108695652174');
  const fees = analyzeTimeTrend(matched, 'y')!;
  expect(decimal(fees.slope)).toBe('0.03872118564490842916');
  expect(decimal(fees.rSquared)).toBe('0.06295591099367348467');
  expect(decimal(fees.rmse)).toBe('0.99091577339789693481');
  expect(decimal(fees.fitted(0))).toBe('0.00194828220284209991');
  expect(decimal(fees.fitted(22))).toBe('0.85381436639082754139');
});

it('matches centered volume change deviations through a drop to zero and an undefined rebound', async () => {
  const { sources } = await capturedWindow();
  const volume = closedSeries(sources, 'volume')!;
  const relative = changeVolatility(volume, 3, true);
  expect(relative[20].change?.toString()).toBe('-100');
  expect(decimal(relative[20].sigma)).toBe('501.36454578697952994255');
  expect(relative[21]).toEqual({ change: null, sigma: null });
  expect(decimal(changeVolatility(volume, 6, false)[22].sigma)).toBe('515.23235877330384423191');
});

it('flags fee spikes against six prior closed hours, retaining fractional XOR codec units', async () => {
  const { sources } = await capturedWindow();
  const fences = outlierFences(closedSeries(sources, 'fees')!, 6, 1.5);
  expect(fences[11]!.upper.isZero()).toBe(true);
  expect(fences[17]!.lower.toString()).toBe('-1.550017345140463558625');
  expect(fences[17]!.upper.toString()).toBe('2.730157033699010004375');
  expect([11, 17, 18].map((i) => fences[i]!.side)).toEqual(['high', 'high', null]);
});

it('ranks each volume horizon separately and measures the downside share of squared changes', async () => {
  const { sources } = await capturedWindow();
  const volume = closedSeries(sources, 'volume')!;
  const sizes = [3, 6, 12];
  // Python Fraction ranked exact population variances and summed squared changes in each window.
  const absolute = volatilityWindows(volume, sizes, false);
  const last = sizes.map((size) => absolute.get(size)![22]);
  expect(last.map(({ percentile, downside }) => [decimal(percentile), decimal(downside)])).toEqual([
    ['42.50000000000000000000', '92.37959425526475205860'],
    ['73.52941176470588235294', '54.85574206823254944390'],
    ['95.45454545454545454545', '54.32521149615263447107'],
  ]);
  // Four flat windows share the lowest midrank. Their squared changes sum to zero.
  const flat = absolute.get(3)!.slice(7, 11);
  expect(flat.map((point) => point.percentile?.toString())).toEqual(['10', '10', '10', '10']);
  expect(flat.every((point) => point.downside === null)).toBe(true);
  const relative = volatilityWindows(volume, sizes, true);
  expect(sizes.map((size) => relative.get(size)!.filter((p) => p.percentile).length)).toEqual([3, 0, 0]);
  expect(decimal(relative.get(3)![20].percentile)).toBe('83.33333333333333333333');
  expect(decimal(relative.get(3)![20].downside)).toBe('2.09889411870394797806');
});

it('scores captured fee spikes only when the previous six hours have nonzero MAD', async () => {
  const { sources } = await capturedWindow();
  const points = outlierFences(closedSeries(sources, 'fees')!, 6, 'mad');
  expect(points[11]).toBeNull();
  expect(points.filter(Boolean)).toHaveLength(10);
  expect(points[17]!.mad?.toString()).toBe('0.330046231546034177');
  expect(decimal(points[17]!.score!)).toBe('9.15663275014592417161');
  expect(decimal(points[17]!.upper)).toBe('2.06272025741033430620');
  expect(decimal(points[18]!.score!)).toBe('-0.51101602981500688594');
  expect(points.flatMap((point, i) => (point?.side ? [i] : []))).toEqual([17]);
});

it('compares volume shocks with the prior six-hour RMS and carries both directions into later readings', async () => {
  const { sources } = await capturedWindow();
  // Python Fraction tracked high, low and unflagged contributions separately before taking Decimal roots.
  const points = shockAnalysis(closedSeries(sources, 'volume')!, 6, 2);
  expect(decimal(points[6].rms)).toBe('6.62196585682080051451');
  expect(points[6]).toMatchObject({
    prior: null,
    limit: null,
    multiple: null,
    side: null,
    upShare: null,
    downShare: null,
  });
  expect(points.flatMap(({ side }, i) => (side ? [[i, side]] : []))).toEqual([
    [11, 'high'],
    [17, 'high'],
    [18, 'low'],
  ]);
  const drop = points[18];
  expect(decimal(drop.prior)).toBe('349.32667683392369966291');
  expect(decimal(drop.limit)).toBe('698.65335366784739932582');
  expect(decimal(drop.multiple)).toBe('2.67386801794145858494');
  expect(decimal(drop.rms)).toBe('497.09178293446990366298');
  expect(decimal(points[22].upShare)).toBe('40.52768819323943329439');
  expect(decimal(points[22].downShare)).toBe('58.64221242804891423977');
});

it('pairs captured volume and fee shocks by signed UTC lag, counting only jointly eligible changes', async () => {
  const { sources } = await capturedWindow();
  const rows = jointShocks(closedSeries(sources, 'volume')!, closedSeries(sources, 'fees')!, 6, 2);
  // Independent Python contingency tables for y(t−1), y(t), y(t+1) against x(t).
  const [, , before, simultaneous, after] = rows;
  expect(before.pairs).toHaveLength(22);
  expect(before).toMatchObject({ lag: -1, tests: 15, xCount: 3, yCount: 4, both: 3, aligned: 2 });
  expect(before.pairs[17]).toMatchObject({
    timestamp: 1797375600000,
    otherTime: 1797372000000,
    eligible: true,
    same: false,
  });
  expect(decimal(before.phi)).toBe('0.82915619758884996228');
  expect(simultaneous).toMatchObject({ lag: 0, tests: 16, both: 2, aligned: 2 });
  expect(decimal(simultaneous.expected)).toBe('0.75000000000000000000');
  expect(decimal(simultaneous.lift)).toBe('2.66666666666666666667');
  expect(after).toMatchObject({ lag: 1, tests: 15, both: 1, aligned: 0 });
});

it('compares adjacent three-hour volume deviations through flat windows and runs of elevated volatility', async () => {
  const { sources } = await capturedWindow();
  // Python recomputed each population variance from exact rational changes before taking Decimal roots.
  const result = volatilityShifts(closedSeries(sources, 'volume')!, 3, 2);
  expect(result).toMatchObject({ tests: 17, high: 6, low: 7 });
  expect(result.points[10]).toMatchObject({ phase: 'steady', ratio: null });
  expect(result.points[11]).toMatchObject({ phase: 'high', ratio: null });
  const drop = result.points[18];
  expect(drop.change?.toString()).toBe('-934.053429');
  expect(decimal(drop.recent)).toBe('729.40064900227474149347');
  expect(decimal(drop.prior)).toBe('35.03412916305631453596');
  expect(decimal(drop.ratio)).toBe('20.81971684261048543422');
  expect(result.runs.slice(-2)).toEqual([
    { start: 17, end: 19, phase: 'high' },
    { start: 21, end: 22, phase: 'low' },
  ]);
});
