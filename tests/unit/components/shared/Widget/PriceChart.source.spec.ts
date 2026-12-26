import { describe, expect, it } from 'vitest';

import priceChartSource from '@/components/shared/Widget/PriceChart.vue?raw';

describe('PriceChart source', () => {
  it('gives WebKit a definite chart height only in self-sizing cards such as Order Book', () => {
    const standalone = priceChartSource.match(/&:not\(\.full\) \.charts-container \.chart\s*\{([^}]+)\}/)?.[1];
    expect(standalone).toMatch(/\sheight:\s*260px/);
    expect(standalone).toMatch(/flex:\s*none/);
    expect(priceChartSource).toMatch(/&\.full \.charts-container \.chart\s*\{\s*min-height:/);
  });

  it('uses direct shared component imports instead of the lazy registry', () => {
    expect(priceChartSource).not.toContain('lazyComponent(');
    expect(priceChartSource).not.toContain('Components.');
    expect(priceChartSource).not.toContain("from '@/router'");
    expect(priceChartSource).toContain("import BaseWidget from '@/components/shared/Widget/Base.vue';");
    expect(priceChartSource).toContain(
      "import SvgIconButton from '@/components/shared/Button/SvgIconButton/SvgIconButton.vue';"
    );
    expect(priceChartSource).toContain("import TokensRow from '@/components/shared/TokensRow.vue';");
    expect(priceChartSource).toContain("import StatsFilter from '@/components/shared/Stats/StatsFilter.vue';");
    expect(priceChartSource).toContain("import ChartSkeleton from '@/components/shared/Chart/ChartSkeleton.vue';");
  });

  it('uses the ECharts line-height option spelling', () => {
    expect(priceChartSource).toContain('lineHeight: 1.5');
    expect(priceChartSource).not.toContain('lineHeigth');
  });
});
