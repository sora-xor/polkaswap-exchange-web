import { reactive, ref, type Ref } from 'vue';
import { describe, expect, it, vi } from 'vitest';

import { mountSetup } from '@stubs/mountSetup';

const resetTxDetailsId = vi.hoisted(() => vi.fn());
const handleAccountAction = vi.hoisted(() => vi.fn());
const navigate = vi.hoisted(() => vi.fn());
const getMSTName = vi.hoisted(() => vi.fn(() => ''));
const walletStore = vi.hoisted(() => ({
  permissions: {},
  isMSTAvailable: false,
  isExternal: false,
  isMST: false,
  isMstAddressExist: false,
  selectedTransaction: null as null | { id: string },
  account: { address: 'sender' },
  navigate,
  resetTxDetailsId,
}));

vi.mock('@/lib/substrate/sdk', async () => {
  const sdk = await import('@stubs/sora-sdk');
  return { ...sdk, api: { ...sdk.api, mst: { getMSTName } } };
});

vi.mock('@/stores/wallet', () => ({
  useWalletStore: () => reactive(walletStore),
}));

vi.mock('@/platform/wallet/navigation', () => ({
  getWalletCurrentParams: () => ({}),
}));

vi.mock('@/lib/soraneo-wallet/src/composables/useAccountActions', () => ({
  useAccountActions: () => ({
    loading: ref(false),
    accountRenameVisibility: ref(false),
    accountExportVisibility: ref(false),
    accountDeleteVisibility: ref(false),
    handleAccountAction,
    handleAccountRename: vi.fn(),
    handleAccountExport: vi.fn(),
    handleAccountDelete: vi.fn(),
  }),
}));

vi.mock('@/lib/soraneo-wallet/src/composables/useOperations', () => ({
  useOperations: () => ({
    t: (key: string) => key,
    getTitle: vi.fn(() => ''),
  }),
}));

vi.mock('@/lib/soraneo-wallet/src/composables/useQrCodeParser', () => ({
  useQrCodeParser: () => ({
    parseQrCodeValue: vi.fn(),
    receiveByQrCode: vi.fn(),
  }),
}));

vi.mock('@/lib/soraneo-wallet/src/components/WalletAssets.vue', () => ({
  default: { name: 'WalletAssetsStub' },
}));

vi.mock('@/lib/soraneo-wallet/src/components/WalletHistory.vue', () => ({
  default: { name: 'WalletHistoryStub' },
}));

import Wallet from '@/lib/soraneo-wallet/src/components/Wallet.vue';
import { AccountActionTypes, WalletTabs } from '@/lib/soraneo-wallet/src/consts';
import walletSource from '@/lib/soraneo-wallet/src/components/Wallet.vue?raw';

/** Dashboard state exercised by the setup harness, including the reactive MST transitions. */
type DashboardState = {
  currentTab: Ref<WalletTabs>;
  currentTabComponent: Ref<unknown>;
  dialogMSTNameChange: Ref<boolean>;
  mstOnboardingDialog: Ref<boolean>;
  handleMST: () => void;
  isMultisig: () => boolean;
  handleBack: () => void;
  handleSwitchAccount: () => void;
  handleAccountActionType: (action: AccountActionTypes) => void;
};
const dashboard = Wallet as unknown as { setup: () => DashboardState };

describe('Wallet Wallet', () => {
  it('resolves the selected wallet tab to a Vue component instead of a raw string tag', () => {
    const { state } = mountSetup(dashboard, {}, { emit: vi.fn() });

    expect(state.currentTabComponent.value).toMatchObject({ name: 'WalletAssetsStub' });

    state.currentTab.value = WalletTabs.History;

    expect(state.currentTabComponent.value).toMatchObject({ name: 'WalletHistoryStub' });
  });

  it('opens the multisig onboarding when no MST account is available', () => {
    walletStore.isMST = false;
    walletStore.isMstAddressExist = false;
    walletStore.isMSTAvailable = false;
    walletStore.selectedTransaction = null;
    const { state } = mountSetup(dashboard, {}, { emit: vi.fn() });

    state.handleMST();

    expect(state.dialogMSTNameChange.value).toBe(false);
    expect(state.mstOnboardingDialog.value).toBe(true);
  });

  it('opens settings for a newly created multisig without reloading the dashboard', () => {
    const wallet = reactive(walletStore);
    wallet.isMSTAvailable = true;
    wallet.isMstAddressExist = false;
    wallet.isMST = false;
    const { state } = mountSetup(dashboard, {}, { emit: vi.fn() });

    state.handleMST();
    expect(state.mstOnboardingDialog.value).toBe(true);
    state.mstOnboardingDialog.value = false;
    getMSTName.mockReturnValue('Treasury');
    wallet.isMstAddressExist = true;
    wallet.isMST = true;
    state.handleMST();

    expect(state.dialogMSTNameChange.value).toBe(true);
    expect(state.mstOnboardingDialog.value).toBe(false);
    expect(state.isMultisig()).toBe(true);

    wallet.isMstAddressExist = false;
    wallet.isMST = false;
    getMSTName.mockReturnValue('');
    state.dialogMSTNameChange.value = false;
    state.handleMST();
    expect(state.mstOnboardingDialog.value).toBe(true);
    wallet.isMSTAvailable = false;
  });

  it('resets selected transaction details when navigating back from the details view', () => {
    walletStore.selectedTransaction = { id: 'tx-1' };
    const { state } = mountSetup(dashboard, {}, { emit: vi.fn() });

    state.handleBack();

    expect(resetTxDetailsId).toHaveBeenCalledTimes(1);
  });

  it('uses the connected-wallet dashboard layout without local icon dimming overrides', () => {
    expect(walletSource).toContain(':class="{ \'wallet-dashboard\': !selectedTransaction }"');
    expect(walletSource).toContain('class="wallet-account-panel"');
    expect(walletSource).toContain('class="wallet-account-actions"');
    expect(walletSource).toContain('class="wallet-tabs"');
    expect(walletSource).not.toContain('opacity: 0.7');
  });

  it('keeps wallet tabs inside the shared compact dashboard shell', () => {
    expect(walletSource).toContain('max-width: min($inner-window-width, calc(100vw - 32px));');
    expect(walletSource).toContain('border-radius: var(--s-border-radius-small);');
    expect(walletSource).toContain('&.s-card.neumorphic.s-size-big');
    expect(walletSource).toContain('padding: 0;');
    expect(walletSource).toContain('padding: $inner-spacing-medium $inner-spacing-medium $inner-spacing-mini;');
    expect(walletSource).toContain('margin: 0 $inner-spacing-medium;');
    expect(walletSource).toContain('width: min(300px, 100%);');
    expect(walletSource).toContain(':deep(.el-tabs__nav-scroll)');
    expect(walletSource).toContain('grid-template-columns: repeat(2, 1fr);');
    expect(walletSource).toContain(':deep(.base-title_action .s-button:not(.wallet-dashboard__mst))');
    expect(walletSource).toMatch(/:deep\(\.el-tabs__nav-wrap\)\s*{[\s\S]*height: auto;[\s\S]*box-sizing: border-box;/);
    expect(walletSource).toMatch(/:deep\(\.el-tabs__active-bar\)\s*{\s*display: none;/);
    expect(walletSource).not.toContain('minmax(0, 1fr)');
  });

  it('routes account switching through the wallet store navigation boundary', () => {
    navigate.mockClear();
    walletStore.selectedTransaction = null;
    const { state } = mountSetup(dashboard, {}, { emit: vi.fn() });

    state.handleSwitchAccount();

    expect(navigate).toHaveBeenCalledWith({ name: 'WalletConnection' });
  });

  it('routes wallet account actions through the connected wallet account', () => {
    handleAccountAction.mockClear();
    walletStore.account = { address: 'sender' };
    const { state } = mountSetup(dashboard, {}, { emit: vi.fn() });

    state.handleAccountActionType(AccountActionTypes.Rename);

    expect(handleAccountAction).toHaveBeenCalledWith(AccountActionTypes.Rename, walletStore.account);
  });

  it('renders the active wallet tab panel outside the tab header container', () => {
    expect(walletSource).toMatch(/<\/s-tabs>\s*<component :is="currentTabComponent" @swap="handleSwap"><\/component>/);
  });
});
