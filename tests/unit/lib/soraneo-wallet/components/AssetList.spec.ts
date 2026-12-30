import { mount } from '@vue/test-utils';
import { defineComponent, h, nextTick, ref, type Component } from 'vue';
import { describe, expect, it, vi } from 'vitest';

import AssetList from '@/lib/soraneo-wallet/src/components/AssetList.vue';

import type { Asset } from '@/lib/substrate/sdk/assets/types';

vi.mock('@/composables/useTranslation', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
  }),
}));

vi.mock('@/util', () => ({
  getCssVariableValue: vi.fn(() => '71'),
  getScrollbarWidth: vi.fn(() => 0),
}));

const RecycleScrollerStub = defineComponent({
  name: 'RecycleScrollerStub',
  props: {
    items: {
      type: Array,
      default: () => [],
    },
  },
  setup(props, { attrs, slots, expose }) {
    expose({ ready: true });

    return () =>
      h(
        'div',
        {
          class: 'recycle-scroller-stub',
          ...(attrs as Record<string, unknown>),
        },
        [slots.before?.(), ...(props.items as Asset[]).map((item, index) => slots.default?.({ item, index }))]
      );
  },
});

const RecycleScrollerWithPlaceholderStub = defineComponent({
  name: 'RecycleScrollerWithPlaceholderStub',
  props: {
    items: {
      type: Array,
      default: () => [],
    },
  },
  setup(props, { attrs, slots, expose }) {
    expose({ ready: true });

    return () =>
      h(
        'div',
        {
          class: 'recycle-scroller-placeholder-stub',
          ...(attrs as Record<string, unknown>),
        },
        [
          slots.before?.(),
          slots.default?.(),
          ...(props.items as Asset[]).map((item, index) => slots.default?.({ item, index })),
        ]
      );
  },
});

const AssetListItemStub = defineComponent({
  name: 'AssetListItemStub',
  props: {
    asset: {
      type: Object,
      required: true,
    },
  },
  emits: ['click'],
  setup(props, { emit }) {
    return () =>
      h(
        'div',
        {
          class: 'asset-item-stub',
          onClick: (event: MouseEvent) => emit('click', event),
        },
        (props.asset as Asset).symbol
      );
  },
});

const ScrollbarStub = defineComponent({
  name: 'ScrollbarStub',
  template: '<div class="scrollbar-stub"></div>',
});

const asset: Asset = {
  address: 'asset-1',
  symbol: 'AAA',
  name: 'Asset AAA',
  decimals: 18,
} as Asset;

describe('Wallet AssetList', () => {
  it('measures after the vendored scroller renders and coalesces asset and size updates', async () => {
    const { RecycleScroller } = await vi.importActual<{ RecycleScroller: Component }>('vue-virtual-scroller');
    const wrapper = mount(AssetList, {
      props: { assets: [asset] },
      global: {
        components: { RecycleScroller },
        stubs: {
          ResizeObserver: true,
          vObserveVisibility: true,
          'asset-list-item': AssetListItemStub,
          scrollbar: ScrollbarStub,
        },
      },
    });
    const scroller = wrapper.getComponent(RecycleScroller);
    const height = vi.fn(() => 400);
    Object.defineProperties(scroller.element, {
      clientHeight: { value: 100 },
      scrollHeight: { get: height },
      scrollTop: { value: 25 },
    });
    expect(wrapper.vm.scrollHeight).toBe(0);
    await nextTick();
    await nextTick();
    expect(scroller.classes()).toContain('ready');
    expect(wrapper.vm.barSize).toBe(25);
    expect(wrapper.vm.barMove).toBe(25);
    expect(wrapper.vm.scrollHeight).toBe(400);

    height.mockClear().mockReturnValue(200);
    await wrapper.setProps({ assets: [asset, { ...asset, address: 'asset-2' }], size: 2 });
    expect(height).toHaveBeenCalledTimes(1);
    expect(wrapper.vm.barSize).toBe(50);
    expect(wrapper.vm.scrollHeight).toBe(200);
    wrapper.unmount();
  });

  it('stops waiting on unmount without leaving a polling timer', async () => {
    vi.useFakeTimers();
    try {
      const ready = ref(false);
      const scroller = defineComponent({
        setup: () => ({ ready }),
        template: '<div class="pending-scroller" />',
      });
      const wrapper = mount(AssetList, {
        global: { stubs: { 'recycle-scroller': scroller, scrollbar: ScrollbarStub } },
      });
      const height = vi.fn(() => 400);
      Object.defineProperty(wrapper.get('.pending-scroller').element, 'scrollHeight', { get: height });
      await nextTick();
      wrapper.unmount();
      ready.value = true;
      await nextTick();
      expect(height).not.toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps measurements finite while hidden and refreshes on visibility and resize', async () => {
    const wrapper = mount(AssetList, {
      global: { stubs: { 'recycle-scroller': RecycleScrollerStub, scrollbar: ScrollbarStub } },
    });
    const scroller = wrapper.getComponent(RecycleScrollerStub);
    await nextTick();
    expect(wrapper.vm.barSize).toBe(0);
    expect(wrapper.vm.barMove).toBe(0);

    const viewport = vi.fn(() => 100);
    Object.defineProperties(scroller.element, {
      clientHeight: { get: viewport },
      scrollHeight: { value: 400 },
    });
    scroller.vm.$emit('visible');
    expect(wrapper.vm.barSize).toBe(25);
    viewport.mockReturnValue(200);
    scroller.vm.$emit('resize');
    expect(wrapper.vm.barSize).toBe(50);
    wrapper.unmount();
  });

  it('forwards item click once with the selected asset payload', async () => {
    const onClick = vi.fn();
    const wrapper = mount(AssetList, {
      props: {
        assets: [asset],
      },
      attrs: {
        onClick,
      },
      global: {
        stubs: {
          'recycle-scroller': RecycleScrollerStub,
          'asset-list-item': AssetListItemStub,
          scrollbar: ScrollbarStub,
        },
      },
    });

    await wrapper.get('.asset-item-stub').trigger('click');

    expect(onClick).toHaveBeenCalledTimes(1);
    expect(onClick.mock.calls[0]?.[0]).toMatchObject({
      address: asset.address,
      symbol: asset.symbol,
    });
  });

  it('preserves non-listener attrs on the root node', () => {
    const wrapper = mount(AssetList, {
      props: {
        assets: [asset],
      },
      attrs: {
        'data-test-id': 'asset-list-root',
      },
      global: {
        stubs: {
          'recycle-scroller': RecycleScrollerStub,
          'asset-list-item': AssetListItemStub,
          scrollbar: ScrollbarStub,
        },
      },
    });

    expect(wrapper.get('.asset-list').attributes('data-test-id')).toBe('asset-list-root');
  });

  it('ignores recycle scroller placeholder renders without slot props', () => {
    const mountComponent = () =>
      mount(AssetList, {
        props: {
          assets: [asset],
        },
        global: {
          stubs: {
            'recycle-scroller': RecycleScrollerWithPlaceholderStub,
            'asset-list-item': AssetListItemStub,
            scrollbar: ScrollbarStub,
          },
        },
      });

    expect(mountComponent).not.toThrow();
    const wrapper = mountComponent();
    expect(wrapper.findAll('.asset-item-stub')).toHaveLength(1);
  });
});
