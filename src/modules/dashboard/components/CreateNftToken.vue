<template>
  <div class="wallet-settings-create-token">
    <s-input
      v-model="tokenContentLink"
      :placeholder="t('createToken.nft.link.placeholder')"
      :minlength="1"
      :maxlength="200"
      :disabled="loading"
      @update:model-value="handleInputLinkChange"
    >
      <template #suffix>
        <s-tooltip
          popper-class="ipfs-tooltip"
          :content="t('createToken.nft.link.tooltip')"
          placement="bottom"
          tabindex="-1"
        >
          <s-icon class="ipfs-tooltip__icon" name="info-16" size="18px"></s-icon>
        </s-tooltip>
      </template>
    </s-input>
    <file-uploader
      ref="uploader"
      class="preview-image-create-nft"
      :is-link-provided="!!contentSrcLink"
      @upload="upload"
      @clear="clear"
      @show-limit="showLimit"
      @hide-limit="hideLimit"
    >
      <div v-if="imageLoading" v-loading="imageLoading"></div>
      <div v-else-if="fileExceedsLimit" class="placeholder">
        <s-icon class="preview-image-create-nft__icon icon--error" name="basic-clear-X-24" size="32px"></s-icon>
        <span>{{ t('createToken.nft.image.placeholderFileLimit', { value: FILE_SIZE_LIMIT }) }}</span>
        <s-button class="preview-image-create-nft__btn">{{ t('createToken.nft.source.limit') }}</s-button>
      </div>
      <div v-else-if="!tokenContentLink && !file" class="placeholder">
        <s-icon class="preview-image-create-nft__icon" name="camera-16" size="32px"></s-icon>
        <span class="preview-image-create-nft__placeholder">{{ t('createToken.nft.image.placeholderNoImage') }}</span>
      </div>
      <div v-else-if="badSource && !file" class="placeholder">
        <s-icon class="preview-image-create-nft__icon icon--error" name="basic-clear-X-24" size="32px"></s-icon>
        <span class="preview-image-create-nft__placeholder">{{ t('createToken.nft.image.placeholderBadSource') }}</span>
      </div>
      <div v-else class="image">
        <img class="preview-image-create-nft__content" :src="contentSrcLink" />
      </div>
    </file-uploader>
    <s-input
      :placeholder="t('createToken.tokenSymbol.placeholder')"
      :minlength="1"
      :maxlength="7"
      :disabled="loading"
      v-maska="tokenSymbolMask"
      v-model="tokenSymbol"
    ></s-input>
    <p class="wallet-settings-create-token_desc">{{ t('createToken.tokenSymbol.desc') }}</p>
    <s-input
      :placeholder="t('createToken.tokenName.placeholder')"
      :minlength="1"
      :maxlength="33"
      :disabled="loading"
      v-maska="tokenNameMask"
      v-model="tokenName"
    ></s-input>
    <p class="wallet-settings-create-token_desc">{{ t('createToken.tokenName.desc') }}</p>
    <s-input
      v-model="tokenDescription"
      class="input-textarea"
      type="textarea"
      :placeholder="t('createToken.nft.description.placeholder')"
      :disabled="loading"
      :maxlength="200"
      @keypress="handleTextAreaInput"
    ></s-input>
    <s-float-input
      v-model="tokenSupply"
      :placeholder="t('createToken.nft.supply.placeholder')"
      :decimals="decimals"
      has-locale-string
      format-on-blur
      :delimiters="delimiters"
      :max="maxTotalSupply"
      :disabled="loading"
    ></s-float-input>
    <p class="wallet-settings-create-token_desc">{{ t('createToken.nft.supply.desc') }}</p>
    <div class="wallet-settings-create-token_supply-block">
      <s-switch v-model="extensibleSupply" :disabled="loading"></s-switch>
      <span>{{ t('createToken.extensibleSupply.placeholder') }}</span>
    </div>
    <p class="wallet-settings-create-token_desc">{{ t('createToken.extensibleSupply.desc') }}</p>
    <div class="delimiter"></div>
    <div class="wallet-settings-create-token_divisible-block">
      <s-switch v-model="divisible" :disabled="loading" @change="handleChangeDivisible"></s-switch>
      <span>{{ t('createToken.divisible.placeholder') }}</span>
    </div>
    <p class="wallet-settings-create-token_desc">{{ t('createToken.divisible.desc') }}</p>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';

import { useNumberFormatter } from '@/composables/useNumberFormatter';
import { useTranslation } from '@/composables/useTranslation';
import { api } from '@/lib/soraneo-wallet/src/api';
import FileUploader from '@/lib/soraneo-wallet/src/components/FileUploader.vue';
import { useNftForm } from '@/lib/soraneo-wallet/src/composables/useNftForm';

withDefaults(defineProps<{ loading?: boolean }>(), { loading: false });

const { t } = useTranslation();
const { formatStringValue, getCorrectSupply } = useNumberFormatter();
const { fields, draft, supply, isCreateDisabled, hasContent, resolveContentPath } = useNftForm(getCorrectSupply);
const {
  uploader,
  imageLoading,
  fileExceedsLimit,
  badSource,
  contentSrcLink,
  tokenContentLink,
  file,
  upload,
  showLimit,
  hideLimit,
  handleInputLinkChange,
  clear,
  tokenSymbol,
  tokenName,
  tokenDescription,
  tokenSupply,
  extensibleSupply,
  divisible,
  decimals,
  handleChangeDivisible,
  handleTextAreaInput,
  tokenSymbolMask,
  tokenNameMask,
  maxTotalSupply,
  delimiters,
  FILE_SIZE_LIMIT,
} = fields;

const formattedTokenSupply = computed(() => formatStringValue(tokenSupply.value, decimals.value));
const hasPositiveSupply = computed(() => !!supply.value);
const buttonTitle = computed(() => {
  if (!hasContent.value) return t('createToken.provideContent');
  if (!tokenSymbol.value.trim()) return t('createToken.enterSymbol');
  if (!tokenName.value.trim()) return t('createToken.enterName');
  if (!hasPositiveSupply.value) return t('createToken.enterSupply');
  if (!tokenDescription.value.trim()) return t('createToken.enterTokenDescription');
  return t('createTokenTextNFT');
});

/** Clears all NFT form fields when the parent dialog is reopened. */
function resetForm(): void {
  clear();
  tokenSymbol.value = '';
  tokenName.value = '';
  tokenDescription.value = '';
  tokenSupply.value = '';
  extensibleSupply.value = false;
  divisible.value = false;
}

/** Recheck the same account and form after an optional upload and before registration. */
async function registerAsset(assertCurrent?: () => void): Promise<void> {
  if (isCreateDisabled.value) return;

  const normalizedSupply = getCorrectSupply(tokenSupply.value, decimals.value);
  const contentPath = await resolveContentPath(tokenDescription.value, assertCurrent);
  assertCurrent?.();
  if (!contentPath) {
    throw new Error('IPFS Token issue');
  }

  await api.assets.register(
    tokenSymbol.value.trim(),
    tokenName.value.trim(),
    normalizedSupply,
    extensibleSupply.value,
    !divisible.value,
    { content: contentPath, description: tokenDescription.value.trim() }
  );
}

defineExpose({
  ...fields,
  draft,
  t,
  formattedTokenSupply,
  hasPositiveSupply,
  isCreateDisabled,
  buttonTitle,
  resetForm,
  registerAsset,
});
</script>

<style lang="scss" scoped>
.wallet-settings-create-token {
  &_desc {
    color: var(--s-color-base-content-primary);
    font-size: var(--s-font-size-extra-small);
    font-weight: 300;
    line-height: var(--s-line-height-base);
    padding: var(--s-basic-spacing) #{$basic-spacing-small} #{$basic-spacing-medium};
  }

  &_supply-block,
  &_divisible-block {
    // @include switch-block;
    padding: 0 #{$basic-spacing-small};
  }
}
</style>

<style lang="scss">
.wallet-settings-create-token {
  .ipfs-tooltip {
    font-size: 10px !important;
    padding: 10px 15px !important;

    &__icon {
      color: var(--s-color-base-content-tertiary);

      &:hover {
        cursor: pointer;
        color: var(--s-color-base-content-secondary);
      }
    }
  }
}

.preview-image-create-nft {
  margin: #{$basic-spacing-medium} 0;
}
</style>
