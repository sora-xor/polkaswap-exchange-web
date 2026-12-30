<template>
  <confirm-bridge-transaction-dialog
    v-if="modalData"
    v-bind="modalData"
    v-model:visible="visibility"
    :confirm-button-text="t('moonpay.buttons.transfer')"
    @confirm="handleConfirm"
  >
    <template #title>
      <moonpay-logo :theme="settingsStore.libraryTheme"></moonpay-logo>
    </template>
    <template #content-title>
      <div class="moonpay-confirmation__title">
        {{ t('moonpay.confirmations.txReady') }}
      </div>
    </template>
  </confirm-bridge-transaction-dialog>
</template>

<script lang="ts" setup>
import { FPNumber } from '@/lib/substrate/math';
import { ETH, XOR } from '@/lib/substrate/sdk/assets/consts';
import { computed } from 'vue';

import ConfirmBridgeTransactionDialog from '@/components/shared/Dialog/ConfirmBridgeTransaction.vue';
import MoonpayLogo from '@/components/shared/Logo/Moonpay.vue';
import { useMoonpayBridge } from '@/composables/useMoonpayBridge';
import { useTranslation } from '@/composables/useTranslation';
import { useMoonpayStore } from '@/stores/moonpay';
import { useSettingsStore } from '@/stores/settings';

defineOptions({
  name: 'MoonpayConfirmation',
});

const emit = defineEmits<{
  (event: 'confirm'): void;
}>();

const { t } = useTranslation();
const moonpayStore = useMoonpayStore();
const settingsStore = useSettingsStore();
const { bridgeTransactionData, getAsset, startBridgeForMoonpayTransaction, setConfirmationVisibility } =
  useMoonpayBridge();

const visibility = computed({
  get: () => Boolean(moonpayStore.confirmationVisibility),
  set: setConfirmationVisibility,
});

/** History stores codec fees. The shared bridge confirmation takes display amounts and natural-unit fees. */
const modalData = computed(() => {
  const data = bridgeTransactionData.value;

  if (!data) return null;

  const asset = getAsset(data.assetAddress);
  const nativeAsset = getAsset(ETH.address);
  if (!asset || !nativeAsset) return null;

  return {
    isSoraToEvm: false,
    amountSend: data.amount,
    amountReceived: data.amount2,
    asset,
    nativeToken: nativeAsset,
    network: data.externalNetwork,
    networkType: data.externalNetworkType,
    externalNetworkFee: FPNumber.fromCodecValue(
      data.externalNetworkFee ?? '0',
      nativeAsset.externalDecimals ?? ETH.decimals
    ).toString(),
    soraNetworkFee: FPNumber.fromCodecValue(data.soraNetworkFee ?? '0', XOR.decimals).toString(),
  };
});

const handleConfirm = async () => {
  await startBridgeForMoonpayTransaction();
  emit('confirm');
};

defineExpose({ visibility, modalData, handleConfirm });
</script>

<style lang="scss" scoped>
.moonpay-confirmation {
  &__title {
    font-size: var(--s-font-size-large);
    font-weight: 300;
    letter-spacing: var(--s-letter-spacing-mini);
    line-height: var(--s-line-height-small);
    margin-bottom: $inner-spacing-big;
  }
}
</style>
