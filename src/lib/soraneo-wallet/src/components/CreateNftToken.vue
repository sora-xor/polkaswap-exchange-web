<template>
  <div class="wallet-settings-create-token">
    <template v-if="step === Step.CreateNftToken">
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
          <span class="preview-image-create-nft__placeholder">{{
            t('createToken.nft.image.placeholderBadSource')
          }}</span>
        </div>
        <div v-else class="image">
          <img class="preview-image-create-nft__content" :src="contentSrcLink" />
        </div>
      </file-uploader>
      <s-input
        v-model="tokenSymbol"
        v-maska="tokenSymbolMask"
        :placeholder="t('createToken.tokenSymbol.placeholder')"
        :minlength="1"
        :maxlength="7"
        :disabled="loading"
      ></s-input>
      <p class="wallet-settings-create-token_desc">{{ t('createToken.tokenSymbol.desc') }}</p>
      <s-input
        v-model="tokenName"
        v-maska="tokenNameMask"
        :placeholder="t('createToken.tokenName.placeholder')"
        :minlength="1"
        :maxlength="33"
        :disabled="loading"
      ></s-input>
      <p class="wallet-settings-create-token_desc">{{ t('createToken.tokenName.desc') }}</p>
      <s-input
        v-model="tokenDescription"
        class="input-textarea"
        type="textarea"
        :placeholder="t('createToken.nft.description.placeholder')"
        :disabled="loading"
        :maxlength="200"
        @keypress="handleTextAreaInput($event)"
      ></s-input>
      <s-float-input
        v-model="tokenSupply"
        has-locale-string
        format-on-blur
        :placeholder="t('createToken.nft.supply.placeholder')"
        :decimals="decimals"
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
      <s-button
        class="wallet-settings-create-token_action s-typography-button--large"
        type="primary"
        :loading="loading"
        :disabled="isCreateDisabled || unavailable || submitting"
        @click="onCreate"
      >
        <template v-if="!tokenContentLink.trim() && !file">{{ t('createToken.provideContent') }}</template>
        <template v-else-if="!tokenSymbol">{{ t('createToken.enterSymbol') }}</template>
        <template v-else-if="!tokenName.trim()">{{ t('createToken.enterName') }}</template>
        <template v-else-if="!supply">{{ t('createToken.enterSupply') }}</template>
        <template v-else-if="!tokenDescription">{{ t('createToken.enterTokenDescription') }}</template>
        <template v-else-if="badSource">{{ t('createToken.provideContent') }}</template>
        <template v-else-if="!fee">{{ t('noDataText') }}</template>
        <template v-else-if="isInsufficientXorForFee">{{
          t('insufficientBalanceText', { tokenSymbol: XOR_SYMBOL })
        }}</template>
        <template v-else>{{ t('createTokenTextNFT') }}</template>
      </s-button>
    </template>
    <template v-else-if="step === Step.Warn">
      <network-fee-warning-dialog :fee="formattedFee" @confirm="confirmNextTxFailure"></network-fee-warning-dialog>
    </template>
    <template v-else-if="step === Step.ConfirmNftToken">
      <nft-details
        :content-link="contentSrcLink"
        :token-name="tokenName"
        :token-symbol="tokenSymbol"
        :token-description="tokenDescription"
      ></nft-details>
      <div class="info-line-container">
        <info-line :label="t('createToken.nft.source.label')" :value="contentSource"></info-line>
        <info-line :label="t('createToken.nft.supply.quantity')" :value="tokenSupply"></info-line>
      </div>
      <account-confirmation-option with-hint class="wallet-settings-create-token_action"></account-confirmation-option>
      <s-button
        class="wallet-settings-create-token_action s-typography-button--large"
        type="primary"
        :disabled="isCreateDisabled || unavailable || submitting || reviewChanged"
        :loading="loading"
        @click="onConfirm"
      >
        <template v-if="reviewChanged">{{ t('ux.swap.status.reviewChanged') }}</template>
        <template v-else-if="!fee">{{ t('noDataText') }}</template>
        <template v-else-if="isInsufficientXorForFee">{{
          t('insufficientBalanceText', { tokenSymbol: XOR_SYMBOL })
        }}</template>
        <template v-else>{{ t('confirmText') }}</template>
      </s-button>
    </template>

    <wallet-fee v-if="fee && !isCreateDisabled && showFee" :value="fee"></wallet-fee>
  </div>
</template>

<script lang="ts">
import { FPNumber, Operation } from '@/lib/substrate/sdk';
import { MaxTotalSupply, XOR } from '@/lib/substrate/sdk/assets/consts';
import { computed, ref, type PropType } from 'vue';

import type { WalletNavigationTarget } from '@/platform/wallet/navigation';
import { useWalletStore } from '@/stores/wallet';

import { useAssetSubmission } from '../composables/useAssetSubmission';
import { parseTokenSupply } from '../util/assetAmount';
import { useNetworkFeeWarning } from '../composables/useNetworkFeeWarning';
import { useNumberFormatter } from '../composables/useNumberFormatter';
import { useTransaction } from '../composables/useTransaction';
import { api } from '../api';
import { RouteNames, Step } from '../consts';
import { useNftContent } from '../composables/useNftContent';
import { IpfsStorage } from '../util/ipfsStorage';

import AccountConfirmationOption from './Account/Settings/ConfirmationOption.vue';
import FileUploader from './FileUploader.vue';
import InfoLine from './InfoLine.vue';
import NetworkFeeWarningDialog from './NetworkFeeWarning.vue';
import NftDetails from './NftDetails.vue';
import WalletFee from './WalletFee.vue';

export default {
  components: {
    InfoLine,
    WalletFee,
    NftDetails,
    NetworkFeeWarningDialog,
    FileUploader,
    AccountConfirmationOption,
  },
  props: {
    step: {
      default: Step.CreateNftToken,
      type: String as PropType<Step>,
    },
  },
  emits: ['showTabs', 'showHeader', 'stepChange'],
  setup(props, { emit }) {
    const walletStore = useWalletStore();
    const { t, withNotifications, loading } = useTransaction();
    const { getCorrectSupply } = useNumberFormatter();
    const { allowFeePopup, isXorSufficientForNextTx } = useNetworkFeeWarning();

    const {
      uploader,
      imageLoading,
      fileExceedsLimit,
      badSource,
      contentSrcLink,
      tokenContentIpfsParsed,
      tokenContentLink,
      file,
      hasContent,
      upload,
      showLimit,
      hideLimit,
      handleInputLinkChange,
      clear,
      resolveContentPath,
    } = useNftContent();
    const tokenSymbolMask = 'AAAAAAA';
    const tokenNameMask = { mask: 'Z*', tokens: { Z: { pattern: /[0-9a-zA-Z ]/ } } };
    const maxTotalSupply = MaxTotalSupply;
    const delimiters = FPNumber.DELIMITERS_CONFIG;
    const XOR_SYMBOL = XOR.symbol;
    const FILE_SIZE_LIMIT = 100;
    const tokenSymbol = ref('');
    const tokenName = ref('');
    const tokenDescription = ref('');
    const tokenSupply = ref('');
    const showFee = ref(true);
    const extensibleSupply = ref(false);
    const divisible = ref(false);

    const isConfirmTxDisabled = computed(() => walletStore.isConfirmTxDialogDisabled);
    const decimals = computed(() => calcDecimals(divisible.value));
    const supply = computed(() => parseTokenSupply(tokenSupply.value, decimals.value));
    const { fee, isInsufficientXorForFee, unavailable, submitting, submitAsset, beginReview, reviewChanged } =
      useAssetSubmission(Operation.RegisterAsset, () => [
        props.step,
        tokenSymbol.value,
        tokenName.value,
        tokenSupply.value,
        extensibleSupply.value,
        divisible.value,
        tokenDescription.value,
        tokenContentLink.value,
        tokenContentIpfsParsed.value,
        file.value,
      ]);
    const formattedFee = computed(() => fee.value?.toLocaleString(XOR.decimals) ?? t('noDataText'));
    const isCreateDisabled = computed(
      () =>
        !(
          tokenSymbol.value.trim() &&
          tokenName.value.trim() &&
          supply.value &&
          tokenDescription.value.trim() &&
          hasContent.value
        )
    );
    const contentSource = computed(() => {
      if (file.value) return t('createToken.nft.source.value');
      return IpfsStorage.getStorageHostname(tokenContentLink.value);
    });
    const navigate = (options: WalletNavigationTarget): void => {
      walletStore.navigate(options);
    };

    function calcDecimals(isDivisible: boolean): number {
      return isDivisible ? FPNumber.DEFAULT_PRECISION : 0;
    }

    function handleChangeDivisible(value: boolean): void {
      if (!value && tokenSupply.value) {
        const nextDecimals = calcDecimals(value);
        tokenSupply.value = getCorrectSupply(tokenSupply.value, nextDecimals);
      }
    }

    function handleTextAreaInput(e: KeyboardEvent): boolean | void {
      if (/^[A-Za-z0-9 _',.#]+$/.test(e.key)) return true;
      e.preventDefault();
    }

    /** Prepare the reviewed image and revalidate before asking the SDK to register it. */
    async function registerNftAsset(assertCurrent: () => void): Promise<void> {
      const content = await resolveContentPath(tokenDescription.value, assertCurrent);
      assertCurrent();
      if (!content) throw new Error('IPFS Token issue');
      return api.assets.register(
        tokenSymbol.value.trim(),
        tokenName.value.trim(),
        tokenSupply.value,
        extensibleSupply.value,
        !divisible.value,
        { content, description: tokenDescription.value.trim() }
      );
    }

    /** Review only a representable supply with a known, affordable fee. */
    async function onCreate(): Promise<void> {
      if (
        props.step !== Step.CreateNftToken ||
        isCreateDisabled.value ||
        unavailable.value ||
        submitting.value ||
        loading.value
      )
        return;
      tokenSupply.value = getCorrectSupply(tokenSupply.value, decimals.value);
      beginReview();

      if (allowFeePopup.value && !isXorSufficientForNextTx({ type: Operation.RegisterAsset })) {
        emit('showTabs');
        emit('showHeader');
        showFee.value = false;
        emit('stepChange', Step.Warn);
        return;
      }

      if (isConfirmTxDisabled.value) {
        await onConfirm();
      } else {
        emit('showTabs');
        showFee.value = true;
        emit('stepChange', Step.ConfirmNftToken);
      }
    }

    /** Submit once and avoid navigating away from a newer form after asynchronous work. */
    async function onConfirm(): Promise<void> {
      if (loading.value) return;
      const submitted = await submitAsset(
        withNotifications,
        () =>
          !isCreateDisabled.value &&
          (props.step === Step.ConfirmNftToken || (props.step === Step.CreateNftToken && isConfirmTxDisabled.value)),
        registerNftAsset
      );
      if (submitted) navigate({ name: RouteNames.Wallet });
    }

    function confirmNextTxFailure(): void {
      emit('showHeader');
      showFee.value = true;
      emit('stepChange', Step.ConfirmNftToken);
    }

    return {
      t,
      loading,
      uploader,
      tokenSymbolMask,
      tokenNameMask,
      maxTotalSupply,
      delimiters,
      Step,
      XOR_SYMBOL,
      FILE_SIZE_LIMIT,
      imageLoading,
      fileExceedsLimit,
      badSource,
      contentSrcLink,
      tokenContentIpfsParsed,
      tokenContentLink,
      tokenSymbol,
      tokenName,
      tokenDescription,
      tokenSupply,
      showFee,
      file,
      extensibleSupply,
      divisible,
      isConfirmTxDisabled,
      decimals,
      isCreateDisabled,
      fee,
      formattedFee,
      contentSource,
      isInsufficientXorForFee,
      reviewChanged,
      unavailable,
      submitting,
      supply,
      upload,
      showLimit,
      hideLimit,
      handleChangeDivisible,
      handleInputLinkChange,
      handleTextAreaInput,
      clear,
      onCreate,
      onConfirm,
      confirmNextTxFailure,
    };
  },
};
</script>

<style lang="scss" scoped>
.info-line-container {
  text-transform: uppercase;
  margin-bottom: calc(var(--s-size-small) / 2);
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
  &_desc {
    color: var(--s-color-base-content-primary);
    font-size: var(--s-font-size-extra-small);
    font-weight: 300;
    line-height: var(--s-line-height-base);
    padding: var(--s-basic-spacing) #{$basic-spacing-small} #{$basic-spacing-medium};
  }

  &_action {
    margin-top: #{$basic-spacing-medium};
    width: 100%;
  }

  &_supply-block,
  &_divisible-block {
    @include switch-block;
    & {
      padding: 0 #{$basic-spacing-small};
    }
  }
}

.s-textarea {
  margin-bottom: #{$basic-spacing-medium};
}

.el-textarea {
  height: 54px;

  &__inner {
    resize: none;
    scrollbar-width: none; /* Firefox - not customizable */

    &:hover::-webkit-scrollbar {
      width: 4px;

      &-thumb {
        background-color: var(--s-color-base-content-tertiary);
        border-radius: 6px;
      }
    }

    &::-webkit-scrollbar {
      width: 4px;

      &-track {
        margin-bottom: calc(var(--s-size-small) * 0.25);
      }
    }
  }
}

.preview-image-create-nft {
  margin: #{$basic-spacing-medium} 0;
  height: 200px;

  @include drag-drop-content;

  .image {
    margin: 0 auto;
    height: 176px;
  }

  &__content {
    height: 176px;
    width: 176px;
    object-fit: cover;
    border-radius: calc(var(--s-border-radius-mini) * 0.75);
  }
}

.delimiter {
  background-color: var(--s-color-base-border-secondary);
  margin-bottom: calc(var(--s-size-small) / 2);
  height: 1px;
}
</style>
