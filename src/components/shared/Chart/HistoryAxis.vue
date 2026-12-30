<template>
  <div class="dates" dir="ltr" aria-hidden="true">
    <span v-for="label in ticks" :key="label.slot" :style="{ left: label.x + '%' }">{{ label.text }}</span>
  </div>
</template>
<script setup lang="ts">
import { computed } from 'vue';
import type { MatchedSeries } from '@/components/shared/Chart/relationshipSources';
import { slotCenter } from '@/components/shared/Chart/historyPaths';

/** Five UTC tick labels. On small screens keep just the first, middle and final tick. */
const props = defineProps<{ matched: Pick<MatchedSeries, 'first' | 'step' | 'slots'> }>();
const ticks = computed(() => {
  const { first, step, slots } = props.matched;
  const count = slots < 5 ? 3 : 5;
  return Array.from({ length: count }, (_, i) => {
    const slot = Math.round((i * (slots - 1)) / (count - 1));
    const iso = new Date(first + slot * step).toISOString();
    return {
      slot,
      x: slotCenter(slot, slots),
      text: step === 3600000 && slots <= 24 ? iso.slice(11, 16) : iso.slice(5, 10),
    };
  });
});
</script>
<style scoped lang="scss">
.dates {
  position: relative;
  height: 16px;
  color: var(--muted);
  font-size: 11px;
  margin-top: 8px;
}
span {
  position: absolute;
  white-space: nowrap;
  transform: translateX(-50%);
}
span:first-child {
  transform: none;
  left: 0 !important;
}
span:last-child {
  transform: translateX(-100%);
  left: 100% !important;
}
@container (max-width:600px) {
  span:nth-child(even) {
    display: none;
  }
}
</style>
