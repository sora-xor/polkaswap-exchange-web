<template>
  <main ref="pageTop" class="polkamarkt">
    <section v-if="shouldShowMarketBoard" class="polkamarkt__top">
      <div>
        <h1>{{ t('pageTitle.Polkamarkt') }}</h1>
        <p>{{ t('polkamarkt.pageSubtitle') }}</p>
      </div>
      <s-button type="secondary" size="small" @click="createDialogVisible = true">
        {{ t('polkamarkt.actions.createMarket') }}
      </s-button>
    </section>

    <future-sight-hero
      :market="heroMarket"
      :current-block="currentBlock"
      :loading="marketsLoading"
      :detail="!shouldShowMarketBoard"
      :side="ticketSide"
      :pulse="futurePulse"
      @back="returnToMarketBoard"
      @open="selectMarket($event)"
      @pick="pickSide"
    />

    <template v-if="shouldShowMarketBoard">
      <ol v-if="!hasAccountActivity" class="polkamarkt__how" :aria-label="t('polkamarkt.how.title')">
        <li>{{ t('polkamarkt.how.choose') }}</li>
        <li>{{ t('polkamarkt.how.pick', howParams) }}</li>
        <li>{{ t('polkamarkt.how.paid', howParams) }}</li>
      </ol>
      <my-positions-panel
        v-else
        :markets="markets"
        :positions="positions"
        :trades="trades"
        :account="accountAddress"
        :current-block="currentBlock"
        @select="selectMarket($event)"
        @open-position="selectPositionMarket"
      />

      <section class="polkamarkt__market-discovery">
        <market-list
          v-model:search="search"
          v-model:category="category"
          v-model:status="status"
          v-model:mine-only="mineOnly"
          :markets="markets"
          :selected-id="selectedMarket?.id"
          :featured-id="heroMarket?.id"
          :account="accountAddress"
          :current-block="currentBlock"
          :loading="marketsLoading"
          @select="selectMarket($event)"
          @pick="pickSide"
          @refresh="refreshMarkets"
        />
      </section>
    </template>

    <template v-else-if="selectedMarket">
      <section class="polkamarkt__workspace">
        <!-- First in reading order and on narrow screens: people open a market to trade it. -->
        <trade-ticket
          v-model:side="ticketSide"
          class="polkamarkt__ticket"
          :market="selectedMarket"
          :account-position="selectedPosition"
          :current-block="currentBlock"
          @submitted="handleTransactionSubmitted"
        />
        <market-detail
          class="polkamarkt__market"
          :market="selectedMarket"
          :history="marketHistory"
          :history-loading="marketHistoryLoading"
          :current-block="currentBlock"
        />
      </section>
      <my-positions-panel
        v-if="hasAccountActivity"
        :markets="markets"
        :positions="positions"
        :trades="trades"
        :account="accountAddress"
        :current-block="currentBlock"
        @select="selectMarket($event)"
        @open-position="selectPositionMarket"
      />
    </template>

    <p v-if="marketsError" class="polkamarkt__error">{{ marketsError }}</p>
    <p v-if="activityError" class="polkamarkt__error">{{ activityError }}</p>

    <footer class="polkamarkt__footer">
      <a
        class="polkamarkt__external-link"
        href="https://polkamarkt.com"
        target="_blank"
        rel="nofollow noopener noreferrer"
      >
        {{ t('polkamarkt.officialSite') }}
      </a>
      <p class="polkamarkt__disclaimer">{{ t('polkamarkt.disclaimer') }}</p>
    </footer>

    <create-market-dialog v-model:visible="createDialogVisible" @created="handleMarketCreated" />
  </main>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';

import { useInternalConnect } from '@/composables/useInternalConnect';
import { useTranslation } from '@/composables/useTranslation';
import { IndexerType, PageNames } from '@/consts';
import { useSettingsStore } from '@/stores/settings';
import CreateMarketDialog from '../components/CreateMarketDialog.vue';
import FutureSightHero from '../components/FutureSightHero.vue';
import MarketDetail from '../components/MarketDetail.vue';
import MarketList from '../components/MarketList.vue';
import MyPositionsPanel from '../components/MyPositionsPanel.vue';
import TradeTicket from '../components/TradeTicket.vue';
import { POLKAMARKT_COLLATERAL_ASSET } from '../consts';
import { fetchPolkamarktAccountActivity } from '../services/accountActivity';
import { fetchPolkamarktMarketHistory } from '../services/marketHistory';
import { fetchPolkamarktMarkets } from '../services/markets';
import { rankHotPolkamarktMarkets } from '../lib/markets';

import type { AccountPosition, AccountTrade, MarketHistoryPoint, PolkamarktMarket, TicketOutcome } from '../types';
import type { MarketCategory, MarketStatusFilter } from '../consts';
import type { ApiPromise } from '@polkadot/api';

defineOptions({
  name: 'PolkamarktPage',
});

const { t } = useTranslation();
const router = useRouter();
const route = useRoute();
const settingsStore = useSettingsStore();
const { isLoggedIn, soraAddress } = useInternalConnect();
const POLKAMARKT_RUNTIME_ENDPOINT_FALLBACK = 'wss://ws.mof.sora.org';
const SHARED_CONNECTION_GRACE_MS = 8_000;

const markets = ref<PolkamarktMarket[]>([]);
const marketsLoading = ref(false);
const marketsError = ref('');
const activityError = ref('');
const positions = ref<AccountPosition[]>([]);
const trades = ref<AccountTrade[]>([]);
const marketHistory = ref<MarketHistoryPoint[]>([]);
const marketHistoryLoading = ref(false);
const selectedMarketId = ref('');
const search = ref('');
const category = ref<MarketCategory | 'all'>('all');
const status = ref<MarketStatusFilter>('active');
const mineOnly = ref(false);
const createDialogVisible = ref(false);
const pageTop = ref<HTMLElement | null>(null);
/** The side chosen in the hero, on a card or in the ticket; all three show the same choice. */
const ticketSide = ref<TicketOutcome>('YES');
/** Counts the moments that send a wave of light through the futures: opening a market and a confirmed trade. */
const futurePulse = ref(0);

type MaybeValue<T> = T | { value: T };

const isConnectedSource = isLoggedIn as unknown as MaybeValue<boolean>;
const accountAddressSource = soraAddress as unknown as MaybeValue<string | undefined>;
const isConnected = computed(() =>
  Boolean(typeof isConnectedSource === 'object' ? isConnectedSource.value : isConnectedSource)
);
const accountAddress = computed(() =>
  String(typeof accountAddressSource === 'object' ? (accountAddressSource.value ?? '') : (accountAddressSource ?? ''))
);
const currentBlock = computed(() => Number(settingsStore.blockNumber ?? 0));
// The SDK is markRaw. Its reactive status changes after node validation, including same-endpoint reconnects.
const runtimeApi = computed(() => {
  const app = settingsStore.appConnection;
  if (app?.status?.connected === false) return null;
  return (app?.connection?.api ?? null) as ApiPromise | null;
});
// The shared SDK can still be validating the node when the index-only grace period ends.
const runtimeConnecting = computed(() => Boolean(settingsStore.appConnection?.status?.nodeAddressConnecting));
const runtimeEndpoint = computed(() => {
  const app = settingsStore.appConnection;
  const active = app?.status?.connected === false ? undefined : app?.connection?.endpoint;
  return String(
    active || app?.node?.address || app?.defaultNodes?.[0]?.address || POLKAMARKT_RUNTIME_ENDPOINT_FALLBACK
  );
});
const polkaswapIndexerEndpoint = computed(() =>
  String(settingsStore.indexers?.[IndexerType.POLKASWAP]?.endpoint ?? '')
);
const selectedMarket = computed(() => {
  if (!markets.value.length) return undefined;

  const id = selectedMarketId.value || String(route.params.marketId ?? '');
  if (id) {
    const routedMarket = markets.value.find((market) => String(market.chainId ?? market.id) === id || market.id === id);
    if (routedMarket) return routedMarket;
  }

  return undefined;
});
const shouldShowMarketBoard = computed(() => !selectedMarketId.value);
const howParams = computed(() => ({
  yes: t('polkamarkt.outcomes.yes'),
  no: t('polkamarkt.outcomes.no'),
  symbol: POLKAMARKT_COLLATERAL_ASSET.symbol,
}));
/** Inside a market the hero is its heading; on the board it features the most active open market. */
const heroMarket = computed(() =>
  shouldShowMarketBoard.value ? rankHotPolkamarktMarkets(markets.value, currentBlock.value)[0] : selectedMarket.value
);
/** The account panel appears once there is something of the user's to show, instead of asking them to connect. */
const hasAccountActivity = computed(() => {
  const account = accountAddress.value.toLowerCase();
  if (!isConnected.value || !account) return false;
  return Boolean(
    positions.value.length ||
    trades.value.length ||
    markets.value.some((market) => market.creator?.toLowerCase() === account)
  );
});

const selectedPosition = computed(() => {
  const marketId = selectedMarket.value?.chainId;
  if (marketId === undefined) return undefined;
  return positions.value.find((position) => position.marketId === marketId);
});

let marketHistoryRequestId = 0;
let activityRequestId = 0;
let marketsRequestId = 0;
let refreshedRuntimeMarkets = false;
let marketRead: AbortController | undefined;
let fallbackTimer: ReturnType<typeof setTimeout> | undefined;

/** Show indexed markets immediately while the shared node connects. Only a stalled connection needs a separate read. */
function refreshMarketSource(): void {
  clearTimeout(fallbackTimer);
  fallbackTimer = undefined;
  if (!runtimeApi.value) {
    fallbackTimer = setTimeout(() => {
      fallbackTimer = undefined;
      if (!runtimeApi.value && !runtimeConnecting.value) void refreshMarkets();
    }, SHARED_CONNECTION_GRACE_MS);
  }
  void refreshMarkets();
}

async function refreshMarkets(): Promise<void> {
  marketRead?.abort();
  marketRead = new AbortController();
  const { signal } = marketRead;
  const requestId = ++marketsRequestId;
  const requestedApi = runtimeApi.value;
  const requestedRuntimeEndpoint = runtimeEndpoint.value;
  const requestedIndexerEndpoint = polkaswapIndexerEndpoint.value;
  const isCurrentSource = () =>
    requestedApi === runtimeApi.value &&
    requestedRuntimeEndpoint === runtimeEndpoint.value &&
    requestedIndexerEndpoint === polkaswapIndexerEndpoint.value;

  marketsLoading.value = true;
  marketsError.value = '';
  try {
    const nextMarkets = await fetchPolkamarktMarkets({
      api: requestedApi,
      endpoint: fallbackTimer === undefined && !runtimeConnecting.value ? requestedRuntimeEndpoint : undefined,
      signal,
    });

    if (requestId === marketsRequestId && isCurrentSource()) {
      markets.value = nextMarkets;
      if (requestedApi || requestedRuntimeEndpoint) {
        refreshedRuntimeMarkets = true;
      }
      if (!selectedMarketId.value && route.params.marketId) {
        selectedMarketId.value = String(route.params.marketId);
      }
    }
  } catch (err) {
    if (requestId === marketsRequestId && isCurrentSource()) {
      marketsError.value = err instanceof Error ? err.message : t('polkamarkt.errors.loadMarkets');
    }
  } finally {
    if (requestId === marketsRequestId) {
      marketsLoading.value = false;
    }
  }
}

/** Publishes activity only while the requesting account and request still own this page. */
async function refreshActivity(): Promise<void> {
  const requestId = ++activityRequestId;
  const requestedAccount = accountAddress.value;

  if (!isConnected.value || !requestedAccount) {
    positions.value = [];
    trades.value = [];
    activityError.value = '';
    return;
  }

  activityError.value = '';
  try {
    const activity = await fetchPolkamarktAccountActivity(requestedAccount);
    const isCurrentAccount = isConnected.value && accountAddress.value === requestedAccount;

    if (requestId === activityRequestId && isCurrentAccount) {
      positions.value = activity.positions;
      trades.value = activity.trades;
    }
  } catch (err) {
    const isCurrentAccount = isConnected.value && accountAddress.value === requestedAccount;

    if (requestId === activityRequestId && isCurrentAccount) {
      positions.value = [];
      trades.value = [];
      activityError.value = err instanceof Error ? err.message : t('polkamarkt.errors.loadActivity');
    }
  }
}

async function refreshMarketHistory(market = selectedMarket.value): Promise<void> {
  const requestId = ++marketHistoryRequestId;

  if (!market) {
    marketHistory.value = [];
    marketHistoryLoading.value = false;
    return;
  }

  marketHistoryLoading.value = true;
  try {
    const history = await fetchPolkamarktMarketHistory(market);
    if (requestId === marketHistoryRequestId) {
      marketHistory.value = history;
    }
  } finally {
    if (requestId === marketHistoryRequestId) {
      marketHistoryLoading.value = false;
    }
  }
}

/** Opens a market with a side ready in its ticket; YES unless the user already said otherwise. */
function selectMarket(market: PolkamarktMarket, side: TicketOutcome = 'YES'): void {
  const id = String(market.chainId ?? market.id);
  selectedMarketId.value = id;
  ticketSide.value = side;
  futurePulse.value += 1;
  router.push({ name: PageNames.Polkamarkt, params: { marketId: id } });
  void showPageTop();
}

/** Chooses YES or NO; from the board this also opens the market. */
function pickSide(market: PolkamarktMarket, side: TicketOutcome): void {
  if (shouldShowMarketBoard.value) selectMarket(market, side);
  else ticketSide.value = side;
}

/** The board and a market share one page, so a market opened from further down must start at its heading. */
async function showPageTop(): Promise<void> {
  await nextTick();
  const top = pageTop.value;
  if (top && top.getBoundingClientRect().top < 0) top.scrollIntoView?.({ block: 'start' });
}

function returnToMarketBoard(): void {
  selectedMarketId.value = '';
  router.replace({ name: PageNames.Polkamarkt });
}

function selectPositionMarket(position: AccountPosition): void {
  const market = markets.value.find((item) => item.chainId === position.marketId);
  // Someone who holds only NO shares most likely comes back to trade those.
  if (market) selectMarket(market, position.noShares && !position.yesShares ? 'NO' : 'YES');
}

async function handleTransactionSubmitted(): Promise<void> {
  futurePulse.value += 1;
  await Promise.allSettled([refreshMarkets(), refreshActivity(), refreshMarketHistory()]);
}

async function handleMarketCreated(marketId?: number): Promise<void> {
  await refreshMarkets();
  if (marketId !== undefined) {
    const market = markets.value.find((item) => item.chainId === marketId);
    if (market) selectMarket(market);
  }
}

// Browser Back also returns here; the next market must not inherit the last one's side.
watch(shouldShowMarketBoard, (isBoard) => {
  if (isBoard) ticketSide.value = 'YES';
});

watch(
  () => route.params.marketId,
  (value) => {
    selectedMarketId.value = String(value ?? '');
  },
  { immediate: true }
);

watch(
  [isConnected, accountAddress, runtimeApi, runtimeEndpoint, polkaswapIndexerEndpoint],
  () => {
    // Clear ownership synchronously: the ticket must never receive another account's positions.
    positions.value = [];
    trades.value = [];
    void refreshActivity();
  },
  { immediate: true, flush: 'sync' }
);

watch(
  selectedMarket,
  (market, previous) => {
    if ((market?.chainId ?? market?.id) !== (previous?.chainId ?? previous?.id)) marketHistory.value = [];
    void refreshMarketHistory(market);
  },
  { immediate: true }
);

// A different source may reuse the same market ID for a different contract.
watch([runtimeApi, runtimeEndpoint, polkaswapIndexerEndpoint], () => {
  markets.value = [];
  refreshedRuntimeMarkets = false;
  refreshMarketSource();
});

// Cancel a temporary read if the shared client starts connecting. If that attempt fails
// after the grace period, allow the read-only fallback without waiting for a new block.
watch(runtimeConnecting, () => {
  if (!runtimeApi.value && fallbackTimer === undefined) void refreshMarkets();
});

watch(currentBlock, (block) => {
  if (block <= 0 || marketsLoading.value || refreshedRuntimeMarkets || !(runtimeApi.value || runtimeEndpoint.value))
    return;

  void refreshMarkets();
});

onMounted(refreshMarketSource);

onBeforeUnmount(() => {
  clearTimeout(fallbackTimer);
  marketRead?.abort();
  activityRequestId += 1;
  marketsRequestId += 1;
  marketHistoryRequestId += 1;
});

defineExpose({
  markets,
  selectedMarket,
  shouldShowMarketBoard,
  marketHistory,
  positions,
  trades,
  refreshMarkets,
  refreshActivity,
  refreshMarketHistory,
});
</script>

<style lang="scss" scoped>
.polkamarkt {
  display: grid;
  gap: $inner-spacing-big;
  margin: 0 $inner-spacing-big $inner-spacing-big 0;
  padding-bottom: calc(#{$inner-spacing-big} + 56px);

  // The app capitalizes every word of an h3, which is wrong in most languages.
  :deep(h3) {
    text-transform: none;
  }

  @include tablet(true) {
    margin: 0 $inner-spacing-mini $inner-spacing-big;
  }

  &__top {
    display: flex;
    justify-content: space-between;
    gap: $inner-spacing-medium;
    align-items: center;
    flex-wrap: wrap;

    h1 {
      margin: 0;
      font-size: var(--s-heading2-font-size);
      line-height: 1.2;
      letter-spacing: 0;
    }

    p {
      margin: $inner-spacing-tiny 0 0;
      color: var(--s-color-base-content-secondary);
      max-width: 760px;
      line-height: 1.6;
    }
  }

  &__external-link {
    display: inline-flex;
    margin-top: $inner-spacing-tiny;
    color: var(--s-color-theme-accent);
    font-weight: 700;
    line-height: 1.4;
    text-decoration: none;

    &:hover,
    &:focus {
      text-decoration: underline;
    }
  }

  &__footer {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 8px 20px;
    margin-top: 16px;
    padding-top: 16px;
    border-top: 1px solid var(--s-color-base-border-secondary);
    font-size: var(--s-font-size-mini);
  }

  &__disclaimer {
    margin: 0;
    color: var(--s-color-base-content-secondary);
    line-height: 1.6;
  }

  // Three short steps for people who have not traded here yet.
  &__how {
    display: grid;
    grid-template-columns: repeat(3, #{'minmax(0, 1fr)'});
    gap: 12px 24px;
    margin: 0;
    padding: 0;
    list-style: none;
    counter-reset: step;

    li {
      display: flex;
      align-items: flex-start;
      gap: 12px;
      color: var(--s-color-base-content-secondary);
      font-size: 14px;
      line-height: 1.55;
      counter-increment: step;

      &::before {
        content: counter(step);
        display: grid;
        flex: 0 0 28px;
        height: 28px;
        place-items: center;
        margin-top: -3px;
        border-radius: 50%;
        background: var(--s-color-utility-surface);
        color: var(--s-color-theme-accent);
        font-weight: 700;
      }
    }

    @media (max-width: 860px) {
      grid-template-columns: 1fr;
    }
  }

  &__market-discovery {
    min-width: 0;
    margin-top: $inner-spacing-mini;
  }

  &__workspace {
    display: grid;
    grid-template-columns: #{'minmax(0, 1fr)'} #{'minmax(280px, 380px)'};
    gap: $inner-spacing-big;
    align-items: flex-start;
  }

  &__ticket {
    grid-column: 2;
    grid-row: 1;
  }

  &__market {
    grid-column: 1;
    grid-row: 1;
  }

  @media (max-width: 1100px) {
    &__workspace {
      grid-template-columns: #{'minmax(0, 1fr)'};
    }

    &__ticket,
    &__market {
      grid-column: 1;
      grid-row: auto;
    }
  }

  &__error {
    color: var(--s-color-status-error);
    margin: 0;
  }
}
</style>
