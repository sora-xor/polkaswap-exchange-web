<template>
  <div>
    <div class="connection">
      <p v-if="text" class="connection__text">
        {{ text }}
      </p>

      <account-connection-list
        :accounts="accounts"
        :wallet="selectedWallet"
        :is-connected="isConnectedAccount"
        :chain-api="chainApi"
        class="connection__accounts"
        @select="handleSelectAccount"
      >
        <template v-if="isInternal" #menu="account">
          <account-actions-menu
            :actions="accountActions"
            @select="handleAccountAction($event, account)"
          ></account-actions-menu>
        </template>
      </account-connection-list>

      <connection-items v-if="isInternal">
        <account-card v-button class="connection__button" tabindex="0" @click="handleCreateAccount">
          <template #avatar>
            <s-icon name="basic-circle-plus-24" size="28" class="connection__button-icon"></s-icon>
          </template>
          <template #name>{{ t('desktop.button.createAccount') }}</template>
        </account-card>
        <account-card v-button class="connection__button" tabindex="0" @click="handleImportAccount">
          <template #avatar>
            <!-- SVG optimization drops the original viewBox before the button overrides its size. -->
            <ImportIcon
              class="connection__button-icon"
              viewBox="0 0 24 24"
              width="28"
              height="28"
              fill="currentColor"
              aria-hidden="true"
            />
          </template>
          <template #name>{{ t('desktop.button.importAccount') }}</template>
        </account-card>
      </connection-items>

      <s-button
        v-else-if="noAccounts"
        class="connection__button s-typography-button--large"
        type="primary"
        :loading="loading"
        @click="handleRefreshClick"
      >
        {{ t('connection.action.refresh') }}
      </s-button>
    </div>

    <template v-if="isInternal">
      <account-rename-dialog
        v-model:visible="accountRenameVisibility"
        :account="selectedAccount"
        :loading="loading"
        @confirm="handleAccountRename"
      ></account-rename-dialog>
      <account-export-dialog
        v-model:visible="accountExportVisibility"
        :account="selectedAccount"
        :loading="loading"
        @confirm="handleAccountExport"
      ></account-export-dialog>
      <account-delete-dialog
        v-model:visible="accountDeleteVisibility"
        :loading="loading"
        @confirm="handleAccountDelete"
      ></account-delete-dialog>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';

import ImportIcon from '@/lib/soramitsu-ui/icons/icomoon/basic-download-24.svg';
import { useAccountDialogs } from '../../../composables/useAccountDialogs';
import { AccountActionTypes, AppWallet } from '../../../consts';
import AccountCard from '../../Account/AccountCard.vue';
import AccountActionsMenu from '../../Account/ActionsMenu.vue';
import AccountExportDialog from '../../Account/ConfirmDialog.vue';
import AccountDeleteDialog from '../../Account/DeleteDialog.vue';
import AccountRenameDialog from '../../Account/RenameDialog.vue';
import AccountConnectionList from '../List/Account.vue';
import ConnectionItems from '../List/ConnectionItems.vue';
import { formatConnectedAddress } from '../utils';

import type { PolkadotJsAccount } from '../../../types/common';
import type { WithKeyring } from '@/lib/substrate/sdk';

const accountActions = [AccountActionTypes.Rename, AccountActionTypes.Export, AccountActionTypes.Delete];

const props = withDefaults(
  defineProps<{
    chainApi: WithKeyring;
    text?: string;
    isInternal?: boolean;
    selectedWallet?: string;
    connectedWallet?: AppWallet | '';
    connectedAccount?: string;
    accounts?: PolkadotJsAccount[];
    logoutAccount?: () => Promise<void>;
    renameAccount?: (data: { address: string; name: string }) => Promise<void>;
    exportAccount?: (data: { address: string; password: string }) => Promise<void>;
    deleteAccount?: (address: string) => Promise<void>;
  }>(),
  {
    text: '',
    isInternal: false,
    selectedWallet: '',
    connectedWallet: '',
    connectedAccount: '',
    accounts: () => [],
    logoutAccount: async () => undefined,
    renameAccount: async () => undefined,
    exportAccount: async () => undefined,
    deleteAccount: async () => undefined,
  }
);

const emit = defineEmits<{
  select: [account: PolkadotJsAccount, isConnected: boolean];
  create: [];
  import: [];
}>();

const {
  loading,
  t,
  accountRenameVisibility,
  accountExportVisibility,
  accountDeleteVisibility,
  selectedAccount,
  handleAccountAction,
  handleAccountRename,
  handleAccountExport,
  handleAccountDelete,
} = useAccountDialogs({ view: 'connection', actions: props }, isConnectedAccount);

const noAccounts = computed(() => !props.accounts.length);

function isConnectedAccount(account: PolkadotJsAccount): boolean {
  return (
    props.connectedWallet === account.source &&
    formatConnectedAddress(
      props.chainApi as Nullable<{ formatAddress?: (address: string, isShort?: boolean) => string }>,
      props.connectedAccount
    ) === account.address
  );
}

function handleRefreshClick(): void {
  window.history.go();
}

function handleSelectAccount(account: PolkadotJsAccount, isConnected: boolean): void {
  emit('select', account, isConnected);
}

function handleCreateAccount(): void {
  emit('create');
}

function handleImportAccount(): void {
  emit('import');
}
</script>

<style scoped lang="scss">
.connection {
  display: flex;
  flex-flow: column nowrap;
  gap: $basic-spacing-medium;

  &__text {
    font-size: var(--s-font-size-extra-small);
    font-weight: 300;
    line-height: var(--s-line-height-base);
    color: var(--s-color-base-content-primary);
  }

  &__button {
    &-icon {
      color: var(--s-color-base-content-tertiary);
    }

    &:hover,
    &:focus,
    &:active {
      .connection__button-icon {
        color: var(--s-color-base-content-secondary);
      }
    }
  }
}
</style>
