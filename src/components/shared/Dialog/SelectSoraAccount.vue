<template>
  <dialog-base
    v-model:visible="visible"
    :show-close-button="false"
    class="account-select-dialog"
    wrapper-class="account-select-dialog"
  >
    <connection-view
      v-if="visible"
      :initial-wallet="preferredSoraWallet"
      :chain-api="chainApi"
      :account="soraAccount"
      :login-account="login"
      :logout-account="logout"
      :rename-account="rename"
      :close-view="closeView"
      :show-close="!soraAccount?.address"
    ></connection-view>
  </dialog-base>
</template>

<script setup lang="ts">
import { api } from '@/lib/soraneo-wallet/src/api';
import { computed } from 'vue';
import { preferredSoraWallet } from '@/composables/useInternalConnect';

import type { PolkadotJsAccount } from '@/lib/soraneo-wallet/src/types/common';
import { useWalletStore } from '@/stores/wallet';
import { useWeb3Store } from '@/stores/web3';
import WalletComponentDialogBase from '@/lib/soraneo-wallet/src/components/DialogBase.vue';
import WalletComponentConnectionView from '@/lib/soraneo-wallet/src/components/Connection/ConnectionView.vue';
import '@/components/shared/Dialog/accountSelectDialog.scss';

defineOptions({
  components: {
    DialogBase: WalletComponentDialogBase,
    ConnectionView: WalletComponentConnectionView,
  },
});

const web3Store = useWeb3Store();

const visible = computed({
  get: () => Boolean(web3Store.soraAccountDialogVisibility),
  set: (flag: boolean) => {
    web3Store.setSoraAccountDialogVisibility(flag);
  },
});

const walletStore = useWalletStore();

const soraAccount = computed(() => walletStore.account as Nullable<PolkadotJsAccount>);

const chainApi = api;

const loginAccount = walletStore.loginAccount;
const logout = () => walletStore.logout();
const rename = (data: { address: string; name: string }) => walletStore.renameAccount(data);

async function login(account: PolkadotJsAccount): Promise<void> {
  await loginAccount(account);
  closeView();
}

function closeView(): void {
  visible.value = false;
}
</script>
