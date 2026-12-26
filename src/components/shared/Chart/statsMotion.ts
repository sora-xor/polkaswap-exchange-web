/** Statistics chart colors, ordered from the quiet end of a gradient to its highlight. */
export const statsColors = {
  tvl: ['#9854FF', '#FF087B'],
  volume: ['#7062F6', '#AE47F7'],
  fees: ['#F44384', '#FF7746'],
  supply: ['#5367ED', '#219BEB'],
} as const;

type Ink = readonly [string, string];

/** ECharts resolves these gradients against the actual shape, including after a resize. */
function gradient(from: string, to: string, horizontal = false) {
  return {
    type: 'linear' as const,
    x: 0,
    y: 0,
    x2: horizontal ? 1 : 0,
    y2: horizontal ? 0 : 1,
    colorStops: [
      { offset: 0, color: from },
      { offset: 1, color: to },
    ],
  };
}

/**
 * ECharts carries the end label along the leading edge of its reveal. Draw a light
 * there, never a tweened balance. Only a known latest observation earns the light.
 * A dot at an isolated reading keeps it visible even with gaps on both sides.
 */
export function traceStyle(ink: Ink, points: readonly { value: unknown }[]) {
  const [start, end] = ink;
  const isolated = (i: number) => points[i - 1]?.value == null && points[i + 1]?.value == null;
  const hasIsolated = points.some((point, i) => point.value != null && isolated(i));
  return {
    animationDuration: 1400,
    animationEasing: 'cubicInOut',
    connectNulls: false,
    lineStyle: {
      width: 3,
      join: 'round',
      color: gradient(start, end, true),
      shadowColor: end + '50',
      shadowBlur: 9,
      shadowOffsetY: 3,
    },
    showSymbol: hasIsolated,
    symbol: 'circle',
    symbolSize: hasIsolated ? (_: unknown, { dataIndex }: { dataIndex: number }) => (isolated(dataIndex) ? 7 : 0) : 8,
    itemStyle: { color: end, borderColor: '#fff', borderWidth: 2 },
    emphasis: {
      scale: 1.35,
      lineStyle: { width: 3 },
      itemStyle: { shadowColor: end, shadowBlur: 12 },
    },
    endLabel: {
      show: points.at(-1)?.value != null,
      formatter: ' ',
      distance: 0,
      align: 'center',
      verticalAlign: 'middle',
      width: 8,
      height: 8,
      borderRadius: 6,
      borderWidth: 2,
      borderColor: '#fff',
      backgroundColor: end,
      shadowBlur: 12,
      shadowColor: end,
    },
  };
}

/** Run the wave left to right in the same time budget for a day or a year. */
export function barWave(count: number, offset = 0) {
  return {
    animationDuration: 680,
    animationEasing: 'cubicOut',
    animationDelay: (index: number) => offset + Math.round((index * 650) / Math.max(1, count - 1)),
  };
}

/** Shade the columns from a bright cap to a translucent base and light the inspected bucket. */
export function columnStyle(ink: Ink, count: number) {
  const [base, cap] = ink;
  return {
    ...barWave(count),
    barMaxWidth: 32,
    itemStyle: { color: gradient(cap, base + '85'), borderRadius: [5, 5, 0, 0] },
    emphasis: {
      // Avoid changing the emphasis state of hundreds of other bars on each pointer move.
      focus: count > 120 ? 'none' : 'self',
      itemStyle: { color: gradient(cap, base), shadowColor: cap + '66', shadowBlur: 12 },
    },
    blur: { itemStyle: { opacity: 0.48 } },
  };
}

/** Keep the wash below the TVL trace, leaving the grid visible. */
export const tvlArea = { opacity: 1, color: gradient('#FF258A55', '#B147FF04') };
