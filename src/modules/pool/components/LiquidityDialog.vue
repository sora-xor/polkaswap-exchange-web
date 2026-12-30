<template>
  <DialogBase
    v-model:visible="visible"
    :title="t(isAdding ? 'addLiquidity.title' : 'removeLiquidity.title')"
    :tooltip="t(isAdding ? 'pool.description' : 'removeLiquidity.description')"
  >
    <AddLiquidityForm v-if="isAdding" @back="closeDialog" />
    <RemoveLiquidityForm v-else @back="closeDialog" />
  </DialogBase>
</template>

<script setup lang="ts">
import { computed, watch } from 'vue';

import { useTranslation } from '@/composables/useTranslation';
import DialogBase from '@/lib/soraneo-wallet/src/components/DialogBase.vue';
import AddLiquidityForm from '@/modules/pool/components/AddLiquidity/Form.vue';
import RemoveLiquidityForm from '@/modules/pool/components/RemoveLiquidity/Form.vue';
import { usePoolStore } from '@/stores/pool';

const props = defineProps<{ mode: 'add' | 'remove' }>();
const visible = defineModel<boolean>('visible', { required: true });
const emit = defineEmits<{ close: [] }>();

const { t } = useTranslation();
const poolStore = usePoolStore();
const isAdding = computed(() => props.mode === 'add');

/** Only the form's Back action emits close. Every dismissal resets its own draft. */
function closeDialog(): void {
  emit('close');
  visible.value = false;
}

watch(visible, (open) => {
  if (open) return;
  if (isAdding.value) void poolStore.resetAddLiquidityData();
  else void poolStore.resetRemoveLiquidityData();
});
</script>
