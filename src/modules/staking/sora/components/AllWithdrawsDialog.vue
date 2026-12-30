<template>
  <DialogBase v-model:visible="isVisible" :title="t('soraStaking.allWithdrawsDialog.title')">
    <template v-if="withdraws.length">
      <ol class="withdrawals">
        <li
          v-for="withdraw in withdraws"
          :key="withdraw.era ?? (withdraw.ready ? 'ready' : 'pending')"
          class="withdrawal"
        >
          <span v-if="withdraw.ready" class="ready">{{ t('soraStaking.withdraw.withdrawable') }}</span>
          <EraCountdown
            v-else-if="withdraw.era !== null && activeEra && activeEraStart"
            translation-key="soraStaking.withdraw.countdownLeft"
            :target-era="withdraw.era"
          />
          <span v-else>{{ t('soraStaking.info.unstaking') }}</span>
          <div class="amount">
            <FormattedAmount
              :asset-symbol="stakingAsset?.symbol"
              symbol-as-decimal
              value-can-be-hidden
              :value="withdraw.valueFormatted"
            />
            <FormattedAmount
              v-if="withdraw.valueFiat !== null"
              class="fiat"
              is-fiat-value
              fiat-default-rounding
              value-can-be-hidden
              :value="withdraw.valueFiat"
            />
          </div>
        </li>
      </ol>
      <p class="information">{{ t('soraStaking.allWithdrawsDialog.information') }}</p>
    </template>
    <p v-else role="status">{{ t('noDataText') }}</p>
  </DialogBase>
</template>

<script setup lang="ts">
import { computed } from 'vue';

import { useFormattedAmount } from '@/composables/useFormattedAmount';
import { useTranslation } from '@/composables/useTranslation';
import DialogBase from '@/lib/soraneo-wallet/src/components/DialogBase.vue';
import FormattedAmount from '@/lib/soraneo-wallet/src/components/FormattedAmount.vue';
import EraCountdown from '@/modules/staking/sora/components/EraCountdown.vue';
import { useSoraStaking } from '@/modules/staking/sora/composables/useSoraStaking';

const isVisible = defineModel<boolean>('visible', { default: false });
const { t } = useTranslation();
const { getFiatAmountByFPNumber } = useFormattedAmount();
const { stakingAsset, withdrawalSchedule, withdrawableFunds, unlockingFunds, activeEra, activeEraStart } =
  useSoraStaking();

/** Match the single withdrawal action, then show each future unlock at its own amount and price. */
const withdraws = computed(() => {
  const asset = stakingAsset.value;
  if (!asset) return [];

  const pending = withdrawalSchedule.value.filter(({ ready }) => !ready);
  // The account snapshot can supply a pending total before the ledger provides individual eras.
  const rows = [
    ...(withdrawableFunds.value.isGtZero() ? [{ era: null, ready: true, value: withdrawableFunds.value }] : []),
    ...(!pending.length && unlockingFunds.value.isGtZero()
      ? [{ era: null, ready: false, value: unlockingFunds.value }]
      : pending),
  ];

  return rows.map(({ era, ready, value }) => ({
    era,
    ready,
    valueFormatted: value.toLocaleString(asset.decimals),
    valueFiat: getFiatAmountByFPNumber(value, asset),
  }));
});
</script>

<style lang="scss" scoped>
.withdrawals {
  margin: 0;
  padding: 0;
  list-style: none;
  font-variant-numeric: tabular-nums;
}

.withdrawal {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 16px;
  padding-block: 14px;
  border-bottom: 1px solid var(--s-color-base-border-secondary);
  color: var(--s-color-base-content-primary);
  font-size: 15px;
  line-height: 1.45;
  overflow-wrap: anywhere;
}

.ready {
  color: var(--s-color-status-success-text);
  font-weight: 600;
}

.amount {
  min-width: 0;
  margin-inline-start: auto;
  text-align: end;
  font-size: 16px;
  font-weight: 600;
}

.fiat {
  font-size: 13px;
}

.information {
  color: var(--s-color-base-content-secondary);
  font-size: 14px;
  line-height: 1.5;
  margin: 16px 0 0;
}
</style>
