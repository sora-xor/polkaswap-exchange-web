<template>
  <s-card
    v-bind="{
      primary: true,
      borderRadius: 'medium',
      shadow: 'always',
      size: 'big',
      ...$attrs,
    }"
    class="base"
  >
    <template #header>
      <div ref="headerBase" :class="headerClasses" :tabindex="hasFocusReset ? 0 : -1">
        <div v-if="showBack" :class="backButtonClass">
          <s-button type="action" :aria-label="t('backText')" @click="handleBackClick">
            <s-icon name="arrows-chevron-left-rounded-24" size="28"></s-icon>
          </s-button>
        </div>

        <h3 v-if="showHeader" class="base-title_text">
          {{ title }}
          <template v-if="tooltip">
            <!-- Keep the icon on its own line without making the whole line a hover target. -->
            <br />
            <s-tooltip
              wrapper-tag="s-icon"
              name="info-16"
              size="18px"
              class="base-title_tooltip"
              popper-class="info-tooltip base-title_tooltip-popper"
              :content="tooltip"
              placement="right"
              tabindex="-1"
            />
          </template>
        </h3>

        <div class="base-title_action">
          <slot name="actions"></slot>
        </div>

        <s-button
          v-if="showClose"
          class="base-title_close"
          type="action"
          rounded
          :tooltip="t('closeText')"
          :aria-label="t('closeText')"
          @click="handleCloseClick"
        >
          <s-icon name="basic-close-24" size="28"></s-icon>
        </s-button>
      </div>
    </template>
    <slot></slot>
  </s-card>
</template>

<script lang="ts" setup>
import { computed, ref, watch } from 'vue';

import { useTranslation } from '@/composables/useTranslation';

const props = withDefaults(
  defineProps<{
    title?: string;
    tooltip?: string;
    titleCenter?: boolean;
    showBack?: boolean;
    showClose?: boolean;
    showHeader?: boolean;
    resetFocus?: string;
  }>(),
  {
    title: '',
    tooltip: '',
    titleCenter: false,
    showBack: false,
    showClose: false,
    showHeader: true,
    resetFocus: '',
  }
);

const emit = defineEmits<{
  (event: 'back'): void;
  (event: 'close'): void;
}>();

const { t } = useTranslation();

const headerBase = ref<HTMLElement | null>(null);
const hasFocusReset = ref(false);

/** Returns true for focused controls where typed input must keep browser focus. */
const isEditableElement = (element: Element | null): boolean => {
  if (!(element instanceof HTMLElement)) return false;

  const tagName = element.tagName.toLowerCase();
  return tagName === 'input' || tagName === 'textarea' || tagName === 'select' || element.isContentEditable;
};

const setFocusToHeader = () => {
  if (isEditableElement(document.activeElement)) return;

  const element = headerBase.value;
  if (!element) return;
  element.focus();
  element.blur();
};

watch(
  () => props.resetFocus,
  (value) => {
    if (value) {
      hasFocusReset.value = true;
      setFocusToHeader();
      hasFocusReset.value = false;
    }
  }
);

const headerClasses = computed(() => {
  const classes = ['base-title', 's-flex'];
  if (props.showBack || props.titleCenter) {
    classes.push('base-title--center');
  }
  if (props.showClose) {
    classes.push('base-title--actions');
  }
  return classes;
});

const backButtonClass = computed(() => {
  const base = ['base-title_back'];
  if (!props.showBack) base.push('base-title_back--hidden');
  return base;
});

const handleBackClick = () => {
  emit('back');
};

const handleCloseClick = () => {
  emit('close');
};

defineExpose({
  setFocusToHeader,
});
</script>

<style lang="scss">
.base {
  .el-loading-mask {
    background-color: var(--s-color-utility-surface);
  }
}

.base.s-card.s-size-big > .el-card__body {
  padding: 0;
}
.base-title_tooltip-popper .s-tooltip__body {
  // Leave room for half the centered icon (9px), the popover gap and the viewport inset (8px each).
  max-width: min(480px, calc(50vw - 25px));
}
</style>

<style scoped lang="scss">
$button-size: var(--s-size-medium);

.base {
  max-width: 464px;
  width: 100%;
  overflow: hidden;
  font-family: var(--s-font-family-default, 'Sora, sans-serif');
  font-size: var(--s-font-size-small);
  line-height: var(--s-line-height-base);

  & > .el-card__body {
    padding: 0;
  }

  & > :deep(.el-card__header) {
    border: none;
    border-bottom: 1px solid transparent;
  }

  &-title {
    position: relative;
    height: $button-size;
    align-items: center;
    padding-right: calc(#{$button-size} + 16px);
    margin-bottom: 16px;
    &_action {
      display: flex;
      align-items: flex-start;
    }
    &--center {
      padding-left: calc(#{$button-size} + 16px);
      text-align: center;
    }
    &--has-history {
      .base-title_action {
        right: calc(var(--s-size-medium) + var(--s-basic-spacing));
      }
    }
    &--actions {
      padding-right: calc(#{$button-size} * 2 + 16px);

      &.base-title--center {
        padding-left: calc(#{$button-size} * 2 + 16px);
      }
    }
    &_text {
      flex: 1;
      white-space: nowrap;
      text-overflow: ellipsis;
      overflow: hidden;
      margin: 0;
      font-size: var(--s-font-size-large);
      line-height: var(--s-line-height-small);
      font-weight: 300;
      letter-spacing: var(--s-letter-spacing-mini);

      :deep(.base-title_tooltip) {
        cursor: pointer;
      }
    }
    &_back {
      position: absolute;
      left: 0;

      &--hidden {
        display: none;
      }
    }
    &_action,
    &_trash,
    &_close {
      position: absolute;
      top: 0;
      right: 0;
    }
  }
}
</style>
