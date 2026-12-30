import { computed, ref, toValue, type MaybeRefOrGetter } from 'vue';

import { readGetTsConversionProgress, type GetTsConversionProgress } from '@/features/misc/lib/getTsConversionProgress';
import { captureGetTsConversionFingerprint } from '@/features/misc/lib/getTsConversionRecovery';
import type { GetTsPurpose } from '@/features/misc/lib/getTsFlow';
import { useWeb3Store } from '@/stores/web3';
import ethersUtil from '@/utils/ethers-util';

import { useGetTsPlan } from './useGetTsPlan';
import { useGetTsProgressPolling } from './useGetTsProgressPolling';

/** Tracks a submitted conversion across navigation/reload using receipt evidence, never wallet-balance changes. */
export function useGetTsConversionProgress(purpose: MaybeRefOrGetter<GetTsPurpose> = 'ts') {
  const web3 = useWeb3Store();
  const { plan } = useGetTsPlan(purpose);
  const progress = ref<GetTsConversionProgress>({ state: 'idle' });
  const reference = computed(() => plan.value.references.conversion ?? '');
  const key = computed(() =>
    JSON.stringify([
      toValue(purpose),
      reference.value,
      web3.evmAddress,
      web3.evmProviderNetwork,
      web3.evmProvider?.uuid,
    ])
  );
  let fingerprintKey = '';

  /** Reads only the selected provider; neither reconnects, replaces, nor retries a financial transaction. */
  async function read(isCurrent: () => boolean, contextChanged: boolean): Promise<void> {
    const hash = reference.value;
    if (!hash) {
      progress.value = { state: 'idle' };
      return;
    }
    const unavailable: GetTsConversionProgress = { state: 'unavailable', reference: hash };
    if (!web3.evmAddress || web3.evmProviderNetwork !== 1) {
      progress.value = unavailable;
      return;
    }
    if (contextChanged) progress.value = { state: 'unavailable' };

    const captured = key.value;
    try {
      const provider = ethersUtil.getEthersInstance();
      const current = () => isCurrent() && ethersUtil.getEthersInstance() === provider;
      if (fingerprintKey !== captured) {
        // Receipt polling proceeds immediately; capture survives the signing panel's unmount.
        void captureGetTsConversionFingerprint(provider, hash, web3.evmAddress, toValue(purpose), current).then(
          (saved) => {
            if (saved && current()) fingerprintKey = captured;
          }
        );
      }
      const result = await readGetTsConversionProgress(provider, hash, web3.evmAddress, current);
      if (isCurrent()) progress.value = current() ? result : unavailable;
    } catch {
      if (isCurrent()) progress.value = unavailable;
    }
  }

  return useGetTsProgressPolling({
    key,
    progress,
    intervalMs: 10_000,
    shouldPoll: () => !!reference.value,
    read,
  });
}
