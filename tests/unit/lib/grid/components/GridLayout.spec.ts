import interact from '@interactjs/interact';
import { flushPromises, mount } from '@vue/test-utils';
import { defineComponent, h, nextTick, reactive, ref } from 'vue';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import GridItem from '@/lib/grid/components/GridItem.vue';
import GridLayout from '@/lib/grid/components/GridLayout.vue';
import type { Layout } from '@/lib/grid/types';

const createLayout = (): Layout => [
  {
    x: 0,
    y: 0,
    w: 1,
    h: 1,
    i: 'swap-form',
  },
];

describe('GridLayout', () => {
  let originalOffsetWidth: PropertyDescriptor | undefined;
  let offsetWidth = 1400;

  beforeEach(() => {
    originalOffsetWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth');
    Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
      configurable: true,
      get() {
        return offsetWidth;
      },
    });
  });

  afterEach(() => {
    if (originalOffsetWidth) {
      Object.defineProperty(HTMLElement.prototype, 'offsetWidth', originalOffsetWidth);
    } else {
      delete (HTMLElement.prototype as { offsetWidth?: number }).offsetWidth;
    }
    offsetWidth = 1400;
  });

  /** Mount the real resize handlers with 100px column and 20px row steps, including gutters. */
  async function mountResizableGrid(preventCollision = false) {
    offsetWidth = 1210;
    const layout = reactive<Layout>([
      { i: 'form', x: 0, y: 0, w: 6, h: 4 },
      { i: 'chart', x: 6, y: 0, w: 6, h: 3 },
      { i: 'supply', x: 0, y: 4, w: 6, h: 2 },
    ]);
    const grid = mount(GridLayout, {
      props: { layout, responsive: true, useCssTransforms: false, rowHeight: 10, preventCollision },
      slots: { default: () => layout.map((item) => h(GridItem, { ...item, key: item.i })) },
    });
    await flushPromises();
    const [form, chart, supply] = grid.findAllComponents(GridItem);
    const target = form.element as HTMLElement;
    const placeholder = grid.get<HTMLElement>('.vue-grid-placeholder').element;
    const initialUpdates = grid.emitted('layout-updated')?.length ?? 0;

    /** Dispatch pointer coordinates relative to the original bottom-right corner. */
    async function resize(type: 'resizestart' | 'resizemove' | 'resizeend', dx = 0, dy = 0) {
      interact(target).fire({ type, target, clientX: 600 + dx, clientY: 80 + dy });
      await flushPromises();
    }

    return { grid, layout, form, chart, supply, target, placeholder, initialUpdates, resize };
  }

  it('previews resizing without shifting adjacent cards or the grid until release', async () => {
    const { grid, layout, form, chart, supply, target, placeholder, initialUpdates, resize } =
      await mountResizableGrid();
    const original = layout.map((item) => ({ ...item }));
    const container = grid.element as HTMLElement;
    await resize('resizestart');
    expect(form.classes()).toContain('disable-userselect');
    for (const [dx, dy] of [
      [90, 22],
      [180, 44],
    ]) {
      await resize('resizemove', dx, dy);
      expect(target.style.width).toBe(`${590 + dx}px`);
      expect(target.style.height).toBe(`${70 + dy}px`);
      expect(layout).toEqual(original);
      expect((chart.element as HTMLElement).style.top).toBe('10px');
      expect((supply.element as HTMLElement).style.top).toBe('90px');
      expect(container.style.height).toBe('130px');
      expect(grid.emitted('layout-updated')).toHaveLength(initialUpdates);
    }

    window.dispatchEvent(new Event('resize'));
    await flushPromises();
    expect(placeholder.style.display).not.toBe('none');
    expect(placeholder.style.width).toBe('790px');
    expect(placeholder.style.height).toBe('110px');

    await resize('resizeend', 180, 44);
    expect(placeholder.style.display).toBe('none');
    expect(form.classes()).not.toContain('disable-userselect');
    expect(form.emitted('resized')).toEqual([['form', 6, 8, 110, 790]]);
    expect(grid.emitted('layout-updated')).toHaveLength(initialUpdates + 1);
    expect(layout[0]).toMatchObject({ w: 8, h: 6 });
    expect(target.style.width).toBe('790px');
    expect(target.style.height).toBe('110px');
    expect((chart.element as HTMLElement).style.top).toBe('130px');
    expect((supply.element as HTMLElement).style.top).toBe('130px');
    expect(container.style.height).toBe('190px');
  });

  it('leaves the layout unchanged when a resize returns to its original cell', async () => {
    const { grid, layout, form, target, resize } = await mountResizableGrid();
    const original = layout.map((item) => ({ ...item }));
    await resize('resizestart');
    await resize('resizemove', 180, 44);
    await resize('resizemove', 182, 45);
    await resize('resizemove', 3, 2);
    await resize('resizeend', 3, 2);

    expect(layout).toEqual(original);
    expect(target.style.width).toBe('590px');
    expect(target.style.height).toBe('70px');
    expect(grid.emitted('resize-start')).toEqual([['form']]);
    expect(grid.emitted('resize-end')).toEqual([['form']]);
    expect(form.emitted('resize')?.map((args) => args.slice(0, 3))).toEqual([
      ['form', 6, 8],
      ['form', 4, 6],
    ]);
    expect(form.emitted('resized')).toBeUndefined();
  });

  it('keeps collision prevention in force when committing a resize', async () => {
    const { layout, form, placeholder, resize } = await mountResizableGrid(true);
    const original = layout.map((item) => ({ ...item }));
    await resize('resizestart');
    await resize('resizemove', 180, 44);
    expect(placeholder.style.width).toBe('590px');
    expect(placeholder.style.height).toBe('70px');
    await resize('resizeend', 180, 44);
    expect(layout).toEqual(original);
    expect(form.emitted('resized')).toBeUndefined();
  });

  it('discards a preview when the responsive breakpoint changes before release', async () => {
    const { grid, layout, form, placeholder, initialUpdates, resize } = await mountResizableGrid();
    const original = layout.map((item) => ({ ...item }));
    await resize('resizestart');
    await resize('resizemove', 180, 44);

    offsetWidth = 1000;
    window.dispatchEvent(new Event('resize'));
    await flushPromises();
    expect(grid.emitted('resize-cancel')).toEqual([['form']]);
    expect(placeholder.style.display).toBe('none');
    expect(form.classes()).not.toContain('resizing');

    await resize('resizeend', 180, 44);
    expect(form.emitted('resized')).toBeUndefined();
    expect(grid.emitted('layout-updated')).toHaveLength(initialUpdates);
    expect(layout).toEqual(original);
  });

  it('ignores nested layout item mutations to avoid recursive compaction updates', async () => {
    const layout = ref<Layout>(createLayout());

    const Host = defineComponent({
      name: 'GridLayoutHost',
      setup() {
        return () => h(GridLayout, { layout: layout.value });
      },
    });

    const wrapper = mount(Host, {
      global: {
        stubs: {
          GridItem: defineComponent({
            name: 'GridItem',
            setup() {
              return () => h('div');
            },
          }),
        },
      },
    });

    await flushPromises();
    await nextTick();

    const gridLayout = wrapper.findComponent(GridLayout);
    const initialUpdateEvents = gridLayout.emitted('layout-updated')?.length ?? 0;

    layout.value[0].y = 4;
    await nextTick();
    await flushPromises();

    expect(layout.value[0].y).toBe(4);
    expect(gridLayout.emitted('layout-updated')?.length ?? 0).toBe(initialUpdateEvents);
  });

  it('recomputes the responsive layout when the grid width changes', async () => {
    const layout = ref<Layout>([{ x: 6, y: 0, w: 6, h: 4, i: 'chart' }]);
    const responsiveLayouts = {
      lg: [{ x: 6, y: 0, w: 6, h: 4, i: 'chart' }],
      xss: [{ x: 0, y: 0, w: 4, h: 4, i: 'chart' }],
    };

    const Host = defineComponent({
      name: 'ResponsiveGridLayoutHost',
      setup() {
        return () =>
          h(GridLayout, {
            layout: layout.value,
            responsive: true,
            responsiveLayouts,
            breakpoints: { lg: 1200, xss: 0 },
            cols: { lg: 12, xss: 4 },
            'onUpdate:layout': (nextLayout: Layout) => {
              layout.value = nextLayout;
            },
          });
      },
    });

    const wrapper = mount(Host, {
      global: {
        stubs: {
          GridItem: defineComponent({
            name: 'GridItem',
            setup() {
              return () => h('div');
            },
          }),
        },
      },
    });

    await flushPromises();
    await nextTick();

    offsetWidth = 390;
    window.dispatchEvent(new Event('resize'));
    await flushPromises();
    await nextTick();

    const gridLayout = wrapper.findComponent(GridLayout);
    const breakpointEvents = gridLayout.emitted('breakpoint-changed') ?? [];
    const lastBreakpointEvent = breakpointEvents.at(-1) ?? [];

    expect(lastBreakpointEvent[0]).toBe('xss');
    expect(layout.value).toEqual([
      expect.objectContaining({
        x: 0,
        y: 0,
        w: 4,
        h: 4,
        i: 'chart',
      }),
    ]);
  });
});
