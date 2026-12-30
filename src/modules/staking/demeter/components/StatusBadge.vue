<template>
  <status-badge-shared
    :active="hasStake"
    :stopped="!activeStatus"
    :apr="apr"
    :reward-asset="rewardAsset"
    @click="handleBadgeClick"
  ></status-badge-shared>
</template>

<script lang="ts" setup>
import StatusBadgeShared from '@/components/shared/StatusBadge.vue';
import { ZeroStringValue } from '@/consts';

import { useDemeterPoolStatus } from '../composables/useDemeterPoolStatus';
import { demeterDialogProps } from './dialogProps';

const props = defineProps({
  ...demeterDialogProps,
  apr: { type: String, default: ZeroStringValue },
});

const { hasStake, activeStatus, depositDisabled, emitParams } = useDemeterPoolStatus(props);
const emit = defineEmits<{
  (event: 'add', payload: typeof emitParams.value): void;
}>();

/** A disabled badge lets the surrounding pool expand instead of starting a deposit. */
const handleBadgeClick = (event: Event) => {
  if (depositDisabled.value) return;

  event.stopPropagation();
  emit('add', emitParams.value);
};
</script>
