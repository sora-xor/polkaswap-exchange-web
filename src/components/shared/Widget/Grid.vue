<template>
  <grid-layout
    ref="grid"
    :class="[
      'widgets-grid',
      {
        'widgets-grid--auto-resize': autoResize,
        'widgets-grid--editing': draggable || resizable,
        'widgets-grid--layout-settling': autoResize && !layoutMotionReady,
      },
    ]"
    responsive
    :layout="layout"
    :responsive-layouts="layouts"
    :cols="cols"
    :breakpoints="breakpoints"
    :row-height="rowHeight"
    :is-draggable="draggable"
    :is-resizable="resizable"
    :margin="[margin, margin]"
    :prevent-collision="false"
    :vertical-compact="compact"
    :use-css-transforms="false"
    @breakpoint-changed="onBreakpointChanged"
    @layout-updated="onLayoutUpdate"
    @layout-ready="onLayoutReady"
    @resize-start="onResizeStart"
    @resize-end="onResizeEnd"
    @resize-cancel="onResizeCancel"
  >
    <div v-if="lines" class="grid-lines" :style="gridLinesStyle"></div>
    <transition-group name="list" tag="div" class="widgets-grid-content">
      <grid-item
        v-for="widget in layout"
        :key="widget.i"
        :data-widget-id="widget.i"
        :is-resizable="isResizable(widget)"
        v-bind="widget"
        @moved="onUserLayoutEdit"
        @resized="onUserLayoutEdit"
      >
        <slot
          v-if="widgetsReady"
          :name="widget.i"
          v-bind="{
            id: widget.i,
            flat,
            loading,
            parentLoading: loading,
            onResize,
            reset,
          }"
        ></slot>
      </grid-item>
    </transition-group>
  </grid-layout>
</template>

<script setup lang="ts">
import cloneDeep from 'lodash/fp/cloneDeep';
import isEmpty from 'lodash/fp/isEmpty';
import isEqual from 'lodash/fp/isEqual';
import omit from 'lodash/fp/omit';
import { computed, nextTick, onMounted, ref, toRaw, watch } from 'vue';
import type { ComponentPublicInstance } from 'vue';

import { GridLayout, GridItem } from '@/lib/grid';

import { normalizeLayoutsWithDefaults } from '@/components/shared/Widget/grid.utils';
import { Breakpoint, BreakpointKey } from '@/consts/layout';
import type {
  Layout,
  LayoutConfig,
  LayoutWidget,
  ResponsiveLayouts,
  Size,
  WidgetsVisibilityModel,
} from '@/types/layout';
import { layoutsStorage } from '@/utils/storage';

function findWidgetInLayout(layout: Nullable<Layout>, widgetId: string) {
  return layout?.find((widget: LayoutWidget) => widget.i === widgetId);
}

function shallowDiff<T extends Record<string, boolean>>(a: T, b: T): Partial<T> {
  return Object.entries(a).reduce(
    (diff, [key, value]) => (isEqual(b[key], value) ? diff : { ...diff, [key]: value }),
    {}
  );
}

function sortBreakpoints(breakpoints: LayoutConfig): BreakpointKey[] {
  const keys = Object.keys(breakpoints) as BreakpointKey[];

  return keys.sort((first, second) => breakpoints[first] - breakpoints[second]);
}

function getBreakpointFromWidth(breakpoints: LayoutConfig, width: number): BreakpointKey {
  const sorted = sortBreakpoints(breakpoints);
  let matching = sorted[0];
  for (let i = 1, len = sorted.length; i < len; i++) {
    const breakpointName = sorted[i];
    if (width > breakpoints[breakpointName]) matching = breakpointName;
  }
  return matching;
}

function getGridStorageKey(gridId: string): string {
  if (!gridId) return '';
  if (typeof window === 'undefined') return gridId;

  const pathname = window.location?.pathname ?? '';
  const cidMatch = pathname.match(/\/ipfs\/([^/?#]+)/i);
  const cid = cidMatch?.[1];

  if (!cid) return gridId;

  return `${cid}::${gridId}`;
}

function parseLayoutsValue(value: string): ResponsiveLayouts | null {
  try {
    const parsed = JSON.parse(value) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    if (!Object.values(parsed).every(Array.isArray)) return null;
    return parsed as ResponsiveLayouts;
  } catch {
    return null;
  }
}

defineOptions({
  name: 'WidgetsGrid',
  components: {
    GridLayout,
    GridItem,
  },
});

const props = withDefaults(
  defineProps<{
    gridId?: string;
    defaultLayouts?: ResponsiveLayouts;
    /** Optional page-specific migration applied before generic layout normalization. */
    migrateStoredLayouts?: (layouts: ResponsiveLayouts) => ResponsiveLayouts;
    /** Prevents responsive/content layout events from saving presentation-only geometry. */
    persistOnlyUserEdits?: boolean;
    rowHeight?: number;
    margin?: number;
    autoResize?: boolean;
    draggable?: boolean;
    resizable?: boolean;
    compact?: boolean;
    lines?: boolean;
    cols?: LayoutConfig;
    breakpoints?: LayoutConfig;
    loading?: boolean;
    flat?: boolean;
    modelValue?: WidgetsVisibilityModel;
    value?: WidgetsVisibilityModel;
  }>(),
  {
    gridId: '',
    defaultLayouts: () => ({}) as ResponsiveLayouts,
    rowHeight: 10,
    margin: 16,
    autoResize: false,
    persistOnlyUserEdits: false,
    draggable: false,
    resizable: false,
    compact: true,
    lines: false,
    cols: () => ({
      [BreakpointKey.lg]: 24,
      [BreakpointKey.md]: 16,
      [BreakpointKey.sm]: 12,
      [BreakpointKey.xs]: 8,
      [BreakpointKey.xss]: 4,
    }),
    breakpoints: () => ({
      [BreakpointKey.lg]: Breakpoint.HugeDesktop,
      [BreakpointKey.md]: Breakpoint.LargeDesktop,
      [BreakpointKey.sm]: Breakpoint.Desktop,
      [BreakpointKey.xs]: Breakpoint.Tablet,
      [BreakpointKey.xss]: 0,
    }),
    loading: false,
    flat: false,
    modelValue: undefined,
    value: () => ({}) as WidgetsVisibilityModel,
  }
);

const emit = defineEmits<{
  (event: 'update:modelValue', value: WidgetsVisibilityModel): void;
}>();

const grid = ref<ComponentPublicInstance | null>(null);
const breakpoint = ref<BreakpointKey>(BreakpointKey.lg);
const layouts = ref<ResponsiveLayouts>(cloneDeep(toRaw(props.defaultLayouts)));
const layout = ref<Layout>((cloneDeep(layouts.value[breakpoint.value]) as Layout) ?? []);
// Keep the grid measurable without starting imports for widgets the initial layout will hide.
const widgetsReady = ref(false);
const layoutMotionReady = ref(!props.autoResize);
let hasUserLayoutEdit = false;
let resizing = false;
const contentHeights = new Map<string, number>();
const widgetsModel = computed<WidgetsVisibilityModel>(() => props.modelValue ?? props.value);
const defaultValue = ref<WidgetsVisibilityModel>(cloneDeep(widgetsModel.value));
const storageKey = computed(() => getGridStorageKey(props.gridId));

const responsiveLayout = computed(() => layouts.value[breakpoint.value]);

const gridLinesStyle = computed(() => {
  const rowHeight = props.rowHeight;
  const marginHalf = props.margin / 2;
  const columns = props.cols[breakpoint.value];

  return {
    backgroundSize: `calc(calc(100% - ${marginHalf}px) / ${columns}) ${rowHeight + marginHalf * 2}px`,
    height: `calc(100% - ${marginHalf}px)`,
    width: `calc(100% - ${marginHalf}px)`,
    margin: `${marginHalf}px`,
  };
});

const saveLayoutsToStorage = () => {
  if (!storageKey.value) return;
  const serialized = JSON.stringify(layouts.value);
  try {
    layoutsStorage.set(storageKey.value, serialized);
  } catch {
    // A full storage quota must not prevent rendering the migrated layout.
  }
};

const clearLayoutsFromStorage = () => {
  if (!storageKey.value) return;
  try {
    layoutsStorage.remove(storageKey.value);
  } catch {
    // A read-only store can still use the default layout in memory.
  }
};

const updateLayout = () => {
  const targetLayout = responsiveLayout.value ?? props.defaultLayouts[breakpoint.value];

  if (!targetLayout) {
    layout.value = [];
    return;
  }

  if (isEqual(layout.value)(targetLayout)) return;

  layout.value = cloneDeep(targetLayout) as Layout;
};

const saveLayouts = (layoutsToSave: ResponsiveLayouts, saveToStorage = true) => {
  layouts.value = cloneDeep(layoutsToSave);
  updateLayout();

  if (saveToStorage) {
    saveLayoutsToStorage();
  }
};

const updateWidgetsModelByLayout = () => {
  const initialModel = Object.keys(widgetsModel.value).reduce<WidgetsVisibilityModel>(
    (acc, key) => ({ ...acc, [key]: false }),
    {}
  );

  const model = layout.value.reduce<WidgetsVisibilityModel>((acc, widget) => {
    if (widget.i in acc) {
      acc[widget.i] = true;
    }
    return acc;
  }, initialModel);

  emit('update:modelValue', model);
};

const updateLayoutsByWidgetsModel = (
  layoutsToUpdate: ResponsiveLayouts,
  diff: Partial<WidgetsVisibilityModel>,
  save: boolean
) => {
  const nextLayouts = cloneDeep(toRaw(layoutsToUpdate));

  for (const [widgetId, visibilityFlag] of Object.entries(diff)) {
    for (const breakpointKey of Object.keys(nextLayouts) as BreakpointKey[]) {
      nextLayouts[breakpointKey] = nextLayouts[breakpointKey] ?? [];

      if (visibilityFlag) {
        const currentWidget = findWidgetInLayout(nextLayouts[breakpointKey], widgetId);
        if (currentWidget) continue;

        const defaultWidget = findWidgetInLayout(props.defaultLayouts[breakpointKey], widgetId);
        if (defaultWidget) {
          nextLayouts[breakpointKey].push(defaultWidget);
        }
      } else {
        nextLayouts[breakpointKey] = nextLayouts[breakpointKey].filter((widget) => widget.i !== widgetId);
      }
    }
  }

  saveLayouts(nextLayouts, save);
};

const updateLayoutWidgetsByModel = (curr: WidgetsVisibilityModel, prev: WidgetsVisibilityModel) => {
  const diff = shallowDiff(curr, prev);
  if (isEmpty(diff)) return;
  for (const id of Object.keys(diff)) contentHeights.delete(id);

  // Visibility is a user edit. Preserve the active geometry, including measured
  // content heights that deliberately have not been persisted by auto-resize.
  const currentLayouts = { ...layouts.value, [breakpoint.value]: layout.value };
  updateLayoutsByWidgetsModel(currentLayouts, diff, true);
};

/** Applies saved geometry or default visibility at the measured breakpoint. */
const init = (): void => {
  let storedLayouts: string | null = null;
  try {
    storedLayouts = storageKey.value ? layoutsStorage.get(storageKey.value) : null;
  } catch {
    // Browser privacy settings may block access to layout preferences.
  }

  const parsedLayouts = storedLayouts && parseLayoutsValue(storedLayouts);
  if (parsedLayouts) {
    const migratedLayouts = props.migrateStoredLayouts?.(parsedLayouts) ?? parsedLayouts;
    const normalizedLayouts = normalizeLayoutsWithDefaults(migratedLayouts, props.defaultLayouts, props.cols);
    saveLayouts(normalizedLayouts, !isEqual(normalizedLayouts)(parsedLayouts));
  } else {
    if (storedLayouts) clearLayoutsFromStorage();
    updateLayoutsByWidgetsModel(props.defaultLayouts, defaultValue.value, false);
  }

  updateWidgetsModelByLayout();
};

/** Drop transient measurements when editing is interrupted or the layout is replaced. */
const onResizeCancel = (): void => {
  resizing = false;
  contentHeights.clear();
};

const reset = () => {
  onResizeCancel();
  clearLayoutsFromStorage();
  updateLayoutsByWidgetsModel(props.defaultLayouts, defaultValue.value, false);
  updateWidgetsModelByLayout();
};

const onBreakpointChanged = (newBreakpoint: BreakpointKey) => {
  onResizeCancel();
  hasUserLayoutEdit = false;
  breakpoint.value = newBreakpoint;
  updateLayout();
};

const onLayoutReady = () => {
  if (layoutMotionReady.value) return;

  layoutMotionReady.value = true;
};

/** Marks the next settled layout as the result of a widget drag or resize gesture. */
const onUserLayoutEdit = (): void => {
  hasUserLayoutEdit = props.draggable || props.resizable;
};

const onLayoutUpdate = (updated: Layout) => {
  const shouldPersist = !props.persistOnlyUserEdits || hasUserLayoutEdit;
  hasUserLayoutEdit = false;
  const prepared = updated.map((widget) => omit('moved')(widget)) as Layout;

  // GridLayout emits `layout-updated` during mount while it is still settling responsive breakpoints.
  // In that phase, `breakpoint.value` may already be updated, but the emitted layout can still be from
  // a previous breakpoint. Persisting such a layout corrupts storage and causes widgets to overlap.
  const colsForBreakpoint = props.cols[breakpoint.value] ?? 0;
  const exceedsBreakpointCols = prepared.some((widget) => {
    const x = widget.x ?? 0;
    const w = widget.w ?? 0;
    return x + w > colsForBreakpoint;
  });

  if (exceedsBreakpointCols) {
    // Keep current layout and force-sync from the responsive layouts for the active breakpoint.
    updateLayout();
    return;
  }

  // Keep the layout reference emitted by GridLayout to avoid triggering extra prop-change cycles.
  layout.value = updated;

  if ((!props.draggable && !props.resizable) || !shouldPersist) return;

  if (isEqual(prepared)(responsiveLayout.value)) return;

  // Replacing the already settled layout here would trigger a second compaction.
  layouts.value[breakpoint.value] = prepared;
  saveLayoutsToStorage();
};

const isResizable = (widget: LayoutWidget): boolean => {
  if (!props.resizable) return false;

  const { maxW, maxH, minW, minH } = widget;
  const fixed = maxW === minW && maxH === minH;

  return !fixed;
};

/** Respect explicit heights when the observer reports a width change or smaller content. */
const autoHeight = (widget: LayoutWidget, requiredH: number): number => {
  const savedH = findWidgetInLayout(responsiveLayout.value, widget.i)?.h;
  return Math.max(savedH ?? 1, requiredH);
};

/** Hold content measurements while the user previews a card size. */
const onResizeStart = (): void => {
  resizing = true;
};

/** Fold the latest measurements into the grid before it moves any neighboring cards. */
const onResizeEnd = (widgetId: string): void => {
  if (!resizing) return;
  resizing = false;
  for (const widget of layout.value) {
    const height = contentHeights.get(widget.i);
    if (height === undefined) continue;
    widget.h = widget.i === widgetId ? Math.max(widget.h, height) : autoHeight(widget, height);
  }
};

/** Let content grow past a saved height without undoing a manual enlargement on the next observer tick. */
const onResize = (widgetId: string, rect: Size): void => {
  if (!(props.resizable || props.autoResize)) return;

  const index = layout.value.findIndex((widget) => widget.i === widgetId);
  if (index < 0) return;
  const widget = layout.value[index];

  const { height } = rect;
  const calculatedH = Math.ceil((height + props.margin) / (props.rowHeight + props.margin));
  const requiredH = Math.max(widget.minH ?? 1, calculatedH);
  // A height-only gesture can leave intrinsic content unchanged and produce no new measurement.
  contentHeights.set(widgetId, requiredH);
  if (resizing) return;
  const updatedH = autoHeight(widget, requiredH);
  if (widget.h === updatedH) return;

  // ResizeObserver also fires for width-only changes. Copy only when a row count changes.
  const nextLayout = cloneDeep(layout.value);
  nextLayout[index].h = updatedH;
  layout.value = nextLayout;
};

watch(
  widgetsModel,
  (curr, prev) => {
    if (!curr || !prev) return;
    updateLayoutWidgetsByModel(curr, prev);
  },
  { deep: true }
);

onMounted(() => {
  nextTick(() => {
    const width =
      (grid.value?.$el as HTMLElement | undefined)?.clientWidth ?? window?.innerWidth ?? Breakpoint.HugeDesktop;
    breakpoint.value = getBreakpointFromWidth(props.breakpoints, width);
    init();
    widgetsReady.value = true;
  });
});
</script>

<style lang="scss">
$line: var(--s-color-base-border-secondary);

.widgets-grid {
  &.widgets-grid--layout-settling {
    .vue-grid-item {
      transition: none !important;
    }
  }

  .vue-grid-item {
    transition-property: opacity, scale;
    transition-duration: var(--ps-motion-panel);
    transition-timing-function: var(--ps-motion-ease);
    touch-action: none;

    &.vue-grid-placeholder {
      background: var(--s-color-theme-accent-hover);
      opacity: 0.5;
    }
    &.vue-resizable {
      &:hover {
        .base-widget {
          border-color: var(--s-color-theme-accent-focused);
        }
      }

      .base-widget {
        border-bottom-right-radius: 0px;
      }

      &.resizing {
        opacity: 1;
        min-height: min-content;

        // Let the card's contents set the preview minimum, including the last fee row.
        & > .base-widget.full {
          height: auto;
        }
      }

      & > .vue-resizable-handle {
        width: 23px;
        height: 27px;
        padding: 0;
        background-image: url('data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIyMyIgaGVpZ2h0PSIyNyIgdmlld0JveD0iMCAwIDIzIDI3IiBmaWxsPSJub25lIj4KPHBhdGggb3BhY2l0eT0iMC40IiBkPSJNMjIuMjAyNSAwLjI0NTExN0wwLjY5NjI4OSAyNi4xODU1SDIyLjIwMjVWMC4yNDUxMTdaIiBmaWxsPSIjRjgwODdCIi8+Cjwvc3ZnPg==');
      }
    }
  }

  .grid-lines {
    position: absolute;
    background-image:
      linear-gradient(to right, $line 1px, transparent 1px), linear-gradient($line 1px, transparent 1px);
    background-repeat: repeat;
  }

  // Scale independently of grid positioning, and retire hidden widgets promptly.
  @media (prefers-reduced-motion: no-preference) {
    .list-enter-from,
    .list-leave-to {
      opacity: 0;
      scale: 0.98;
    }

    .list-leave-active {
      pointer-events: none;
      transition-duration: var(--ps-motion-fast);
      transition-timing-function: ease-in;
    }
  }

  &.widgets-grid--editing {
    .vue-grid-item {
      touch-action: none;
      will-change: auto;
    }
  }
}
</style>
