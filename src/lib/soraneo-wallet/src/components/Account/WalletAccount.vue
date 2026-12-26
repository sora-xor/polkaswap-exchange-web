<template>
  <account-card v-bind="$attrs">
    <template #avatar>
      <wallet-avatar class="account-gravatar" :address="address" :size="28"></wallet-avatar>
    </template>
    <template #name>
      <identity v-if="identity" :identity="identity" :local-name="name"></identity>
      <template v-else>{{ name }}</template>
    </template>
    <template #description>
      <formatted-address :value="address" :symbols="20" :tooltip-text="t('account.walletAddress')"></formatted-address>
    </template>
    <template #default>
      <slot></slot>
    </template>
  </account-card>
</template>

<script lang="ts" setup>
import { computed, ref, watch } from 'vue';

import { useLoading } from '@/composables/useLoading';
import { useTranslation } from '@/composables/useTranslation';
import { useSettingsStore } from '@/stores/settings';
import { useWalletStore } from '@/stores/wallet';
import { formatAccountAddress, getAccountIdentity } from '@/util';

import { api } from '../../api';
import FormattedAddress from '../shared/FormattedAddress.vue';

import AccountCard from './AccountCard.vue';
import Identity from './Identity.vue';
import WalletAvatar from './WalletAvatar.vue';

import type { WithConnectionApi } from '@/lib/substrate/sdk';
import type { AccountIdentity, PolkadotJsAccount } from '../../types/common';

const DEFAULT_NAME = '<unknown>';

const props = withDefaults(
  defineProps<{
    polkadotAccount?: Nullable<PolkadotJsAccount>;
    withIdentity?: boolean;
    chainApi?: Nullable<WithConnectionApi>;
  }>(),
  {
    polkadotAccount: null,
    withIdentity: false,
    chainApi: null,
  }
);

const emit = defineEmits<{
  (event: 'identity', identity: Nullable<AccountIdentity>): void;
}>();

const { t } = useTranslation();
const walletStore = useWalletStore();
const settingsStore = useSettingsStore();
const { withApi } = useLoading();

const resolvedChainApi = computed<WithConnectionApi>(() => props.chainApi ?? api);

const connected = computed(() => walletStore.account as Nullable<PolkadotJsAccount>);

const account = computed<Nullable<PolkadotJsAccount>>(() => props.polkadotAccount ?? connected.value ?? null);

const address = computed(() => {
  const value = account.value?.address?.trim();
  if (!value) return '';

  // Keep UI stable even if formatter validation temporarily fails during boot.
  return formatAccountAddress(value, true, resolvedChainApi.value) || value;
});

const accountIdentity = ref<Nullable<AccountIdentity>>(null);

/** Reused recipient rows can change while the wallet or an identity lookup is still loading. */
watch(
  [address, resolvedChainApi, () => props.withIdentity, () => settingsStore.soraNetwork],
  async ([value, chainApi, enabled], _, onCleanup) => {
    accountIdentity.value = null;
    if (!enabled || !value) return;

    let active = true;
    onCleanup(() => {
      active = false;
    });
    await withApi(async () => {
      if (!active) return;
      const identity = await getAccountIdentity(value, chainApi);
      if (!active) return;
      accountIdentity.value = identity;
      emit('identity', identity);
    });
  },
  { immediate: true, flush: 'sync' }
);

const name = computed(() => {
  if (account.value?.name) {
    return account.value.name;
  }

  const mstAddress = api.mst?.getMstAddress?.();
  if (!mstAddress || !address.value || formatAccountAddress(mstAddress) !== address.value) {
    return DEFAULT_NAME;
  }

  const mstAccount = api.mst?.getMstAccount?.(mstAddress);
  if (mstAccount?.meta?.name) {
    return mstAccount.meta.name;
  }

  return DEFAULT_NAME;
});

const identity = computed<Nullable<AccountIdentity>>(() => account.value?.identity ?? accountIdentity.value);

defineExpose({
  account,
  address,
  name,
  identity,
});
</script>

<style lang="scss">
.account-gravatar {
  border: 2px solid var(--s-color-base-border-secondary);
  border-radius: 50%;

  & > circle:first-child {
    fill: var(--s-color-utility-surface);
  }
}
</style>
