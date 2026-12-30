import { nextTick, ref } from 'vue';

import { parseStoredBoolean } from '@/utils/storageParsing';

import { AppWallet, AccountActionTypes } from '../consts';
import { GDriveWallet } from '../services/google/wallet';
import { delay } from '../util';
import { verifyAccountJson, exportAccountJson, exportAccount, deleteAccount } from '../util/account';
import { settingsStorage } from '../util/storage';

import { useLoading } from './useLoading';
import { useNotification } from './useNotification';

import type { PolkadotJsAccount } from '../types/common';
import type { WithKeyring } from '@/lib/substrate/sdk';

type AccountOperations = {
  chainApi: WithKeyring;
  renameAccount: (data: { address: string; name: string }) => Promise<void>;
  logoutAccount: () => Promise<void>;
};

type AccountDialogContext =
  | { view: 'wallet'; actions: AccountOperations }
  | {
      view: 'connection';
      actions: AccountOperations & {
        exportAccount: (data: { address: string; password: string }) => Promise<void>;
        deleteAccount: (address: string) => Promise<void>;
      };
    };

/** Share account dialogs while keeping the connection list's live callbacks and the wallet's SDK operations separate. */
export function useAccountDialogs(
  { view, actions }: AccountDialogContext,
  isConnectedAccount: (account: PolkadotJsAccount) => boolean
) {
  const loadingApi = useLoading();
  const notification = useNotification();
  const { withLoading } = loadingApi;
  const { withAppNotification } = notification;

  const accountRenameVisibility = ref(false);
  const accountExportVisibility = ref(false);
  const accountDeleteVisibility = ref(false);
  const selectedAccount = ref<Nullable<PolkadotJsAccount>>(null);

  /** Select a copy of the account before dispatching its menu action. */
  const handleAccountAction = (actionType: string, account: PolkadotJsAccount): void => {
    selectedAccount.value = { ...account };

    switch (actionType) {
      case AccountActionTypes.Rename:
        accountRenameVisibility.value = true;
        break;
      case AccountActionTypes.Export:
        accountExportVisibility.value = true;
        break;
      case AccountActionTypes.Logout:
        if (view === 'wallet') void actions.logoutAccount();
        break;
      case AccountActionTypes.Delete: {
        if (parseStoredBoolean(settingsStorage.get('allowAccountDeletePopup'), true)) {
          accountDeleteVisibility.value = true;
        } else {
          void handleAccountDelete();
        }
        break;
      }
    }
  };

  /** Update the backup and any local label managed by this view. */
  const handleAccountRename = async (name: string): Promise<void> => {
    await withLoading(async () => {
      await withAppNotification(async () => {
        if (!selectedAccount.value) return;

        const { address, source } = selectedAccount.value;

        if (source === AppWallet.GoogleDrive) {
          await GDriveWallet.accounts.changeName(address, name);
        }

        if (isConnectedAccount(selectedAccount.value) || (view === 'connection' && source === AppWallet.Sora)) {
          await actions.renameAccount({ address, name });
        }

        accountRenameVisibility.value = false;
      });
    });
  };

  /** Verify Drive backups before downloading, or delegate the local export. */
  const handleAccountExport = async (password: string): Promise<void> => {
    await withLoading(async () => {
      await nextTick();
      await delay(250);

      await withAppNotification(async () => {
        if (!selectedAccount.value) return;

        const { address, source } = selectedAccount.value;

        if (source === AppWallet.GoogleDrive) {
          const json = await GDriveWallet.accounts.getAccount(address, password);

          if (!json) throw new Error('polkadotjs.noAccount');

          exportAccountJson(verifyAccountJson(actions.chainApi, json, password));
        } else if (view === 'connection') {
          await actions.exportAccount({ address, password });
        } else {
          exportAccount(actions.chainApi, { address, password });
        }

        accountExportVisibility.value = false;
      });
    });
  };

  /** Remember an explicit opt-out and log out a connected account before deleting it. */
  const handleAccountDelete = async (allowAccountDeletePopup = true): Promise<void> => {
    await withLoading(async () => {
      await withAppNotification(async () => {
        if (!selectedAccount.value) return;

        if (!allowAccountDeletePopup) {
          settingsStorage.set('allowAccountDeletePopup', false);
        }

        if (isConnectedAccount(selectedAccount.value)) {
          await actions.logoutAccount();
        }

        if (selectedAccount.value.source === AppWallet.GoogleDrive) {
          await GDriveWallet.accounts.delete(selectedAccount.value.address);
        } else if (view === 'connection') {
          await actions.deleteAccount(selectedAccount.value.address);
        } else {
          deleteAccount(actions.chainApi, selectedAccount.value.address);
        }

        accountDeleteVisibility.value = false;
      });
    });
  };

  return {
    ...loadingApi,
    ...notification,
    accountRenameVisibility,
    accountExportVisibility,
    accountDeleteVisibility,
    selectedAccount,
    handleAccountAction,
    handleAccountRename,
    handleAccountExport,
    handleAccountDelete,
  };
}
