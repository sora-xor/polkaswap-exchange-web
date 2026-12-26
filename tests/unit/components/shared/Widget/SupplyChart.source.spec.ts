import { describe, expect, it } from 'vitest';

import chartLoaderSource from '@/composables/useStatsChart.ts?raw';
import supplyChartSource from '@/components/shared/Widget/SupplyChart.vue?raw';

describe('SupplyChart source', () => {
  it('uses direct shared component imports instead of the lazy registry', () => {
    expect(supplyChartSource).not.toContain('lazyComponent(');
    expect(supplyChartSource).not.toContain('Components.');
    expect(supplyChartSource).not.toContain("from '@/router'");
    expect(supplyChartSource).toContain("import BaseWidget from '@/components/shared/Widget/Base.vue';");
    expect(supplyChartSource).toContain("import ChartSkeleton from '@/components/shared/Chart/ChartSkeleton.vue';");
    expect(supplyChartSource).toContain("import PriceChange from '@/components/shared/PriceChange.vue';");
    expect(supplyChartSource).toContain("import StatsFilter from '@/components/shared/Stats/StatsFilter.vue';");
    expect(supplyChartSource).toContain(
      "import { getMintBurnRange, getSupplyRange } from '@/components/shared/Widget/supplyChart.utils';"
    );
    expect(supplyChartSource).toContain(
      "import TokenSelectButton from '@/components/shared/Input/TokenSelectButton.vue';"
    );
    expect(supplyChartSource).toContain("import SelectToken from '@/components/shared/SelectAsset/SelectToken.vue';");
  });

  it('applies an explicit supply axis range so small movements are visible', () => {
    expect(supplyChartSource).toContain('const supplyRange = computed(() => getSupplyRange(plot.value));');
    expect(supplyChartSource).toContain('const mintBurnRange = computed(() => getMintBurnRange(plot.value));');
    expect(supplyChartSource).toContain('...(mintBurnRange.value ?? {}),');
    expect(supplyChartSource).toContain('...(supplyRange.value ?? {}),');
  });

  it('queries through the current wall-clock time so fresh snapshots after the bucket boundary are included', () => {
    expect(chartLoaderSource).toContain('requestedAt.value = Date.now();');
    expect(supplyChartSource).toContain('const now = Math.floor(nowMs / 1000);');
    expect(supplyChartSource).not.toContain('Math.floor(Date.now() / (seconds * 1000)) * seconds');
  });
});
