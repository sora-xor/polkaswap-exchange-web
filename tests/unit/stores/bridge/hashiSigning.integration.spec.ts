import { createPinia, setActivePinia } from 'pinia';
import { nextTick } from 'vue';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useBridgeStore } from '@/stores/bridge';
import { useWalletStore } from '@/stores/wallet';
import { BridgeTransactionSignDialogMode } from '@/utils/bridge/common/types';

vi.mock('@/utils/bridge/sub/classes/adapter', () => ({ SubNetworksConnector: class {} }));
vi.mock('@/utils/ethers-util', () => ({ default: {} }));
vi.mock('@tests/stubs/walletRuntime', async () => {
  const { createWalletMock } = await import('@tests/stubs/createWalletMock');
  const wallet = createWalletMock();
  return { ...wallet, api: { ...wallet.api, formatAddress: (address: string) => address } };
});

/** A local Hashi signer with no key material or connection to a node. */
function createHashiSigner() {
  const pair = {
    isLocked: true,
    lock: vi.fn(() => {
      pair.isLocked = true;
    }),
  };
  return {
    address: 'alice',
    accountPair: pair,
    unlockPair: vi.fn(() => {
      pair.isLocked = false;
    }),
  };
}

describe('Hashi signing with the real Pinia wallet and bridge stores', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    useWalletStore().setSignTxDialogDisabled(false);
  });

  it.each([undefined, BridgeTransactionSignDialogMode.Wallet])(
    'opens the SORA v2 wallet for mode %s and rejects a dismissed prompt',
    async (mode) => {
      const wallet = useWalletStore();
      const bridge = useBridgeStore();
      const signer = createHashiSigner();
      const pending = bridge.beforeTransactionSign(signer, mode);
      await nextTick();
      const walletOpened = wallet.isSignTxDialogVisible;
      wallet.setSignTxDialogVisibility(false);
      await expect(pending).rejects.toThrow('Cancelled');
      expect(walletOpened).toBe(true);
      expect(bridge.isSignTxDialogVisible).toBe(false);
      expect(signer.unlockPair).not.toHaveBeenCalled();
    }
  );

  it('leaves the wallet prompt closed for an extension signer', async () => {
    const signer = { ...createHashiSigner(), signer: {} };
    await useBridgeStore().beforeTransactionSign(signer);
    expect(useWalletStore().isSignTxDialogVisible).toBe(false);
    expect(signer.unlockPair).not.toHaveBeenCalled();
  });
});
