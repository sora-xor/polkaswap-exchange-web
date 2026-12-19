<template>
  <section class="launch" data-testid="smart-launch" :aria-labelledby="title" :aria-busy="preparing">
    <div class="launch-pair">
      <span class="coins" aria-hidden="true">
        <img :src="xorLogo" width="40" height="40" alt="" />
        <img :src="daiLogo" width="40" height="40" alt="" />
      </span>
      <h2 :id="title" dir="ltr">XOR / DAI</h2>
      <span v-if="smart" class="launch-impact">{{ t('bots.quant.consent.impact', { value: impactCeiling }) }}</span>
    </div>
    <div class="launch-body">
      <div class="launch-info">
        <p :id="description" aria-live="polite">
          {{ t(smart ? 'bots.smartLaunch.intro' : `bots.studio.recipes.${recipe}.idea`) }}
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
      </div>
      <form class="launch-actions" @submit.prevent="!busy && !preparing && emit('review', recipe)">
        <label>
          <span>{{ t('bots.strategy') }}</span>
          <select
            v-model="recipe"
            data-testid="live-strategy"
            :aria-describedby="description"
            :disabled="busy || preparing"
          >
            <option v-for="{ id } in LIVE_PRESETS" :key="id" :value="id">
              {{ t(`bots.studio.recipes.${id}.name`) }}
            </option>
          </select>
        </label>
        <button type="submit" class="primary" data-testid="smart-start" :disabled="busy || preparing">
          {{ t(preparing ? 'bots.quant.preparing' : 'bots.smartLaunch.start') }}
        </button>
        <button v-if="preparing" type="button" data-testid="smart-cancel" @click="emit('cancel')">
          {{ t('bots.startFlow.cancel') }}
        </button>
      </form>
    </div>
    <p class="launch-note">{{ t('bots.liveNote') }} {{ t('bots.quant.steps.live.text') }}</p>
    <template v-if="smart">
      <p class="launch-note">{{ t('bots.smartLaunch.risk') }} {{ t('bots.smartLaunch.depthRisk') }}</p>
      <p
        v-for="(term, index) in t('bots.studio.smartTwentyTwoTarget').split('\n\n')"
        :key="index"
        class="launch-note"
        data-testid="smart-launch-term"
      >
        {{ term }}
      </p>
      <p class="launch-note">{{ t('bots.studio.smartTenLiquidity') }} {{ t('bots.studio.smartElevenRisk') }}</p>
    </template>
  </section>
</template>
<script setup lang="ts">
import { computed, ref, useId } from 'vue';
import { useTranslation } from '@/composables/useTranslation';
import xorLogo from '@/lib/soramitsu-ui/icons/icomoon/finance-XOR-16.svg?url';
import daiLogo from '@/assets/img/dai-coin.svg?url';
import { QUANT_CAPITAL_XOR, QUANT_FEE_BUDGET_XOR } from '../quant-loop';
import { LIVE_BASE, LIVE_PRESETS, launchDays } from '../smart-launch';
import { fromCodec } from '../amounts';
import { SMART_SALE_LIMIT_BPS } from '../quote-target';
import { STUDIO_SMART_RECIPE, normalizeStudioState, studioCandidate, type StudioRecipeId } from '../quant-studio';

defineProps<{ busy: boolean; preparing: boolean }>();
const emit = defineEmits<{ review: [id: StudioRecipeId]; cancel: [] }>();
const { t } = useTranslation();
const title = useId();
const description = useId();
const recipe = ref<StudioRecipeId>(STUDIO_SMART_RECIPE);
const smart = computed(() => recipe.value === STUDIO_SMART_RECIPE);
// The pre-quote card shows the outer ceiling. The wallet review also shows the actual buy limit.
const impactCeiling = fromCodec(SMART_SALE_LIMIT_BPS.toString(), 2);
const days = computed(() => launchDays(recipe.value));
const amount = computed(
  () => studioCandidate(normalizeStudioState({ recipe: recipe.value, values: { amount: LIVE_BASE } })).amount
);
</script>
<style scoped lang="scss">
.launch {
  padding: 26px 0 24px;
  border-block: 1px solid var(--bot-border);
  margin-block: 12px 20px;
  overflow-wrap: anywhere;
  container-type: inline-size;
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
  .coins img + img {
    margin-inline-start: -8px;
  }
  h2 {
    font-size: 24px;
    font-weight: 650;
    letter-spacing: -0.03em;
    line-height: 1.3;
  }
  .launch-body {
    display: grid;
    grid-template-columns: 1fr 32%;
    gap: 32px;
    margin: 16px 0 22px;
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
    margin: 20px 0 0;
  }
  dt,
  label span,
  .launch-note {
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
    align-content: end;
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
    background: var(--s-color-theme-accent, #d52685);
    color: #fff;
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
  .launch-note + .launch-note {
    margin-top: 4px;
  }
  @container (max-width: 760px) {
    .launch-body {
      grid-template-columns: 1fr;
      gap: 18px;
    }
    .launch-actions {
      grid-template-columns: repeat(2, 1fr);
      align-items: end;
    }
  }
  @container (max-width: 490px) {
    .launch-impact {
      width: 100%;
      font-size: 13px;
    }
    .launch-actions {
      grid-template-columns: 1fr;
    }
    dl {
      grid-template-columns: repeat(2, 1fr);
    }
    .launch-info p {
      font-size: 15px;
    }
    .launch-body {
      margin-bottom: 14px;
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
