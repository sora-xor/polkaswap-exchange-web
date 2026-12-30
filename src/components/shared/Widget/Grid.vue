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
    @layout-ready="layoutMotionReady = true"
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
import isEqual from 'lodash/fp/isEqual';
import { computed, nextTick, onMounted, ref, toRaw, watch } from 'vue';
import type { ComponentPublicInstance } from 'vue';

import { GridLayout, GridItem } from '@/lib/grid';
import { cloneLayout, getLayoutItem } from '@/lib/grid/helpers/utils';
import type { LayoutItem } from '@/lib/grid/types';

import {
  applyWidgetsDiffToLayouts,
  deriveVisibilityModelFromLayout,
  getBreakpointFromWidth,
  normalizeLayoutsWithDefaults,
  shallowDiff,
} from '@/components/shared/Widget/grid.utils';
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

/** Separate stored layouts by content ID when the app runs under an IPFS path. */
function getGridStorageKey(gridId: string): string {
  if (!gridId || typeof window === 'undefined') return gridId;
  const cid = window.location.pathname.match(/\/ipfs\/([^/?#]+)/i)?.[1];
  return cid ? `${cid}::${gridId}` : gridId;
}

/** Accept only a mapping of breakpoint names to arrays, before page-specific migration. */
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

defineOptions({ name: 'WidgetsGrid' });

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
    defaultLayouts: () => ({}),
    rowHeight: 10,
    margin: 16,
    compact: true,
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
    value: () => ({}),
  }
);

const emit = defineEmits<{
  (event: 'update:modelValue', value: WidgetsVisibilityModel): void;
}>();

const grid = ref<ComponentPublicInstance | null>(null);
const breakpoint = ref<BreakpointKey>(BreakpointKey.lg);
const layouts = ref<ResponsiveLayouts>(cloneDeep(toRaw(props.defaultLayouts)));
const layout = ref<Layout>(cloneLayout(layouts.value[breakpoint.value] ?? []));
// Keep the grid measurable without starting imports for widgets the initial layout will hide.
const widgetsReady = ref(false);
const layoutMotionReady = ref(!props.autoResize);
let hasUserLayoutEdit = false;
let resizing = false;
const contentHeights = new Map<string, number>();
const widgetsModel = computed<WidgetsVisibilityModel>(() => props.modelValue ?? props.value);
const defaultValue = { ...widgetsModel.value };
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
  try {
    layoutsStorage.set(storageKey.value, JSON.stringify(layouts.value));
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

/** Keep the grid's mutable working copy separate from the saved sizes. */
function updateLayout() {
  const target = responsiveLayout.value ?? props.defaultLayouts[breakpoint.value] ?? [];
  if (!isEqual(layout.value, target)) layout.value = cloneLayout(target);
}

/** Replace the responsive snapshot, preserving the active layout if it is already current. */
function saveLayouts(next: ResponsiveLayouts, persist: boolean) {
  layouts.value = next;
  updateLayout();
  if (persist) saveLayoutsToStorage();
}

/** Report the visible cards only after loading or explicitly restoring preferences. */
function updateWidgetsModelByLayout() {
  emit('update:modelValue', deriveVisibilityModelFromLayout(layout.value, widgetsModel.value));
}

/** Restore the visibility model captured on entry without writing placeholder geometry. */
function restoreDefaults() {
  saveLayouts(applyWidgetsDiffToLayouts(props.defaultLayouts, defaultValue, props.defaultLayouts), false);
}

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
    saveLayouts(normalizedLayouts, !isEqual(normalizedLayouts, parsedLayouts));
  } else {
    if (storedLayouts) clearLayoutsFromStorage();
    restoreDefaults();
  }

  updateWidgetsModelByLayout();
};

/** Drop transient measurements when editing is interrupted or the layout is replaced. */
const onResizeCancel = (): void => {
  resizing = false;
  hasUserLayoutEdit = false;
  contentHeights.clear();
};

const reset = () => {
  onResizeCancel();
  clearLayoutsFromStorage();
  restoreDefaults();
  updateWidgetsModelByLayout();
};

const onBreakpointChanged = (newBreakpoint: BreakpointKey) => {
  onResizeCancel();
  breakpoint.value = newBreakpoint;
  updateLayout();
};

/** Marks the next settled layout as the result of a widget drag or resize gesture. */
const onUserLayoutEdit = (): void => {
  hasUserLayoutEdit = props.draggable || props.resizable;
};

const onLayoutUpdate = (updated: LayoutItem[]) => {
  const shouldPersist = !props.persistOnlyUserEdits || hasUserLayoutEdit;
  hasUserLayoutEdit = false;

  // During a breakpoint change the grid can emit rows from the previous, wider layout.
  const columns = props.cols[breakpoint.value] ?? 0;
  if (updated.some(({ x, w }) => x + w > columns)) {
    updateLayout();
    return;
  }

  // Keep the layout reference emitted by GridLayout to avoid triggering extra prop-change cycles.
  layout.value = updated;

  if ((!props.draggable && !props.resizable) || !shouldPersist) return;

  const prepared = updated.map(({ moved: _moved, ...widget }) => widget);
  if (isEqual(prepared, responsiveLayout.value)) return;

  // Replacing the already settled layout here would trigger a second compaction.
  layouts.value[breakpoint.value] = prepared;
  saveLayoutsToStorage();
};

const isResizable = (widget: LayoutWidget): boolean => {
  return props.resizable && (widget.maxW !== widget.minW || widget.maxH !== widget.minH);
};

/** Respect explicit heights when the observer reports a width change or smaller content. */
const autoHeight = (widget: LayoutWidget, requiredH: number): number => {
  const savedH = getLayoutItem(responsiveLayout.value ?? [], widget.i)?.h;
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

  const widget = getLayoutItem(layout.value, widgetId);
  if (!widget) return;

  const { height } = rect;
  const calculatedH = Math.ceil((height + props.margin) / (props.rowHeight + props.margin));
  const requiredH = Math.max(widget.minH ?? 1, calculatedH);
  // A height-only gesture can leave intrinsic content unchanged and produce no new measurement.
  contentHeights.set(widgetId, requiredH);
  if (resizing) return;
  const updatedH = autoHeight(widget, requiredH);
  if (widget.h === updatedH) return;

  // ResizeObserver also fires for width-only changes. Copy only when a row count changes.
  layout.value = layout.value.map((item) => (item === widget ? { ...item, h: updatedH } : item));
};

watch(
  () => ({ ...widgetsModel.value }),
  (current, previous) => {
    const diff = shallowDiff(current, previous);
    const ids = Object.keys(diff);
    if (!ids.length) return;
    for (const id of ids) contentHeights.delete(id);

    // Keep measured heights that have deliberately not been saved by auto-resize.
    const active = { ...layouts.value, [breakpoint.value]: layout.value };
    saveLayouts(applyWidgetsDiffToLayouts(active, diff, props.defaultLayouts), true);
  }
);

onMounted(async () => {
  await nextTick();
  if (!grid.value) return;
  const width = grid.value.$el.clientWidth ?? window.innerWidth;
  breakpoint.value = getBreakpointFromWidth(props.breakpoints, width) as BreakpointKey;
  init();
  widgetsReady.value = true;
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
