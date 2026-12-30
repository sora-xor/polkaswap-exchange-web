<template>
  <s-card
    ref="container"
    size="big"
    border-radius="small"
    primary
    :shadow="shadow"
    :class="['base-widget', { delimeter, full, flat, pip: pipOpened }]"
    v-loading="loading"
  >
    <template #header v-if="hasHeader">
      <div :class="['base-widget-block', 'base-widget-header', { 'with-content': hasContent }]">
        <div :class="['base-widget-block', 'base-widget-title', { primary: primaryTitle }]">
          <slot name="title">
            <span v-if="title">{{ capitalize(title) }}</span>
            <s-tooltip v-if="tooltip" border-radius="mini" :content="tooltip">
              <s-icon name="info-16" size="14px"></s-icon>
            </s-tooltip>
          </slot>
        </div>

        <div v-if="$slots.filters" class="base-widget-block base-widget-filters">
          <slot name="filters"></slot>
        </div>

        <div v-if="$slots.types" class="base-widget-block base-widget-types">
          <slot name="types"></slot>
        </div>

        <div v-if="isPipAvailable" class="base-widget-block base-widget-pip">
          <s-button
            type="action"
            size="small"
            alternative
            tooltip="Open in top window"
            aria-label="Open in top window"
            @click="openPip"
          >
            <template #icon>
              <s-icon name="finance-receive-24" size="24"></s-icon>
            </template>
          </s-button>
        </div>
      </div>
    </template>
    <div v-if="hasContent" :class="['base-widget-content', { extensive }]" ref="content">
      <slot></slot>
    </div>
  </s-card>
</template>

<script lang="ts" setup>
import { capitalize, computed, onBeforeUnmount, onMounted, provide, ref, useSlots } from 'vue';

import type { Size } from '@/types/layout';
import { OVERLAY_TARGET_KEY } from '@/lib/soramitsu-ui/composables/overlayTarget';

const props = withDefaults(
  defineProps<{
    id?: string;
    primaryTitle?: boolean;
    title?: string;
    tooltip?: string;
    full?: boolean;
    delimeter?: boolean;
    extensive?: boolean;
    flat?: boolean;
    loading?: boolean;
    pipDisabled?: boolean;
    onResize?: (id: string, size: Size) => void;
  }>(),
  { id: '' }
);

const slots = useSlots();
const container = ref<{ $el: HTMLElement } | null>(null);
const content = ref<HTMLElement | null>(null);
const hasHeader = computed(() => !!(props.title || slots.title));
const hasContent = computed(() => !!slots.default);
const shadow = computed(() => (props.flat ? 'never' : 'always'));

let contentObserver: ResizeObserver | undefined;
let resizeFrame: number | undefined;
let size: Size = { width: 0, height: 0 };

/** Measure the children before rounding so a fractional footer cannot force another grid row. */
function getRequiredWidgetSize(): Size {
  const root = container.value?.$el;
  if (!root) return size;

  const rect = root.getBoundingClientRect();
  const width = Math.floor(rect.width);
  const body = content.value;
  if (!body) return { width, height: Math.floor(rect.height) };

  const top = body.getBoundingClientRect().top;
  let height = 0;
  for (const child of body.children) {
    const bounds = child.getBoundingClientRect();
    // scrollHeight is integer-rounded even when a flex child fits exactly.
    const extent =
      child.scrollHeight > child.clientHeight ? Math.max(bounds.height, child.scrollHeight) : bounds.height;
    height = Math.max(height, Math.max(0, bounds.top - top) + extent);
  }
  const required = Math.max(0, top - rect.top) + (height || body.scrollHeight);
  return { width, height: Math.max(1, Math.round(required)) };
}

/** Coalesce all child observations into a single measurement before the next paint. */
function handleContentResize(): void {
  if (resizeFrame !== undefined) return;

  const measure = () => {
    resizeFrame = undefined;
    const next = getRequiredWidgetSize();
    if (next.width === size.width && next.height === size.height) return;
    size = next;
    props.onResize?.(props.id, next);
  };
  resizeFrame = window.requestAnimationFrame?.(measure) ?? window.setTimeout(measure, 16);
}

type PictureInPictureAPI = { requestWindow(options: Size): Promise<Window> };
const pictureInPicture =
  typeof window === 'undefined'
    ? undefined
    : (window as Window & { documentPictureInPicture?: PictureInPictureAPI }).documentPictureInPicture;
const pipOverlayTarget = ref<HTMLElement | null>(null);
provide(OVERLAY_TARGET_KEY, pipOverlayTarget);
const pipOpened = computed(() => !!pipOverlayTarget.value);
const isPipAvailable = computed(() => !!pictureInPicture && !props.pipDisabled && !pipOpened.value);
let pipWindow: Window | null = null;
let opening = false;
let originalParent: Node | null = null;
let headObserver: MutationObserver | undefined;

/** Restore the card on both native pagehide and explicit close, including component teardown. */
function closePip(): void {
  const pip = pipWindow;
  if (!pip) return;
  pipWindow = null;
  pipOverlayTarget.value = null;
  headObserver?.disconnect();
  headObserver = undefined;
  const root = container.value?.$el;
  if (root && originalParent) originalParent.appendChild(root);
  originalParent = null;
  pip.close();
}

/** Move the live card, its styles and overlay target into a separate browser window. */
async function openPip(): Promise<void> {
  const root = container.value?.$el;
  if (!root || opening || !isPipAvailable.value || !pictureInPicture?.requestWindow) return;

  opening = true;
  try {
    const pip = await pictureInPicture.requestWindow({ width: root.clientWidth, height: root.clientHeight });
    if (!container.value) {
      pip.close();
      return;
    }
    pipWindow = pip;
    originalParent = root.parentNode;
    const doc = pip.document;
    const style = doc.createElement('style');
    style.textContent = Array.from(document.styleSheets, (sheet) => {
      try {
        return Array.from(sheet.cssRules, (rule) => rule.cssText).join('\n');
      } catch {
        // Cross-origin stylesheets may disallow reading cssRules.
        return '';
      }
    }).join('\n');
    doc.head.appendChild(style);

    for (const { name, value } of document.documentElement.attributes) {
      doc.documentElement.setAttribute(name, value);
    }
    const overlay = doc.createElement('div');
    overlay.setAttribute('data-widget-pip-overlay-root', '');
    doc.body.append(root, overlay);
    pipOverlayTarget.value = overlay;

    if (typeof MutationObserver !== 'undefined') {
      headObserver = new MutationObserver((mutations) => {
        for (const { addedNodes } of mutations) {
          for (const node of addedNodes) doc.head.appendChild(node.cloneNode(true));
        }
      });
      headObserver.observe(document.head, { childList: true });
    }
    pip.addEventListener(
      'pagehide',
      () => {
        if (pip === pipWindow) closePip();
      },
      { once: true }
    );
  } catch (error) {
    closePip();
    console.error('Error during PiP handling:', error);
  } finally {
    opening = false;
  }
}

onMounted(() => {
  if (content.value && typeof ResizeObserver !== 'undefined') {
    contentObserver = new ResizeObserver(handleContentResize);
    contentObserver.observe(content.value);
    for (const child of content.value.children) contentObserver.observe(child);
  }
  // With cached fonts, the first measurement can also be the last.
  handleContentResize();
});

onBeforeUnmount(() => {
  contentObserver?.disconnect();
  if (resizeFrame !== undefined) {
    if (window.cancelAnimationFrame) window.cancelAnimationFrame(resizeFrame);
    else window.clearTimeout(resizeFrame);
  }
  closePip();
});

defineExpose({ openPip, closePip, pipOpened });
</script>

<style lang="scss">
.base-widget {
  &.s-card.neumorphic.s-size-big {
    padding: 0;
    transition: all 0.3s ease;

    &.delimeter .el-card__header {
      border-bottom-color: var(--s-color-base-border-secondary);
    }

    & > .el-card__body {
      display: flex;
      flex-flow: column nowrap;
      flex: 1;
      padding: 0;
    }
  }

  .el-button + .el-button {
    margin-left: unset;
  }
}

html[dir='rtl'] {
  .base-widget {
    .base-widget-filters {
      order: -3;
    }

    .base-widget-types {
      order: -2;
    }

    .base-widget-pip {
      order: -1;
    }
  }
}
</style>

<style lang="scss" scoped>
$top: $inner-spacing-medium;
$between: $top * 0.5;
$left: $inner-spacing-medium;

.base-widget {
  display: flex;
  flex-flow: column nowrap;
  align-items: normal;
  overflow: hidden;

  &.full {
    width: 100%;
    height: 100%;
    min-height: 100%;
    flex: 1;
  }

  &.flat {
    border: 1px solid var(--s-color-base-border-secondary);
  }

  &.flat.s-border-radius-small,
  &.pip.s-border-radius-small {
    border-radius: unset;
  }

  &-block {
    display: flex;
    align-items: center;
    gap: $inner-spacing-mini;
  }

  &-header {
    flex-flow: row wrap;
    justify-content: space-between;
    padding: $top $left;

    &.with-content {
      padding-bottom: $between;
    }
  }

  &-title {
    flex: 1;
    flex-flow: row nowrap;

    font-size: var(--s-font-size-medium);
    font-weight: 500;
    line-height: var(--s-line-height-reset);

    min-height: var(--s-size-small);

    &.primary {
      font-size: var(--s-font-size-large);
      font-weight: 300;
    }
  }

  &-content {
    display: flex;
    flex-flow: column nowrap;
    flex: 1;

    padding: $between $left $top;

    &.extensive {
      // 1px for visible container inner shadow
      padding: 0 1px;
    }
  }

  &-pip {
    :deep(.s-button) {
      color: var(--s-color-base-content-tertiary);
      display: block;
      font-size: 12px;
      line-height: 12px;

      .s-button__icon {
        display: flex;
        align-items: center;
        justify-content: center;
        height: 100%;
      }

      &:hover,
      &:focus {
        color: var(--s-color-base-content-secondary);
      }
    }
  }
}
</style>
