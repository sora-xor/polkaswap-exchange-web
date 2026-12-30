<template>
  <section class="smart" :aria-labelledby="titleId" data-testid="quant-smart-simulation">
    <header>
      <h3 :id="titleId">
        {{ t('bots.quant.smartSimulation.title') }} <bdi>{{ study.pair }}</bdi>
      </h3>
      <span class="version">{{ study.strategy }}</span>
      <span v-if="!study.qualified" class="status">{{ t('bots.quant.atlas.rejected') }}</span>
    </header>
    <div class="conditions">
      <time :datetime="study.through">{{ t('bots.quant.smartSimulation.through', { date: through }) }}</time>
      <span>{{
        t('bots.quant.smartSimulation.delay', { min: study.minDelaySeconds, max: study.maxDelayMinutes })
      }}</span>
    </div>
    <div class="books">
      <section v-for="{ key, book, label } in books" :key="key" :data-testid="'smart-' + key">
        <h4>{{ label }}</h4>
        <div class="net">
          <span>{{ t('bots.quant.smartSimulation.cash') }}</span>
          <strong :class="sign(book.returnPercent)" dir="ltr">{{ decimal(book.returnPercent, 4, true) }}%</strong>
          <bdi dir="ltr">{{ decimal(book.meanCashXor, 6, true) }} XOR</bdi>
        </div>
        <dl>
          <div>
            <dt>{{ t('bots.quant.trades') }}</dt>
            <dd>{{ book.fills.toLocaleString(locale) }}</dd>
          </div>
          <div>
            <dt>{{ t('bots.quant.smartSimulation.cycles') }}</dt>
            <dd>{{ book.cycles.toLocaleString(locale) }}</dd>
          </div>
          <div>
            <dt>{{ t('bots.quant.smartSimulation.idle') }}</dt>
            <dd dir="ltr">{{ book.idle.toLocaleString(locale) }} / {{ book.accepted.toLocaleString(locale) }}</dd>
          </div>
          <div>
            <dt>{{ t('bots.quant.smartSimulation.failures') }}</dt>
            <dd>{{ book.failures.toLocaleString(locale) }}</dd>
          </div>
          <div>
            <dt>{{ t('bots.quant.smartSimulation.cost') }}</dt>
            <dd dir="ltr">{{ decimal(book.meanFeesXor, 6) }} XOR</dd>
          </div>
          <div>
            <dt>{{ t('bots.discovery.maxDrawdown') }}</dt>
            <dd dir="ltr">{{ decimal(book.drawdownPercent, 2) }}%</dd>
          </div>
          <div>
            <dt>{{ t('bots.quant.smartSimulation.open') }}</dt>
            <dd>{{ book.open.toLocaleString(locale) }}</dd>
          </div>
          <div>
            <dt>{{ t('bridgeTransaction.statuses.pending') }}</dt>
            <dd>{{ book.pending.toLocaleString(locale) }}</dd>
          </div>
        </dl>
      </section>
    </div>
    <footer>
      <p>
        {{
          t('bots.quant.smartSimulation.sample', {
            sessions: study.ordinary.paths.toLocaleString(locale),
            days: study.sessionHours / 24,
            capital: study.capitalXor,
            approved: study.ordinary.accepted.toLocaleString(locale),
          })
        }}
        {{ t('bots.quant.smartSimulation.scope', { scenarios: study.scenarios, starts: study.starts }) }}
      </p>
      <p>{{ t('bots.quant.smartSimulation.liquidity') }}</p>
    </footer>
  </section>
</template>

<script setup lang="ts">
import { computed, useId } from 'vue';
import { useTranslation } from '@/composables/useTranslation';
import study from '@/features/bot-trading/smart-simulation.json';
import { FPNumber } from '@/lib/substrate/math';

/** Pinned development replay for XOR/DAI. Only the locale follows the live scanner. */
const props = defineProps<{ locale?: string }>();
const titleId = useId();
const { t } = useTranslation();
const through = computed(() =>
  new Date(study.through).toLocaleString(props.locale, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: 'UTC',
    timeZoneName: 'short',
  })
);
const books = computed(() => [
  { key: 'ordinary', book: study.ordinary, label: t('bots.quant.smartSimulation.ordinary') },
  { key: 'carry', book: study.carry, label: t('bots.quant.smartSimulation.carry') },
]);

/** Zero and losses must never inherit gain styling. */
function sign(raw: string) {
  return raw.startsWith('+') ? 'gain' : raw.startsWith('-') ? 'loss' : '';
}

/** Preserve the precision of the verified figures when localizing their decimal mark. */
function decimal(raw: string, digits: number, signed = false): string {
  const amount = new FPNumber(raw);
  return (signed && amount.isGtZero() ? '+' : '') + amount.toLocaleString(digits, true);
}
</script>

<style scoped lang="scss">
.smart {
  container: smart / inline-size;
  color: var(--q-ink);
  font-variant-numeric: tabular-nums;
  line-height: 1.45;
  overflow-wrap: anywhere;
}
header,
.conditions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px 12px;
}
h3,
h4,
p,
dl,
dd {
  margin: 0;
}
h3 {
  font-size: 16px;
  font-weight: 800;
  bdi {
    display: inline-block;
    color: var(--q-pink);
    padding: 2px 8px;
    border: 1px solid var(--q-border);
    border-radius: 12px;
    font: 600 11px var(--q-mono);
    vertical-align: middle;
  }
}
.version,
.conditions,
.status {
  font: 12px/1.45 var(--q-mono);
}
.version,
.conditions,
footer,
dt,
.net span {
  color: var(--q-muted);
}
.status {
  margin-inline-start: auto;
  background: color-mix(in srgb, var(--q-muted) 9%, transparent);
  border-radius: 5px;
  padding: 3px 8px;
}
.conditions {
  justify-content: space-between;
  margin-block-start: -4px;
}
.books {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  border-block: 1px solid var(--q-border);
  > section {
    padding: 15px 0;
    min-width: 0;
  }
  > section:first-child {
    padding-inline-end: 20px;
  }
  > section + section {
    padding-inline-start: 20px;
    border-inline-start: 1px solid var(--q-border);
  }
}
h4 {
  font-size: 14px;
}
.net {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 0 12px;
  margin-block: 5px 14px;
  font: 13px/1.4 var(--q-mono);
  span {
    flex-basis: 100%;
    font-size: 11px;
  }
  strong {
    font-size: clamp(21px, 2.6cqi, 30px);
    font-weight: 700;
    letter-spacing: -0.035em;
  }
  .gain {
    color: var(--q-positive);
  }
  .loss {
    color: var(--q-negative);
  }
}
dl {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px 16px;
  font-size: 12px;
  > div {
    display: flex;
    align-items: baseline;
    flex-wrap: wrap;
    justify-content: space-between;
    gap: 1px 6px;
    border-block-start: 1px solid var(--q-border);
    padding-block-start: 7px;
  }
}
dd {
  font: 600 12px/1.45 var(--q-mono);
}
footer {
  font-size: 12px;
}
footer p + p {
  margin-block-start: 4px;
}
@container smart (max-width: 900px) {
  dl > div {
    display: grid;
    align-content: space-between;
  }
}
@container smart (max-width: 640px) {
  .books {
    grid-template-columns: minmax(0, 1fr);
    > section:first-child {
      padding-inline-end: 0;
    }
    > section + section {
      padding-inline-start: 0;
      border-inline-start: none;
      border-block-start: 1px solid var(--q-border);
    }
  }
  .status {
    margin-inline-start: 0;
  }
}
</style>
