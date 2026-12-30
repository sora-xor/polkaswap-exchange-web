<template>
  <dialog-base
    v-model:visible="isVisible"
    :title="t(`referralProgram.confirm.${isBond ? 'bond' : 'unbond'}`)"
    custom-class="dialog--confirm-bond"
  >
    <div class="tokens">
      <div class="tokens-info-container">
        <span class="token-value">{{ formattedAmount }}</span>
        <div class="token">
          <token-logo class="token-logo" :token="xor"></token-logo>
          {{ xorSymbol }}
        </div>
      </div>
    </div>
    <s-divider></s-divider>
    <info-line
      :label="t('networkFeeText')"
      :label-tooltip="t('networkFeeTooltipText')"
      :value="networkFeeFormatted"
      :asset-symbol="xorSymbol"
      :fiat-value="networkFeeFiat"
      is-formatted
    >
      <template v-if="networkFee === null">{{ t('noDataText') }}</template>
    </info-line>
    <template #footer>
      <account-confirmation-option with-hint class="confirmation-option"></account-confirmation-option>
      <s-button
        type="primary"
        class="s-typography-button--large"
        :disabled="networkFee === null"
        @click="handleConfirmBonding"
      >
        {{ t('confirmText') }}
      </s-button>
    </template>
  </dialog-base>
</template>

<script setup lang="ts">
import { Operation, CodecString, NetworkFeesObject } from '@/lib/substrate/sdk';
import { XOR } from '@/lib/substrate/sdk/assets/consts';
import { computed } from 'vue';
import { useRoute } from 'vue-router';

import { PageNames } from '@/consts';
import { useFormattedAmount } from '@/composables/useFormattedAmount';
import { useTranslation } from '@/composables/useTranslation';
import { useReferralsStore } from '@/stores/referrals';
import { useSettingsStore } from '@/stores/settings';
import WalletComponentDialogBase from '@/lib/soraneo-wallet/src/components/DialogBase.vue';
import WalletComponentInfoLine from '@/lib/soraneo-wallet/src/components/InfoLine.vue';
import WalletComponentTokenLogo from '@/lib/soraneo-wallet/src/components/TokenLogo.vue';
import WalletComponentAccountConfirmationOption from '@/lib/soraneo-wallet/src/components/Account/Settings/ConfirmationOption.vue';

defineOptions({
  name: 'ReferralsConfirmBonding',
  components: {
    DialogBase: WalletComponentDialogBase,
    InfoLine: WalletComponentInfoLine,
    TokenLogo: WalletComponentTokenLogo,
    AccountConfirmationOption: WalletComponentAccountConfirmationOption,
  },
});

const emit = defineEmits<{
  (event: 'close'): void;
  (event: 'confirm'): void;
}>();

const isVisible = defineModel<boolean>('visible', { default: false });
const { t } = useTranslation();
const { getFPNumber, getFPNumberFromCodec, getFiatAmountByCodecString } = useFormattedAmount();
const route = useRoute();
const referralsStore = useReferralsStore();
const settingsStore = useSettingsStore();

const xor = XOR;

const amount = computed(() => referralsStore.amount);
const networkFees = computed<NetworkFeesObject>(() => settingsStore.networkFees);

const xorSymbol = XOR.symbol;
const isBond = computed(() => route.name === PageNames.ReferralBonding);

/** Keep every XOR decimal visible when the user reviews the amount and fee. */
const formattedAmount = computed(() => getFPNumber(amount.value, XOR.decimals).toLocaleString(XOR.decimals));
const networkFee = computed<CodecString | null>(
  () => networkFees.value?.[isBond.value ? Operation.ReferralReserveXor : Operation.ReferralUnreserveXor] ?? null
);
const networkFeeFormatted = computed(() =>
  networkFee.value === null ? null : getFPNumberFromCodec(networkFee.value, XOR.decimals).toLocaleString(XOR.decimals)
);
const networkFeeFiat = computed(() =>
  networkFee.value === null ? null : getFiatAmountByCodecString(networkFee.value, XOR)
);

const handleConfirmBonding = () => {
  if (!isVisible.value || networkFee.value === null) return;
  emit('confirm');
  isVisible.value = false;
};

defineExpose({
  handleConfirmBonding,
  isBond,
  formattedAmount,
  networkFeeFormatted,
  xor,
});
</script>

<style lang="scss" scoped>
.tokens {
  display: flex;
  flex-direction: column;
  font-size: var(--s-heading2-font-size);
  line-height: var(--s-line-height-small);
  &-info-container {
    display: flex;
    justify-content: space-between;
    align-items: center;
    font-weight: 800;
  }
}
.token {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  white-space: nowrap;
  &-value {
    margin-right: $inner-spacing-medium;
  }
  &-logo {
    display: block;
    margin-right: $inner-spacing-medium;
    flex-shrink: 0;
  }
}
.info-line {
  border-bottom: none;
}
.confirmation-option {
  margin-bottom: $inner-spacing-medium;
}
</style>
