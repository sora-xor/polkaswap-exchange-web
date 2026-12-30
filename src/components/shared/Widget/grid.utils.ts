import { cloneLayout, getLayoutItem } from '@/lib/grid/helpers/utils';

import type { BreakpointKey } from '@/consts/layout';
import type { Layout, LayoutConfig, LayoutWidget, ResponsiveLayouts, WidgetsVisibilityModel } from '@/types/layout';

// The wrapper and GridLayout must resolve exact breakpoint boundaries identically.
export { getBreakpointFromWidth, sortBreakpoints } from '@/lib/grid/helpers/responsiveUtils';

/** Keep only visibility settings that changed in the latest model. */
export function shallowDiff(next: WidgetsVisibilityModel, previous: WidgetsVisibilityModel): WidgetsVisibilityModel {
  return Object.fromEntries(Object.entries(next).filter(([id, visible]) => visible !== previous[id]));
}

/** Include breakpoints that only exist in one layout, for example after a migration. */
function layoutBreakpoints(defaults: ResponsiveLayouts, current: ResponsiveLayouts): BreakpointKey[] {
  return Object.keys({ ...defaults, ...current }) as BreakpointKey[];
}

/** Return independent editable layouts, retaining saved geometry when showing another card. */
export function applyWidgetsDiffToLayouts(
  layoutsToUpdate: ResponsiveLayouts,
  diff: Partial<WidgetsVisibilityModel>,
  defaultLayouts: ResponsiveLayouts
): ResponsiveLayouts {
  const layouts: ResponsiveLayouts = {};
  const changes = Object.entries(diff);
  for (const point of layoutBreakpoints(defaultLayouts, layoutsToUpdate)) {
    const current = layoutsToUpdate[point] ?? [];
    const next = cloneLayout(current.filter(({ i }) => diff[i] !== false));
    for (const [id, visible] of changes) {
      if (!visible || getLayoutItem(current, id)) continue;
      const fallback = getLayoutItem(defaultLayouts[point] ?? [], id);
      if (fallback) next.push({ ...fallback });
    }
    layouts[point] = next;
  }
  return layouts;
}

/** Project just the configurable widgets from the active layout. */
export function deriveVisibilityModelFromLayout(
  layout: Layout,
  baseModel: WidgetsVisibilityModel
): WidgetsVisibilityModel {
  const visible = new Set(layout.map(({ i }) => i));
  return Object.fromEntries(Object.keys(baseModel).map((id) => [id, visible.has(id)]));
}

/** Recover malformed persisted dimensions from the matching default. */
function toSafeNumber(value: unknown, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

/** Keep each dimension within its grid limits. */
function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(value, max));
}

/** Preserve user geometry within the current page constraints. */
function normalizeWidgetByDefault(widget: LayoutWidget, fallback: LayoutWidget, cols: number): LayoutWidget {
  const minW = toSafeNumber(fallback.minW ?? widget.minW, 1);
  const minH = toSafeNumber(fallback.minH ?? widget.minH, 1);

  const maxWRaw = fallback.maxW ?? widget.maxW;
  const maxHRaw = fallback.maxH ?? widget.maxH;

  const maxW = Number.isFinite(maxWRaw) ? Math.max(minW, Number(maxWRaw)) : undefined;
  const maxH = Number.isFinite(maxHRaw) ? Math.max(minH, Number(maxHRaw)) : undefined;

  const widthLimit = Math.max(1, maxW ? Math.min(maxW, cols) : cols);
  const w = clamp(toSafeNumber(widget.w, fallback.w), minW, widthLimit);

  const normalized: LayoutWidget = {
    ...fallback,
    ...widget,
    x: clamp(toSafeNumber(widget.x, fallback.x), 0, Math.max(0, cols - w)),
    y: Math.max(0, toSafeNumber(widget.y, fallback.y)),
    w,
    h: clamp(toSafeNumber(widget.h, fallback.h), minH, maxH ?? Number.MAX_SAFE_INTEGER),
    minW,
    minH,
    maxW,
    maxH,
  };

  if (maxW === undefined) delete normalized.maxW;
  if (maxH === undefined) delete normalized.maxH;
  return normalized;
}

/**
 * Ensures persisted layouts remain compatible with the current widget defaults.
 * It drops unknown widgets, removes duplicates, and clamps positions/sizes to
 * the active breakpoint columns and default min/max constraints.
 */
export function normalizeLayoutsWithDefaults(
  storedLayouts: ResponsiveLayouts,
  defaultLayouts: ResponsiveLayouts,
  cols: LayoutConfig
): ResponsiveLayouts {
  const normalized: ResponsiveLayouts = {};

  for (const point of layoutBreakpoints(defaultLayouts, storedLayouts)) {
    const defaults = defaultLayouts[point] ?? [];
    const remaining = new Map(defaults.map((widget) => [widget.i, widget]));
    const breakpointCols = Math.max(1, cols[point] ?? 1);
    const layout: Layout = [];
    for (const widget of storedLayouts[point] ?? defaults) {
      if (typeof widget?.i !== 'string') continue;
      const fallback = remaining.get(widget.i);
      if (!fallback) continue;
      remaining.delete(widget.i);
      layout.push(normalizeWidgetByDefault(widget, fallback, breakpointCols));
    }
    normalized[point] = layout;
  }
  return normalized;
}
