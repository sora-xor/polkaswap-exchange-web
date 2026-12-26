import { mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';

import type { PolkamarktMarket } from '@/features/polkamarkt/types';

vi.mock('@/composables/useTranslation', () => ({
  useTranslation: () => ({
    t: (key: string, params?: Record<string, unknown>) => (params ? `${key} ${JSON.stringify(params)}` : key),
    language: { value: 'en' },
  }),
}));

import FutureSightHero from '@/features/polkamarkt/components/FutureSightHero.vue';
import MarketCard from '@/features/polkamarkt/components/MarketCard.vue';
import MarketFuturesFan from '@/features/polkamarkt/components/MarketFuturesFan.vue';
import MarketList from '@/features/polkamarkt/components/MarketList.vue';
import MyPositionsPanel from '@/features/polkamarkt/components/MyPositionsPanel.vue';
import { useMarketLabels } from '@/features/polkamarkt/composables/useMarketLabels';

const market: PolkamarktMarket = {
  id: 'm-1',
  chainId: 1,
  title: 'Will it rain tomorrow? YES if the station reports rain.',
  description: '',
  category: 'Macro',
  liquidity: 10,
  volume: 250,
  probability: 63,
  status: 'Open',
  closeBlock: 14_500,
};
const resolved: PolkamarktMarket = { ...market, id: 'm-2', chainId: 2, status: 'Resolved', resolutionOutcome: 'YES' };
const stubs = { 's-button': { template: '<button><slot /></button>' }, 's-icon': true };

describe('market labels', () => {
  const { statusLabel, closingLabel, volumeLabel } = useMarketLabels();

  it('counts the close from the current block and stays silent without one', () => {
    // 14,400 blocks of six seconds are one day.
    expect(closingLabel(market, 100)).toMatch(/closesAround .*\(in 24 hours\)/);
    expect(closingLabel(market, 0)).toBe('');
    expect(closingLabel(market, 14_501)).toBe('');
    expect(closingLabel(undefined, 100)).toBe('');
  });

  it('names statuses with the current block in mind', () => {
    expect(statusLabel(market, 100)).toBe('polkamarkt.status.active');
    expect(statusLabel(market, 14_501)).toBe('polkamarkt.status.closed');
    expect(statusLabel(resolved, 100)).toBe('Resolved');
    expect(volumeLabel(1234.5)).toBe('polkamarkt.markets.groupTotals {"volume":"$1,235"}');
  });
});

describe('MarketCard', () => {
  it('opens the market from the card and the question, and picks a side from the odds', async () => {
    const wrapper = mount(MarketCard, { props: { market, currentBlock: 100 } });
    await wrapper.get('.market-card__question').trigger('click');
    expect(wrapper.emitted('select')).toEqual([[market]]);

    const [yes, no] = wrapper.findAll('button.market-card__outcome');
    await no.trigger('click');
    expect(wrapper.emitted('pick')).toEqual([[market, 'NO']]);
    await yes.trigger('click');
    expect(wrapper.emitted('pick')).toHaveLength(2);
    // Picking a side must not also count as opening the card.
    expect(wrapper.emitted('select')).toHaveLength(1);
  });

  it('offers no sides once trading has ended', async () => {
    const wrapper = mount(MarketCard, { props: { market: resolved, currentBlock: 100, showStatus: true } });
    expect(wrapper.findAll('button')).toHaveLength(1);
    expect(wrapper.get('.market-card__status').text()).toBe('Resolved');
    expect(wrapper.find('.market-card__closing').exists()).toBe(false);
    await wrapper.get('.market-card__outcome').trigger('click');
    expect(wrapper.emitted('pick')).toBeUndefined();
    expect(wrapper.emitted('select')).toHaveLength(1);
  });

  it('keeps "<1%" in reading order in right-to-left languages', () => {
    const wrapper = mount(MarketCard, { props: { market: { ...market, probability: 0.4 }, currentBlock: 100 } });
    const odds = wrapper.findAll('.market-card__outcome strong bdi');
    expect(odds.map((item) => [item.attributes('dir'), item.text()])).toEqual([
      ['ltr', '<1%'],
      ['ltr', '>99%'],
    ]);
  });

  it('draws as many threads to YES as the market gives YES a chance', () => {
    const fan = mount(MarketFuturesFan, { props: { probability: 63 } });
    expect(fan.attributes('aria-hidden')).toBe('true');
    expect(fan.findAll('path[data-polkamarkt-outcome="YES"]')).toHaveLength(13);
    expect(fan.findAll('path[data-polkamarkt-outcome="NO"]')).toHaveLength(7);
    expect(mount(MarketFuturesFan).findAll('[data-polkamarkt-outcome]')).toHaveLength(0);
  });
});

describe('FutureSightHero', () => {
  it('features a market on the board without choosing a side for the visitor', async () => {
    const wrapper = mount(FutureSightHero, { props: { market, currentBlock: 100, side: 'YES' } });
    expect(wrapper.get('h2').text()).toBe('Will it rain tomorrow?');
    expect(wrapper.get('.future-hero__caption').text()).toContain('"count":63');
    expect(wrapper.find('.future-hero__outcome--chosen').exists()).toBe(false);
    expect(wrapper.find('[aria-pressed]').exists()).toBe(false);

    await wrapper.get('.future-hero__open').trigger('click');
    expect(wrapper.emitted('open')).toEqual([[market]]);
    await wrapper.get('[data-testid="polkamarkt-hero-no"]').trigger('click');
    expect(wrapper.emitted('pick')).toEqual([[market, 'NO']]);
  });

  it('is the heading inside a market, marks the chosen side and leads back', async () => {
    const wrapper = mount(FutureSightHero, { props: { market, currentBlock: 100, detail: true, side: 'NO' } });
    expect(wrapper.get('h1').text()).toBe('Will it rain tomorrow?');
    expect(wrapper.get('.future-hero__outcome--chosen').attributes('data-testid')).toBe('polkamarkt-hero-no');
    expect(wrapper.get('[data-testid="polkamarkt-hero-no"]').attributes('aria-pressed')).toBe('true');
    await wrapper.get('.future-hero__back').trigger('click');
    expect(wrapper.emitted('back')).toHaveLength(1);
  });

  it('shows the result instead of the last odds and takes no more picks', async () => {
    const wrapper = mount(FutureSightHero, { props: { market: resolved, currentBlock: 100, detail: true } });
    expect(wrapper.findAll('.future-hero__outcome strong').map((item) => item.text())).toEqual(['✓', '—']);
    expect(wrapper.get('.future-hero__caption').text()).toContain('polkamarkt.outcomes.yes');
    expect(wrapper.text()).not.toContain('63%');
    await wrapper.get('[data-testid="polkamarkt-hero-yes"]').trigger('click');
    expect(wrapper.emitted('pick')).toBeUndefined();
  });

  it('says when odds are missing and when markets are still loading', async () => {
    const wrapper = mount(FutureSightHero, { props: { loading: true } });
    expect(wrapper.get('[role="status"]').text()).toBe('polkamarkt.loadingMarkets');
    expect(wrapper.find('.future-hero__outcomes').exists()).toBe(false);
    // Nothing to end in, so the threads fade out.
    expect(wrapper.find('.future-hero__art--open').exists()).toBe(true);

    await wrapper.setProps({ loading: false, market: { ...market, probability: undefined }, currentBlock: 100 });
    expect(wrapper.find('.future-hero__art--open').exists()).toBe(false);
    expect(wrapper.get('.future-hero__caption').text()).toBe('polkamarkt.future.unknown');
    expect(wrapper.findAll('.future-hero__outcome strong').map((item) => item.text())).toEqual(['—', '—']);
  });
});

describe('MarketList', () => {
  it('leaves out the featured market until a filter is used, but still counts it', async () => {
    const other = { ...market, id: 'm-3', chainId: 3, title: 'Will it snow?' };
    const wrapper = mount(MarketList, {
      props: { markets: [market, other], currentBlock: 100, featuredId: 'm-1' },
      global: { stubs },
    });
    expect(wrapper.findAll('.market-card__question').map((item) => item.text())).toEqual(['Will it snow?']);
    expect(wrapper.get('h2 span').text()).toBe('2');

    await wrapper.setProps({ search: 'rain' });
    expect(wrapper.findAll('.market-card__question').map((item) => item.text())).toEqual(['Will it rain tomorrow?']);
  });

  it('explains an empty list when the featured market is the only open one', () => {
    const wrapper = mount(MarketList, {
      props: { markets: [market], currentBlock: 100, featuredId: 'm-1' },
      global: { stubs },
    });
    expect(wrapper.get('.polkamarkt-empty').text()).toContain('polkamarkt.markets.onlyOpen');
    expect(wrapper.text()).not.toContain('polkamarkt.noMarkets');
  });

  it('shows placeholders on the first load only and passes picks on', async () => {
    const wrapper = mount(MarketList, { props: { markets: [], loading: true, currentBlock: 100 }, global: { stubs } });
    expect(wrapper.findAll('.polkamarkt-placeholder')).toHaveLength(3);
    expect(wrapper.find('.polkamarkt-empty').exists()).toBe(false);

    await wrapper.setProps({ markets: [market] });
    expect(wrapper.find('.polkamarkt-placeholder').exists()).toBe(false);
    await wrapper.get('button.market-card__outcome').trigger('click');
    expect(wrapper.emitted('pick')).toEqual([[market, 'YES']]);
  });
});

describe('MyPositionsPanel', () => {
  it('shows three positions with their full questions and folds the rest', async () => {
    const positions = [1, 2, 3, 4, 5].map((id) => ({
      id: `p${id}`,
      marketId: id,
      marketTitle: `Market ${id}`,
      yesShares: id,
      noShares: 0,
    }));
    const wrapper = mount(MyPositionsPanel, { props: { markets: [market], positions, trades: [], account: 'cn' } });
    expect(wrapper.findAll('div.my-markets__rows .my-row')).toHaveLength(3);
    expect(wrapper.get('.my-row strong').text()).toBe('Will it rain tomorrow?');
    expect(wrapper.get('details.my-markets__rows summary').text()).toBe('+2');
    expect(wrapper.findAll('details.my-markets__rows .my-row')).toHaveLength(2);

    await wrapper.get('.my-row').trigger('click');
    expect(wrapper.emitted('open-position')).toEqual([[positions[0]]]);
  });
});
