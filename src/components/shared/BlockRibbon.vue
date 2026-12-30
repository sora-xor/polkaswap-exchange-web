<template>
  <svg
    class="block-ribbon"
    :class="{ 'block-ribbon--even': flipped, 'block-ribbon--flowing': flowing }"
    viewBox="0 0 100 100"
    preserveAspectRatio="none"
    fill="none"
    aria-hidden="true"
    focusable="false"
  >
    <defs>
      <linearGradient
        :id="gradientId"
        :class="{ 'block-ribbon__light': flowing }"
        gradientUnits="userSpaceOnUse"
        :x1="flipped ? 100 : 0"
        :x2="flipped ? 0 : 100"
      >
        <stop stop-color="currentColor" />
        <stop offset=".17" stop-color="var(--silk-blush)" />
        <stop offset=".33" stop-color="var(--silk-rose)" />
        <stop offset=".5" stop-color="var(--silk-iris)" />
        <stop offset=".67" stop-color="var(--silk-lilac)" />
        <stop offset=".83" stop-color="var(--silk-glint)" />
        <stop offset="1" stop-color="var(--silk-violet)" />
      </linearGradient>
    </defs>
    <g class="block-ribbon__threads" :stroke="`url(#${gradientId})`">
      <!-- Keep the entry light and the changing paths on the same SVG clock. -->
      <animate v-if="flowing" attributeName="stroke-opacity" values=".54;.82;.82;.54" :dur="shine" />
      <animate v-if="flowing && !compact" attributeName="stroke-width" values="1;1.36;1.36;1" :dur="shine" />
      <path v-for="strand in strands" :key="strand.path" :d="strand.path" vector-effect="non-scaling-stroke">
        <animate v-if="flowing" attributeName="d" :values="strand.frames" :dur="duration + 'ms'" />
      </path>
    </g>
  </svg>
</template>

<script setup lang="ts">
import { computed, useId } from 'vue';
import { handoffDuration, ribbonDuration, ribbonStrands } from './blockRibbon';

/** Key each instance by block height. History thumbnails omit elapsedMs and always use the resting paths. */
const props = defineProps<{ height: number; compact?: boolean; arriving?: boolean; elapsedMs?: number }>();
const gradientId = `block-arrival-${useId()}`;
const flipped = props.height % 2 === 0;
// Only newly received intervals begin moving. Let them settle naturally as newer blocks scroll in.
const duration = props.arriving ? ribbonDuration(props.elapsedMs ?? 0) : 0;
const shine = handoffDuration(props.elapsedMs ?? 0) * 1.35 + 'ms';
// Turning motion back on must wait for a new receipt, even while a previous bend was still settling.
const flowing = computed<boolean>((previous) => previous !== false && duration > 0 && !!props.elapsedMs);
const strands = ribbonStrands(!!props.compact, flipped, duration > 0);
</script>

<style scoped lang="scss">
.block-ribbon {
  --silk-blush: #fc3084;
  --silk-rose: #fa419a;
  --silk-iris: #b344e4;
  --silk-lilac: #9951ea;
  --silk-glint: #6558ed;
  --silk-violet: #8952e9;
  --silk-flash: var(--s-color-action-text);
  color: var(--s-color-theme-accent);

  [data-theme='dark'] & {
    --silk-blush: #ff61a9;
    --silk-rose: #ff98ca;
    --silk-iris: #db89ff;
    --silk-lilac: #cba0ff;
    --silk-glint: #81d9ff;
    --silk-violet: #bf9bff;
    --silk-flash: #fff6ff;
  }

  &__threads {
    stroke-opacity: 0.54;

    path:first-of-type,
    path:last-child {
      stroke-opacity: 1;
    }
  }

  @media (prefers-reduced-motion: no-preference) {
    &--flowing {
      animation: unfold-ribbon var(--travel) cubic-bezier(0.4, 0, 0.29, 1);
    }

    &__light stop {
      animation: ribbon-sheen calc(var(--travel) * 0.46) ease-in-out;
    }

    // Stagger the seven stops from the older receipt toward the new one on either orientation.
    @for $i from 1 through 7 {
      &__light stop:nth-child(#{$i}) {
        animation-delay: calc(var(--travel) * #{($i - 1) * 0.15});
      }

      &--even &__light stop:nth-child(#{$i}) {
        animation-delay: calc(var(--travel) * #{(7 - $i) * 0.15});
      }
    }
  }
}

// Carry a soft leading edge out from the previous dot as the track slides underneath it.
@keyframes unfold-ribbon {
  from,
  to {
    mask-image: linear-gradient(to right, black 44%, transparent 56%);
    mask-size: 240% 100%;
    mask-repeat: no-repeat;
    mask-clip: no-clip;
  }
  from {
    mask-position: 96% center;
  }
  to {
    mask-position: 0% center;
  }
}

@keyframes ribbon-sheen {
  50% {
    stop-color: var(--silk-flash);
  }
}
</style>
