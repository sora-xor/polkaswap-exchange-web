<template>
  <svg class="futures-fan" :viewBox="`0 0 ${WIDTH} ${HEIGHT}`" preserveAspectRatio="none" aria-hidden="true">
    <path
      v-for="thread in threads"
      :key="thread.id"
      class="futures-fan__thread"
      :data-polkamarkt-outcome="thread.outcome"
      :style="{ '--delay': `${-(thread.id % 7) * 0.31}s` }"
      :d="thread.path"
      vector-effect="non-scaling-stroke"
    />
  </svg>
</template>

<script setup lang="ts">
/**
 * A small still fan of possible futures for market cards: the share of threads that end at YES (above) and NO (below)
 * follows the market's chance. Put the class `futures-fan-host` on a hoverable parent to make light run along it.
 * Decorative; the percentages beside it carry the information.
 */
import { computed } from 'vue';

import { futureThreads } from '../lib/futures';
import '../outcomes.css';

const props = withDefaults(defineProps<{ probability?: number; count?: number }>(), {
  probability: undefined,
  count: 20,
});

const WIDTH = 200;
const HEIGHT = 100;

const threads = computed(() =>
  futureThreads({ probability: props.probability, count: props.count, width: WIDTH, height: HEIGHT })
);
</script>

<style lang="scss" scoped>
.futures-fan {
  display: block;
  width: 100%;
  height: 100%;
  overflow: visible;

  html[dir='rtl'] & {
    transform: scaleX(-1);
  }

  &__thread {
    fill: none;
    stroke: currentColor;
    stroke-width: 1.25;
    stroke-opacity: 0.34;
    stroke-linecap: round;

    &:not([data-polkamarkt-outcome]) {
      color: var(--s-color-base-content-secondary);
    }
  }
}

@media (prefers-reduced-motion: no-preference) {
  .futures-fan-host:hover .futures-fan__thread,
  .futures-fan-host:focus-within .futures-fan__thread {
    stroke-opacity: 0.75;
    // Pixels, because a non-scaling stroke measures its dashes on the screen and not along the path.
    stroke-dasharray: 44 16;
    animation: futures-flow 2.6s linear infinite;
    animation-delay: var(--delay);
  }
}

@keyframes futures-flow {
  from {
    stroke-dashoffset: 120;
  }

  to {
    stroke-dashoffset: 0;
  }
}
</style>
