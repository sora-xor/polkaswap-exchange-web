import { mount } from '@vue/test-utils';
import { defineComponent, h } from 'vue';
import { describe, expect, it, vi } from 'vitest';
import QuantAtlasMap from '@/features/bot-trading/components/quant/QuantAtlasMap.vue';
import { decodeStudioLink } from '@/features/bot-trading/quant-studio';
import type { QuantAtlasMarket } from '@/features/bot-trading/quant-loop';

vi.mock('@/composables/useTranslation', () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) => (values ? `${key} ${JSON.stringify(values)}` : key),
  }),
}));

const ParallelStub = defineComponent({
  name: 'QuantParallel',
  props: [
    'axes',
    'data',
    'columns',
    'rows',
    'colorKey',
    'current',
    'strong',
    'ariaLabel',
    'help',
    'clearLabel',
    'countLabel',
    'paused',
  ],
  emits: ['select', 'hover'],
  setup:
    (_props, { slots }) =>
    () =>
      h('div', { 'data-testid': 'parallel' }, slots.tooltip?.({ row: 1 })),
});
const LinkStub = defineComponent({
  name: 'RouterLink',
  props: ['to'],
  setup:
    (props, { slots }) =>
    () =>
      h('a', { 'data-to': JSON.stringify(props.to) }, slots.default?.()),
});

const ATLAS: QuantAtlasMarket = {
  market: 'PSWAP',
  splitAt: Date.UTC(2026, 5, 10, 2),
  entries: [
    {
      id: 'reversion:48/15/10:3',
      family: 'reversion',
      amount: '3',
      first: 46.65,
      second: 21.48,
      drop: 49.18,
      holding: 87.26,
      trades: 38,
      robust: true,
      selected: true,
    },
    {
      id: 'guarded:168/40/-5/-15:2',
      family: 'guarded',
      amount: '2',
      first: 0,
      second: 0,
      drop: 0,
      holding: 0,
      trades: 0,
      robust: false,
      selected: false,
    },
  ],
};

function render(atlas: QuantAtlasMarket | null = ATLAS) {
  return mount(QuantAtlasMap, {
    props: { atlas, ariaLabel: 'Strategies tested', locale: 'en-US' },
    global: { stubs: { QuantParallel: ParallelStub, RouterLink: LinkStub } },
  });
}

const advanced = '[data-testid="strategy-advanced"]';
const pinnedRule = '[data-testid="quant-atlas-pinned"]';
const familyButton = '[data-testid="strategy-family-reversion"]';
const indexControl = '[data-testid="strategy-index"]';

describe('QuantAtlasMap', () => {
  it('keeps the board range independent of a pinned rule and the advanced axes', async () => {
    const wrapper = render();
    await wrapper.setProps({ highlight: { label: '0%', rows: [1] } });
    await wrapper.get(familyButton).trigger('click');
    expect(wrapper.get(pinnedRule).text()).toContain('bots.quant.atlas.used');
    await wrapper.get(advanced).trigger('click');
    expect(wrapper.getComponent(ParallelStub).props('rows')).toBe(2);
    expect(wrapper.getComponent(ParallelStub).props('current')).toBe(0);
    wrapper.vm.showGraph();
    await wrapper.vm.$nextTick();
    expect(wrapper.get(advanced).attributes('aria-pressed')).toBe('false');
    expect(wrapper.get('[data-testid="strategy-highlight"]').text()).toContain('0%');
    await wrapper.get('[data-testid="strategy-clear-highlight"]').trigger('click');
    expect(wrapper.emitted('clearHighlight')).toEqual([[]]);
    await wrapper.setProps({ highlight: null });
    expect(wrapper.find('[data-testid="strategy-highlight"]').exists()).toBe(false);
    expect(wrapper.get(pinnedRule).text()).toContain('bots.quant.atlas.used');
    wrapper.unmount();
  });

  it('opens with the relationship graph and pins the same candidate as Advanced', async () => {
    const wrapper = render();
    expect(wrapper.findComponent(ParallelStub).exists()).toBe(false);
    expect(wrapper.text()).not.toContain('bots.quant.atlas.caption');
    expect(wrapper.get('[data-testid="strategy-graph"]').attributes('aria-label')).toBe('Strategies tested');
    await wrapper.get('[data-testid="strategy-family-guarded"]').trigger('click');
    expect(wrapper.get(pinnedRule).text()).toContain('bots.quant.atlas.rejected');
    expect(wrapper.find(indexControl).exists()).toBe(false);
    await wrapper.get(advanced).trigger('click');
    expect(wrapper.getComponent(ParallelStub).props('current')).toBe(1);
    await wrapper.get(advanced).trigger('click');
    await wrapper.get('[data-testid="strategy-family-guarded"]').trigger('click');
    expect(wrapper.find(pinnedRule).exists()).toBe(false);
  });

  it('chooses a used rule before other passed and rejected rules', async () => {
    const used = ATLAS.entries[0];
    const rejected = { ...used, id: 'reversion:24/15/-5:2', amount: '2', robust: false, selected: false };
    const passed = { ...used, id: 'reversion:48/15/10:2', amount: '2', selected: false };
    const wrapper = render({ ...ATLAS, entries: [rejected, ATLAS.entries[1], passed, used] });
    const group = wrapper.get(familyButton);
    await group.trigger('click');
    expect(group.attributes('aria-expanded')).toBe('true');
    expect(wrapper.get(pinnedRule).text()).toContain('bots.quant.atlas.used');
    expect(wrapper.get(indexControl).attributes('aria-valuetext')).toBe('1 / 3');
    const [previous, next] = wrapper.findAll('.scrub button');
    expect(previous.attributes('disabled')).toBeDefined();
    await next.trigger('click');
    expect(wrapper.get(pinnedRule).text()).toContain('bots.quant.atlas.passed');
    const to = JSON.parse(wrapper.get('[data-testid="quant-atlas-studio"]').attributes('data-to')!);
    expect(decodeStudioLink(to.query.studio)?.state.values.amount).toBe(2);
    await previous.trigger('click');
    expect(wrapper.get(pinnedRule).text()).toContain('bots.quant.atlas.used');
    await wrapper.get(indexControl).setValue('2');
    expect(wrapper.get(pinnedRule).text()).toContain('bots.quant.atlas.rejected');
    expect(wrapper.get(indexControl).attributes('aria-valuetext')).toBe('3 / 3');
    expect(next.attributes('disabled')).toBeDefined();
    await wrapper.get(advanced).trigger('click');
    expect(wrapper.getComponent(ParallelStub).props('current')).toBe(0);
    await wrapper.get(advanced).trigger('click');
    expect(wrapper.get(indexControl).attributes('aria-valuetext')).toBe('3 / 3');
    await wrapper.get(familyButton).trigger('click');
    expect(wrapper.find(pinnedRule).exists()).toBe(false);
  });

  it('handles a single family without passing checks, refreshed history and absent data', async () => {
    const wrapper = render({ ...ATLAS, entries: [ATLAS.entries[1]] });
    await wrapper.get('.family').trigger('click');
    expect(wrapper.get(pinnedRule).text()).toContain('bots.quant.atlas.rejected');
    await wrapper.setProps({ atlas: ATLAS });
    expect(wrapper.find(pinnedRule).exists()).toBe(false);
    await wrapper.setProps({ atlas: { ...ATLAS, entries: [] } });
    expect(wrapper.find('[data-testid="strategy-graph"]').exists()).toBe(false);
    expect(wrapper.find(advanced).exists()).toBe(false);
    expect(render(null).findComponent(ParallelStub).exists()).toBe(false);
  });

  it('packs every tested strategy into seven dimensions and marks robust and used ones in Advanced', async () => {
    const wrapper = render();
    await wrapper.get(advanced).trigger('click');
    const parallel = wrapper.getComponent(ParallelStub);
    expect(parallel.props('columns')).toEqual(['family', 'amount', 'trades', 'holding', 'maxDrop', 'first', 'second']);
    expect(parallel.props('rows')).toBe(2);
    const data = parallel.props('data') as Float32Array;
    expect(Array.from(data.slice(0, 7))).toEqual(
      [0, 3, 38, 0.8726, 0.4918, 0.4665, 0.2148].map((value) => Math.fround(value))
    );
    expect(Array.from(parallel.props('strong') as Uint8Array)).toEqual([1, 0]);
    expect(parallel.props('current')).toBe(0);
    const axes = parallel.props('axes') as { key: string; categories?: { label: string }[]; invert?: boolean }[];
    expect(axes.map((axis) => axis.key)).toEqual([
      'family',
      'amount',
      'trades',
      'holding',
      'maxDrop',
      'first',
      'second',
    ]);
    expect(axes[0].categories?.map((category) => category.label)).toContain('bots.quant.families.guarded');
    expect(axes.find((axis) => axis.key === 'maxDrop')?.invert).toBe(true);
  });

  it('explains a hovered line with its rules in words and whether it passed', async () => {
    const wrapper = render();
    await wrapper.get(advanced).trigger('click');
    const tip = wrapper.get('[data-testid="parallel"]').text();
    expect(tip).toContain('bots.quant.families.guarded');
    expect(tip).toContain('bots.quant.rule.deviationBelow {"window":168,"value":"-40"}');
    expect(tip).toContain('bots.quant.rule.momentumAbove {"window":168,"value":"-15"}');
    expect(tip).toContain('bots.quant.atlas.rejected');
  });

  it("links to the Strategy Studio starting from the bot's own strategy", () => {
    const to = JSON.parse(render().get('[data-testid="quant-atlas-builder"]').attributes('data-to')!);
    expect(to.params).toEqual({ section: 'discover' });
    expect(decodeStudioLink(to.query.studio)?.state).toEqual({
      recipe: 'dip',
      values: { window: 48, buy: 15, sell: 10, amount: 3 },
    });
    expect(render(null).find('[data-testid="quant-atlas-builder"]').exists()).toBe(false);
  });

  it('pins a clicked line, links it to the Strategy Studio and unpins on a second click or market change', async () => {
    const wrapper = render();
    await wrapper.get(advanced).trigger('click');
    expect(wrapper.text()).toContain('bots.quant.atlas.caption');
    const parallel = wrapper.getComponent(ParallelStub);
    parallel.vm.$emit('select', 0);
    await wrapper.vm.$nextTick();
    const pinned = wrapper.get('[data-testid="quant-atlas-pinned"]');
    expect(pinned.text()).toContain('bots.quant.atlas.used');
    expect(pinned.text()).toContain('bots.quant.rule.deviationAbove {"window":48,"value":"+10"}');
    const to = JSON.parse(wrapper.get('[data-testid="quant-atlas-studio"]').attributes('data-to')!);
    expect(to.params).toEqual({ section: 'discover' });
    expect(decodeStudioLink(to.query.studio)).toEqual({
      market: 'PSWAP',
      state: { recipe: 'dip', values: { window: 48, buy: 15, sell: 10, amount: 3 } },
    });
    parallel.vm.$emit('select', 0);
    await wrapper.vm.$nextTick();
    expect(wrapper.find('[data-testid="quant-atlas-pinned"]').exists()).toBe(false);
    parallel.vm.$emit('select', 1);
    await wrapper.setProps({ atlas: { ...ATLAS, market: 'DAI' } });
    expect(wrapper.find('[data-testid="quant-atlas-pinned"]').exists()).toBe(false);
  });
});
