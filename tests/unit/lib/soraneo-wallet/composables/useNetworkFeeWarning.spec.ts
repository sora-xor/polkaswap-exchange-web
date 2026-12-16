import { FPNumber, Operation } from '@/lib/substrate/sdk';
import { XOR } from '@/lib/substrate/sdk/assets/consts';
import { describe, expect, it, vi } from 'vitest';

import { useNetworkFeeWarning } from '@/lib/soraneo-wallet/src/composables/useNetworkFeeWarning';
const state = {
  networkFees: { Transfer: '10' },
  accountAssetsAddressTable: { [XOR.address]: { balance: { transferable: '35' } } },
};
vi.mock('@/stores/wallet', () => ({ useWalletStore: () => state }));

describe('Wallet transfer fee warning', () => {
  it('reserves the quoted vesting fee and then the cost of the next ordinary transfer', () => {
    const { isXorSufficientForNextTx: enough } = useNetworkFeeWarning();
    expect(enough({ type: Operation.Transfer })).toBe(true);
    expect(enough({ type: Operation.Transfer }, FPNumber.fromCodecValue('26'))).toBe(false);
    expect(enough({ type: Operation.Transfer }, FPNumber.fromCodecValue('25'))).toBe(true);
  });
});
