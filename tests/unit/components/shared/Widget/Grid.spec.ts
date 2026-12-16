import { flushPromises, mount } from '@vue/test-utils';
import { defineAsyncComponent, defineComponent, h } from 'vue';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Layout, LayoutWidget, ResponsiveLayouts } from '@/types/layout';

const layoutsStorageMock = {
  get: vi.fn(),
  set: vi.fn(),
  remove: vi.fn(),
};

vi.mock('@/utils/storage', () => {
  const createStorageStub = () => {
    const state: Record<string, string> = {};
    return {
      get: vi.fn((key: string) => state[key] ?? null),
      set: vi.fn((key: string, value: string) => {
        state[key] = value;
      }),
      remove: vi.fn((key: string) => {
        delete state[key];
      }),
    };
  };

  return {
    __esModule: true,
    default: createStorageStub(),
    settingsStorage: createStorageStub(),
    layoutsStorage: layoutsStorageMock,
    calculateStorageUsagePercentage: vi.fn(() => 0),
    clearLocalStorage: vi.fn(),
  };
});

vi.mock('@/lib/grid', () => {
  const GridLayout = defineComponent({
    name: 'GridLayoutStub',
    setup(_, { slots, attrs }) {
      return () => h('div', { ...attrs, class: ['grid-layout-stub', attrs.class as string] }, slots.default?.());
    },
  });

  const GridItem = defineComponent({
    name: 'GridItemStub',
    setup(_, { slots }) {
      return () => h('div', { class: 'grid-item-stub' }, slots.default?.());
    },
  });

  return {
    GridLayout,
    GridItem,
  };
});

let originalClientWidth: PropertyDescriptor | undefined;
let originalInnerWidth: PropertyDescriptor | undefined;

beforeAll(() => {
  originalClientWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get() {
      return 2200;
    },
  });

  originalInnerWidth = Object.getOwnPropertyDescriptor(window, 'innerWidth');
  Object.defineProperty(window, 'innerWidth', {
    configurable: true,
    writable: true,
    value: 2200,
  });
});

afterAll(() => {
  if (originalClientWidth) {
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', originalClientWidth);
  }
  if (originalInnerWidth) {
    Object.defineProperty(window, 'innerWidth', originalInnerWidth);
  }
});

afterEach(() => {
  window.history.replaceState({}, '', '/');
});

const defaultLayouts: ResponsiveLayouts = {
  lg: [
    { i: 'widget-1', x: 0, y: 0, w: 6, h: 4 } as LayoutWidget,
    { i: 'widget-2', x: 6, y: 0, w: 6, h: 4 } as LayoutWidget,
  ],
};

const baseModel = {
  'widget-1': true,
  'widget-2': false,
};

let Grid: typeof import('@/components/shared/Widget/Grid.vue').default;

const mountGrid = async (props?: Record<string, unknown>) => {
  const wrapper = mount(Grid, {
    props: {
      gridId: 'test-grid',
      defaultLayouts,
      value: baseModel,
      ...props,
    },
  });

  await flushPromises();
  return wrapper;
};

describe('WidgetsGrid', () => {
  beforeEach(async () => {
    layoutsStorageMock.get.mockReset();
    layoutsStorageMock.set.mockReset();
    layoutsStorageMock.remove.mockReset();
    ({ default: Grid } = await import('@/components/shared/Widget/Grid.vue'));
  });

  it('emits widgets visibility model based on the active layout', async () => {
    const wrapper = await mountGrid();

    const emitted = wrapper.emitted('update:modelValue') ?? [];
    expect(emitted.length).toBeGreaterThan(0);
    const [model] = emitted[emitted.length - 1];
    expect(Object.keys(wrapper.vm.layouts)).toContain('lg');
    expect((wrapper.vm.layouts.lg ?? []).length).toBeGreaterThan(0);
    expect((wrapper.props('defaultLayouts') as ResponsiveLayouts).lg?.length).toBeGreaterThan(0);
    expect(wrapper.vm.layout.length).toBeGreaterThan(0);
    expect(model).toEqual({
      'widget-1': true,
      'widget-2': false,
    });
  });

  it('keeps grid geometry while deferring a hidden widget import until it is enabled', async () => {
    const loadWidget = vi.fn(async () => defineComponent(() => () => h('span', 'Optional chart')));
    const Chart = defineAsyncComponent(loadWidget);
    const wrapper = mount(Grid, {
      props: { defaultLayouts, modelValue: baseModel },
      slots: {
        'widget-1': () => h('span', 'Swap form'),
        'widget-2': () => h(Chart),
      },
    });

    expect(wrapper.findAll('.grid-item-stub')).toHaveLength(2);
    await flushPromises();
    expect(wrapper.text()).toBe('Swap form');
    expect(loadWidget).not.toHaveBeenCalled();

    await wrapper.setProps({ modelValue: { ...baseModel, 'widget-2': true } });
    await flushPromises();
    expect(loadWidget).toHaveBeenCalledTimes(1);
    expect(wrapper.text()).toContain('Optional chart');
    wrapper.unmount();
  });

  it('mounts only the saved widgets for the measured breakpoint and restores defaults on reset', async () => {
    const [first, second] = defaultLayouts.lg!;
    layoutsStorageMock.get.mockReturnValue(JSON.stringify({ lg: [first], md: [second] }));
    const firstSlot = vi.fn(() => h('span', 'Default'));
    const wrapper = mount(Grid, {
      props: {
        gridId: 'test-grid',
        defaultLayouts: { lg: [first, second], md: [first, second] },
        breakpoints: { lg: 2300, md: 1440, sm: 1024, xs: 768, xss: 0 },
        modelValue: baseModel,
      },
      slots: { 'widget-1': firstSlot, 'widget-2': () => h('span', 'Saved') },
    });
    await flushPromises();
    expect(firstSlot).not.toHaveBeenCalled();
    expect(wrapper.text()).toBe('Saved');

    layoutsStorageMock.remove.mockImplementationOnce(() => {
      throw new DOMException('Read-only', 'SecurityError');
    });
    wrapper.vm.reset();
    await flushPromises();
    expect(wrapper.text()).toBe('Default');
    expect(layoutsStorageMock.get).toHaveBeenCalledOnce();
    wrapper.unmount();
  });

  it('supports modelValue/update:modelValue in addition to legacy value/input', async () => {
    const wrapper = await mountGrid({
      value: undefined,
      modelValue: baseModel,
    });

    const emittedModelValue = wrapper.emitted('update:modelValue') ?? [];
    expect(emittedModelValue.length).toBeGreaterThan(0);
    const [model] = emittedModelValue[emittedModelValue.length - 1];
    expect(model).toEqual({
      'widget-1': true,
      'widget-2': false,
    });
  });

  it('updates widget height while resizing and persists layouts', async () => {
    const wrapper = await mountGrid({ resizable: true });

    wrapper.vm.layout = [
      {
        i: 'widget-1',
        x: 0,
        y: 0,
        w: 4,
        h: 1,
        minH: 1,
      },
    ] as unknown as Layout;

    wrapper.vm.onResize('widget-1', { width: 0, height: 60 });
    expect(wrapper.vm.layout[0].h).toBeGreaterThan(1);

    const updatedLayout = [
      {
        i: 'widget-1',
        x: 0,
        y: 0,
        w: 4,
        h: 2,
        moved: true,
      },
    ] as unknown as Layout;

    wrapper.vm.onLayoutUpdate(updatedLayout);
    expect(layoutsStorageMock.set).toHaveBeenCalledWith('test-grid', expect.stringContaining('"widget-1"'));
  });

  it('does not persist layout-updated events while editing mode is disabled', async () => {
    const wrapper = await mountGrid({ resizable: false, draggable: false });
    layoutsStorageMock.set.mockClear();

    const updatedLayout = [
      {
        i: 'widget-1',
        x: 0,
        y: 0,
        w: 4,
        h: 2,
        moved: true,
      },
    ] as unknown as Layout;

    wrapper.vm.onLayoutUpdate(updatedLayout);
    expect(layoutsStorageMock.set).not.toHaveBeenCalled();
  });

  it('ignores auto-resize updates when editing mode is disabled', async () => {
    const wrapper = await mountGrid({ resizable: false });

    wrapper.vm.layout = [
      {
        i: 'widget-1',
        x: 0,
        y: 0,
        w: 4,
        h: 10,
        minH: 1,
      },
    ] as unknown as Layout;

    wrapper.vm.onResize('widget-1', { width: 0, height: 400 });
    expect(wrapper.vm.layout[0].h).toBe(10);
  });

  it('updates widget height from content changes when autoResize is enabled', async () => {
    const wrapper = await mountGrid({ resizable: false, autoResize: true });

    wrapper.vm.layout = [
      {
        i: 'widget-1',
        x: 0,
        y: 0,
        w: 4,
        h: 10,
        minH: 1,
      },
    ] as unknown as Layout;

    wrapper.vm.onResize('widget-1', { width: 0, height: 400 });
    expect(wrapper.vm.layout[0].h).toBeGreaterThan(10);
    const measured = wrapper.vm.layout;
    wrapper.vm.onResize('widget-1', { width: 410, height: 400 });
    wrapper.vm.onResize('removed-widget', { width: 410, height: 900 });
    expect(wrapper.vm.layout).toBe(measured);
  });

  it('preserves measured content height when optional widgets are shown or hidden', async () => {
    const wrapper = await mountGrid({ persistOnlyUserEdits: true, autoResize: true });
    layoutsStorageMock.set.mockClear();

    wrapper.vm.onResize('widget-1', { width: 400, height: 813 });
    wrapper.vm.onLayoutUpdate([...wrapper.vm.layout]);
    const measuredHeight = wrapper.vm.layout[0].h;
    expect(measuredHeight).toBeGreaterThan(defaultLayouts.lg![0].h);
    expect(layoutsStorageMock.set).not.toHaveBeenCalled();

    await wrapper.setProps({ modelValue: { ...baseModel, 'widget-2': true } });
    await flushPromises();
    expect(wrapper.vm.layout.map(({ i }) => i)).toEqual(['widget-1', 'widget-2']);
    expect(wrapper.vm.layout[0].h).toBe(measuredHeight);

    await wrapper.setProps({ modelValue: { ...baseModel } });
    await flushPromises();
    expect(wrapper.vm.layout.map(({ i }) => i)).toEqual(['widget-1']);
    expect(wrapper.vm.layout[0].h).toBe(measuredHeight);
    expect(defaultLayouts.lg![0].h).toBe(4);
  });

  it('holds observer measurements until release and saves only the settled user size', async () => {
    const wrapper = await mountGrid({
      autoResize: true,
      resizable: true,
      persistOnlyUserEdits: true,
      modelValue: { 'widget-1': true, 'widget-2': true },
    });
    const grid = wrapper.findComponent({ name: 'GridLayoutStub' });
    const initial = wrapper.vm.layout;
    layoutsStorageMock.set.mockClear();

    grid.vm.$emit('resize-start', 'widget-1');
    wrapper.vm.onResize('widget-1', { width: 450, height: 600 });
    wrapper.vm.onResize('widget-2', { width: 350, height: 140 });
    wrapper.vm.onResize('widget-1', { width: 500, height: 240 });
    expect(wrapper.vm.layout).toBe(initial);
    expect(initial.map(({ h }) => h)).toEqual([4, 4]);
    expect(layoutsStorageMock.set).not.toHaveBeenCalled();

    initial[0].h = 12;
    wrapper.vm.onUserLayoutEdit();
    grid.vm.$emit('resize-end', 'widget-1');
    grid.vm.$emit('layout-updated', initial);
    expect(wrapper.vm.layout).toBe(initial);
    expect(wrapper.vm.layout.map(({ h }) => h)).toEqual([12, 6]);
    expect(layoutsStorageMock.set).toHaveBeenCalledTimes(1);

    wrapper.vm.onResize('widget-1', { width: 508, height: 240 });
    expect(wrapper.vm.layout[0].h).toBe(12);
    wrapper.vm.onResize('widget-1', { width: 508, height: 400 });
    expect(wrapper.vm.layout[0].h).toBe(16);
    wrapper.vm.onResize('widget-1', { width: 508, height: 240 });
    expect(wrapper.vm.layout[0].h).toBe(12);
    expect(layoutsStorageMock.set).toHaveBeenCalledTimes(1);
  });

  it('keeps unchanged content visible on height-only resizes and clears measurements on reset', async () => {
    const wrapper = await mountGrid({ autoResize: true, resizable: true, persistOnlyUserEdits: true });
    const grid = wrapper.findComponent({ name: 'GridLayoutStub' });
    wrapper.vm.onResize('widget-1', { width: 400, height: 240 });
    expect(wrapper.vm.layout[0].h).toBe(10);
    grid.vm.$emit('resize-start', 'widget-1');
    wrapper.vm.layout[0].h = 6;
    grid.vm.$emit('resize-end', 'widget-1');
    expect(wrapper.vm.layout[0].h).toBe(10);

    wrapper.vm.reset();
    grid.vm.$emit('resize-start', 'widget-1');
    grid.vm.$emit('resize-end', 'widget-1');
    expect(wrapper.vm.layout[0].h).toBe(4);
  });

  it('resumes content sizing without saving an interrupted gesture', async () => {
    const wrapper = await mountGrid({ autoResize: true, resizable: true, persistOnlyUserEdits: true });
    const grid = wrapper.findComponent({ name: 'GridLayoutStub' });
    grid.vm.$emit('resize-start', 'widget-1');
    wrapper.vm.onResize('widget-1', { width: 360, height: 800 });
    grid.vm.$emit('resize-cancel', 'widget-1');
    expect(wrapper.vm.layout[0].h).toBe(4);
    wrapper.vm.onResize('widget-1', { width: 400, height: 240 });
    expect(wrapper.vm.layout[0].h).toBe(10);
    expect(layoutsStorageMock.set).not.toHaveBeenCalled();
  });

  it('stores layouts under CID-scoped key on IPFS paths', async () => {
    window.history.replaceState({}, '', '/ipfs/QmUnitTestCid/index.html');
    const wrapper = await mountGrid({ resizable: true });

    const updatedLayout = [
      {
        i: 'widget-1',
        x: 0,
        y: 0,
        w: 4,
        h: 2,
        moved: true,
      },
    ] as unknown as Layout;

    wrapper.vm.onLayoutUpdate(updatedLayout);

    expect(layoutsStorageMock.set).toHaveBeenCalledWith(
      'QmUnitTestCid::test-grid',
      expect.stringContaining('"widget-1"')
    );
  });

  it('ignores layout updates that exceed current breakpoint column bounds', async () => {
    const wrapper = await mountGrid();

    // Force a smaller breakpoint so the next layout would be invalid.
    wrapper.vm.breakpoint = 'sm';
    layoutsStorageMock.set.mockClear();

    const invalidLayout = [
      {
        i: 'widget-1',
        x: 11,
        y: 0,
        w: 8,
        h: 2,
        moved: true,
      },
    ] as unknown as Layout;

    wrapper.vm.onLayoutUpdate(invalidLayout);

    expect(layoutsStorageMock.set).not.toHaveBeenCalled();
  });

  it.each(['{"not-valid-json"', '{"lg":{}}'])('falls back to defaults for invalid stored layout %s', async (raw) => {
    window.history.replaceState({}, '', '/ipfs/QmBrokenCid/index.html');
    layoutsStorageMock.get.mockReturnValueOnce(raw);

    const wrapper = await mountGrid();

    expect(layoutsStorageMock.remove).toHaveBeenCalledWith('QmBrokenCid::test-grid');
    const emitted = wrapper.emitted('update:modelValue') ?? [];
    expect(emitted.at(-1)).toEqual([baseModel]);
  });

  it('renders default widgets when layout preferences cannot be read', async () => {
    layoutsStorageMock.get.mockImplementationOnce(() => {
      throw new DOMException('Blocked', 'SecurityError');
    });
    const wrapper = mount(Grid, {
      props: { gridId: 'test-grid', defaultLayouts, modelValue: baseModel },
      slots: { 'widget-1': 'Default', 'widget-2': 'Hidden' },
    });
    await flushPromises();
    expect(wrapper.text()).toBe('Default');
    wrapper.unmount();
  });

  it('renders a normalized saved layout even when the browser rejects the storage write', async () => {
    layoutsStorageMock.get.mockReturnValueOnce(JSON.stringify({ lg: [defaultLayouts.lg![1]] }));
    layoutsStorageMock.set.mockImplementationOnce(() => {
      throw new DOMException('Full', 'QuotaExceededError');
    });
    const wrapper = mount(Grid, {
      props: { gridId: 'test-grid', defaultLayouts, modelValue: baseModel },
      slots: { 'widget-1': 'Default', 'widget-2': 'Saved' },
    });
    await flushPromises();
    expect(layoutsStorageMock.set).toHaveBeenCalledOnce();
    expect(wrapper.text()).toBe('Saved');
    wrapper.unmount();
  });

  it('normalizes stored layouts against default constraints', async () => {
    const constrainedLayouts: ResponsiveLayouts = {
      lg: [{ i: 'customise', x: 0, y: 0, w: 6, h: 3, minW: 2, minH: 3, maxH: 3 }],
    };
    const brokenStoredLayouts: ResponsiveLayouts = {
      lg: [{ i: 'customise', x: -5, y: -8, w: 30, h: 30, minW: 2, minH: 3 }],
    };
    layoutsStorageMock.get.mockReturnValueOnce(JSON.stringify(brokenStoredLayouts));

    const wrapper = await mountGrid({
      defaultLayouts: constrainedLayouts,
      value: { customise: true },
    });

    expect(wrapper.vm.layouts.lg).toEqual([
      {
        i: 'customise',
        x: 0,
        y: 0,
        w: 24,
        h: 3,
        minW: 2,
        minH: 3,
        maxH: 3,
      },
    ]);
    expect(layoutsStorageMock.set).toHaveBeenCalledWith('test-grid', expect.stringContaining('"customise"'));
  });

  it('applies a page migration before normalization and persists the migrated result once', async () => {
    const stored = { lg: [...defaultLayouts.lg!, { i: 'legacy', x: 0, y: 0, w: 1, h: 1 }] };
    layoutsStorageMock.get.mockReturnValueOnce(JSON.stringify(stored));
    const migrateStoredLayouts = vi.fn((value: ResponsiveLayouts) => ({
      lg: value.lg?.filter(({ i }) => i !== 'legacy').map((widget) => ({ ...widget, x: 2 })),
    }));

    const wrapper = await mountGrid({ migrateStoredLayouts });

    expect(migrateStoredLayouts).toHaveBeenCalledWith(stored);
    expect(wrapper.vm.layouts.lg?.every(({ x }) => x === 2)).toBe(true);
    expect(layoutsStorageMock.set).toHaveBeenCalledTimes(1);
    expect(layoutsStorageMock.set).toHaveBeenCalledWith('test-grid', expect.not.stringContaining('legacy'));
  });

  it('can reserve persistence for user gestures instead of content and breakpoint resizing', async () => {
    const wrapper = await mountGrid({ persistOnlyUserEdits: true, resizable: true, autoResize: true });
    layoutsStorageMock.set.mockClear();

    wrapper.vm.onResize('widget-1', { width: 400, height: 500 });
    wrapper.vm.onLayoutUpdate([...wrapper.vm.layout]);
    expect(layoutsStorageMock.set).not.toHaveBeenCalled();

    wrapper.vm.onUserLayoutEdit();
    wrapper.vm.onLayoutUpdate([{ ...wrapper.vm.layout[0], x: 2 }]);
    expect(layoutsStorageMock.set).toHaveBeenCalledTimes(1);

    layoutsStorageMock.set.mockClear();
    wrapper.vm.onLayoutUpdate([{ ...wrapper.vm.layout[0], h: 30 }]);
    wrapper.vm.onUserLayoutEdit();
    wrapper.vm.onBreakpointChanged('lg');
    wrapper.vm.onLayoutUpdate([{ ...wrapper.vm.layout[0], h: 31 }]);
    expect(layoutsStorageMock.set).not.toHaveBeenCalled();
  });

  it('toggles editing class only while widget editing is enabled', async () => {
    const wrapper = await mountGrid({ draggable: false, resizable: false });

    const grid = wrapper.find('.grid-layout-stub');
    expect(grid.classes()).toContain('widgets-grid');
    expect(grid.classes()).not.toContain('widgets-grid--editing');

    await wrapper.setProps({ draggable: true });
    await flushPromises();
    expect(wrapper.find('.grid-layout-stub').classes()).toContain('widgets-grid--editing');
  });

  it('adds the auto-resize class when content-driven widget resizing is enabled', async () => {
    const wrapper = await mountGrid({ autoResize: true });

    expect(wrapper.find('.grid-layout-stub').classes()).toContain('widgets-grid--auto-resize');

    await wrapper.setProps({ autoResize: false });
    await flushPromises();
    expect(wrapper.find('.grid-layout-stub').classes()).not.toContain('widgets-grid--auto-resize');
  });

  it('keeps auto-resize grids in settling mode until the initial layout is ready', async () => {
    const wrapper = await mountGrid({ autoResize: true });
    const gridLayout = wrapper.findComponent({ name: 'GridLayoutStub' });

    expect(gridLayout.classes()).toContain('widgets-grid--layout-settling');

    gridLayout.vm.$emit('layout-ready');
    await flushPromises();

    expect(gridLayout.classes()).not.toContain('widgets-grid--layout-settling');
  });
});
