<template>
  <wallet-base :title="title" show-back @back="handleBack">
    <template #actions>
      <s-button
        type="action"
        :tooltip="t('code.download')"
        :aria-label="t('code.download')"
        :disabled="!code"
        @click="downloadCode"
      >
        <s-icon name="basic-pulse-24" size="28"></s-icon>
      </s-button>
    </template>

    <div class="receive-token">
      <qr-code v-if="code" ref="qrcode" :value="code"></qr-code>
      <p v-else class="receive-token__warning" role="alert">{{ t('getTs.preview.reason.invalid-amount') }}</p>
      <s-float-input
        v-model="amount"
        has-locale-string
        :decimals="asset.decimals"
        :delimiters="delimiters"
        :placeholder="t('amountText')"
        class="receive-token__amount"
      >
        <template #right>
          <token-logo :token="asset" size="small"></token-logo>
        </template>
      </s-float-input>
      <wallet-account class="receive-token__account" primary shadow="never"></wallet-account>
    </div>
  </wallet-base>
</template>

<script setup lang="ts">
import { FPNumber } from '@/lib/substrate/sdk';
import { computed, ref } from 'vue';

import { getWalletCurrentParams, getWalletPreviousParams, getWalletPreviousRoute } from '@/platform/wallet/navigation';
import { useWalletStore } from '@/stores/wallet';

import { useNotification } from '../composables/useNotification';
import { api } from '../api';
import { RouteNames } from '../consts';
import { parseAssetAmount } from '../util/assetAmount';
import { svgSaveAs, IMAGE_EXTENSIONS } from '../util/image';

import WalletAccount from './Account/WalletAccount.vue';
import QrCode from './QrCode/QrCode.vue';
import TokenLogo from './TokenLogo.vue';
import WalletBase from './WalletBase.vue';

import type { PolkadotJsAccount } from '../types/common';
import type { AccountAsset } from '@/lib/substrate/sdk/assets/types';

const { t, withAppNotification } = useNotification();
const walletStore = useWalletStore();

const qrcode = ref<{ element?: SVGSVGElement }>();
const delimiters = FPNumber.DELIMITERS_CONFIG;
const amount = ref('');

const currentRouteParams = computed(() => getWalletCurrentParams<Record<string, AccountAsset>>());
const previousRoute = computed(() => getWalletPreviousRoute() ?? RouteNames.Wallet);
const previousRouteParams = computed(() => getWalletPreviousParams<Record<string, unknown>>());
const account = computed(() => walletStore.account as PolkadotJsAccount);
const asset = computed(() => currentRouteParams.value.asset);
const title = computed(() => t('asset.receive', { symbol: asset.value.symbol }));
const code = computed(() => {
  const requested = amount.value ? parseAssetAmount(amount.value, asset.value.decimals) : null;
  if (amount.value && !requested) return '';

  const chain = 'substrate';
  const accountAddress = account.value.address;
  const publicKey = `0x${api.getPublicKeyByAddress(accountAddress)}`;
  // The wallet scanner reads a fixed number of colon-separated fields.
  const accountName = (account.value.name || '').replaceAll(':', ' ');
  const assetAddress = asset.value.address;

  return [chain, accountAddress, publicKey, accountName, assetAddress, requested?.toString() ?? ''].join(':');
});

function downloadCode(): void {
  if (!code.value) return;
  void withAppNotification(async () => {
    const codeSvg = qrcode.value?.element;

    if (!codeSvg) return;

    const filename = `${asset.value.symbol}_${account.value.address}`;

    await svgSaveAs(codeSvg, filename, IMAGE_EXTENSIONS.JPEG);
  });
}

function handleBack(): void {
  walletStore.navigate({
    name: previousRoute.value,
    params: previousRouteParams.value,
  });
}
</script>

<style lang="scss" scoped>
$amount-width: 260px;

.receive-token {
  display: flex;
  flex-flow: column nowrap;
  align-items: center;
  gap: $basic-spacing-medium;

  &__amount {
    max-width: $amount-width;
  }

  &__warning {
    display: grid;
    align-items: center;
    height: $amount-width;
    max-width: $amount-width;
    text-align: center;
  }

  &__account {
    max-width: 100%;
  }
}
</style>
