<template>
  <span v-if="estimate">≈ {{ estimate }} {{ translationKey ? t(translationKey) : '' }}</span>
  <span v-else>{{ t('soraStaking.info.unstaking') }}</span>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';

import { useTranslation } from '@/composables/useTranslation';
import { useSoraStaking } from '@/modules/staking/sora/composables/useSoraStaking';
import { DAY_HOURS, ERA_HOURS } from '@/modules/staking/sora/consts';

const props = defineProps<{
  translationKey?: string;
  targetEra?: number;
}>();

const { t, language } = useTranslation();
const { activeEra, activeEraStart } = useSoraStaking();
const now = ref(Date.now());
let interval: ReturnType<typeof setInterval>;

/** The active era provides a time estimate. Only the ledger can make a withdrawal available. */
const estimate = computed(() => {
  if (!activeEraStart.value || activeEra.value == null || props.targetEra == null) return '';
  const remainingEras = props.targetEra - activeEra.value;
  const target = activeEraStart.value + remainingEras * ERA_HOURS * 3_600_000;
  const minutes = Math.ceil((target - now.value) / 60_000);
  if (!Number.isFinite(minutes) || remainingEras <= 0 || minutes <= 0) return '';

  const hours = Math.floor(minutes / 60);
  const parts = [
    ['day', Math.floor(hours / DAY_HOURS)],
    ['hour', hours % DAY_HOURS],
    ['minute', minutes % 60],
  ] as const;

  return parts
    .filter(([, value]) => value > 0)
    .slice(0, 2)
    .map(([unit, value]) =>
      new Intl.NumberFormat(language.value.replace('_', '-'), {
        style: 'unit',
        unit,
        unitDisplay: 'short',
      }).format(value)
    )
    .join(' ');
});

onMounted(() => {
  interval = setInterval(() => {
    now.value = Date.now();
  }, 10_000);
});
onBeforeUnmount(() => clearInterval(interval));
</script>
