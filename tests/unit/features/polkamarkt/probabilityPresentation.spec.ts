import { mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';

import MarketOutcomeChart from '@/features/polkamarkt/components/MarketOutcomeChart.vue';
import MarketShareWidget from '@/features/polkamarkt/components/MarketShareWidget.vue';
import type { PolkamarktMarket } from '@/features/polkamarkt/types';

vi.mock('@/composables/useTranslation', () => ({
  useTranslation: () => ({
    t: (key: string) => ({ 'polkamarkt.outcomes.yes': 'YES', 'polkamarkt.outcomes.no': 'NO' })[key] ?? key,
  }),
}));

const market: PolkamarktMarket = {
  id: '42',
  chainId: 42,
  title: 'Will Bitcoin reach $100,000?',
  category: 'Crypto',
  description: 'Use the published closing price.',
  liquidity: 100,
  volume: 10,
  probability: 59.86,
};

describe('Polkamarkt current probability presentation', () => {
  it.each([
    [59.86, '60%', '40%'],
    [41.83, '42%', '58%'],
    [50.5, '51%', '49%'],
    [0.8, '<1%', '>99%'],
  ] as const)('shows current %s odds instead of an older indexed snapshot', (probability, yes, no) => {
    const wrapper = mount(MarketOutcomeChart, {
      props: {
        market: { ...market, probability },
        points: [{ id: 'old', timestamp: 1, probability: 87 }],
      },
    });
    expect(wrapper.get('[data-testid="market-history-label-yes"]').text()).toBe(`YES ${yes}`);
    expect(wrapper.get('[data-testid="market-history-label-no"]').text()).toBe(`NO ${no}`);
    // The curve must end at the live probability, not at the stale 87% snapshot.
    const chartHeight = 220;
    const padding = 24;
    const y = padding + ((100 - probability) / 100) * (chartHeight - padding * 2);
    const line = wrapper.get('[data-testid="market-history-line-yes"]').attributes('d')!;
    expect(Number(line.split(' ').at(-1))).toBeCloseTo(y, 1);
    expect(Number(wrapper.get('[data-testid="market-history-end-yes"]').attributes('d')!.split(' ')[2])).toBeCloseTo(y);
  });

  it('uses the latest snapshot when a current quote is unavailable', () => {
    const wrapper = mount(MarketOutcomeChart, {
      props: { market: { ...market, probability: undefined }, points: [{ id: 'latest', probability: 41.83 }] },
    });
    expect(wrapper.get('[data-testid="market-history-label-yes"]').text()).toBe('YES 42%');
    expect(wrapper.get('[data-testid="market-history-label-no"]').text()).toBe('NO 58%');
  });

  it('leads from today to both possible results until the market closes, split like the chance', () => {
    const now = Date.now();
    const day = 86_400_000;
    const points = [
      { id: 'a', timestamp: Math.floor((now - 30 * day) / 1000), probability: 50 },
      { id: 'b', timestamp: Math.floor((now - 15 * day) / 1000), probability: 70 },
    ];
    const open = mount(MarketOutcomeChart, {
      props: { market: { ...market, probability: 75 }, points, closesAt: now + 15 * day },
    });
    const outcomes = open
      .findAll('.market-outcome-chart__future')
      .map((line) => line.attributes('data-polkamarkt-outcome'));
    expect(outcomes.filter((outcome) => outcome === 'YES')).toHaveLength(18);
    expect(outcomes.filter((outcome) => outcome === 'NO')).toHaveLength(6);
    // Three dates: the first trade, today and the close.
    expect(open.findAll('.market-outcome-chart__axis span')).toHaveLength(3);
    // The second snapshot is halfway in time, so it is halfway along the drawn history.
    const xs = [
      ...open
        .get('[data-testid="market-history-line-yes"]')
        .attributes('d')!
        .matchAll(/[ML] ([\d.]+)/g),
    ].map((match) => Number(match[1]));
    expect(xs).toHaveLength(3);
    expect(xs[1]).toBeCloseTo((xs[0] + xs[2]) / 2, 0);

    const closed = mount(MarketOutcomeChart, { props: { market: { ...market, probability: 75 }, points } });
    expect(closed.find('[data-testid="market-history-futures"]').exists()).toBe(false);
    expect(closed.findAll('.market-outcome-chart__axis span')).toHaveLength(2);

    const unknown = mount(MarketOutcomeChart, {
      props: { market: { ...market, probability: undefined }, points, closesAt: now + 15 * day },
    });
    expect(unknown.find('[data-testid="market-history-futures"]').exists()).toBe(false);
  });

  it('keeps share widget odds consistent with sub-percent market cards', () => {
    const wrapper = mount(MarketShareWidget, { props: { market: { ...market, probability: 0.8 } } });
    expect(wrapper.text()).toContain('<1%');
    expect(wrapper.text()).toContain('>99%');
  });
});
