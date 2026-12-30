<template>
  <dialog-base
    v-model:visible="visibility"
    :show-close-button="false"
    append-to-body
    class="account-select-dialog"
    wrapper-class="account-select-dialog"
  >
    <connection-view
      :chain-api="chainApi"
      :account="subAccount"
      :login-account="login"
      :logout-account="logout"
      :rename-account="rename"
      :close-view="closeView"
      :check-connected-account-source="checkConnectedAccountSource"
      :show-close="!subAccount.address"
    ></connection-view>
  </dialog-base>
</template>

<script lang="ts" setup>
import { computed } from 'vue';

import type { AppWallet } from '@/lib/soraneo-wallet/src/consts';
import type { PolkadotJsAccount } from '@/lib/soraneo-wallet/src/types/common';
import { useBridgeStore } from '@/stores/bridge';
import { useWeb3Store } from '@/stores/web3';

import type { SubNetworksConnector } from '@/utils/bridge/sub/classes/adapter';
import WalletComponentDialogBase from '@/lib/soraneo-wallet/src/components/DialogBase.vue';
import WalletComponentConnectionView from '@/lib/soraneo-wallet/src/components/Connection/ConnectionView.vue';
import '@/components/shared/Dialog/accountSelectDialog.scss';

defineOptions({
  components: {
    DialogBase: WalletComponentDialogBase,
    ConnectionView: WalletComponentConnectionView,
  },
});

const bridgeStore = useBridgeStore();
const web3Store = useWeb3Store();

const visibility = computed({
  get: () => web3Store.subAccountDialogVisibility,
  set: (flag: boolean) => web3Store.setSubAccountDialogVisibility(flag),
});

const subBridgeConnector = computed<SubNetworksConnector>(() => bridgeStore.connector);
const subAccount = computed<PolkadotJsAccount>(() => {
  return (
    web3Store.subAccount ??
    ({
      address: '',
      name: '',
      source: '' as AppWallet,
    } as PolkadotJsAccount)
  );
});

const chainApi = computed(() => subBridgeConnector.value.accountApi);

const logout = () => web3Store.resetSubAccount();
const rename = (payload: { address: string; name: string }) => web3Store.changeSubAccountName(payload);

const checkConnectedAccountSource = (source: string) => {
  if (source && subAccount.value && subAccount.value.source === source) {
    logout();
  }
};

const closeView = () => {
  visibility.value = false;
};

const login = (account: PolkadotJsAccount): Promise<boolean> => web3Store.selectSubAccount(account);
</script>
