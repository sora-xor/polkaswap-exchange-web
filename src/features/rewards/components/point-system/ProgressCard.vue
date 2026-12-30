<template>
  <div class="progress-circle">
    <svg :width="svgSize" :height="svgSize">
      <circle
        class="progress-circle__background"
        :cx="center"
        :cy="center"
        :r="radius"
        :stroke-width="strokeWidth"
      ></circle>
      <circle
        class="progress-circle__bar"
        :cx="center"
        :cy="center"
        :r="radius"
        :stroke-width="strokeWidth"
        :stroke-dasharray="circumference"
        :stroke-dashoffset="progressDashOffset"
        stroke-linecap="round"
        :transform="'rotate(-90 ' + center + ' ' + center + ')'"
      ></circle>
    </svg>
    <PointIcon class="progress-circle__image" :image-name="imageName" :width="imageSize" :height="imageSize" />
  </div>
</template>

<script lang="ts" setup>
import { computed } from 'vue';

import PointIcon from './PointIcon.vue';

/** Displays a circular progress bar with the activity icon. */
defineOptions({ name: 'ProgressCard' });

const props = defineProps<{
  imageName: string;
  progressPercentage: number;
}>();

const svgSize = 72;
const strokeWidth = 3;
const imageSize = 27;
const center = svgSize / 2;

const radius = (svgSize - strokeWidth) / 2;
const circumference = 2 * Math.PI * radius;
const progressDashOffset = computed(() => circumference * (1 - props.progressPercentage / 100));
</script>

<style lang="scss" scoped>
.progress-circle {
  position: relative;
  width: calc($inner-spacing-big * 3);
  height: calc($inner-spacing-big * 3);
  display: flex;
  justify-content: center;
  align-items: center;
  border-radius: 50%;
  background: var(--s-color-base-background);
  box-shadow: var(--s-shadow-element-pressed);

  svg {
    position: absolute;
    top: 0;
    left: 0;
  }

  &__background,
  &__bar {
    fill: none;
    stroke-width: 3;
  }

  &__background {
    stroke: var(--s-color-status-info);
    opacity: 0.18;
  }

  &__bar {
    stroke: var(--s-color-status-info);
    stroke-width: 3px;
    transition: stroke-dashoffset 0.35s;
  }

  &__image {
    z-index: 1;
    width: $footer-height;
    height: $footer-height;
  }
}
</style>
