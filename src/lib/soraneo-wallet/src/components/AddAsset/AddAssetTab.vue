<template>
  <div v-loading="loading" :class="`add-asset-${assetTypeKey}`">
    <div v-if="!showDetails" :class="`add-asset-${assetTypeKey}__page`">
      <search-input
        v-model="search"
        autofocus
        :placeholder="t('addAsset.searchInputText')"
        :maxlength="100"
        :class="isNft ? 'add-asset-nft__input' : 'add-asset-token__search'"
        @clear="resetSearch"
      />
      <assets-filter v-if="!isNft" v-model="isVerifiedOnly" show-only-verified-switch class="add-asset-token__filter" />
      <asset-list
        :assets="foundAssets"
        class="asset-search-list"
        selectable
        :selected="selectedAssets"
        @click="handleSelectAsset"
      >
        <template #list-empty>
          {{ t(assetIsAlreadyAdded ? 'addAsset.alreadyAttached' : 'addAsset.empty') }}
        </template>
      </asset-list>
      <s-button
        v-if="selectedAssets.length"
        :class="isNft ? 'add-nfts-button' : 'add-assets-button'"
        type="primary"
        :loading="loading"
        @click="emit('review')"
      >
        {{ t('addAsset.add') }}
      </s-button>
    </div>
    <add-asset-details-card v-else :select-assets="selectedAssets" :asset-type-key="assetTypeKey" />
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';

import { useWalletStore } from '@/stores/wallet';

import { api } from '../../api';
import { useAddAsset } from '../../composables/useAddAsset';
import { getAssetsSubset } from '../../util';
import AssetList from '../AssetList.vue';
import SearchInput from '../Input/SearchInput.vue';
import AssetsFilter from '../shared/AssetsFilter.vue';

import AddAssetDetailsCard from './AddAssetDetailsCard.vue';

/** Each tab keeps its own search and selection while switching between the list and review. */
const props = defineProps<{
  assetTypeKey: 'token' | 'nft';
  showDetails: boolean;
}>();
const emit = defineEmits<{ review: [] }>();
const wallet = useWalletStore();

const {
  t,
  search,
  searchValue,
  resetSearch,
  selectedAssets,
  loading,
  assets,
  accountAssetsAddressTable,
  accountAssets,
  whitelist,
  getSoughtAssets,
  ensureAssetCatalogLoaded,
  handleSelectAsset,
} = useAddAsset();

const isNft = computed(() => props.assetTypeKey === 'nft');
const isVerifiedOnly = ref(true);
const availableAssets = computed(() =>
  assets.value.filter(
    (asset) => !(asset.address in accountAssetsAddressTable.value) && api.assets.isNft(asset) === isNft.value
  )
);
const filteredAssets = computed(() => {
  if (isNft.value) return availableAssets.value;

  const tokens = getAssetsSubset(availableAssets.value, wallet.assetsFilter);
  if (!isVerifiedOnly.value || !Object.keys(whitelist.value).length) return tokens;

  return tokens.filter((asset) => api.assets.isWhitelist(asset, whitelist.value));
});
const foundAssets = computed(() => (searchValue.value ? getSoughtAssets(filteredAssets.value) : filteredAssets.value));

const assetIsAlreadyAdded = computed(() => {
  const query = searchValue.value;
  if (!query) return false;

  // Token searches check all attached assets. NFT searches only check attached NFTs.
  return accountAssets.value.some((asset) => {
    if (isNft.value && !api.assets.isNft(asset)) return false;
    const { name = '', symbol = '', address = '' } = asset;
    return address.toLowerCase() === query || symbol.toLowerCase() === query || name.toLowerCase() === query;
  });
});

onMounted(() => {
  void ensureAssetCatalogLoaded();
});
</script>

<style lang="scss">
.asset-search-list {
  @include asset-list($basic-spacing-big);

  .asset {
    padding-left: $basic-spacing-big;
    padding-right: $basic-spacing-big;

    @include focus-outline($withOffset: true);

    &:hover,
    &.selected {
      background-color: var(--s-color-base-background-hover);
      cursor: pointer;
    }

    &-symbol {
      font-size: var(--s-font-size-default);
    }
    &:focus:not(:active) {
      outline: unset;
    }
  }
}
</style>

<style scoped lang="scss">
.add-asset-token {
  &__filter {
    margin-bottom: 8px;
  }

  &__search {
    margin-bottom: #{$basic-spacing-medium};
  }
}

.add-asset-nft {
  &__input {
    margin-top: #{$basic-spacing-medium};
    margin-bottom: #{$basic-spacing-medium};
  }
  .asset {
    &:hover,
    &.selected {
      background-color: var(--s-color-base-background-hover);
      cursor: pointer;
    }

    &-symbol {
      font-size: var(--s-font-size-default);
    }
  }
}

.add-assets-button,
.add-nfts-button {
  margin-top: #{$basic-spacing};
  width: 100%;
}
</style>
