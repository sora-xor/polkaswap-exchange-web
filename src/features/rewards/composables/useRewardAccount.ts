import { computed, onBeforeUnmount, onMounted, watch } from 'vue';

import { useInternalConnect } from '@/composables/useInternalConnect';
import { useLoading } from '@/composables/useLoading';
import { useWalletStore } from '@/stores/wallet';

interface RewardAccountOptions {
  load: (address: string, isCurrent: () => boolean) => Promise<void>;
  reset: () => void;
}

/**
 * Clear account data synchronously when the wallet or indexer changes. Check isCurrent
 * after each read, even when the user has switched back to the original account.
 */
export function useRewardAccount({ load, reset }: RewardAccountOptions) {
  const walletStore = useWalletStore();
  const { isLoggedIn, connectSoraWallet } = useInternalConnect();
  const { loading, withApi } = useLoading();
  const account = computed(() => walletStore.account);
  const accountIdentity = computed(() =>
    JSON.stringify([
      walletStore.accountSource,
      account.value?.address,
      walletStore.soraNetwork,
      walletStore.indexerType,
      walletStore.indexers,
    ])
  );
  let generation = 0;

  /** Bind the request before waiting for wallet readiness so a late callback cannot restart it. */
  function refresh(initial = false) {
    const run = ++generation;
    if (!initial) {
      reset();
      if (!isLoggedIn.value) return;
    }

    const identity = accountIdentity.value;
    const isCurrent = () => run === generation && identity === accountIdentity.value && isLoggedIn.value;
    void withApi(async () => {
      const address = account.value?.address;
      if (address && isCurrent()) await load(address, isCurrent);
    });
  }

  onMounted(() => refresh(true));
  watch([isLoggedIn, accountIdentity], () => refresh(), { flush: 'sync' });
  onBeforeUnmount(() => {
    generation += 1;
  });

  return { loading, isLoggedIn, connectSoraWallet, account, walletStore };
}
