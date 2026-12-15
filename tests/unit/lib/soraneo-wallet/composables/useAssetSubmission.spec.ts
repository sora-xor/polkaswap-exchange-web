import { beforeEach, describe, expect, it, vi } from 'vitest';
import { effectScope, reactive, ref } from 'vue';
import { Operation } from '@/lib/substrate/sdk';
import { XOR } from '@/lib/substrate/sdk/assets/consts';
import { useAssetSubmission } from '@/lib/soraneo-wallet/src/composables/useAssetSubmission';

const sdk = vi.hoisted(() => ({ address: 'alice', connection: { api: {} } }));
vi.mock('@/lib/soraneo-wallet/src/api', () => ({ api: sdk }));
vi.mock('@/stores/wallet', () => ({ useWalletStore: () => wallet }));

const wallet = reactive({
  address: 'alice',
  soraNetwork: 'Test',
  networkFees: { Mint: '10' },
  accountAssetsAddressTable: { [XOR.address]: { balance: { transferable: '11' } } },
});
const notify = async (run: () => Promise<void>) => {
  await run();
  return { submitted: true };
};

describe('asset submissions', () => {
  beforeEach(() => {
    wallet.address = sdk.address = 'alice';
    wallet.soraNetwork = 'Test';
    wallet.networkFees.Mint = '10';
    wallet.accountAssetsAddressTable[XOR.address].balance.transferable = '11';
  });

  it.each(['account', 'signer', 'chain', 'network', 'fee', 'balance', 'draft', 'unmount'])(
    'rejects a changed %s during wallet approval',
    async (reason) => {
      const scope = effectScope();
      const value = ref('1');
      const { submitAsset, submitting } = scope.run(() => useAssetSubmission(Operation.Mint, () => value.value))!;
      const send = vi.fn(async () => undefined);
      const pending = submitAsset(
        async (run) => {
          if (reason === 'account') wallet.address = 'bob';
          if (reason === 'signer') sdk.address = 'bob';
          if (reason === 'chain') sdk.connection.api = {};
          if (reason === 'network') wallet.soraNetwork = 'Dev';
          if (reason === 'fee') wallet.networkFees.Mint = '11';
          if (reason === 'balance') wallet.accountAssetsAddressTable[XOR.address].balance.transferable = '9';
          if (reason === 'draft') value.value = '2';
          if (reason === 'unmount') scope.stop();
          return notify(run);
        },
        () => true,
        send
      );
      await expect(pending).rejects.toMatchObject({ key: 'ux.swap.status.reviewChanged' });
      expect(send).not.toHaveBeenCalled();
      expect(submitting.value).toBe(false);
      scope.stop();
    }
  );

  it('requires another review if the fee changes in the confirmation step', async () => {
    const { beginReview, reviewChanged, submitAsset } = useAssetSubmission(Operation.Mint, () => null);
    const send = vi.fn(async () => undefined);
    beginReview();
    wallet.networkFees.Mint = '11';
    expect(reviewChanged.value).toBe(true);
    expect(await submitAsset(notify, () => true, send)).toBe(false);
    beginReview();
    expect(reviewChanged.value).toBe(false);
    expect(await submitAsset(notify, () => true, send)).toBe(true);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('guards uploads and avoids closing a replacement form when submission succeeds late', async () => {
    const value = ref('old');
    const { submitAsset } = useAssetSubmission(Operation.Mint, () => value.value);
    const send = vi.fn();
    await expect(
      submitAsset(
        notify,
        () => true,
        async (check) => {
          value.value = 'new';
          check();
          send();
        }
      )
    ).rejects.toMatchObject({ key: 'ux.swap.status.reviewChanged' });
    expect(send).not.toHaveBeenCalled();
    expect(
      await submitAsset(
        notify,
        () => true,
        async () => {
          send();
          value.value = 'next';
        }
      )
    ).toBe(false);
    expect(send).toHaveBeenCalledTimes(1);
  });
});
