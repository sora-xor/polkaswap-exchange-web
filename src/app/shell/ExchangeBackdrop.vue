<template>
  <div class="exchange-backdrop" aria-hidden="true">
    <block-arrival-wave />
  </div>
</template>

<script setup lang="ts">
import BlockArrivalWave from '@/components/shared/BlockArrivalWave.vue';
</script>

<style lang="scss" scoped>
.exchange-backdrop {
  position: absolute;
  inset: 0;
  pointer-events: none;
  container-type: inline-size;

  .app-main--swap & {
    top: min(460px, 54%);
    --inspection-width: calc(50cqw - 64px);

    // The narrow Swap stack has no free space alongside its widgets.
    @media (max-width: $breakpoint_desktop) {
      display: none;
    }
  }

  @include tablet(true) {
    display: none;
  }

  // Leave a 32px gutter on each side of the selected interval.
  @include desktop {
    .app-main--bridge & {
      --inspection-width: calc(50cqw - #{$inner-window-width} / 2 - 64px);
    }
  }

  // The wide Bridge layout centers the form on the viewport, underneath an absolute sidebar.
  @include large-desktop {
    .app-main--bridge & {
      inset-inline-start: $sidebar-max-width;
      --inspection-width: calc(50vw - #{$inner-window-width} / 2 - 64px);
    }
  }

  @include desktop {
    .app-main--bridge .app-menu.collapsed + .app-body & {
      inset-inline-start: $sidebar-collapsed-width;
      --inspection-width: calc(50vw - #{$inner-window-width} / 2 - 64px);
    }
  }

  @include desktop(true) {
    .app-main--bridge & :deep(.block-wave__measure) {
      display: none;
    }
  }
}
</style>
