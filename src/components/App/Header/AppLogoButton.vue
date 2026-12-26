<template>
  <s-button :class="['app-logo', { responsive }]" type="link" size="large" @click="onClick">
    <polkaswap-logo :theme="theme" class="app-logo__image"></polkaswap-logo>
  </s-button>
</template>

<script lang="ts" setup>
import { toRefs } from 'vue';

import PolkaswapLogo from '@/components/shared/Logo/Polkaswap.vue';
import { Theme } from '@/consts/theme';

defineOptions({
  components: {
    PolkaswapLogo,
  },
});

const props = withDefaults(
  defineProps<{
    /**
     * Theme applied to the Polkaswap logo.
     */
    theme?: Theme;
    /**
     * When true the logo shrinks on smaller layouts and switches image at breakpoints.
     */
    responsive?: boolean;
  }>(),
  {
    theme: Theme.LIGHT,
    responsive: false,
  }
);

const emit = defineEmits<{
  (e: 'click', event: MouseEvent): void;
}>();

const { theme, responsive } = toRefs(props);

/**
 * Re-emit click events so consumers can handle interactions without relying on compat listeners.
 */
function onClick(event: MouseEvent): void {
  emit('click', event);
}
</script>

<style lang="scss">
.app-logo.el-button {
  border-radius: 0 !important;
  color: var(--s-color-base-content-primary) !important;
  display: block !important;
  font-size: 14px !important;
  font-weight: 500 !important;
  line-height: 14px !important;
}
</style>

<style lang="scss" scoped>
$logo-full-width: 172px;
$logo-full-height: 46px;

.app-logo {
  width: $logo-full-width;
  height: $logo-full-height;
  border-radius: 0;

  &.el-button {
    padding: 0;
    margin-left: 0;
    margin-right: 0;
    transition-duration: 0s;
  }

  &.responsive {
    width: var(--s-size-medium);
    height: var(--s-size-medium);

    @include desktop(true) {
      &::before {
        content: '';
        position: absolute;
        inset: 0;
        background: url('@/assets/img/pswap.svg') center / cover no-repeat;
        pointer-events: none;
      }
    }

    @include desktop {
      width: $logo-full-width;
      height: $logo-full-height;
    }

    .app-logo__image {
      visibility: hidden;

      @include desktop {
        visibility: visible;
      }
    }
  }

  @media (prefers-reduced-motion: no-preference) {
    // Rotate only the flower, keeping the wordmark and hit target still.
    &.responsive::before,
    :deep(.polkaswap-logo__flower) {
      transform-box: fill-box;
      transform-origin: center;
      transform: rotate(var(--flower-turn, 0deg));
      transition: transform 480ms cubic-bezier(0.22, 1.45, 0.48, 1);
    }

    &:focus-visible,
    &:active {
      --flower-turn: 90deg;
    }

    @media (hover: hover) {
      &:hover {
        --flower-turn: 90deg;
      }
    }
  }
}
</style>
