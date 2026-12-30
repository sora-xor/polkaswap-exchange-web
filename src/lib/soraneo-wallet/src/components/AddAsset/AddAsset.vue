<template>
  <wallet-base :title="t('addAssetText')" show-back :reset-focus="currentScreen" @back="handleBack">
    <div class="add-asset">
      <s-tabs v-if="!showDetails" v-model="currentTab" type="rounded" class="add-asset-tabs">
        <s-tab v-for="tab in AddAssetTabs" :key="tab" :label="getTabName(tab)" :name="tab"></s-tab>
      </s-tabs>
      <keep-alive>
        <add-asset-tab
          :key="currentTab"
          :asset-type-key="currentTab === AddAssetTabs.NFT ? 'nft' : 'token'"
          :show-details="showDetails"
          @review="showDetails = true"
        />
      </keep-alive>
    </div>
  </wallet-base>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';

import { navigateWallet } from '@/platform/wallet/navigation';

import { useWalletTranslation } from '../../composables/useWalletTranslation';
import { RouteNames, AddAssetTabs } from '../../consts';
import WalletBase from '../WalletBase.vue';

import AddAssetTab from './AddAssetTab.vue';

const { t, TranslationConsts } = useWalletTranslation();
const currentTab = ref<AddAssetTabs>(AddAssetTabs.Token);
const showDetails = ref(false);
const currentScreen = computed(() => `${currentTab.value}${showDetails.value}`);

/** NFT uses a fixed label while the token tab has a translated title. */
function getTabName(tab: AddAssetTabs): string {
  return tab === AddAssetTabs.NFT ? TranslationConsts.NFT : t(`addAsset.${tab}.title`);
}

/** Leave the review before leaving the asset picker. */
function handleBack(): void {
  if (showDetails.value) showDetails.value = false;
  else navigateWallet({ name: RouteNames.Wallet });
}
</script>

<style lang="scss">
.add-asset {
  @include custom-tabs;

  &-tabs {
    margin-bottom: $basic-spacing-medium;
  }
}
</style>
