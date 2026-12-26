<template>
  <span class="reward-token">
    <TokenLogo :token="rewardAsset" :token-symbol="TranslationConsts.VAL" size="mini" aria-hidden="true" />
    {{ t('soraStaking.info.rewardToken') }}
    <strong>{{ TranslationConsts.VAL }}</strong>
    <span v-if="Number.isFinite(maxApy) && maxApy > 0">
      {{ TranslationConsts.Max }} {{ TranslationConsts.APY }} {{ formatDecimalPlaces(maxApy, true) }}
    </span>
  </span>
</template>

<script setup lang="ts">
import { useTranslation } from '@/composables/useTranslation';
import { TranslationConsts } from '@/consts';
import TokenLogo from '@/lib/soraneo-wallet/src/components/TokenLogo.vue';
import { useSoraStaking } from '@/modules/staking/sora/composables/useSoraStaking';
import { formatDecimalPlaces } from '@/utils';

// The list has no account subscription. Only the overview can report the user's position.
const { t } = useTranslation();
const { maxApy, rewardAsset } = useSoraStaking();
</script>

<style lang="scss" scoped>
.reward-token {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 6px;
  align-items: center;
  font-size: 13px;
  line-height: 1.5;
  text-align: start;
  color: var(--s-color-base-content-secondary);

  strong {
    color: var(--s-color-base-content-primary);
  }
}
</style>
