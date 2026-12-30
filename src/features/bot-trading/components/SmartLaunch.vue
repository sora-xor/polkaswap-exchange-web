<template>
  <section class="launch" data-testid="smart-launch" :aria-labelledby="title" :aria-busy="preparing">
    <div class="launch-body">
      <div class="launch-info">
        <div class="launch-pair">
          <span class="coins" aria-hidden="true">
            <img :src="xorLogo" width="40" height="40" alt="" />
            <img v-if="token.symbol === DAI.symbol" :src="daiLogo" width="40" height="40" alt="" />
            <TokenLogo v-else :key="token.address" class="coin" :token="token as never" />
          </span>
          <h2 :id="title" dir="ltr">XOR / {{ token.symbol }}</h2>
          <span v-if="smart" class="launch-impact">{{
            t('bots.quant.consent.impact', { value: PAIR_IMPACT_PERCENT })
          }}</span>
        </div>
        <fieldset v-if="smart" class="launch-tokens" data-testid="smart-pair" :disabled="busy || preparing">
          <legend>{{ t('bots.smartPair.choose') }}</legend>
          <label
            v-for="asset in PAIR_ASSETS"
            :key="asset.address"
            :class="{ selected: asset === pair, unavailable: unavailable.includes(asset.address) }"
          >
            <input
              v-model="pair"
              type="radio"
              :name="group"
              :value="asset"
              :disabled="unavailable.includes(asset.address)"
            />
            <span dir="ltr">{{ asset.symbol }}</span>
          </label>
        </fieldset>
        <p :id="description" aria-live="polite">
          {{ smart ? t(intro, { symbol: token.symbol }) : t(`bots.studio.recipes.${recipe}.idea`) }}
        </p>
        <dl>
          <div>
            <dt>{{ t('bots.startFlow.capital') }}</dt>
            <dd>{{ QUANT_CAPITAL_XOR }} XOR</dd>
          </div>
          <div>
            <dt>{{ t('bots.feeBudget') }}</dt>
            <dd>{{ QUANT_FEE_BUDGET_XOR }} XOR</dd>
          </div>
          <div>
            <dt>{{ t(smart ? 'bots.studio.dynamicMaximum' : 'bots.tradeAmount') }}</dt>
            <dd>{{ amount }} XOR</dd>
          </div>
          <div>
            <dt>{{ t('bots.startFlow.duration') }}</dt>
            <dd>
              {{
                smart
                  ? t('bots.quant.consent.sessionDays', { count: days })
                  : t('bots.startFlow.durationHours', { count: 24 })
              }}
            </dd>
          </div>
        </dl>
        <form class="launch-actions" @submit.prevent="!busy && !preparing && !blocked && emit('review', recipe, token)">
          <label>
            <span>{{ t('bots.strategy') }}</span>
            <select
              v-model="recipe"
              data-testid="live-strategy"
              :aria-describedby="description"
              :disabled="busy || preparing"
            >
              <option v-for="id in LAUNCH_RECIPES" :key="id" :value="id">
                {{ t(launchNameKey(id)) }}
              </option>
            </select>
          </label>
          <button type="submit" class="primary" data-testid="smart-start" :disabled="busy || preparing || blocked">
            {{ t(preparing ? 'bots.quant.preparing' : 'bots.smartLaunch.start') }}
          </button>
          <button v-if="preparing" type="button" data-testid="smart-cancel" @click="emit('cancel')">
            {{ t('bots.startFlow.cancel') }}
          </button>
        </form>
        <p v-if="blocked" role="status" data-testid="smart-unavailable">
          {{ t('bots.playground.historyUnavailable') }}
        </p>
        <slot name="feedback" />
      </div>
      <QuantGlassArt class="launch-art" :active="preparing" />
    </div>
    <div class="launch-notes">
      <div>
        <p>{{ t('bots.liveNote') }} {{ t('bots.quant.steps.live.text') }}</p>
        <p v-if="smart">{{ t('bots.smartPair.risk') }}</p>
      </div>
      <details v-if="smart" class="launch-terms">
        <summary>{{ t('bots.tradingLimits') }}</summary>
        <p v-for="term in quoteTermKeys(policy)" :key="term" data-testid="smart-launch-term">
          {{ t(term) }}
        </p>
      </details>
    </div>
  </section>
</template>
<script setup lang="ts">
import { computed, ref, shallowRef, useId } from 'vue';
import { useTranslation } from '@/composables/useTranslation';
import xorLogo from '@/lib/soramitsu-ui/icons/icomoon/finance-XOR-16.svg?url';
import daiLogo from '@/assets/img/dai-coin.svg?url';
import { DAI } from '@/lib/substrate/sdk/assets/consts';
import TokenLogo from '@/lib/soraneo-wallet/src/components/TokenLogo.vue';
import QuantGlassArt from './quant/QuantGlassArt.vue';
import { QUANT_CAPITAL_XOR, QUANT_FEE_BUDGET_XOR } from '../quant-loop';
import {
  LAUNCH_RECIPES,
  LIVE_BASE,
  launchDays,
  launchNameKey,
  launchPairPolicy,
  type LaunchRecipeId,
} from '../smart-launch';
import { PAIR_SLOW_POLICY } from '../pair-rule';
import { PAIR_ASSETS, PAIR_IMPACT_PERCENT, PAIR_MAX_ORDER_XOR, PAIR_POLICY } from '../pair-policy';
import { quoteTermKeys } from '../quote-target';
import { STUDIO_SMART_RECIPE, normalizeStudioState, studioCandidate } from '../quant-studio';
import type { BotAsset } from '../types';

/** Choose a pair and a strategy, then request a review. Smart trades every listed token, the standard rules only DAI. */
const props = withDefaults(
  defineProps<{
    busy: boolean;
    preparing: boolean;
    /** Addresses of listed tokens that have no usable pool on this network now. */
    unavailable?: string[];
  }>(),
  { unavailable: () => [] }
);
const emit = defineEmits<{ review: [id: LaunchRecipeId, token: BotAsset]; cancel: [] }>();
const { t } = useTranslation();
const title = useId();
const description = useId();
const group = useId();
// Shallow, so that the choice stays the listed token itself: it is compared above and saved with the bot.
const pair = shallowRef<BotAsset>(PAIR_ASSETS[0]);
const recipe = ref<LaunchRecipeId>(STUDIO_SMART_RECIPE);
const policy = computed(() => launchPairPolicy(recipe.value));
const smart = computed(() => policy.value !== undefined);
const intro = computed(() => {
  if (policy.value === PAIR_POLICY) return 'bots.smartPair.intro';
  if (policy.value === PAIR_SLOW_POLICY) return 'bots.smartPair.slowIntro';
  return 'bots.smartPair.activeIntro';
});
const token = computed(() => (smart.value ? pair.value : PAIR_ASSETS[0]));
const blocked = computed(() => props.unavailable.includes(token.value.address));
const days = computed(() => launchDays(recipe.value));
const amount = computed(() =>
  smart.value
    ? PAIR_MAX_ORDER_XOR
    : studioCandidate(normalizeStudioState({ recipe: recipe.value, values: { amount: LIVE_BASE } })).amount
);

/** Reflect the user's explicit market change in the picker before requesting a new unsigned review. */
function reviewPair(asset: BotAsset): void {
  if (!PAIR_ASSETS.includes(asset) || props.unavailable.includes(asset.address)) return;
  recipe.value = STUDIO_SMART_RECIPE;
  pair.value = asset;
  emit('review', recipe.value, asset);
}

defineExpose({ reviewPair });
</script>
<style scoped lang="scss">
.launch {
  border-block: 1px solid var(--bot-border);
  overflow-wrap: anywhere;
  container-type: inline-size;
  .launch-body {
    display: grid;
    grid-template-columns: #{'minmax(0, 1.55fr) minmax(0, 1fr)'};
    align-items: center;
    gap: 24px;
    padding-block: 18px;
  }
  .launch-art {
    --glass-art-backdrop: var(--bot-surface);
    max-width: 390px;
    justify-self: center;
    margin-block: -18px;
  }
  .launch-info {
    display: grid;
    gap: 12px;
  }
  .launch-pair,
  .coins {
    display: flex;
    align-items: center;
  }
  .launch-pair {
    flex-wrap: wrap;
    gap: 8px 14px;
  }
  .launch-impact {
    margin-inline-start: auto;
    font-size: 14px;
    line-height: 1.5;
    color: var(--bot-muted);
  }
  .coins img {
    border-radius: 50%;
    background: var(--bot-surface);
    box-shadow: 0 0 0 2px var(--bot-surface);
  }
  .coins .coin {
    width: 40px;
    height: 40px;
    border-radius: 50%;
    background: var(--bot-surface);
    box-shadow: 0 0 0 2px var(--bot-surface);
    :deep(.asset-logo) {
      width: 100%;
      height: 100%;
    }
  }
  .coins > * + * {
    margin-inline-start: -8px;
  }
  .launch-tokens {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    min-width: 0;
    margin: 0;
    padding: 0;
    border: 0;
    legend {
      padding: 0;
      margin-bottom: 6px;
      font-size: 13px;
      line-height: 1.5;
      color: var(--bot-muted);
    }
    label {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-width: 72px;
      min-height: 44px;
      padding-inline: 16px;
      border: 1px solid var(--bot-border);
      border-radius: 12px;
      cursor: pointer;
    }
    label::after {
      content: none;
    }
    label span {
      font-size: 15px;
      font-weight: 600;
      color: inherit;
    }
    label.selected {
      border-color: var(--bot-accent);
      background: var(--bot-recess);
      box-shadow: inset 0 0 0 1px var(--bot-accent);
    }
    label:focus-within {
      outline: 2px solid var(--bot-accent);
      outline-offset: 3px;
    }
    input {
      position: absolute;
      opacity: 0;
      width: 1px;
      height: 1px;
    }
  }
  .launch-tokens:disabled label,
  .launch-tokens label.unavailable {
    cursor: default;
    opacity: 0.55;
  }
  h2 {
    font-size: clamp(24px, 3cqi, 32px);
    font-weight: 650;
    letter-spacing: -0.03em;
    line-height: 1.3;
  }
  .launch-info p {
    font-size: 16px;
    line-height: 1.5;
    max-width: 58ch;
  }
  dl {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 16px;
    margin: 4px 0;
  }
  dt,
  label span,
  .launch-notes {
    font-size: 13px;
    color: var(--bot-muted);
    line-height: 1.5;
  }
  dd {
    font-size: 16px;
    font-weight: 600;
    line-height: 1.4;
    margin: 4px 0 0;
  }
  .launch-info,
  dl > div {
    min-width: 0;
  }
  dl > div {
    display: flex;
    flex-direction: column;
    justify-content: space-between;
  }
  .launch-actions {
    display: grid;
    grid-template-columns: #{'repeat(2, minmax(0, 1fr))'};
    align-items: end;
    gap: 12px;
    min-width: 0;
  }
  label {
    position: relative;
    min-width: 0;
    display: grid;
    gap: 6px;
  }
  label::after {
    content: '';
    position: absolute;
    inset-inline-end: 18px;
    bottom: 21px;
    width: 8px;
    height: 8px;
    border: solid currentColor;
    border-width: 0 2px 2px 0;
    transform: rotate(45deg);
    pointer-events: none;
  }
  select,
  button {
    min-width: 0;
    width: 100%;
    min-height: 46px;
    border-radius: 12px;
    font: inherit;
    cursor: pointer;
  }
  select {
    color: inherit;
    background: var(--bot-recess);
    border: 1px solid var(--bot-border);
    padding-inline: 14px 42px;
    text-overflow: ellipsis;
    height: 46px;
    appearance: none;
  }
  button {
    font-weight: 600;
    padding: 12px;
    color: inherit;
    border: 1px solid var(--bot-border);
    background: transparent;
  }
  button.primary {
    background: var(--s-color-action-fill, #bf065f);
    color: var(--s-color-on-action, #fff);
    border-color: transparent;
  }
  button:disabled,
  select:disabled {
    cursor: default;
    opacity: 0.55;
  }
  button:focus-visible,
  select:focus-visible {
    outline: 2px solid var(--bot-accent);
    outline-offset: 3px;
  }
  .launch-notes {
    font-size: 12px;
    display: grid;
    gap: 6px;
    padding-bottom: 10px;
    p + p {
      margin-top: 4px;
    }
  }
  .launch-terms {
    summary {
      width: fit-content;
      padding-block: 6px;
      cursor: pointer;
      color: var(--bot-accent);
      font-weight: 600;
      &:focus-visible {
        outline: 2px solid currentColor;
        outline-offset: 3px;
      }
    }
    p {
      margin: 8px 0 16px;
      max-width: 84ch;
      line-height: 1.7;
    }
  }
  @media (min-width: 1001px) and (max-height: 820px) {
    .launch-info {
      gap: 8px;
    }
    .launch-info p {
      font-size: 14px;
      max-width: none;
    }
    .launch-body {
      padding-block: 12px;
    }
    .launch-art {
      max-width: 320px;
      margin-block: -12px;
    }
    .launch-notes {
      gap: 0;
      padding-bottom: 4px;
    }
  }
  @container (max-width: 920px) {
    dl {
      grid-template-columns: repeat(2, 1fr);
      gap: 12px;
    }
  }
  @container (max-width: 690px) {
    .launch-body {
      grid-template-columns: #{'minmax(0, 1fr)'};
      gap: 8px;
      padding-block: 8px 14px;
    }
    .launch-info {
      gap: 10px;
    }
    .launch-art {
      grid-row: 1;
      max-width: 225px;
      margin-block: -6px;
    }
    .launch-impact {
      font-size: 12px;
    }
    .launch-pair {
      gap: 6px 10px;
    }
    .coins img,
    .coins .coin {
      width: 32px;
      height: 32px;
    }
    .launch-info p {
      font-size: 14px;
    }
  }
  @container (max-width: 410px) {
    .launch-actions {
      grid-template-columns: #{'minmax(0, 1fr)'};
      gap: 10px;
    }
    .launch-impact {
      margin-inline-start: 0;
    }
  }
  @media (prefers-reduced-motion: no-preference) {
    button.primary {
      transition:
        transform 0.16s,
        filter 0.16s;
    }
    button.primary:hover:not(:disabled) {
      filter: brightness(0.93);
      transform: translateY(-1px);
    }
    button.primary:active:not(:disabled) {
      transform: translateY(1px);
    }
  }
}
</style>
