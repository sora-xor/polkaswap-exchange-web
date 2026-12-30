<template>
  <s-row v-if="poolAsset" flex align="middle">
    <pair-token-logo
      v-if="pairBase"
      key="pair"
      :first-token="pairBase"
      :second-token="poolAsset"
      class="dialog-title-logo"
    ></pair-token-logo>
    <token-logo v-else key="token" :token="poolAsset" class="dialog-title-logo"></token-logo>
    <span class="dialog-title-text">
      <template v-if="pairBase">{{ pairBase.symbol }}-</template>{{ poolAsset.symbol }}
    </span>
  </s-row>
</template>

<script setup lang="ts">
import { computed } from 'vue';

import PairTokenLogo from '@/components/shared/PairTokenLogo.vue';
import type { DemeterAsset } from '@/modules/staking/demeter/types';
import TokenLogo from '@/lib/soraneo-wallet/src/components/TokenLogo.vue';

const props = defineProps<{
  baseAsset?: DemeterAsset | null;
  poolAsset?: DemeterAsset | null;
  isFarm?: boolean;
}>();

// A farm can receive its pool asset before the second half of the pair.
const pairBase = computed(() => (props.isFarm ? props.baseAsset : null));
</script>

<style lang="scss" scoped>
.dialog-title {
  &-text {
    font-size: var(--s-heading2-font-size);
    font-weight: 800;
  }
  &-logo {
    margin-right: $inner-spacing-mini;
  }
}
</style>
