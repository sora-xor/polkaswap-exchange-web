import { mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';

import StatsPage from '@/features/misc/pages/StatsPage.vue';

vi.mock('@/composables/useTranslation', () => ({
  useTranslation: () => ({ t: (key: string) => key, TranslationConsts: { TVL: 'TVL' } }),
}));
vi.mock('@/components/shared/Widget/Base.vue', () => ({
  default: { template: '<section><slot name="filters"/><slot/></section>' },
}));
vi.mock('@/features/misc/components/stats/NetworkStats.vue', () => ({
  default: { template: '<header><slot name="actions"/></header>' },
}));
vi.mock('@/features/misc/components/stats/TvlChart.vue', () => ({ default: { template: '<div/>' } }));
vi.mock('@/features/misc/components/stats/BarChart.vue', () => ({ default: { template: '<div/>' } }));
vi.mock('@/components/shared/Widget/SupplyChart.vue', async () => {
  const { inject } = await import('vue');
  const { chartLinkKey } = await import('@/components/shared/Chart/chartInspection');
  return {
    default: {
      setup: () => ({ linked: inject(chartLinkKey)!.enabled }),
      template: '<output>{{ linked }}</output>',
    },
  };
});

describe('Statistics page', () => {
  it('provides the switch to its own charts without leaking settings across mounted pages', async () => {
    const first = mount(StatsPage);
    const second = mount(StatsPage);
    const button = first.get('header button');
    expect(button.attributes('aria-pressed')).toBe('true');
    await button.trigger('click');
    expect(button.attributes('aria-pressed')).toBe('false');
    expect(first.get('output').text()).toBe('false');
    expect(second.get('output').text()).toBe('true');
    first.unmount();
    second.unmount();
  });
});
