import { useWalletStore } from '@/stores/wallet';

import { api } from '../api';

import { useAccountDialogs } from './useAccountDialogs';

/** Bind the wallet's account dialogs and logout menu action to Pinia and the shared SDK. */
export function useAccountActions() {
  const walletStore = useWalletStore();
  const renameAccount = (payload: { address: string; name: string }) => walletStore.renameAccount(payload);
  const logoutAccount = () => walletStore.logout();
  const isConnectedAccount = walletStore.isConnectedAccount;
  const actions = { chainApi: api, renameAccount, logoutAccount };

  return {
    ...useAccountDialogs({ view: 'wallet', actions }, isConnectedAccount),
    renameAccount,
    logoutAccount,
    isConnectedAccount,
  };
}
