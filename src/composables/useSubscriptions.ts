import {
  computed,
  onBeforeUnmount,
  onMounted,
  ref,
  toValue,
  watch,
  type ComputedRef,
  type Ref,
  type WatchStopHandle,
} from 'vue';
import { onBeforeRouteLeave } from 'vue-router';

import { useLoading } from '@/composables/useLoading';
import { useSettingsStore } from '@/stores/settings';
import { useWalletStore } from '@/stores/wallet';
import type { AsyncFnWithoutArgs, FnWithoutArgs, Nullable } from '@/types/common';

type ParentLoadingSource = Ref<boolean> | ComputedRef<boolean> | (() => boolean);

type BooleanSource = Readonly<Ref<boolean>> | ComputedRef<boolean>;

type UseSubscriptionsOptions = {
  parentLoading?: ParentLoadingSource;
  startSubscriptions?: Array<AsyncFnWithoutArgs | undefined>;
  resetSubscriptions?: Array<FnWithoutArgs | undefined>;
  trackLogin?: boolean;
  trackAccount?: boolean;
  trackConnection?: boolean;
  loginSource?: BooleanSource;
  connectionSource?: BooleanSource;
  accountSource?: Readonly<Ref<string>> | ComputedRef<string>;
  autoStart?: boolean;
};

type SubscriptionHandler<T> = Readonly<Ref<Array<T | undefined>>>;

/** Waits for current startup handlers and skips handlers from a superseded lifecycle. */
async function runAsyncHandlers(
  handlers: SubscriptionHandler<AsyncFnWithoutArgs>,
  isCurrent: () => boolean
): Promise<void> {
  const results = await Promise.allSettled(
    handlers.value.map((handler) =>
      Promise.resolve().then(() => {
        if (isCurrent()) return handler?.();
      })
    )
  );
  const failure = results.find((result): result is PromiseRejectedResult => result.status === 'rejected');
  if (failure) throw failure.reason;
}

/**
 * Invalidates the old lifecycle immediately so a stalled account request cannot
 * block a new account. Store reset handlers must invalidate in-flight callbacks.
 */
function createSubscriptionLifecycle(
  runStart: (isCurrent: () => boolean) => Promise<void>,
  runReset: AsyncFnWithoutArgs
) {
  const pending = ref(false);
  let pendingOperation: Promise<void> | null = null;
  let generation = 0;
  let pendingStart: Nullable<{ generation: number; promise: Promise<void> }> = null;
  let resetRequested = false;
  let lastReset = Promise.resolve();

  const trackOperation = (result: Promise<void>): Promise<void> => {
    pending.value = true;
    pendingOperation = result;
    const finish = () => {
      if (pendingOperation === result) pending.value = false;
    };
    void result.then(finish, finish);
    return result;
  };

  const update = (): Promise<void> => {
    if (pendingStart?.generation === generation) return pendingStart.promise;

    resetRequested = false;
    const requestedGeneration = generation;
    const promise = trackOperation(
      lastReset.then(async () => {
        if (requestedGeneration !== generation) return;
        await runStart(() => requestedGeneration === generation);
      })
    );
    const entry = { generation: requestedGeneration, promise };
    pendingStart = entry;
    const finish = () => {
      if (pendingStart === entry) pendingStart = null;
    };
    void promise.then(finish, finish);
    return promise;
  };

  const reset = (): Promise<void> => {
    if (resetRequested) return lastReset;

    resetRequested = true;
    generation += 1;
    // Invoke reset synchronously, before Vue can render the new account's page.
    lastReset = trackOperation(runReset());
    return lastReset;
  };

  const refresh = (): Promise<void> => {
    resetRequested = false;
    reset();
    return update();
  };

  return { update, reset, refresh, pending };
}

/**
 * Start subscriptions on mount after the wallet and parent are ready. Pass reset
 * callbacks to invalidate previous subscriptions on account changes or navigation.
 */
export function useSubscriptions(options: UseSubscriptionsOptions = {}) {
  const settingsStore = useSettingsStore();
  const walletStore = useWalletStore();
  const trackLogin = ref(options.trackLogin ?? true);
  const trackAccount = ref(options.trackAccount ?? true);
  const trackConnection = ref(options.trackConnection ?? true);
  const autoStart = options.autoStart ?? true;

  const startHandlers = ref<Array<AsyncFnWithoutArgs | undefined>>([...(options.startSubscriptions ?? [])]);
  const resetHandlers = ref<Array<FnWithoutArgs | undefined>>([...(options.resetSubscriptions ?? [])]);

  const { parentLoading } = options;
  const loadingApi = useLoading({ parentLoading });
  const { withApi, withParentLoading } = loadingApi;
  // A superseded startup must not keep the current account's loading flag set.
  const startupLoadingApi = useLoading({ parentLoading });

  const isLoggedIn = options.loginSource ?? computed(() => walletStore.isLoggedIn);
  const accountIdentity = computed(
    () => options.accountSource?.value ?? `${walletStore.accountSource ?? ''}:${walletStore.address ?? ''}`
  );
  const nodeIsConnected = options.connectionSource ?? computed(() => settingsStore.nodeIsConnected ?? false);

  const runStartSubscriptions = async (isCurrent: () => boolean): Promise<void> => {
    await startupLoadingApi.withApi(async () => {
      await startupLoadingApi.withParentLoading(async () => {
        if (!isCurrent()) return;
        await runAsyncHandlers(startHandlers, isCurrent);
      });
    });
  };

  const runResetSubscriptions = async (): Promise<void> => {
    await Promise.all(resetHandlers.value.map((handler) => handler?.()));
  };

  const lifecycle = createSubscriptionLifecycle(runStartSubscriptions, runResetSubscriptions);
  const loading = computed(() => loadingApi.loading.value || lifecycle.pending.value);
  const subscriptionsDataLoading = computed(() => loading.value || Boolean(toValue(parentLoading)));
  const updateSubscriptions = lifecycle.update;
  const resetSubscriptions = lifecycle.reset;

  const restartSubscriptions = (active: boolean): Promise<void> =>
    active ? updateSubscriptions() : resetSubscriptions();

  const stopWatchers: WatchStopHandle[] = [];
  onMounted(async () => {
    stopWatchers.push(
      watch(isLoggedIn, (value) => {
        if (trackLogin.value) void restartSubscriptions(value);
      }),
      watch(
        accountIdentity,
        (value, previous) => {
          if (trackLogin.value && trackAccount.value && value && previous && value !== previous) {
            void lifecycle.refresh();
          }
        },
        { flush: 'sync' }
      ),
      watch(nodeIsConnected, (value) => {
        if (trackConnection.value) void restartSubscriptions(value);
      })
    );

    if (autoStart) await updateSubscriptions();
  });

  onBeforeUnmount(() => {
    for (const stop of stopWatchers) stop();
    void resetSubscriptions();
  });

  onBeforeRouteLeave(async (_to, _from, next) => {
    await resetSubscriptions();
    next();
  });

  const setStartSubscriptions = (handlers: Array<AsyncFnWithoutArgs | undefined>): void => {
    startHandlers.value = [...handlers];
  };

  const setResetSubscriptions = (handlers: Array<FnWithoutArgs | undefined>): void => {
    resetHandlers.value = [...handlers];
  };

  return {
    loading,
    subscriptionsDataLoading,
    setStartSubscriptions,
    setResetSubscriptions,
    updateSubscriptions,
    resetSubscriptions,
    restartSubscriptions,
    trackLogin,
    trackAccount,
    trackConnection,
    startHandlers,
    resetHandlers,
    withApi,
    withParentLoading,
  };
}

export type SubscriptionsComposable = ReturnType<typeof useSubscriptions>;
