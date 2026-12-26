<template>
  <section v-if="study && active && tokens.length > 1" class="practice" data-testid="practice" :aria-labelledby="title">
    <header class="practice-heading">
      <div>
        <h4 :id="title">{{ t('bots.startFlow.tryStrategy') }}</h4>
        <p>{{ t('bots.simpleSetup.previewNote') }}</p>
      </div>
      <label class="test-window">
        {{ t('bots.research.testPeriod') }}
        <select v-model="days" data-testid="practice-days">
          <option v-for="length in QUANT_SESSION_DAYS" :key="length" :value="length">
            {{ t('bots.quant.session.option', { count: length }) }}
          </option>
        </select>
      </label>
    </header>

    <div class="controls">
      <label>
        {{ t('bots.lab.inputToken') }}
        <select data-testid="practice-input" :value="pair.input" @change="chooseToken('input', $event)">
          <option v-for="asset in tokens" :key="asset.address" :value="asset.address">{{ asset.symbol }}</option>
        </select>
      </label>
      <button
        type="button"
        class="reverse"
        data-testid="practice-reverse"
        :aria-label="t('bots.lab.reversePair')"
        :title="t('bots.lab.reversePair')"
        @click="setPair(pair.output, pair.input)"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 8h17l-4-4M21 16H4l4 4" /></svg>
      </button>
      <label>
        {{ t('bots.lab.outputToken') }}
        <select data-testid="practice-market" :value="pair.output" @change="chooseToken('output', $event)">
          <option v-for="asset in tokens" :key="asset.address" :value="asset.address">{{ asset.symbol }}</option>
        </select>
      </label>
      <label class="order-size">
        {{ t('bots.studio.params.amount') }}
        <select v-model="amount" data-testid="practice-amount" :disabled="!sizes.length">
          <option v-for="item in sizes" :key="item.size" :value="item.size">{{ item.amount }} {{ inputSymbol }}</option>
        </select>
      </label>
    </div>
    <p v-if="!comparison || !selected" class="unavailable" role="status">{{ t('bots.errors.history') }}</p>
    <template v-else>
      <div class="estimate" data-testid="practice-estimate" aria-live="polite">
        <bdi>
          {{ comparison.estimatedInput }} {{ inputSymbol }} →
          <template v-if="route?.inputPool && route.outputPool">XOR → </template>
          <strong :title="comparison.estimatedOutput + ' ' + selected.output.symbol">
            ≈ {{ decimal(comparison.estimatedOutput, 6) }} {{ selected.output.symbol }}
          </strong>
        </bdi>
        <span>{{ t('bots.priceImpact') }} {{ comparison.impactPercent }}%</span>
        <span v-if="comparison.roundTripCost !== null" data-testid="practice-cost">
          {{ t('bots.studio.roundTripCost') }} ·
          <strong :title="xor(comparison.roundTripCost)">{{ xor(decimal(comparison.roundTripCost, 4)) }}</strong>
        </span>
        <span class="observations">
          {{ t('bots.labAi.observations', { count: days * 24 }) }}
          <time :datetime="new Date(selected.endAt).toISOString()">{{ fillTime(selected.endAt) }}</time>
        </span>
      </div>
      <div
        v-if="isDynamicPolicy(selected.candidate.quotePolicy)"
        class="dynamic-range"
        data-testid="practice-dynamic-range"
      >
        {{ t('bots.studio.dynamicRange', { base: amount, max: selected.candidate.amount }) }}
      </div>
      <div v-if="comparison.xorDai" class="view-options">
        <div class="value-mode strategy-mode" role="group" :aria-label="t('bots.strategy')">
          <button type="button" data-testid="practice-smart" :aria-pressed="smartView" @click="showSmart">
            {{ idea(STUDIO_SMART_RECIPE) }}
          </button>
          <button type="button" data-testid="practice-compare" :aria-pressed="!smartView" @click="comparing = true">
            {{ t('bots.lab.compare') }}
          </button>
        </div>
        <div class="value-mode" role="group" :aria-label="t('bots.lab.compare')">
          <button
            type="button"
            data-testid="practice-value-mode"
            :aria-pressed="!showBalance"
            @click="balanceOnly = false"
          >
            {{ t('bots.simpleResults.netChange') }}
          </button>
          <button
            type="button"
            data-testid="practice-balance-mode"
            :aria-pressed="showBalance"
            @click="balanceOnly = true"
          >
            {{ t('bots.studio.xorBalance', { symbol: selected.output.symbol }) }}
          </button>
        </div>
      </div>
      <div class="workspace" :class="{ automatic: smartView }">
        <section v-if="smartView" class="smart-overview" data-testid="practice-smart-overview">
          <h5>{{ t('bots.playground.chartTitle') }}</h5>
          <p>{{ t('bots.studio.recipes.' + recipe + '.idea') }}</p>
          <QuantEquity
            v-if="smartEquity.length"
            data-testid="practice-equity"
            :points="smartEquity"
            :fills="selected.replay.fills"
            :folds="[]"
            :capital="selected.capital"
            :locale="locale"
            :strategy-label="idea(recipe)"
            :price-label="t('bots.quant.priceChange', { symbol: selected.output.symbol })"
            :aria-label="t('bots.playground.chartTitle')"
          />
          <div class="bid-heading">
            <strong>{{ t('bots.strategy') }}</strong>
            <strong>{{ t('bots.studio.chart.buys') }}</strong>
          </div>
          <dl>
            <div v-for="{ id, count } in smartCounts" :key="id">
              <dt>{{ bidName(id) }}</dt>
              <dd :data-testid="'practice-bids-' + id">{{ count }}</dd>
            </div>
          </dl>
        </section>
        <div v-else class="comparison">
          <table :aria-label="t('bots.lab.compare')">
            <thead>
              <tr>
                <th scope="col">{{ t('bots.strategy') }}</th>
                <th
                  v-for="field in fields"
                  :key="field.id"
                  scope="col"
                  :class="field.id"
                  :aria-sort="sort?.id === field.id ? (sort.desc ? 'descending' : 'ascending') : 'none'"
                >
                  <button type="button" :data-testid="'practice-sort-' + field.id" @click="reorder(field.id)">
                    {{ t(showBalance && field.id === 'net' ? 'walletSend.balance' : field.label)
                    }}<template v-if="comparison.xorDai && field.id === 'net'"> · XOR</template>
                    <span aria-hidden="true">{{ sort?.id !== field.id ? '↕' : sort.desc ? '↓' : '↑' }}</span>
                  </button>
                </th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="{ row, path } in ordered"
                :key="row.state.recipe"
                :class="{ chosen: recipe === row.state.recipe }"
                @click="recipe = row.state.recipe"
              >
                <th scope="row">
                  <button
                    type="button"
                    :aria-pressed="recipe === row.state.recipe"
                    :data-testid="'practice-row-' + row.state.recipe"
                  >
                    {{ idea(row.state.recipe) }}
                  </button>
                  <svg class="trace" viewBox="0 0 120 36" aria-hidden="true" :class="tone(row.replay.returnPercent)">
                    <path d="M0 18H120" class="baseline" />
                    <path :d="path" />
                  </svg>
                </th>
                <td>{{ row.replay.trades }}</td>
                <td class="fees" :title="xor(row.networkFees)">{{ xor(decimal(row.networkFees, 3)) }}</td>
                <td class="drop">{{ decimal(row.replay.drawdownPercent, 2) }}%</td>
                <td :class="showBalance ? '' : tone(comparison.xorDai ? netChange(row) : row.replay.returnPercent)">
                  <bdi v-if="showBalance" :title="xor(heldXor(row))">{{ decimal(heldXor(row), 4) }}</bdi>
                  <bdi v-else-if="comparison.xorDai" :title="signed(row.replay.returnPercent) + '%'">{{
                    signed(netChange(row), 4)
                  }}</bdi>
                  <bdi v-else>{{ signed(row.replay.returnPercent) }}%</bdi>
                  <small v-if="row.openAmount !== '0'" class="lot-status">{{ t('bots.studio.openLot') }}</small>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <div class="detail" data-testid="practice-detail">
          <div aria-live="polite">
            <div class="detail-heading">
              <strong
                >{{ idea(recipe) }} ·
                <bdi
                  >{{ inputSymbol }} → {{ selected.output.symbol
                  }}<template v-if="selected.candidate.positionMode"> → XOR</template></bdi
                ></strong
              >
              <RouterLink v-if="studioLink" :to="studioLink" data-testid="practice-edit"
                >{{ t('bots.quant.atlas.edit') }} ↗</RouterLink
              >
            </div>
            <p v-if="!smartView">
              {{ t('bots.studio.recipes.' + recipe + '.idea') }}
              <template v-if="selected.candidate.positionMode && selected.candidate.exitFloor !== 'quote-target'">{{
                t('bots.studio.costGuard')
              }}</template>
            </p>
            <p v-if="selected.candidate.exitFloor === 'lot-cost'" class="exit-check">
              {{ t('bots.studio.lotCost') }}
            </p>
            <p class="period">
              {{ t('bots.research.historyRange', { start: date(selected.startAt), end: date(selected.endAt) }) }}
            </p>
            <div class="net">
              <template v-if="showBalance">
                <span>{{ t('bots.studio.xorBalance', { symbol: selected.output.symbol }) }}</span>
                <strong data-testid="practice-held">{{ xor(decimal(heldXor(selected), 4)) }}</strong>
              </template>
              <template v-else>
                <span>{{ t('bots.simpleResults.netChange') }}</span>
                <strong :class="tone(net)" data-testid="practice-net">{{ signed(net, 4) }} {{ inputSymbol }}</strong>
              </template>
            </div>
            <p v-if="selected.replay.xorBalance" data-testid="practice-mark">
              {{ t('bots.playground.chartTitle') }} · <bdi>≈ {{ xor(decimal(finalBalance, 4)) }}</bdi>
            </p>
            <p v-else-if="selected.input.address === XOR.address">
              {{ t('bots.quant.test.growth', { start: selected.capital, end: decimal(finalBalance, 4) }) }}
            </p>
            <template v-else>
              <p data-testid="practice-capital">
                {{ t('bots.lab.startingCapital') }} ·
                <bdi>{{ selected.capital }} {{ inputSymbol }} + {{ xor(QUANT_FEE_BUDGET_XOR) }}</bdi>
              </p>
              <p>
                <bdi
                  >{{ decimal(selected.initialValue, 6) }} {{ inputSymbol }} → {{ decimal(finalBalance, 6) }}
                  {{ inputSymbol }}</bdi
                >
              </p>
            </template>
            <p v-if="selected.openAmount !== '0'" data-testid="practice-open">{{ openPosition }}</p>
            <dl>
              <div v-if="showBalance">
                <dt>{{ t('bots.simpleResults.netChange') }}</dt>
                <dd :class="tone(net)" data-testid="practice-net">{{ signed(net, 4) }} {{ inputSymbol }}</dd>
              </div>
              <div v-else-if="selected.replay.xorBalance">
                <dt>{{ t('bots.studio.xorBalance', { symbol: selected.output.symbol }) }}</dt>
                <dd data-testid="practice-xor" :title="xor(selected.replay.xorBalance)">
                  {{ xor(decimal(selected.replay.xorBalance, 4)) }}
                </dd>
              </div>
              <div>
                <dt :title="t('bots.uxResults.holdingDefinition', { symbol: inputSymbol })">
                  {{ t('bots.uxResults.holdStartingAssets') }}
                </dt>
                <dd data-testid="practice-hold">{{ signed(comparison.holdStartingPercent) }}%</dd>
              </div>
              <div>
                <dt>{{ t('bots.quant.priceChange', { symbol: selected.output.symbol }) }}</dt>
                <dd>{{ signed(comparison.holdPercent) }}%</dd>
              </div>
              <div>
                <dt>{{ t('bots.quant.drawdown') }}</dt>
                <dd>{{ decimal(selected.replay.drawdownPercent, 2) }}%</dd>
              </div>
              <div>
                <dt>{{ t('bots.studio.chart.buys') }} / {{ t('bots.studio.chart.sells') }}</dt>
                <dd data-testid="practice-counts">{{ buys }} / {{ selected.replay.trades - buys }}</dd>
              </div>
              <div v-if="buyRange" data-testid="practice-size-range">
                <dt>{{ t('bots.studio.params.amount') }}</dt>
                <dd :title="buyRange.maximum + ' XOR'">
                  <bdi
                    ><template v-if="buyRange.minimum !== buyRange.maximum"
                      >{{ decimal(buyRange.minimum, 6) }} – </template
                    >{{ decimal(buyRange.maximum, 6) }} XOR</bdi
                  >
                </dd>
              </div>
              <template v-if="selected.replay.saleMinimum">
                <div>
                  <dt>
                    {{
                      t(
                        isSessionPolicy(selected.candidate.quotePolicy)
                          ? 'bots.studio.sessionMinimum'
                          : 'bots.studio.saleMinimum'
                      )
                    }}
                  </dt>
                  <dd data-testid="practice-sale-minimum" :title="xor(selected.replay.saleMinimum)">
                    ≈ {{ xor(decimal(selected.replay.saleMinimum, 6)) }}
                  </dd>
                </div>
                <div>
                  <dt>{{ t('bots.studio.skippedQuotes') }}</dt>
                  <dd data-testid="practice-skips">{{ selected.replay.skippedQuotes }}</dd>
                </div>
              </template>
              <div>
                <dt>{{ t('bots.research.swapCosts') }}</dt>
                <dd data-testid="practice-pool" :title="xor(selected.swapFees)">
                  {{ xor(decimal(selected.swapFees, 4)) }}
                </dd>
              </div>
              <div>
                <dt>{{ t('bots.networkFees') }}</dt>
                <dd data-testid="practice-fees" :title="xor(selected.networkFees)">
                  {{ decimal(selected.networkFees, 4) }} / {{ xor(QUANT_FEE_BUDGET_XOR) }}
                </dd>
              </div>
            </dl>
            <meter
              :aria-label="t('bots.feeBudget')"
              min="0"
              :max="QUANT_FEE_BUDGET_XOR"
              :value="selected.networkFees"
            />
            <template v-if="!selected.replay.trades">
              <p>{{ t('bots.decisionReview.noTrades') }}</p>
              <p v-if="route?.inputPool">{{ t('bots.uxResults.holdingDefinition', { symbol: inputSymbol }) }}</p>
            </template>
            <details v-else class="fills" :key="selected.candidate.id" data-testid="practice-fills">
              <summary>{{ t('bots.simpleResults.tradesTaken') }} · {{ selected.replay.trades }}</summary>
              <ol>
                <li v-for="fill in selected.replay.fills" :key="fill.timestamp">
                  <strong>{{
                    t(fill.side === 'buy' ? 'bots.playground.tradeBuy' : 'bots.playground.tradeSell')
                  }}</strong>
                  <time :datetime="new Date(fill.timestamp).toISOString()">{{ fillTime(fill.timestamp) }}</time>
                  <span v-if="fill.smartBid" data-testid="practice-smart-bid">{{ bidName(fill.smartBid) }}</span>
                  <bdi
                    >{{ decimal(fill.input, 4) }} {{ fill.side === 'buy' ? inputSymbol : selected.output.symbol }} →
                    {{ decimal(fill.output, 4) }} {{ fill.side === 'sell' ? inputSymbol : selected.output.symbol }}</bdi
                  >
                  <span>{{ t('bots.networkFees') }} · {{ xor(decimal(fill.fee, 4)) }}</span>
                  <span v-if="fill.swapFeeXor !== undefined"
                    >{{ t('bots.research.swapCosts') }} · {{ xor(decimal(fill.swapFeeXor, 4)) }}</span
                  >
                  <bdi
                    v-if="fill.roundTripNetXor !== undefined"
                    data-testid="practice-lot-net"
                    :class="tone(fill.roundTripNetXor)"
                    :title="xor(fill.roundTripNetXor)"
                    >{{ t('bots.simpleResults.netChange') }} · {{ xor(signed(fill.roundTripNetXor, 4)) }}</bdi
                  >
                </li>
              </ol>
            </details>
            <section v-if="selected.earlier.length" class="earlier" data-testid="practice-earlier">
              <strong>{{ t('bots.studio.earlierTests', { days }) }} · {{ selected.earlier.length }}</strong>
              <div class="outcomes" data-testid="practice-outcomes">
                <p>
                  {{ t('bots.simpleResults.vsHolding') }}
                  <bdi>{{ earlierOutcomes.wins }} / {{ earlierOutcomes.losses }}</bdi>
                </p>
                <p>
                  {{ t('bots.decisionReview.noTrades') }} <bdi>{{ earlierOutcomes.idle }}</bdi>
                </p>
              </div>
              <dl
                :key="selected.candidate.id + '-' + days"
                tabindex="0"
                :aria-label="t('bots.studio.earlierTests', { days })"
              >
                <div v-for="test in selected.earlier" :key="test.startAt">
                  <dt>{{ t('bots.research.historyRange', { start: date(test.startAt), end: date(test.endAt) }) }}</dt>
                  <dd :class="tone(test.net)">
                    {{ test.trades ? xor(signed(test.net, 4)) : t('bots.decisionReview.noTrades') }}
                    <small v-if="test.open" class="lot-status">{{ t('bots.studio.openLot') }}</small>
                  </dd>
                </div>
              </dl>
            </section>
          </div>
          <div class="actions">
            <p v-if="recipe === STUDIO_SMART_RECIPE" data-testid="practice-risk">
              {{ t('bots.smartLaunch.risk') }} {{ t('bots.smartLaunch.depthRisk') }}
            </p>
            <p v-if="error" role="alert">{{ t(error) }}</p>
            <p v-if="quote" data-testid="practice-review">{{ t('bots.lab.createBotNote') }}</p>
            <button
              type="button"
              class="action"
              data-testid="practice-paper"
              :disabled="busy || pending"
              @click="paper"
            >
              {{ t(pending ? 'bots.quant.preparing' : quote ? 'bots.uxWorkspace.newPaperBot' : 'bots.quant.paper') }}
            </button>
          </div>
        </div>
      </div>
      <details
        v-if="selected.candidate.exitFloor === 'quote-target'"
        :key="recipe"
        class="limits"
        data-testid="practice-limits"
      >
        <summary>{{ t('bots.tradingLimits') }} · {{ idea(recipe) }}</summary>
        <p v-for="key in quoteTermKeys(selected.candidate.quotePolicy)" :key="key">{{ t(key) }}</p>
      </details>
      <footer>
        <span>{{ t('bots.simpleResults.historicalNote') }}</span>
        <span v-if="evidence">{{ t('bots.research.liveFeeNote', { block: evidence.blockNumber }) }}</span>
        <span>{{ t('bots.slippage') }} {{ study.costs.slippagePercent }}%</span>
      </footer>
    </template>
  </section>
</template>

<script setup lang="ts">
import { isDynamicPolicy, isSessionPolicy, quoteTermKeys, type SmartBid } from '@/features/bot-trading/quote-target';
import { computed, onBeforeUnmount, ref, shallowRef, useId, watch } from 'vue';
import { useTranslation } from '@/composables/useTranslation';
import { PageNames } from '@/consts/navigation';
import { FPNumber } from '@/lib/substrate/math';
import { XOR } from '@/lib/substrate/sdk/assets/consts';
import { fromCodec } from '@/features/bot-trading/amounts';
import {
  QUANT_FEE_BUDGET_XOR,
  type QuantEquityPoint,
  type QuantLoopResult,
  type QuantMarket,
} from '@/features/bot-trading/quant-loop';
import { QUANT_SESSION_DAYS, quantDenomination, type QuantDeployPayload } from '@/features/bot-trading/quant-deploy';
import {
  encodeStudioLink,
  STUDIO_SMART_RECIPE,
  type STUDIO_AMOUNTS,
  type StudioRecipeId,
} from '@/features/bot-trading/quant-studio';
import type { PracticeRoute } from '@/features/bot-trading/quant-practice-route';
import {
  isPracticeDai,
  practiceComparison,
  practiceSizes,
  practiceTraces,
  type PracticeRow,
} from '@/features/bot-trading/quant-practice';
import { practicePaperPayload, practiceTemplate } from '@/features/bot-trading/quant-practice-paper';
import QuantEquity from './QuantEquity.vue';
import type { ResearchFeeSnapshot } from '@/features/bot-trading/research-fees';
import type { BotAsset, BotDefinition } from '@/features/bot-trading/types';

defineOptions({ name: 'QuantPractice' });

/** Compare user-selected rules on the current verified study. Only an idle paper template can leave this view. */
const props = defineProps<{
  study: QuantLoopResult | null;
  fees: ResearchFeeSnapshot | null;
  active?: BotAsset;
  choices: BotAsset[];
  assets: BotAsset[];
  readMarket: (address: string) => QuantMarket | null;
  loadFees: (bot: BotDefinition, settings: { slippagePercent: string }) => Promise<ResearchFeeSnapshot>;
  busy: boolean;
}>();
const emit = defineEmits<{ select: [address: string]; paper: [payload: QuantDeployPayload] }>();
const { t, language } = useTranslation();
const title = useId();
const amount = ref<(typeof STUDIO_AMOUNTS)[number]>(2);
const chosenDays = ref<(typeof QUANT_SESSION_DAYS)[number] | null>(null);
const chosenRecipe = ref<StudioRecipeId | null>(null);
const comparing = ref(false);
const view = computed(() => {
  const choice = chosenRecipe.value ?? STUDIO_SMART_RECIPE;
  return !comparing.value && choice === STUDIO_SMART_RECIPE ? STUDIO_SMART_RECIPE : 'compare';
});
const pending = ref(false);
const quote = shallowRef<ResearchFeeSnapshot | null>(null);
const error = ref('');
let version = 0;
let expiry: ReturnType<typeof setTimeout> | undefined;

/** A different study, selection or tab lifetime invalidates both the review and an outstanding request. */
function invalidate(): void {
  version++;
  clearTimeout(expiry);
  pending.value = false;
  quote.value = null;
  error.value = '';
}
const pair = shallowRef({ input: XOR.address, output: props.active?.address ?? '' });

/** Match the current eligible asset metadata as well as the study's exact reserves. */
const tokens = computed(() => {
  const allowed = (asset: BotAsset) =>
    props.assets.some(
      (item) => item.address === asset.address && item.symbol === asset.symbol && item.decimals === asset.decimals
    );
  if (!props.study || !allowed(XOR)) return [];
  return [
    XOR,
    ...props.choices.filter((asset) => {
      const pool = props.readMarket(asset.address);
      return (
        asset.address !== XOR.address &&
        allowed(asset) &&
        pool?.asset.address === asset.address &&
        pool.asset.symbol === asset.symbol &&
        pool.asset.decimals === asset.decimals
      );
    }),
  ];
});

/** Map the page's single-token chart selection to a pair, preserving explicit reversals on refresh. */
watch(
  () => props.active?.address,
  (address) => {
    if (!address) return;
    const { input, output } = pair.value;
    if (address !== (output === XOR.address ? input : output)) pair.value = { input: XOR.address, output: address };
  }
);

/** The chart elsewhere on the page follows the non-XOR output, or the input on a reverse trade. */
function setPair(input: string, output: string): void {
  if (input === output || ![input, output].every((id) => tokens.value.some((asset) => asset.address === id))) return;
  pair.value = { input, output };
  emit('select', output === XOR.address ? input : output);
}

/** Selecting the other side of the current pair reverses the trade in a single change. */
function chooseToken(side: 'input' | 'output', event: Event): void {
  const address = (event.target as HTMLSelectElement).value;
  const { input, output } = pair.value;
  if (side === 'input') setPair(address, address === output ? input : output);
  else setPair(address === input ? output : input, address);
}

const route = computed<PracticeRoute | null>(() => {
  const { input, output } = pair.value;
  if (
    !props.active ||
    input === output ||
    ![input, output].every((id) => tokens.value.some((asset) => asset.address === id))
  )
    return null;
  const inputPool = input === XOR.address ? null : props.readMarket(input);
  const outputPool = output === XOR.address ? null : props.readMarket(output);
  if ((!inputPool && input !== XOR.address) || (!outputPool && output !== XOR.address)) return null;
  return { inputPool, outputPool };
});
// Give the pair a full two weeks plus an indicator warm-up when available. Keep manual choices across pair changes.
const days = computed({
  get: () => {
    if (chosenDays.value !== null) return chosenDays.value;
    const pool = route.value?.outputPool;
    return !route.value?.inputPool && pool && isPracticeDai(pool.asset) && pool.timestamps.length >= 21 * 24 ? 14 : 7;
  },
  set: (value: (typeof QUANT_SESSION_DAYS)[number]) => {
    chosenDays.value = value;
  },
});
watch([() => props.study, route, amount, days, chosenRecipe], invalidate, { flush: 'sync' });
onBeforeUnmount(invalidate);

const inputSymbol = computed(() => route.value?.inputPool?.asset.symbol ?? XOR.symbol);
const sizes = computed(() => {
  try {
    return route.value ? practiceSizes(route.value.inputPool).orders : [];
  } catch {
    return [];
  }
});
const evidence = computed(() => quote.value ?? props.fees);

/** The study's direct pool fees are estimates. The reviewed quote covers the exact selected route. */
function compare(source: PracticeRoute, study: QuantLoopResult, reviewed: ResearchFeeSnapshot | null) {
  const fees = reviewed ?? props.fees;
  const reverse = !reviewed && !source.outputPool;
  return practiceComparison(
    source,
    days.value,
    amount.value,
    {
      networkFeeXor: (reverse ? fees?.sellNetworkFeeXor : fees?.networkFeeXor) ?? study.costs.networkFeeXor,
      swapFeePercent: (reverse ? fees?.sellSwapFeePercent : fees?.swapFeePercent) ?? study.costs.swapFeePercent,
      sellNetworkFeeXor: reverse ? fees?.networkFeeXor : fees?.sellNetworkFeeXor,
      sellSwapFeePercent: reverse ? fees?.swapFeePercent : fees?.sellSwapFeePercent,
      slippagePercent: study.costs.slippagePercent,
    },
    !!reviewed,
    !source.inputPool && source.outputPool && isPracticeDai(source.outputPool.asset) ? view.value : 'compare'
  );
}
const comparison = computed(() => {
  try {
    return route.value && props.study ? compare(route.value, props.study, quote.value) : null;
  } catch {
    return null;
  }
});
// Use the fixed pair default until the user picks a rule. A reversal cannot carry over an XOR-only position.
const selected = computed(() => {
  const rows = comparison.value?.rows;
  return rows?.find((row) => row.state.recipe === chosenRecipe.value) ?? rows?.[0];
});
const smartView = computed(() => view.value !== 'compare' && selected.value?.state.recipe === view.value);

/** Pair the simulated portfolio with the exact DAI closes from the same verified hourly window. */
const smartEquity = computed(() => {
  const pool = route.value?.outputPool;
  const row = selected.value;
  if (!smartView.value || !row || !pool) return [];
  const points: QuantEquityPoint[] = [];
  for (const point of row.replay.equity) {
    const index = (point.timestamp - pool.timestamps[0]) / 3_600_000;
    const close = pool.closeUnits[index];
    if (pool.timestamps[index] !== point.timestamp || !close) return [];
    points.push({ ...point, price: fromCodec(close.toString(), 36) });
  }
  return points;
});

/** Return to Smart without changing the pair, period or amount. */
function showSmart(): void {
  if (chosenRecipe.value !== null) chosenRecipe.value = STUDIO_SMART_RECIPE;
  comparing.value = false;
}

/** Count one admitting bid per purchase, even if all four policies would have accepted the offer. */
const smartCounts = computed(() =>
  (['recovery-range', 'recovery-swing', 'confirmed'] as const).map((id) => ({
    id,
    count: selected.value?.replay.fills.filter((fill) => fill.smartBid === id).length ?? 0,
  }))
);
// Counts describe whole fresh sessions, including any open inventory at its net exit mark.
const earlierOutcomes = computed(() => {
  const sessions = selected.value?.earlier ?? [];
  return {
    wins: sessions.filter((test) => test.net !== '0' && !test.net.startsWith('-')).length,
    losses: sessions.filter((test) => test.net.startsWith('-')).length,
    idle: sessions.filter((test) => !test.trades).length,
  };
});
const recipe = computed({
  get: () => selected.value?.state.recipe ?? 'dip',
  set: (id: StudioRecipeId) => {
    if (selected.value?.state.recipe !== id) chosenRecipe.value = id;
  },
});
// Both ends come from actual fills. The selected base might never have traded.
const buyRange = computed(() => {
  const row = selected.value;
  if (!row || !isDynamicPolicy(row.candidate.quotePolicy)) return null;
  let minimum = '';
  let maximum = '';
  for (const fill of row.replay.fills) {
    if (fill.side !== 'buy') continue;
    const input = new FPNumber(fill.input, 18);
    if (!minimum || input.lt(new FPNumber(minimum, 18))) minimum = fill.input;
    if (!maximum || input.gt(new FPNumber(maximum, 18))) maximum = fill.input;
  }
  return minimum ? { minimum, maximum } : null;
});
const buys = computed(() => selected.value?.replay.fills.filter((fill) => fill.side === 'buy').length ?? 0);
const finalBalance = computed(() => selected.value?.replay.equity.at(-1)?.value ?? '0');
/** Show the actual DAI quantity credited when only part of the position has a valid exit. */
const openPosition = computed(() => {
  const row = selected.value;
  if (!row || row.openAmount === '0') return '';
  const mark = row.replay.equity.at(-1)?.liquidation;
  const symbol = row.output.symbol;
  if (mark?.status === 'quoted' && mark.quotedDaiCodec)
    return t('bots.studio.positionPartial', {
      amount: row.openAmount,
      symbol,
      quoted: fromCodec(mark.quotedDaiCodec, row.output.decimals),
    });
  const unpriced = mark?.status === 'blocked' || mark?.status === 'unavailable';
  return t(unpriced ? 'bots.studio.positionUnpriced' : 'bots.studio.positionOpen', {
    amount: decimal(row.openAmount, 6),
    symbol,
  });
});
/** Include the net mark of any unsold tokens in both the table and the selected result. */
function netChange(row: PracticeRow): string {
  return new FPNumber(row.replay.equity.at(-1)!.value, 36).sub(new FPNumber(row.initialValue, 36)).toString();
}
const net = computed(() => (selected.value ? netChange(selected.value) : '0'));
const balanceOnly = ref(false);
const showBalance = computed(() => !!comparison.value?.xorDai && balanceOnly.value);

/** Only a flat XOR-funded replay can use its full portfolio value as an XOR balance. */
function heldXor(row: PracticeRow): string {
  return row.replay.xorBalance ?? row.replay.equity.at(-1)!.value;
}
// Studio links encode one XOR-funded output and cannot represent a reverse or cross-token order.
const studioLink = computed(() => {
  const row = selected.value;
  if (!row || row.input.address !== XOR.address) return null;
  return {
    name: PageNames.Bots,
    params: { section: 'discover' },
    query: { studio: encodeStudioLink(row.output.symbol, row.state) },
  };
});

const fields = [
  { id: 'trades', label: 'bots.quant.trades' },
  { id: 'fees', label: 'bots.networkFees' },
  { id: 'drop', label: 'bots.quant.drawdown' },
  { id: 'net', label: 'bots.netReturn' },
] as const;
type Field = (typeof fields)[number]['id'];
const sort = ref<{ id: Field; desc: boolean } | null>(null);

/** Never change the selected recipe or rank automatically when the user changes an input. */
function reorder(id: Field): void {
  sort.value = { id, desc: sort.value?.id === id ? !sort.value.desc : id === 'trades' || id === 'net' };
}

/** Sort by the actual values rather than the rounded text in the table. */
function fieldValue(row: PracticeRow, id: Field): FPNumber {
  if (id === 'fees') return new FPNumber(row.networkFees);
  if (id === 'net') return new FPNumber(showBalance.value ? heldXor(row) : row.replay.equity.at(-1)!.value, 36);
  return new FPNumber(id === 'trades' ? String(row.replay.trades) : row.replay.drawdownPercent);
}
const ordered = computed(() => {
  const rows = comparison.value?.rows ?? [];
  const paths = practiceTraces(rows);
  const choices = rows.map((row, i) => ({ row, path: paths[i] }));
  const current = sort.value;
  if (!current) return choices;
  return choices.sort((a, b) => {
    const x = fieldValue(a.row, current.id);
    const y = fieldValue(b.row, current.id);
    return x.eq(y) ? 0 : x.gt(y) === current.desc ? -1 : 1;
  });
});

const idea = (id: StudioRecipeId) => t('bots.studio.recipes.' + id + '.name');
/** Use the same member names in the overview and in individual historical fills. */
function bidName(id: SmartBid): string {
  return id === 'confirmed' ? idea('quiet-range') + ' + ' + idea('momentum-range') : idea(id);
}
const xor = (value: string) => t('bots.studio.units.xor', { value });
const tone = (value: string) => (new FPNumber(value, 36).isZero() ? '' : value.startsWith('-') ? 'loss' : 'gain');
/** Round presentation only. Sub-display amounts keep their significant digits. */
function decimal(value: string, precision: number): string {
  const exact = new FPNumber(value, 36);
  const rounded = exact.dp(precision, 4);
  return rounded.isZero() && !exact.isZero() ? exact.toLocaleString(36) : rounded.toLocaleString(precision, true);
}
const signed = (value: string, precision = 2) =>
  (new FPNumber(value, 36).isGtZero() ? '+' : '') + decimal(value, precision);
/** The application also supports language identifiers unknown to Intl. */
const locale = computed(() => {
  const code = language?.value?.replace('_', '-');
  try {
    return code && Intl.DateTimeFormat.supportedLocalesOf([code]).length ? code : undefined;
  } catch {
    return undefined;
  }
});
const fillFormat = computed(
  () =>
    new Intl.DateTimeFormat(locale.value, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'UTC',
      timeZoneName: 'short',
    })
);
const fillTime = (time: number) => fillFormat.value.format(time);
const date = (time: number) =>
  new Date(time).toLocaleDateString(locale.value, {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });

/** Reprice the selected pair on the first click. Only a second explicit click saves the displayed review. */
async function paper(): Promise<void> {
  const source = route.value;
  const study = props.study;
  const row = selected.value;
  if (!source || !study || !row || pending.value || props.busy) return;
  const asset = row.output;
  const isCurrent = () =>
    [source.inputPool, source.outputPool].every((pool) => !pool || props.readMarket(pool.asset.address) === pool);
  const name = t('bots.studio.botName', {
    idea: idea(row.state.recipe),
    symbol: row.input.address === XOR.address ? asset.symbol : row.input.symbol + ' → ' + asset.symbol,
  });
  const current = version;
  error.value = '';
  try {
    if (!isCurrent()) throw new Error('bots.errors.stale');
    const identity = quantDenomination(study);
    if (quote.value) {
      const payload = practicePaperPayload(
        asset,
        row,
        props.assets,
        name,
        quote.value,
        identity,
        days.value,
        Date.now()
      );
      invalidate();
      emit('paper', payload);
      return;
    }
    pending.value = true;
    const template = practiceTemplate(asset, row, props.assets, name, Date.now());
    const fees = await props.loadFees(template, { slippagePercent: template.policy.slippagePercent });
    if (current !== version || props.busy) return;
    if (!isCurrent()) throw new Error('bots.errors.stale');
    const priced = compare(source, study, fees).rows.find((item) => item.state.recipe === recipe.value)!;
    // Validate the repriced order before letting its fee assumptions replace the original comparison.
    practicePaperPayload(asset, priced, props.assets, name, fees, identity, days.value, Date.now());
    quote.value = fees;
    expiry = setTimeout(invalidate, Math.max(0, fees.expiresAt - Date.now()));
  } catch (reason) {
    if (current !== version) return;
    invalidate();
    error.value =
      reason instanceof Error && /^bots\.errors\.[\w-]+$/.test(reason.message) ? reason.message : 'bots.errors.quote';
  } finally {
    if (version === current) pending.value = false;
  }
}
</script>

<style scoped lang="scss">
.practice {
  container-type: inline-size;
  min-width: 0;
  margin-block: 24px 12px;
  padding-block-start: 20px;
  border-top: 1px solid var(--q-dark);
  color: var(--q-ink);
  font-size: 13px;
  line-height: 1.45;
  overflow-wrap: anywhere;
  h4,
  p,
  dl,
  dt,
  dd {
    margin: 0;
  }
  h4 {
    font-size: 18px;
    font-weight: 750;
    letter-spacing: -0.02em;
  }
  p,
  dt,
  footer {
    color: var(--q-muted);
  }
  select,
  button {
    font: inherit;
    color: inherit;
    cursor: pointer;
  }
  button {
    background: none;
    border: 0;
    padding: 0;
  }
  :is(select, button, a):focus-visible {
    outline: 2px solid var(--q-pink);
    outline-offset: 2px;
  }
}
.practice-heading,
.detail-heading,
.detail .net,
dl > div,
footer {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 4px 12px;
}
.practice-heading {
  align-items: center;
  gap: 16px;
  margin-bottom: 16px;
}
.controls {
  display: grid;
  grid-template-columns: #{'minmax(0, 1fr) 40px minmax(0, 1fr) minmax(0, 1fr)'};
  align-items: end;
  gap: 12px;
  label {
    display: grid;
    grid-template-columns: #{'minmax(0, 1fr)'};
    gap: 5px;
  }
}
.controls label,
.test-window {
  font-size: 12px;
  color: var(--q-muted);
}
.test-window {
  display: flex;
  align-items: center;
  gap: 10px;
}
.practice select {
  background-color: var(--q-surface);
  color: var(--q-ink);
  border: 1px solid var(--q-dark);
  border-radius: 10px;
  font-weight: 700;
  font-size: 14px;
  min-width: 0;
  height: 42px;
  padding-inline: 10px;
  transition: border-color 140ms ease;
  &:hover {
    border-color: var(--q-action);
  }
}
.test-window select {
  height: 36px;
  min-width: 78px;
}
.practice .reverse {
  display: grid;
  place-items: center;
  height: 42px;
  color: var(--q-action);
  border-radius: 50%;
  transition: background 140ms ease;
  &:hover {
    background: color-mix(in srgb, var(--q-pink) 10%, transparent);
  }
  svg {
    width: 20px;
    height: 20px;
    fill: none;
    stroke: currentcolor;
    stroke-linecap: round;
    stroke-linejoin: round;
    stroke-width: 1.8;
  }
}
.estimate,
.unavailable {
  margin-block: 12px 18px;
  color: var(--q-muted);
  font-size: 12px;
}
.estimate {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 4px 16px;
  font-variant-numeric: tabular-nums;
  bdi {
    color: var(--q-ink);
    font-size: 14px;
  }
  .observations {
    margin-inline-start: auto;
  }
  time::before {
    content: '· ';
  }
  time,
  strong {
    display: inline-block;
  }
}
.view-options {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 16px;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 16px;
}
.value-mode {
  display: flex;
  gap: 4px;
  button {
    border-radius: 10px;
    padding: 7px 12px;
    color: var(--q-muted);
    font-size: 12px;
    font-weight: 600;
    &[aria-pressed='true'] {
      color: var(--q-action);
      background: color-mix(in srgb, var(--q-pink) 10%, transparent);
    }
  }
}
.dynamic-range {
  margin: 12px 0;
  font-weight: 600;
}

.strategy-mode {
  box-sizing: border-box;
  max-width: 100%;
  border: 1px solid var(--q-dark);
  border-radius: 12px;
  padding: 3px;
  button {
    font-size: 14px;
    padding-inline: 18px;
    flex: 1 1 auto;
    min-height: 38px;
    min-width: 0;
    white-space: normal;
    overflow-wrap: anywhere;
  }
}
.workspace {
  display: grid;
  grid-template-columns: #{'minmax(0, 1.8fr) minmax(300px, 1fr)'};
  gap: 24px;
}
.automatic {
  grid-template-columns: #{'minmax(0, 1.25fr) minmax(300px, 1fr)'};
}
.smart-overview {
  h5 {
    margin: 0;
    font-size: 16px;
  }
  p {
    margin-block: 8px;
  }
  .bid-heading {
    margin-top: 18px;
    display: flex;
    justify-content: space-between;
    gap: 10px;
    font-size: 12px;
    color: var(--q-muted);
  }
  dl {
    margin: 6px 0 16px;
  }
  dl > div {
    border-top: 1px solid var(--q-dark);
    padding-block: 8px;
  }
  dt {
    color: var(--q-ink);
  }
  dd {
    font-weight: 700;
    font-variant-numeric: tabular-nums;
  }
}
.comparison {
  align-self: start;
  max-height: 820px;
  overflow-y: auto;
  scrollbar-width: thin;
  scroll-padding-top: 70px;
}
table {
  width: 100%;
  table-layout: fixed;
  border-spacing: 0;
  text-align: end;
  font-variant-numeric: tabular-nums;
}
th,
td {
  padding: 0 6px;
}
th:first-child {
  width: 33%;
  text-align: start;
}
thead {
  th {
    font-size: 12px;
    font-weight: 600;
    position: sticky;
    top: 0;
    background: var(--q-surface);
    z-index: 1;
    color: var(--q-muted);
    padding-block: 6px;
    &[aria-sort='ascending'],
    &[aria-sort='descending'] {
      color: var(--q-action);
    }
  }
  button {
    text-align: end;
    width: 100%;
    min-height: 32px;
  }
  span {
    font-size: 10px;
  }
}
tbody {
  tr {
    position: relative;
    cursor: pointer;
    transition: background 140ms ease;
  }
  td,
  th {
    border-bottom: 1px solid var(--q-dark);
    height: 42px;
  }
  th button {
    display: inline-block;
    width: 60%;
    vertical-align: middle;
    text-align: start;
    font-weight: 650;
    min-height: 34px;
  }
  tr:hover {
    background: color-mix(in srgb, var(--q-pink) 4%, transparent);
  }
  tr.chosen {
    background: color-mix(in srgb, var(--q-pink) 9%, transparent);
  }
  .chosen th {
    border-inline-start: 3px solid var(--q-pink);
  }
  .chosen th button {
    color: var(--q-action);
  }
}
.trace {
  display: inline-block;
  width: 38%;
  vertical-align: middle;
  fill: none;
  stroke: currentcolor;
  stroke-width: 2;
  .baseline {
    stroke: var(--q-muted);
    stroke-width: 1;
    opacity: 0.35;
  }
}
.gain {
  color: var(--q-action);
  font-weight: 700;
}
.loss {
  color: color-mix(in srgb, var(--s-color-status-info, #3263a8) 78%, var(--q-ink));
  font-weight: 700;
}
.detail {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 16px;
  padding-inline-start: 24px;
  border-inline-start: 1px solid var(--q-dark);
  min-width: 0;
}
.detail-heading {
  margin-bottom: 6px;
  bdi {
    display: inline-block;
    max-width: 100%;
  }
  strong {
    font-size: 16px;
  }
  a {
    color: var(--q-action);
    font-weight: 650;
    font-size: 12px;
  }
}
.detail .exit-check {
  margin-top: 6px;
}
.detail .period {
  margin-top: 16px;
  font-size: 12px;
}
.detail .net {
  align-items: center;
  font-weight: 650;
  strong {
    font-size: 22px;
  }
}
.detail dl {
  display: grid;
  gap: 6px;
  margin-top: 14px;
}
.detail dd {
  font-weight: 650;
}
.lot-status {
  display: block;
  color: var(--q-muted);
  font-weight: 500;
  font-size: 11px;
}
.detail .earlier {
  margin-top: 14px;
  font-variant-numeric: tabular-nums;
  font-size: 12px;
  .outcomes {
    padding-block: 4px 8px;
    border-bottom: 1px solid var(--q-dark);
    p {
      display: flex;
      justify-content: space-between;
      gap: 6px;
    }
    bdi {
      color: var(--q-ink);
      font-weight: 650;
      white-space: nowrap;
    }
  }
  dl {
    margin-top: 6px;
    max-height: 138px;
    overflow-y: auto;
    scrollbar-width: thin;
  }
  dd {
    text-align: end;
  }
}
meter {
  display: block;
  width: 100%;
  height: 8px;
  margin: 6px 0;
  background: none;
  border: 0;
  &::-webkit-meter-bar {
    border: 0;
    background: var(--q-dark);
  }
  &::-webkit-meter-optimum-value {
    background: var(--q-pink);
  }
  &::-moz-meter-bar {
    background: var(--q-pink);
  }
}
.limits,
.fills {
  margin-top: 8px;
  summary {
    color: var(--q-action);
    font-weight: 650;
    cursor: pointer;
    padding-block: 8px;
  }
  summary:focus-visible {
    outline: 2px solid var(--q-pink);
  }
}
.limits p {
  margin: 8px 0 16px;
  white-space: pre-line;
  line-height: 1.6;
  max-width: 85ch;
}
.fills {
  ol {
    list-style: none;
    padding: 0;
    margin: 0;
    max-height: 204px;
    overflow-y: auto;
    scrollbar-width: thin;
  }
  li {
    padding-block: 8px;
    border-top: 1px solid var(--q-dark);
    font-size: 12px;
  }
  time {
    margin-inline-start: 12px;
    color: var(--q-muted);
  }
  bdi,
  span {
    display: block;
  }
  bdi {
    margin-block: 3px;
    font-weight: 600;
  }
  span {
    color: var(--q-muted);
  }
}
.actions {
  p {
    margin-bottom: 8px;
    font-size: 12px;
  }
  .action {
    background: var(--q-action);
    color: var(--q-on-action);
    padding: 10px 18px;
    border-radius: 12px;
    font-weight: 700;
    width: 100%;
    min-height: 44px;
    transition: filter 140ms ease;
    &:hover {
      filter: brightness(1.08);
    }
    &:disabled {
      opacity: 0.6;
      cursor: wait;
    }
  }
}
footer {
  margin-top: 16px;
  justify-content: flex-start;
  font-size: 12px;
}
@container (max-width: 910px) {
  .workspace {
    grid-template-columns: #{'minmax(0, 1fr)'};
    gap: 16px;
  }
  .detail {
    border: 0;
    padding-inline-start: 0;
  }
  .comparison {
    max-height: 286px;
  }
  .estimate .observations {
    width: 100%;
  }
}
@container (max-width: 600px) {
  .trace {
    display: block;
    width: min(100%, 80px);
    margin-bottom: 4px;
  }
  .drop {
    display: none;
  }
  tbody th button {
    width: 100%;
  }
  td,
  th {
    padding-inline: 4px;
  }
  .comparison {
    font-size: 12px;
  }
  .controls {
    grid-template-columns: #{'minmax(0, 1fr) 40px minmax(0, 1fr)'};
    gap: 12px 4px;
    .order-size {
      grid-column: 1 / -1;
    }
    select {
      padding-inline: 6px;
    }
  }
}
@container (max-width: 400px) {
  .strategy-mode {
    width: 100%;
    button {
      padding-inline: 6px;
      font-size: 13px;
    }
  }
  .value-mode:not(.strategy-mode) {
    width: 100%;
    button {
      flex: 1 1 auto;
      min-height: 40px;
      min-width: 0;
      padding-inline: 6px;
    }
  }
  .fees {
    display: none;
  }
  th:first-child {
    width: 41%;
  }
  th.net {
    width: 34%;
  }
  .observations time {
    display: block;
    &::before {
      content: none;
    }
  }
}
@container (max-width: 245px) {
  .value-mode {
    flex-direction: column;
  }
  .controls {
    grid-template-columns: #{'minmax(0, 1fr) 40px'};
    .reverse {
      grid-area: 1 / 2 / span 2;
      align-self: center;
      transform: rotate(90deg);
    }
  }
  .comparison {
    font-size: 11px;
  }
}
@media (prefers-reduced-motion: reduce) {
  tbody tr,
  .actions .action,
  .practice .reverse,
  .practice select {
    transition: none;
  }
}
</style>
