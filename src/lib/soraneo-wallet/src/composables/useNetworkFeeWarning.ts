import { FPNumber, Operation, type NetworkFeesObject } from '@/lib/substrate/sdk';
import { XOR } from '@/lib/substrate/sdk/assets/consts';
import { computed } from 'vue';

import { useWalletStore } from '@/stores/wallet';
import { NetworkFeeWarningOptions } from '../consts';

import { useNumberFormatter } from './useNumberFormatter';

const PREDEFINED_OPERATIONS = [
  Operation.Transfer,
  Operation.EthBridgeOutgoing,
  Operation.RegisterAsset,
  Operation.CreatePair,
  Operation.AddLiquidity,
];

export function useNetworkFeeWarning() {
  const walletStore = useWalletStore();
  const { Zero, getFPNumberFromCodec } = useNumberFormatter();

  const networkFees = computed<NetworkFeesObject>(() => walletStore.networkFees);
  const allowFeePopup = computed<boolean>(() => walletStore.allowFeePopup);
  const accountAssetsAddressTable = computed(() => walletStore.accountAssetsAddressTable);

  const xorBalance = computed(() => {
    const accountXor = accountAssetsAddressTable.value[XOR.address];

    if (!accountXor) {
      return Zero;
    }

    return getFPNumberFromCodec(accountXor.balance.transferable);
  });

  /** A scheduled transfer may cost more than the ordinary transfer that follows it. */
  const isXorSufficientForNextTx = (
    { type, isXor, amount }: NetworkFeeWarningOptions,
    quotedFee?: FPNumber
  ): boolean => {
    const balanceIsEmpty = !xorBalance.value || !xorBalance.value.isFinity();

    if (type === Operation.EthBridgeIncoming || balanceIsEmpty) return true;

    let fpRemainingBalance: FPNumber;

    const requiredFeeForNextTx =
      type === Operation.AddLiquidity ? networkFees.value.RemoveLiquidity : networkFees.value[type];
    const networkFee = getFPNumberFromCodec(requiredFeeForNextTx);
    const fpAmount = amount || Zero;

    if (PREDEFINED_OPERATIONS.includes(type)) {
      const outgoingFee = quotedFee ?? networkFee;
      fpRemainingBalance = xorBalance.value.sub(isXor ? fpAmount : Zero).sub(outgoingFee);

      return FPNumber.gte(fpRemainingBalance, networkFee);
    }

    if (type === Operation.RemoveLiquidity) {
      if (isXor) {
        fpRemainingBalance = xorBalance.value.add(fpAmount).sub(networkFee);
      } else {
        fpRemainingBalance = xorBalance.value.sub(networkFee);
      }

      return FPNumber.gte(fpRemainingBalance, networkFee);
    }

    return true;
  };

  return {
    allowFeePopup,
    networkFees,
    xorBalance,
    isXorSufficientForNextTx,
  };
}
