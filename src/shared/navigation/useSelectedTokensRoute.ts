import { computed } from 'vue';
import { onBeforeRouteUpdate, useRoute, useRouter } from 'vue-router';
import type { LocationQuery, RouteLocationNormalizedLoaded, RouteParams } from 'vue-router';

import { PageNames } from '@/consts/navigation';
import routeWhitelistBySymbol from '@/consts/routeWhitelistBySymbol.json';
import { DAI, KUSD, XSTUSD, XOR } from '@/lib/substrate/sdk/assets/consts';
import { isSupportedPoolBasePair } from '@/modules/pool/utils/basePairs';
import { useWalletStore } from '@/stores/wallet';

import type { WhitelistIdsBySymbol } from '@/lib/soraneo-wallet/src/types/common';
import type { Asset } from '@/lib/substrate/sdk/assets/types';

const MAX_SYMBOL_LENGTH = 7;
const CORE_ASSETS = [XOR, DAI, KUSD, XSTUSD];
const BUNDLED_SYMBOLS: Readonly<WhitelistIdsBySymbol> = Object.freeze(routeWhitelistBySymbol);

type RouteToken = Pick<Asset, 'address' | 'symbol'>;
type RouteAssets = Record<string, RouteToken>;
type TokenRoute = Pick<RouteLocationNormalizedLoaded, 'name' | 'params'>;
type TokensChangeHandler = (
  params: { firstAddress: string; secondAddress: string },
  query: LocationQuery
) => Promise<void> | void;

/** Prefer known symbols. A wallet-only symbol is safe only when exactly one asset matches. */
export function resolveRouteAddress(
  param: unknown,
  assets: Nullable<RouteAssets>,
  whitelist: Nullable<WhitelistIdsBySymbol>
): string {
  if (typeof param !== 'string' || !param) return '';
  if (param.length > MAX_SYMBOL_LENGTH) return assets?.[param] ? param : '';

  const symbol = param.toUpperCase();
  const known =
    whitelist?.[symbol] || CORE_ASSETS.find((asset) => asset.symbol === symbol)?.address || BUNDLED_SYMBOLS[symbol];
  if (known) return known;

  let address = '';
  for (const asset of Object.values(assets ?? {})) {
    if (!asset?.address || asset.symbol?.toUpperCase() !== symbol) continue;
    if (address) return '';
    address = asset.address;
  }
  return address;
}

/** Empty routes use the page default. Explicit pairs must resolve to two distinct assets. */
export function routeIsValid(
  { first, second }: RouteParams,
  routeName: TokenRoute['name'],
  firstAddress: string,
  secondAddress: string
): boolean {
  if (!first && !second) return true;
  if (!firstAddress || !secondAddress || first === second || firstAddress === secondAddress) return false;
  return routeName !== PageNames.AddLiquidity || isSupportedPoolBasePair(firstAddress, secondAddress);
}

/** Use an address when a non-core symbol would identify a different token. */
export function buildRouteTokens(token: Nullable<RouteToken>, whitelist: Nullable<WhitelistIdsBySymbol>): string {
  if (!token) return '';

  const core = CORE_ASSETS.find((asset) => asset.address === token.address);
  if (core) return core.symbol;

  const symbol = token.symbol?.trim() ?? '';
  const key = symbol.toUpperCase();
  const address = whitelist?.[key] || BUNDLED_SYMBOLS[key];
  return symbol && address && address === token.address ? symbol : token.address;
}

/** Keep Swap, Order Book and Add Liquidity in sync with the selected pair. */
export function useSelectedTokensRoute(onTokensChange: TokensChangeHandler) {
  const route = useRoute();
  const router = useRouter();
  const walletStore = useWalletStore();
  let wasRedirected = false;

  const assets = computed<RouteAssets>(() => {
    const table = walletStore.assetsDataTable;
    if (table && Object.keys(table).length) return table;

    const fallback: RouteAssets = {};
    for (const asset of walletStore.assets ?? []) {
      if (asset?.address) fallback[asset.address] = asset;
    }
    return fallback;
  });

  /** Resolve both initial and incoming routes against the same wallet data. */
  function resolvePair({ name, params }: TokenRoute) {
    const whitelist = walletStore.whitelistIdsBySymbol;
    const firstAddress = resolveRouteAddress(params.first, assets.value, whitelist);
    const secondAddress = resolveRouteAddress(params.second, assets.value, whitelist);
    return {
      firstAddress,
      secondAddress,
      isValidRoute: routeIsValid(params, name, firstAddress, secondAddress),
    };
  }

  const current = computed(() => resolvePair(route));
  const firstRouteAddress = computed(() => current.value.firstAddress);
  const secondRouteAddress = computed(() => current.value.secondAddress);
  const isValidRoute = computed(() => current.value.isValidRoute);

  const parseCurrentRoute = (target?: { isValidRoute: boolean; name: string }) => {
    if (target?.isValidRoute ?? isValidRoute.value) return true;

    wasRedirected = true;
    router.replace({ name: target?.name ?? route.name ?? '', params: undefined });
    return false;
  };

  const updateRouteAfterSelectTokens = (firstToken?: Nullable<RouteToken>, secondToken?: Nullable<RouteToken>) => {
    if (!firstToken || !secondToken) return;

    const whitelist = walletStore.whitelistIdsBySymbol;
    const first = buildRouteTokens(firstToken, whitelist);
    const second = buildRouteTokens(secondToken, whitelist);
    if (route.params.first === first && route.params.second === second) return;

    wasRedirected = true;
    router.replace({
      name: route.name,
      params: { first, second },
      ...(route.query?.campaign === 'tonswap' ? { query: { campaign: 'tonswap' } } : {}),
    });
  };

  onBeforeRouteUpdate(async (to, _from, next) => {
    if (wasRedirected) {
      wasRedirected = false;
      return next();
    }

    const { firstAddress, secondAddress, isValidRoute: valid } = resolvePair(to);
    if (!valid) {
      wasRedirected = true;
      return next({ name: to.name ?? '', params: undefined });
    }

    await onTokensChange({ firstAddress, secondAddress }, to.query ?? {});
    next();
  });

  return {
    route,
    router,
    firstRouteAddress,
    secondRouteAddress,
    isValidRoute,
    parseCurrentRoute,
    updateRouteAfterSelectTokens,
    onTokensChange,
  };
}

export type SelectedTokensRouteComposable = ReturnType<typeof useSelectedTokensRoute>;
