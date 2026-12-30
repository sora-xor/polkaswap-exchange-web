import { computed, watch } from 'vue';

import { useAssetsStore } from '@/stores/assets';
import { useSelectedTokensRoute } from '@/shared/navigation/useSelectedTokensRoute';

import { useSwapAmounts } from './useSwapAmounts';
import { isSwapBackNavigationFromOrderBook, resolveHistoryBackLocation } from '../services/navigationHistory';
import { normalizeSwapRouteTokens } from '../services/normalizeSwapRouteTokens';
import { getTonswapAcquisitionPair } from '../services/tonswapFunding';

type WithApi = (callback: () => Promise<void> | void) => Promise<void>;

/** Sync the selected assets with the swap route after initial account and campaign setup. */
export function useSwapRouteSync(withApi: WithApi) {
  const assetsStore = useAssetsStore();
  const { tokenFrom, tokenTo, setTokenFromAddress, setTokenToAddress } = useSwapAmounts();
  let isRouteWriteReady = false;

  /** Apply the spend asset before the receive asset so dependent quotes see the right pair. */
  const applyPair = async ({ firstAddress, secondAddress }: ReturnType<typeof normalizeSwapRouteTokens>) => {
    await setTokenFromAddress(firstAddress);
    await setTokenToAddress(secondAddress);
  };

  const syncSwapRoutePair = async (firstAddress = '', secondAddress = '') => {
    const pair = normalizeSwapRouteTokens(firstAddress, secondAddress);
    if (tokenFrom.value?.address === pair.firstAddress && (tokenTo.value?.address ?? '') === pair.secondAddress) return;
    await applyPair(pair);
  };

  const {
    route,
    firstRouteAddress,
    secondRouteAddress,
    isValidRoute,
    parseCurrentRoute,
    updateRouteAfterSelectTokens,
  } = useSelectedTokensRoute(async ({ firstAddress, secondAddress }, query) => {
    const acquisitionPair = getTonswapAcquisitionPair(query, firstAddress, secondAddress);
    if (!acquisitionPair) return syncSwapRoutePair(firstAddress, secondAddress);

    const wasReady = isRouteWriteReady;
    isRouteWriteReady = false;
    try {
      await applyPair(acquisitionPair);
    } finally {
      isRouteWriteReady = wasReady;
    }
  });

  const routeTokenFrom = computed(
    () => firstRouteAddress.value && assetsStore.assetDataByAddress(firstRouteAddress.value)
  );
  const routeTokenTo = computed(
    () => secondRouteAddress.value && assetsStore.assetDataByAddress(secondRouteAddress.value)
  );

  watch([tokenFrom, tokenTo], ([from, to]) => {
    if (isRouteWriteReady && from && to) updateRouteAfterSelectTokens(from, to);
  });

  watch(
    [isValidRoute, firstRouteAddress, secondRouteAddress, routeTokenFrom, routeTokenTo],
    async ([valid, first, second, from, to]) => {
      if (!valid || !(first && second) || !(from && to)) return;

      await syncSwapRoutePair(first, second);
    }
  );

  const initializeSwapRouteState = async (): Promise<void> => {
    try {
      await withApi(async () => {
        parseCurrentRoute();
        const navigatedFromOrderBook = isSwapBackNavigationFromOrderBook(resolveHistoryBackLocation());
        const acquisitionPair = getTonswapAcquisitionPair(
          route?.query,
          firstRouteAddress.value,
          secondRouteAddress.value
        );

        if (acquisitionPair) {
          await applyPair(acquisitionPair);
        } else if (tokenFrom.value && tokenTo.value && !navigatedFromOrderBook) {
          updateRouteAfterSelectTokens(tokenFrom.value, tokenTo.value);
        } else if (isValidRoute.value && firstRouteAddress.value && secondRouteAddress.value) {
          await syncSwapRoutePair(firstRouteAddress.value, secondRouteAddress.value);
        } else if (!tokenFrom.value) {
          await applyPair(normalizeSwapRouteTokens());
        }
      });
    } finally {
      isRouteWriteReady = true;
    }
  };

  return {
    tokenFrom,
    tokenTo,
    initializeSwapRouteState,
  };
}
