import { computed } from 'vue';

import { ZeroStringValue } from '@/consts';
import { FPNumber, type Operation } from '@/lib/substrate/sdk';
import { XOR } from '@/lib/substrate/sdk/assets/consts';
import { useAssetsStore } from '@/stores/assets';
import { useWalletStore } from '@/stores/wallet';

/** Keep each vault dialog's displayed fee, collateral reserve and XOR balance check on the same operation. */
export function useVaultNetworkFee(operation: Operation) {
  const wallet = useWalletStore();
  const assets = useAssetsStore();
  const networkFee = computed(() => wallet.networkFees?.[operation] ?? ZeroStringValue);
  const fpNetworkFee = computed(() => FPNumber.fromCodecValue(networkFee.value, XOR.decimals));
  const isInsufficientXorForFee = computed(() => {
    const transferable = assets.xor?.balance?.transferable ?? ZeroStringValue;
    return FPNumber.fromCodecValue(transferable, XOR.decimals).lt(fpNetworkFee.value);
  });

  return { networkFee, fpNetworkFee, isInsufficientXorForFee };
}
