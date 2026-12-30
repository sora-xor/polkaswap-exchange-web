<template>
  <InfoLine
    :label="t('networkFeeText')"
    :label-tooltip="t('networkFeeTooltipText')"
    :value="fee === null ? undefined : formatCodecNumber(fee)"
    :asset-symbol="XOR.symbol"
    :fiat-value="fee === null ? undefined : (getFiatAmountByCodecString(fee) ?? undefined)"
    is-formatted
  >
    <template v-if="fee === null">{{ t('noDataText') }}</template>
  </InfoLine>
</template>

<script setup lang="ts">
import { useFormattedAmount } from '@/composables/useFormattedAmount';
import { useTranslation } from '@/composables/useTranslation';
import InfoLine from '@/lib/soraneo-wallet/src/components/InfoLine.vue';
import { XOR } from '@/lib/substrate/sdk/assets/consts';

import type { CodecString } from '@/lib/substrate/sdk';

/** Pass the same XOR codec amount used by the form. Null means no quote, while '0' is a valid fee. */
defineProps<{ fee: CodecString | null }>();

const { t } = useTranslation();
const { formatCodecNumber, getFiatAmountByCodecString } = useFormattedAmount();
</script>
