<template>
  <TokenLogo
    v-if="imageName.startsWith('0x')"
    :token="assets.assetDataByAddress(imageName)"
    :size="small ? LogoSize.SMALL : undefined"
  />
  <img v-else :src="resolveStaticAssetUrl(`point-system/${imageName}.svg`)" :alt="imageName" />
</template>

<script lang="ts" setup>
import TokenLogo from '@/lib/soraneo-wallet/src/components/TokenLogo.vue';
import { LogoSize } from '@/lib/soraneo-wallet/src/consts';
import { useAssetsStore } from '@/stores/assets';
import { resolveStaticAssetUrl } from '@/utils/staticAssets';

/** Resolve wallet logos by token address and named badges relative to the current gateway. */
defineProps<{ imageName: string; small?: boolean }>();
const assets = useAssetsStore();
</script>
