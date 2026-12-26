<template>
  <div class="setup-price-alert">
    <span class="setup-price-alert__title">{{ t('alerts.alertTypeTitle') }}</span>
    <s-tooltip slot="suffix" border-radius="mini" :content="t('alerts.typeTooltip')" placement="top" tabindex="-1">
      <s-icon name="info-16" size="14px"></s-icon>
    </s-tooltip>
    <s-tabs
      class="setup-price-alert__tab"
      :model-value="currentTypeTab"
      type="rounded"
      @update:model-value="handleTabClick"
    >
      <s-tab v-for="tab in AlertTypeTabs" :key="tab" :label="t(`alerts.${tab}`)" :name="tab"></s-tab>
    </s-tabs>
    <s-float-input
      ref="floatInput"
      v-model="amount"
      class="price-input"
      size="medium"
      has-locale-string
      format-on-blur
      :delimiters="delimiters"
      :decimals="FPNumber.DEFAULT_PRECISION"
      :placeholder="placeholder"
      :maxlength="FPNumber.DEFAULT_PRECISION + 2"
    >
      <div v-if="amount" slot="left" class="price-input__prefix">$</div>
      <div class="price-input-inner" slot="top">
        <div>{{ `${asset?.symbol ?? alertToEdit?.token ?? ''} ${t('priceText')}` }}</div>
        <div class="price-input-inner-ratio">
          <span class="price-input-current-title">{{ t('alerts.currentPrice') }}</span>
          <span v-if="assetPrice" class="input-value--primary">{{ fiatAmountValue }}</span>
          <market-unavailable v-else />
        </div>
      </div>
      <token-select-button
        slot="right"
        icon="chevron-down-rounded-16"
        :token="asset"
        @click.stop="openSelectAssetDialog"
      ></token-select-button>
      <div class="setup-price-alert__info" slot="bottom">
        <span v-if="priceChange" class="delta-percent">
          <span :class="activeSignClass('+')"> + </span>
          <span class="slash">/</span>
          <span :class="activeSignClass('-')"> - </span> {{ deltaPercentage }}%
        </span>
        <token-address v-if="asset" v-bind="asset"></token-address>
      </div>
    </s-float-input>
    <span class="setup-price-alert__title">{{ t('alerts.alertFrequencyTitle') }}</span>
    <s-tooltip slot="suffix" border-radius="mini" :content="t('alerts.frequencyTooltip')" placement="top" tabindex="-1">
      <s-icon name="info-16" size="14px"></s-icon>
    </s-tooltip>
    <s-tabs class="setup-price-alert__tab" v-model="currentFrequencyTab" type="rounded">
      <s-tab v-for="tab in AlertFrequencyTabs" :key="tab" :label="t(`alerts.${tab}`)" :name="tab"></s-tab>
    </s-tabs>
    <s-button
      type="primary"
      class="setup-price-alert__btn s-typography-button--large"
      :loading="loading"
      :disabled="btnDisabled"
      @click="handleAlertCreation"
    >
      {{ t('alerts.finishBtn') }}
    </s-button>
  </div>
</template>
<script lang="ts" setup>
import { FPNumber } from '@/lib/substrate/math';
import { computed, onMounted, ref, watch } from 'vue';

import { useNotification } from '@/composables/useNotification';
import { useTranslation } from '@/composables/useTranslation';
import { MAX_ALERTS_NUMBER } from '@/consts';
import MarketUnavailable from '@/shared/ui/MarketUnavailable.vue';
import { useAssetsStore } from '@/stores/assets';
import { useSettingsStore } from '@/stores/settings';
import { useWalletStore } from '@/stores/wallet';
import { getAlertPrice, getAlertThreshold } from '@/stores/wallet/alerts';
import type { NumberedAlert } from '@/consts';
import { AlertFrequencyTabs, AlertTypeTabs } from '@/types/tabs';
import { calcPriceChange, showMostFittingValue } from '@/utils';

import type { AccountAsset, WhitelistIdsBySymbol } from '@/lib/substrate/sdk/assets/types';
import type { Alert } from '@/lib/soraneo-wallet/src/types/common';
import WalletComponentTokenAddress from '@/lib/soraneo-wallet/src/components/TokenAddress.vue';
import WalletComponentTokenSelectButton from '@/components/shared/Input/TokenSelectButton.vue';

defineOptions({
  components: {
    TokenAddress: WalletComponentTokenAddress,
    TokenSelectButton: WalletComponentTokenSelectButton,
  },
});

const emit = defineEmits<{
  (e: 'back'): void;
  (e: 'open-select-token'): void;
}>();

const props = defineProps<{ alertToEdit: NumberedAlert | null; selectedAsset?: AccountAsset | null }>();

const { t } = useTranslation();
const { showAppNotification } = useNotification();
const assetsStore = useAssetsStore();
const settingsStore = useSettingsStore();
const walletStore = useWalletStore();

const alerts = computed(() => settingsStore.alerts as Alert[]);
const whitelistIdsBySymbol = computed(() => walletStore.whitelistIdsBySymbol as WhitelistIdsBySymbol);
const getAsset = assetsStore.assetDataByAddress as (addr?: string) => AccountAsset;
const xor = computed(() => assetsStore.xor as AccountAsset);

const floatInput = ref<{ focus: VoidFunction }>();
const editPosition = ref(props.alertToEdit?.position ?? -1);
const amount = ref('');
const asset = computed(() => {
  if (props.selectedAsset) return props.selectedAsset;
  if (!props.alertToEdit) return xor.value;
  return getAsset(whitelistIdsBySymbol.value[props.alertToEdit.token.toUpperCase()]);
});
const autoChoice = ref(!props.alertToEdit);
const currentTypeTab = ref<AlertTypeTabs>(AlertTypeTabs.Drop);
const currentFrequencyTab = ref<AlertFrequencyTabs>(AlertFrequencyTabs.Once);
const loading = ref(false);

const delimiters = FPNumber.DELIMITERS_CONFIG;

const assetPrice = computed(() => getAlertPrice(walletStore.fiatPriceObject, asset.value?.address));
const threshold = computed(() => getAlertThreshold(amount.value));
const priceChange = computed(() => {
  const current = assetPrice.value;
  return current && !current.isZero() && threshold.value ? calcPriceChange(threshold.value, current) : null;
});
const negativeDelta = computed(() => priceChange.value?.lt(FPNumber.ZERO));
const deltaPercentage = computed(() => {
  const change = priceChange.value;
  return change ? showMostFittingValue(negativeDelta.value ? change.negative() : change) : '';
});
const fiatAmountValue = computed(() =>
  assetPrice.value ? `$${assetPrice.value.toLocaleString(FPNumber.DEFAULT_PRECISION)}` : ''
);
const placeholder = computed(() => fiatAmountValue.value || '—');
const btnDisabled = computed(() => !threshold.value || !asset.value?.symbol || !asset.value.address);

// A one-time alert can fire while the editor is open, moving or removing the selected row.
watch(
  alerts,
  (next, previous) => {
    if (editPosition.value < 0 || next.length === previous.length) return;
    editPosition.value = next.indexOf(previous[editPosition.value]);
    if (editPosition.value < 0) emit('back');
  },
  { flush: 'sync' }
);

watch([threshold, assetPrice], ([desired, current]) => {
  if (!autoChoice.value || !desired || !current) return;
  currentTypeTab.value = desired.lt(current) ? AlertTypeTabs.Drop : AlertTypeTabs.Raise;
});

function activeSignClass(sign: string): string {
  if (sign === '+' && negativeDelta.value) return 'delta-percent--not-active';
  if (sign === '-' && !negativeDelta.value) return 'delta-percent--not-active';
  return '';
}

/** Keep a direction selected by the user through subsequent edits and price ticks. */
function handleTabClick(tab: AlertTypeTabs): void {
  currentTypeTab.value = tab;
  autoChoice.value = false;
}

/** Compare raw prices and leave a new alert armed when the quote is unavailable. */
function handleAlertCreation(): void {
  const desired = threshold.value;
  if (!desired || btnDisabled.value) {
    showAppNotification(t('alerts.noAmount'), 'error');
    return;
  }

  loading.value = true;
  try {
    const current = assetPrice.value;
    const alert: Alert = {
      token: asset.value.symbol,
      price: amount.value,
      type: currentTypeTab.value,
      once: currentFrequencyTab.value === AlertFrequencyTabs.Once,
      wasNotified:
        !!current && (currentTypeTab.value === AlertTypeTabs.Drop ? current.lt(desired) : current.gt(desired)),
    };
    if (props.alertToEdit) {
      if (editPosition.value >= 0) settingsStore.editPriceAlert({ alert, position: editPosition.value });
    } else {
      if (alerts.value.length >= MAX_ALERTS_NUMBER) {
        showAppNotification(t('alerts.limitReached'), 'error');
        return;
      }
      settingsStore.addPriceAlert(alert);
    }
    emit('back');
  } finally {
    loading.value = false;
  }
}

function openSelectAssetDialog(): void {
  emit('open-select-token');
}

onMounted(() => {
  if (props.alertToEdit) {
    amount.value = props.alertToEdit.price;
    currentTypeTab.value = props.alertToEdit.type === 'drop' ? AlertTypeTabs.Drop : AlertTypeTabs.Raise;
    currentFrequencyTab.value = props.alertToEdit.once ? AlertFrequencyTabs.Once : AlertFrequencyTabs.Always;
  }

  floatInput.value?.focus();
});
</script>

<style lang="scss">
.price-input {
  margin-bottom: $basic-spacing;

  &__prefix {
    font-size: var(--s-font-size-large);
    line-height: var(--s-line-height-small);
    font-weight: 700;
  }

  &-inner {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    margin-bottom: $inner-spacing-mini;
    font-size: var(--s-font-size-mini);
    font-weight: 300;
    line-height: var(--s-line-height-medium);
    text-transform: uppercase;

    &-ratio {
      display: flex;
      flex-wrap: wrap;
      justify-content: flex-end;
      overflow-wrap: anywhere;
    }
  }

  &-current {
    &-title {
      color: var(--s-color-base-content-secondary);
      margin-right: calc(var(--s-basic-spacing) / 2);
      display: inline-flex;
      align-items: baseline;
    }
  }

  .el-input__inner {
    font-size: var(--s-font-size-large);
    line-height: var(--s-line-height-small);
    font-weight: 700;
  }

  i.s-icon-info-16 {
    color: var(--s-color-base-content-tertiary);
    &:hover {
      cursor: pointer;
    }
  }

  .asset-id:hover {
    cursor: pointer;
    text-decoration: underline;
  }
}
</style>

<style lang="scss">
.setup-price-alert {
  @include custom-tabs;

  &__tab {
    margin-bottom: #{$basic-spacing-medium};
  }

  &__title {
    font-weight: 600;
    margin-bottom: $inner-spacing-mini;
    margin-right: 6px;
    display: inline-block;
    font-size: var(--s-font-size-small);
    line-height: 18px;
    text-transform: uppercase;
    letter-spacing: -0.02em;
    color: var(--s-color-base-content-secondary);
  }

  &__btn {
    width: 100%;
    margin-bottom: $basic-spacing;
  }
}

.setup-price-alert__info {
  display: flex;
  align-items: baseline;
  justify-content: space-between;

  .delta-percent {
    margin-right: calc(var(--s-basic-spacing) / 2);
    font-weight: 600;
    color: var(--s-color-fiat-value);
    font-family: var(--s-font-family-default);
    line-height: var(--s-line-height-medium);
    letter-spacing: var(--s-letter-spacing-small);
    .slash {
      opacity: 40%;
    }

    &--not-active {
      opacity: 40%;
    }
  }
}
</style>
