<template>
  <section
    class="quant"
    :class="{ 'quant--calm': calm }"
    :style="{ '--quant-motion': calm ? 'paused' : 'running' }"
    data-testid="quant-center"
    :aria-labelledby="titleId"
  >
    <header class="quant-heading" :class="{ 'quant-heading--running': running }">
      <div class="quant-heading-copy">
        <h2 :id="titleId" class="quant-title">{{ t('bots.quant.title') }}</h2>
        <p>{{ t('bots.simpleSetup.previewNote') }}</p>
      </div>
      <div class="quant-meta">
        <p v-if="loop.status.value !== 'done'" class="quant-status" data-testid="quant-status" role="status">
          <i :class="['quant-pulse', loop.status.value]" aria-hidden="true" />{{ statusText }}
          <button
            v-if="loop.status.value === 'error'"
            type="button"
            class="quant-link"
            data-testid="quant-retry"
            @click="loop.start()"
          >
            {{ t('bots.quant.retry') }}
          </button>
        </p>
        <time v-else-if="result" data-testid="quant-close" :datetime="new Date(result.archive.endAt).toISOString()">
          {{ formatClose(result.archive.endAt) }}
        </time>
        <slot name="availability" />
      </div>
      <div v-if="selected" class="quant-tabs" role="tablist" :aria-label="t('bots.quant.equity.title')">
        <button
          v-for="{ market, preview, change, direction, label, endpoint } in previews"
          :key="market.asset.address"
          type="button"
          role="tab"
          :title="label"
          :aria-label="label"
          :aria-controls="`${titleId}-charts`"
          :aria-selected="selected.asset.address === market.asset.address"
          :data-testid="`quant-tab-${market.asset.symbol}`"
          @click="selectedAddress = market.asset.address"
        >
          <span class="market-quote">
            <bdi>{{ market.asset.symbol }}</bdi>
            <bdi class="market-change" :class="direction" dir="ltr">{{ change }}</bdi>
          </span>
          <svg
            v-if="preview"
            class="market-preview"
            :class="direction"
            viewBox="-2 -5 67 30"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <title>{{ label }}</title>
            <defs>
              <marker :id="endpoint" markerUnits="userSpaceOnUse" markerWidth="10" markerHeight="10" refX="5" refY="5">
                <circle cx="5" cy="5" r="4.7" fill="currentColor" opacity=".22" />
                <circle cx="5" cy="5" r="2.7" fill="currentColor" stroke="var(--q-panel)" stroke-width=".9" />
              </marker>
            </defs>
            <path :d="preview + ' V23 H0 Z'" fill="currentColor" opacity=".12" />
            <path
              :d="preview"
              :marker-end="`url(#${endpoint})`"
              stroke="currentColor"
              stroke-width="1.6"
              stroke-linejoin="round"
              fill="none"
            />
          </svg>
        </button>
      </div>
      <div
        v-if="running"
        class="quant-progress"
        role="progressbar"
        aria-valuemin="0"
        aria-valuemax="100"
        :aria-valuenow="Math.round(progressFraction * 100)"
        :aria-label="t('bots.quant.progress')"
      >
        <span :style="{ transform: `scaleX(${Math.max(0.02, progressFraction)})` }" />
      </div>
    </header>

    <div
      v-if="running || selected?.walkForward"
      :id="`${titleId}-charts`"
      class="quant-grid"
      :aria-busy="running"
      :role="selected ? 'tabpanel' : undefined"
      :aria-label="selected?.asset.symbol"
    >
      <section
        v-if="running || sells.length || screenOutcomes"
        class="quant-panel quant-distribution"
        :aria-labelledby="`${titleId}-lattice`"
      >
        <header class="quant-panel-heading">
          <h3 :id="`${titleId}-lattice`">
            {{ t(screenOutcomes ? 'chartStatistics.distribution' : 'bots.quant.lattice.title') }}
          </h3>
          <span v-if="screenOutcomes">{{ t('bots.studio.outcomes.second') }} · {{ t('bots.netReturn') }}</span>
          <span v-else-if="selected">{{ selected.asset.symbol }} · {{ latticeSummary }}</span>
          <div
            v-if="sells.length && selectedAtlas"
            role="group"
            class="distribution-mode"
            :aria-label="t('chartStatistics.distribution')"
          >
            <button
              type="button"
              data-testid="show-sales"
              :aria-pressed="!showCandidates"
              @click="showCandidates = false"
            >
              {{ t('bots.studio.chart.sells') }}
            </button>
            <button
              type="button"
              data-testid="show-candidates"
              :aria-pressed="showCandidates"
              @click="showCandidates = true"
            >
              {{ t('bots.research.filters.all') }}
            </button>
          </div>
        </header>
        <QuantLattice
          ref="lattice"
          :fills="selected?.walkForward?.fills ?? emptyFills"
          :scanning="running"
          :progress="running ? loop.progress.value : null"
          :paused="calm"
          :outcomes="screenOutcomes"
          :locale="locale"
          @highlight="highlight = $event"
        />
        <button
          v-if="highlight"
          class="quant-linked"
          data-testid="quant-linked"
          :aria-controls="screenOutcomes ? `${titleId}-strategies` : `${titleId}-performance`"
          type="button"
          @click="inspectRange"
        >
          <span dir="ltr">{{ highlight.label }}</span>
          {{ t(screenOutcomes ? 'bots.quant.mesh.title' : 'bots.quant.equity.title') }}
          <b>{{ number(highlight.rows.length) }}</b>
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2v12m-5-5 5 5 5-5" /></svg>
        </button>
        <p v-if="sells.length && !screenOutcomes" class="quant-caption">{{ t('bots.quant.lattice.caption') }}</p>
      </section>
      <section
        v-if="selected?.walkForward"
        :id="`${titleId}-performance`"
        ref="performancePanel"
        tabindex="-1"
        class="quant-panel quant-performance"
        :aria-label="t('bots.quant.equity.title')"
      >
        <QuantStudySummary
          :key="selected.asset.address"
          :market="selected"
          :closes="selectedCloses"
          :highlight="screenOutcomes ? null : highlight"
          @clear-highlight="clearHighlight"
          :locale="locale"
          :paused="calm"
        />
        <p class="quant-caption">{{ t('bots.quant.equity.caption', { symbol: selected.asset.symbol }) }}</p>
      </section>
      <QuantSmartSimulation
        v-if="selected?.walkForward && isPracticeDai(selected.asset)"
        class="quant-panel"
        :locale="locale"
      />
      <section v-if="selectedAtlas" class="quant-panel quant-landscape" :aria-label="t('bots.studio.landscape.title')">
        <QuantRidges :key="selectedAtlas.market" :atlas="selectedAtlas" :locale="locale" :paused="calm" />
      </section>
      <section
        v-if="selectedAtlas"
        :id="`${titleId}-strategies`"
        ref="strategyPanel"
        tabindex="-1"
        class="quant-panel quant-mesh"
        :aria-labelledby="`${titleId}-mesh`"
      >
        <header class="quant-panel-heading">
          <h3 :id="`${titleId}-mesh`">{{ t('bots.quant.mesh.title') }}</h3>
          <span v-if="selectedAtlas">{{ selectedAtlas.market }} · {{ meshSummary }}</span>
        </header>
        <QuantAtlasMap
          ref="strategyMap"
          :atlas="selectedAtlas"
          :highlight="screenOutcomes ? highlight : null"
          @clear-highlight="clearHighlight"
          :locale="locale"
          :aria-label="t('bots.quant.mesh.title')"
          :paused="calm"
        />
      </section>
    </div>
    <p v-if="result" class="quant-disclaimer" data-testid="quant-disclaimer">
      {{
        t('bots.quant.disclaimer', {
          start: formatDate(result.archive.startAt),
          end: formatDate(result.archive.endAt),
          fee: Number(result.costs.networkFeeXor).toFixed(4),
          swap: String(Number(result.costs.swapFeePercent)),
        })
      }}
    </p>

    <!-- Session controls and setup stay mounted through loading, retries and market changes. -->
    <div v-if="$slots.default" ref="setupPanel" class="quant-setup">
      <slot />
    </div>

    <section v-if="banner" class="quant-banner" data-testid="quant-banner" role="status">
      <span class="quant-banner-dot" aria-hidden="true" />
      <div class="quant-banner-copy">
        <strong>{{ t('bots.quant.banner.title', { symbol: banner.symbol }) }}</strong>
        <span v-if="banner.gauge">
          {{
            t('bots.quant.banner.detail', {
              value: banner.gauge.text,
              window: banner.gauge.window,
              threshold: `${banner.gauge.threshold}%`,
            })
          }}
        </span>
      </div>
      <div class="quant-actions">
        <button
          type="button"
          class="quant-primary"
          data-testid="quant-banner-live"
          :disabled="busy || !!preparing"
          @click="banner.start()"
        >
          {{ t('bots.quant.goLive') }}
        </button>
        <button type="button" class="quant-link" data-testid="quant-banner-swap" @click="emit('swap', banner.address)">
          {{ t('bots.quant.swap', { symbol: banner.symbol }) }} ↗
        </button>
      </div>
    </section>

    <section v-if="result" class="quant-panel quant-radar" :aria-labelledby="`${titleId}-radar`">
      <header class="quant-panel-heading">
        <h3 :id="`${titleId}-radar`">{{ t('bots.quant.radar.title') }}</h3>
      </header>
      <p v-if="deployMarkets.length || liveMarkets.length" class="quant-caption">
        {{ t('bots.quant.steps.paper.text') }}
      </p>
      <ul v-if="deployMarkets.length || liveMarkets.length" class="quant-markets">
        <li
          v-for="market in deployMarkets"
          :key="market.asset.address"
          class="quant-market quant-market--deploy"
          :data-testid="`quant-market-${market.asset.symbol}`"
        >
          <header class="quant-market-heading">
            <span class="quant-token" aria-hidden="true">{{ market.asset.symbol.slice(0, 1) }}</span>
            <h4>{{ market.asset.symbol }}</h4>
            <span class="quant-badge deploy">{{ t('bots.quant.marketStatus.deploy') }}</span>
          </header>
          <section
            v-if="market.walkForward"
            class="quant-test"
            :aria-labelledby="`${titleId}-test-${market.asset.symbol}`"
            :data-testid="`quant-test-${market.asset.symbol}`"
          >
            <h5 :id="`${titleId}-test-${market.asset.symbol}`" class="quant-block-title">
              {{ testPeriod(market) }}
            </h5>
            <div class="quant-test-main">
              <span class="quant-test-label">{{ t('bots.quant.test.bot') }}</span>
              <strong
                class="quant-number"
                :class="tone(market.walkForward.returnPercent)"
                :data-testid="`quant-return-${market.asset.symbol}`"
                >{{ signed(market.walkForward.returnPercent) }}</strong
              >
              <span class="quant-test-growth" :data-testid="`quant-growth-${market.asset.symbol}`">{{
                growthText(market)
              }}</span>
            </div>
            <dl class="quant-stats">
              <div class="quant-stat">
                <dt>{{ t('bots.quant.test.hold', { symbol: market.asset.symbol }) }}</dt>
                <dd class="quant-number" :data-testid="`quant-hold-${market.asset.symbol}`">
                  {{ signed(market.walkForward.priceChangePercent) }}
                </dd>
              </div>
              <div class="quant-stat">
                <dt>{{ t('bots.quant.drawdown') }}</dt>
                <dd class="quant-number">{{ unsigned(market.walkForward.drawdownPercent) }}</dd>
              </div>
              <div class="quant-stat">
                <dt>{{ t('bots.quant.trades') }}</dt>
                <dd>{{ market.walkForward.trades }}</dd>
              </div>
            </dl>
            <p class="quant-test-note" :data-testid="`quant-unit-${market.asset.symbol}`">{{ unitNote(market) }}</p>
          </section>
          <section
            v-if="signalFor(market)?.source === 'live'"
            class="quant-now"
            :class="{ 'quant-now--gauge': gaugeFor(market) }"
            :aria-labelledby="`${titleId}-now-${market.asset.symbol}`"
          >
            <QuantGauge
              v-if="gaugeFor(market)"
              class="quant-gauge"
              :value="gaugeFor(market)!.value"
              :threshold="gaugeFor(market)!.threshold"
              :exit="gaugeFor(market)!.exit"
              :state="signalFor(market)?.state ?? 'unavailable'"
              :value-text="gaugeFor(market)!.text"
              :label="t('bots.quant.fromMean', { window: gaugeFor(market)!.window })"
              :aria-label="gaugeFor(market)!.aria"
            />
            <div class="quant-now-copy">
              <h5 :id="`${titleId}-now-${market.asset.symbol}`" class="quant-block-title">
                {{ t('bots.quant.now.title') }}
              </h5>
              <p
                class="quant-signal"
                :class="signalFor(market)!.state"
                :data-testid="`quant-signal-${market.asset.symbol}`"
              >
                <strong>{{ t(`bots.quant.signal.${signalFor(market)!.state}`) }}</strong>
                <span>{{ nowText(market) }}</span>
              </p>
              <p class="quant-now-source">{{ signalSource(market) }}</p>
            </div>
          </section>
          <p v-else-if="signalFor(market)" class="quant-now-source">
            {{ t('bots.quant.now.unavailable') }} {{ signalSource(market) }}
          </p>
          <dl v-if="market.final" class="quant-rule" :aria-label="t('bots.quant.rule.label')">
            <div>
              <dt>{{ t('bots.quant.rule.buy', { amount: market.final.candidate.amount }) }}</dt>
              <dd v-for="(leaf, index) in market.final.candidate.rules.entry.conditions" :key="`entry-${index}`">
                {{ leafText(leaf) }}
              </dd>
            </div>
            <div v-if="market.final.candidate.rules.exit?.conditions.length">
              <dt>{{ t('bots.quant.rule.sell') }}</dt>
              <dd v-for="(leaf, index) in market.final.candidate.rules.exit.conditions" :key="`exit-${index}`">
                {{ leafText(leaf) }}
              </dd>
            </div>
          </dl>
          <ul class="quant-facts">
            <li
              v-if="market.walkForward?.cadence?.daysPerEpisode"
              class="quant-cadence"
              :data-testid="`quant-cadence-${market.asset.symbol}`"
            >
              {{ cadenceText(market) }}
            </li>
            <li>
              {{
                t('bots.quant.budget', {
                  total: capital,
                  amount: market.final?.candidate.amount ?? QUANT_AMOUNTS[0],
                  reserve: QUANT_FEE_BUDGET_XOR,
                })
              }}
            </li>
          </ul>
          <div class="quant-session" role="radiogroup" :aria-label="t('bots.quant.session.label')">
            <span class="quant-session-label">{{ t('bots.quant.session.label') }}</span>
            <button
              v-for="days in QUANT_SESSION_DAYS"
              :key="days"
              type="button"
              role="radio"
              :aria-checked="sessionDays === days"
              :data-testid="`quant-session-${market.asset.symbol}-${days}`"
              @click="sessionDays = days"
            >
              {{ t('bots.quant.session.option', { count: days }) }}
            </button>
          </div>
          <p class="quant-session-note" :data-testid="`quant-session-note-${market.asset.symbol}`">
            {{ sessionNote(market) }}
          </p>
          <p v-if="prepareError && prepareError.symbol === market.asset.symbol" class="quant-error" role="alert">
            {{ t(prepareError.message) }}
          </p>
          <div class="quant-actions">
            <button
              type="button"
              class="quant-secondary"
              :data-testid="`quant-paper-${market.asset.symbol}`"
              :disabled="busy || !!preparing"
              @click="prepare(market, 'paper')"
            >
              {{ t('bots.quant.paper') }}
            </button>
            <button
              type="button"
              class="quant-primary"
              :data-testid="`quant-live-${market.asset.symbol}`"
              :disabled="busy || !!preparing"
              @click="prepare(market, 'live')"
            >
              {{ preparing === `${market.asset.symbol}:live` ? t('bots.quant.preparing') : t('bots.quant.goLive') }}
            </button>
            <button
              type="button"
              class="quant-link"
              :data-testid="`quant-swap-${market.asset.symbol}`"
              @click="emit('swap', market.asset.address)"
            >
              {{ t('bots.quant.swap', { symbol: market.asset.symbol }) }} ↗
            </button>
          </div>
        </li>
        <li
          v-for="market in liveMarkets"
          :key="market.asset.address"
          class="quant-market quant-market--live"
          :data-testid="`quant-market-${market.asset.symbol}`"
        >
          <header class="quant-market-heading">
            <span class="quant-token" aria-hidden="true">{{ market.asset.symbol.slice(0, 1) }}</span>
            <h4>{{ market.asset.symbol }}</h4>
            <span class="quant-badge live">{{ t('bots.quant.marketStatus.live') }}</span>
          </header>
          <section
            class="quant-test quant-live"
            :aria-labelledby="`${titleId}-live-${market.asset.symbol}`"
            :data-testid="`quant-untested-${market.asset.symbol}`"
          >
            <h5 :id="`${titleId}-live-${market.asset.symbol}`" class="quant-block-title">
              {{ t('bots.quant.live.title') }}
            </h5>
            <p class="quant-live-pool" :data-testid="`quant-live-pool-${market.asset.symbol}`">
              {{
                t('bots.quant.live.pool', {
                  xor: poolAmount(market.depth.xor, true),
                  token: poolAmount(market.depth.token),
                  symbol: market.asset.symbol,
                })
              }}
            </p>
            <p class="quant-test-note">{{ t('bots.quant.live.note', { symbol: market.asset.symbol }) }}</p>
          </section>
          <section
            v-if="liveSignal(market)"
            class="quant-now"
            :class="{ 'quant-now--gauge': liveGauge(market) }"
            :aria-labelledby="`${titleId}-now-${market.asset.symbol}`"
          >
            <QuantGauge
              v-if="liveGauge(market)"
              class="quant-gauge"
              :value="liveGauge(market)!.value"
              :threshold="liveGauge(market)!.threshold"
              :exit="liveGauge(market)!.exit"
              :state="liveSignal(market)?.state ?? 'unavailable'"
              :value-text="liveGauge(market)!.text"
              :label="t('bots.quant.fromMean', { window: liveGauge(market)!.window })"
              :aria-label="liveGauge(market)!.aria"
            />
            <div class="quant-now-copy">
              <h5 :id="`${titleId}-now-${market.asset.symbol}`" class="quant-block-title">
                {{ t('bots.quant.now.title') }}
              </h5>
              <p
                class="quant-signal"
                :class="liveSignal(market)!.state"
                :data-testid="`quant-signal-${market.asset.symbol}`"
              >
                <strong>{{ t(`bots.quant.signal.${liveSignal(market)!.state}`) }}</strong>
                <span>{{ nowTextOf(liveSignal(market), liveRules(market), market.asset.symbol) }}</span>
              </p>
              <p class="quant-now-source">{{ sourceOf(liveSignal(market)) }}</p>
            </div>
          </section>
          <div class="quant-session" role="radiogroup" :aria-label="t('bots.quant.live.dip')">
            <span class="quant-session-label">{{ t('bots.quant.live.dip') }}</span>
            <button
              v-for="preset in QUANT_LIVE_PRESETS"
              :key="preset.id"
              type="button"
              role="radio"
              class="quant-number"
              :aria-checked="presetOf(market).id === preset.id"
              :data-testid="`quant-live-dip-${market.asset.symbol}-${preset.id}`"
              @click="livePresets = { ...livePresets, [market.asset.symbol]: preset.id }"
            >
              <!-- The label already says "drop", so the size reads without a minus sign. -->
              {{ `${Math.abs(preset.buy)}%` }}
            </button>
          </div>
          <dl v-if="liveRules(market)" class="quant-rule" :aria-label="t('bots.quant.rule.label')">
            <div>
              <dt>{{ t('bots.quant.rule.buy', { amount: livePlan(market)!.order }) }}</dt>
              <dd v-for="(leaf, leafIndex) in liveRules(market)!.entry.conditions" :key="`entry-${leafIndex}`">
                {{ leafText(leaf) }}
              </dd>
            </div>
            <div>
              <dt>{{ t('bots.quant.rule.sell') }}</dt>
              <dd v-for="(leaf, leafIndex) in liveRules(market)!.exit?.conditions ?? []" :key="`exit-${leafIndex}`">
                {{ leafText(leaf) }}
              </dd>
            </div>
          </dl>
          <ul class="quant-facts">
            <li :data-testid="`quant-live-budget-note-${market.asset.symbol}`">
              {{
                t('bots.quant.budget', {
                  total: QUANT_LIVE_BUDGET_XOR,
                  amount: livePlan(market)?.order ?? '—',
                  reserve: QUANT_LIVE_FEE_RESERVE_XOR,
                })
              }}
            </li>
            <li v-if="loop.fees.value" :data-testid="`quant-live-costs-${market.asset.symbol}`">
              {{
                t('bots.quant.live.costs', {
                  fee: Number(loop.fees.value.networkFeeXor).toFixed(2),
                  swap: String(Number(loop.fees.value.swapFeePercent)),
                })
              }}
            </li>
            <li v-if="livePlan(market)" :data-testid="`quant-live-round-trip-${market.asset.symbol}`">
              {{ t('bots.quant.live.roundTrip', { cost: livePlan(market)!.costPercent }) }}
            </li>
            <li :data-testid="`quant-live-break-even-${market.asset.symbol}`">
              {{ t('bots.quant.live.breakEven') }}
            </li>
          </ul>
          <div class="quant-session" role="radiogroup" :aria-label="t('bots.quant.session.label')">
            <span class="quant-session-label">{{ t('bots.quant.session.label') }}</span>
            <button
              v-for="days in QUANT_SESSION_DAYS"
              :key="days"
              type="button"
              role="radio"
              :aria-checked="sessionDays === days"
              :data-testid="`quant-session-${market.asset.symbol}-${days}`"
              @click="sessionDays = days"
            >
              {{ t('bots.quant.session.option', { count: days }) }}
            </button>
          </div>
          <p class="quant-session-note">{{ t('bots.quant.session.note') }}</p>
          <p v-if="market.stale" class="quant-session-note" :data-testid="`quant-live-stale-${market.asset.symbol}`">
            {{ t('bots.quant.now.unavailable') }}
          </p>
          <p v-if="prepareError && prepareError.symbol === market.asset.symbol" class="quant-error" role="alert">
            {{ t(prepareError.message) }}
          </p>
          <div class="quant-actions">
            <button
              type="button"
              class="quant-secondary"
              :data-testid="`quant-paper-${market.asset.symbol}`"
              :disabled="busy || !!preparing || !liveReady(market)"
              @click="prepareLive(market, 'paper')"
            >
              {{ t('bots.quant.paper') }}
            </button>
            <button
              type="button"
              class="quant-primary"
              :data-testid="`quant-live-${market.asset.symbol}`"
              :disabled="busy || !!preparing || !liveReady(market)"
              @click="prepareLive(market, 'live')"
            >
              {{ preparing === `${market.asset.symbol}:live` ? t('bots.quant.preparing') : t('bots.quant.goLive') }}
            </button>
            <button
              type="button"
              class="quant-link"
              :data-testid="`quant-swap-${market.asset.symbol}`"
              @click="emit('swap', market.asset.address)"
            >
              {{ t('bots.quant.swap', { symbol: market.asset.symbol }) }} ↗
            </button>
          </div>
        </li>
      </ul>
      <p v-else class="quant-empty">{{ t('bots.discovery.noQualified') }}</p>
      <div v-if="idleMarkets.length" class="quant-other">
        <h4 :id="`${titleId}-other`">{{ t('bots.quant.otherMarkets') }}</h4>
        <ul class="quant-idle" :aria-labelledby="`${titleId}-other`">
          <li
            v-for="market in idleMarkets"
            :key="market.asset.address"
            class="quant-idle-item"
            :class="`quant-idle-item--${market.status}`"
            :data-testid="`quant-market-${market.asset.symbol}`"
          >
            <span class="quant-token" aria-hidden="true">{{ market.asset.symbol.slice(0, 1) }}</span>
            <strong>{{ market.asset.symbol }}</strong>
            <span class="quant-badge" :class="market.status">{{ t(`bots.quant.marketStatus.${market.status}`) }}</span>
            <span class="quant-idle-note">
              {{
                market.status === 'thin'
                  ? t('bots.quant.thinNote', { depth: formatNumber(thinDepth(market)) })
                  : t('bots.quant.atlas.rejected')
              }}
            </span>
            <button
              v-if="market.status === 'watch'"
              type="button"
              class="quant-link"
              :data-testid="`quant-swap-${market.asset.symbol}`"
              @click="emit('swap', market.asset.address)"
            >
              {{ t('bots.quant.swap', { symbol: market.asset.symbol }) }} ↗
            </button>
          </li>
        </ul>
      </div>
    </section>
    <QuantPractice
      :study="result"
      :fees="loop.fees.value"
      :active="selected?.asset"
      :choices="practiceChoices"
      :assets="assets"
      :read-market="loop.practiceMarket"
      :load-fees="loadFees"
      :busy="busy || !!preparing"
      @select="selectedAddress = $event"
      @paper="emit('paper', $event)"
    />
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, toRef, useId, watch } from 'vue';
import { useTranslation } from '@/composables/useTranslation';
import { FPNumber } from '@/lib/substrate/math';
import { isPracticeDai } from '@/features/bot-trading/quant-practice';
import {
  QUANT_AMOUNTS,
  QUANT_CAPITAL_XOR,
  QUANT_FEE_BUDGET_XOR,
  type QuantFill,
  type QuantMarketResult,
} from '@/features/bot-trading/quant-loop';
import {
  createQuantBot,
  evaluateQuantSignal,
  quantDenomination,
  quantResearchSettings,
  quantResearchSnapshot,
  QUANT_SESSION_DAYS,
  type QuantDeployPayload,
  type QuantSignal,
} from '@/features/bot-trading/quant-deploy';
import {
  createQuantLiveBot,
  QUANT_LIVE_BUDGET_XOR,
  QUANT_LIVE_DEFAULT_PRESET,
  QUANT_LIVE_FEE_RESERVE_XOR,
  QUANT_LIVE_PRESETS,
  quantLiveCadence,
  quantLiveCandidate,
  quantLivePlan,
  quantLivePreset,
  quantLiveResearchSnapshot,
  quantLiveSettings,
  type QuantLiveMarket,
  type QuantLivePlan,
  type QuantLivePresetId,
} from '@/features/bot-trading/quant-live';
import { useQuantLoop } from '@/features/bot-trading/useQuantLoop';
import { pricePreview, studyCloses } from '@/features/bot-trading/quant-study-display';
import QuantStudySummary from './QuantStudySummary.vue';
import QuantSmartSimulation from './QuantSmartSimulation.vue';
import QuantRidges from './QuantRidges.vue';
import QuantGauge from './QuantGauge.vue';
import QuantLattice from './QuantLattice.vue';
import QuantAtlasMap from './QuantAtlasMap.vue';
import QuantPractice from './QuantPractice.vue';
import type { PlaygroundSettings } from '@/features/bot-trading/playground';
import type { ResearchFeeSnapshot, StudyFeeRead } from '@/features/bot-trading/research-fees';
import type { StrategyRules } from '@/features/bot-trading/strategy-rules';
import type { BotAsset, BotDefinition, BotHistory } from '@/features/bot-trading/types';

defineOptions({ name: 'QuantCommandCenter' });

/**
 * Show the selected market's historical charts before the ready-made trading controls. This view never
 * signs or saves: Go live and Paper trade emit reviewed templates that the page passes to the
 * existing funding review and consent flow; Swap asks the page to open the Swap form.
 */
const props = defineProps<{
  assets: BotAsset[];
  loadFees: StudyFeeRead;
  prepareStudyFees?: () => StudyFeeRead;
  loadHistory: (bot: BotDefinition, settings: PlaygroundSettings) => Promise<BotHistory>;
  busy: boolean;
}>();
const emit = defineEmits<{
  live: [payload: QuantDeployPayload];
  paper: [payload: QuantDeployPayload];
  swap: [assetAddress: string];
}>();

const { t, language } = useTranslation();
const titleId = useId();
const loop = useQuantLoop(toRef(props, 'assets'), {
  loadFees: props.loadFees,
  prepareStudyFees: props.prepareStudyFees,
  loadHistory: props.loadHistory,
});
const emptyFills: QuantFill[] = [];
const result = computed(() => loop.result.value);
const running = computed(() => ['idle', 'loading', 'fees', 'running'].includes(loop.status.value));
const setupPanel = ref<HTMLElement | null>(null);

/** Hold visible setup controls in place when a study adds or removes charts above them. */
async function preserveSetupPosition(): Promise<void> {
  const panel = setupPanel.value;
  const scroller = panel?.closest<HTMLElement>('.el-scrollbar__wrap');
  if (!panel || !scroller || scroller.scrollTop <= 0) return;
  const view = scroller.getBoundingClientRect();
  const before = panel.getBoundingClientRect();
  if (before.top >= view.bottom || before.bottom <= view.top) return;

  // Measure the remaining displacement after native scroll anchoring, before the next paint.
  await nextTick();
  if (panel !== setupPanel.value) return;
  const shift = panel.getBoundingClientRect().top - before.top;
  if (Math.abs(shift) >= 1) scroller.scrollTop += shift;
}
// A progress update can trigger scroll anchoring before the completed study is committed.
watch([loop.status, loop.progress, result], preserveSetupPosition, { flush: 'pre' });

const preparing = ref<string | null>(null);
const prepareError = ref<{ symbol: string; message: string } | null>(null);
const selectedAddress = ref('');
const capital = QUANT_CAPITAL_XOR;
/** Live session length chosen before review; the default covers the typical PSWAP unwind. */
const sessionDays = ref<(typeof QUANT_SESSION_DAYS)[number]>(7);

/**
 * Ambient motion is for arrival. After a minute without interaction the page settles:
 * infinite CSS animations pause and the mesh stops drawing frames, so a tab left open
 * for a multi-day bot session costs no continuous rendering. Any interaction wakes it.
 */
const IDLE_MS = 60_000;
const calm = ref(false);
let idleTimer: ReturnType<typeof setTimeout> | undefined;
let lastWake = 0;
const WAKE_EVENTS = ['pointermove', 'pointerdown', 'keydown', 'wheel', 'touchstart', 'scroll'] as const;
function wake(): void {
  const now = Date.now();
  if (!calm.value && now - lastWake < 500) return;
  lastWake = now;
  calm.value = false;
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => (calm.value = true), IDLE_MS);
}
onMounted(() => {
  if (loop.status.value === 'idle') void loop.start();
  wake();
  WAKE_EVENTS.forEach((type) => document.addEventListener(type, wake, { passive: true, capture: true }));
});
onBeforeUnmount(() => {
  clearTimeout(idleTimer);
  WAKE_EVENTS.forEach((type) => document.removeEventListener(type, wake, { capture: true }));
});

/** The app language as an Intl locale; unsupported or custom tags fall back to the browser default. */
const locale = computed(() => {
  const tag = (language?.value ?? '').replace('_', '-');
  try {
    return tag && Intl.DateTimeFormat.supportedLocalesOf([tag]).length ? tag : undefined;
  } catch {
    return undefined;
  }
});
const number = (value: number, digits = 0) =>
  value.toLocaleString(locale.value, { minimumFractionDigits: digits, maximumFractionDigits: digits });
const formatNumber = (value: number) => number(value, value < 10 ? 2 : 0);
const formatDate = (timestamp: number) =>
  new Date(timestamp).toLocaleDateString(locale.value, { month: 'short', day: 'numeric', timeZone: 'UTC' });
/** Show the exact verified close beside the available strategies, even when none qualify. */
const formatClose = (timestamp: number) =>
  new Date(timestamp).toLocaleString(locale.value, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'UTC',
    timeZoneName: 'short',
    hourCycle: 'h23',
  });
/** BigNumber ROUND_HALF_UP: 43.49 shows as 43.5, as the exact replay result rounds. */
const HALF_UP = 4;
/** Exact signed percent in the app language's decimal mark. Market previews preserve tiny moves. */
const signed = (value?: string, preserveSmall = false) => {
  if (value === undefined) return '—';
  const exact = new FPNumber(value);
  const digits = preserveSmall && !exact.isZero() && exact.dp(1, HALF_UP).isZero() ? 2 : 1;
  const rounded = exact.dp(digits, HALF_UP);
  const sign = rounded.isGtZero() ? '+' : rounded.isLtZero() ? '-' : '';
  return `${sign}${rounded.abs().toLocaleString(digits, true)}%`;
};
const unsigned = (value?: string) =>
  value === undefined ? '—' : `${new FPNumber(value).dp(1, HALF_UP).toLocaleString(1, true)}%`;
const tone = (value?: string) => (!value || Number(value) === 0 ? 'flat' : Number(value) > 0 ? 'up' : 'down');

const progressFraction = computed(() => {
  if (loop.status.value === 'done') return 1;
  const progress = loop.progress.value;
  return progress?.total ? Math.min(1, progress.completed / progress.total) : 0;
});

/** One plain sentence per research phase; the line is hidden once results are ready. */
const statusText = computed(() => {
  switch (loop.status.value) {
    case 'fees':
      return t('bots.quant.status.fees');
    case 'running':
      return t('bots.quant.status.running');
    case 'error':
      return t('bots.quant.status.error');
    default:
      return t('bots.quant.status.loading');
  }
});

const order = { deploy: 0, watch: 1, thin: 2 } as const;
/** Ready markets lead with the strongest test result; the rest follow by pool depth. */
const orderedMarkets = computed(() =>
  [...(result.value?.markets ?? [])].sort(
    (a, b) =>
      order[a.status] - order[b.status] ||
      (a.status === 'deploy'
        ? Number(b.walkForward?.returnPercent ?? 0) - Number(a.walkForward?.returnPercent ?? 0)
        : 0) ||
      b.medianXorDepth - a.medianXorDepth
  )
);
const deployMarkets = computed(() => orderedMarkets.value.filter((market) => market.status === 'deploy'));
/** Archive-thin markets whose pool is deep now: offered as untested live-only bots. */
const liveMarkets = computed(() =>
  orderedMarkets.value
    .filter((market) => market.status === 'thin')
    .map((market) => loop.live.value[market.asset.symbol])
    .filter((market): market is QuantLiveMarket => !!market)
);
const idleMarkets = computed(() =>
  orderedMarkets.value.filter(
    (market) => market.status !== 'deploy' && !(market.status === 'thin' && loop.live.value[market.asset.symbol])
  )
);
/** Pool depth for a thin market's note: the live pool when it was read, else the archive median. */
function thinDepth(market: QuantMarketResult): number {
  const live = loop.depths.value[market.asset.symbol]?.xor;
  return live !== undefined ? Number(live) : market.medianXorDepth;
}
const comparableMarkets = computed(() => orderedMarkets.value.filter((market) => market.walkForward));
const practiceChoices = computed(() => comparableMarkets.value.map((market) => market.asset));
const selected = computed(
  () =>
    comparableMarkets.value.find((market) => market.asset.address === selectedAddress.value) ??
    comparableMarkets.value.find(({ asset }) => isPracticeDai(asset) && props.assets.some(isPracticeDai)) ??
    comparableMarkets.value[0]
);
/** Keep all mini charts bound to the same verified test window as the selected study. */
const previews = computed(() =>
  comparableMarkets.value.map((market, index) => {
    const closes = studyCloses(market, loop.practiceMarket(market.asset.address));
    const value = market.walkForward!.priceChangePercent;
    const change = signed(value, true);
    const label = `${t('bots.quant.priceChange', { symbol: market.asset.symbol })} ${change} · ${testPeriod(market)}`;
    return {
      market,
      closes,
      preview: pricePreview(closes),
      change,
      direction: tone(value),
      label,
      endpoint: `${titleId}-close-${index}`,
    };
  })
);
const selectedCloses = computed(() => previews.value.find((item) => item.market === selected.value)?.closes);
/** Show only this market's strategies. The overall study counts include other markets and thin pools. */
const selectedAtlas = computed(
  () =>
    result.value?.atlas?.find((item) => item.market === selected.value?.asset.symbol && item.entries.length > 0) ?? null
);
const meshSummary = computed(() => {
  const entries = selectedAtlas.value?.entries ?? [];
  const passed = entries.filter((entry) => entry.robust).length;
  return t('bots.quant.mesh.summary', { robust: number(passed), killed: number(entries.length - passed) });
});
const sells = computed(() => selected.value?.walkForward?.fills.filter((fill) => fill.side === 'sell') ?? []);
// Lead with the full distribution even when a market had just one sale.
// Keep the user's comparison mode as they move between markets.
const showCandidates = ref(true);
const lattice = ref<InstanceType<typeof QuantLattice> | null>(null);
const strategyPanel = ref<HTMLElement | null>(null);
const strategyMap = ref<InstanceType<typeof QuantAtlasMap> | null>(null);
const performancePanel = ref<HTMLElement | null>(null);
const highlight = ref<{ label: string; rows: readonly number[] } | null>(null);

/** A range refers to one sample. Clear both views together when its source changes. */
function clearHighlight(): void {
  highlight.value = null;
  lattice.value?.clearBin?.();
}
watch([selected, selectedAtlas, showCandidates], clearHighlight);
/** The candidate distribution is also available when the study made no sales. */
const screenOutcomes = computed(() =>
  sells.value.length && !showCandidates.value ? undefined : selectedAtlas.value?.entries.map((entry) => entry.second)
);
/** Keep the board in place until the user requests the corresponding graph or timeline. */
async function inspectRange(): Promise<void> {
  if (screenOutcomes.value) {
    strategyMap.value?.showGraph?.();
    await nextTick();
  }
  const target = screenOutcomes.value ? strategyPanel.value : performancePanel.value;
  if (!target || !highlight.value) return;
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  target.focus({ preventScroll: true });
  const tall = target.clientHeight > window.innerHeight - 140;
  target.scrollIntoView({ behavior: reduced ? 'instant' : 'smooth', block: tall ? 'start' : 'center' });
}
const latticeSummary = computed(() => {
  const wins = sells.value.filter((fill) => Number(fill.pnlPercent) > 0).length;
  const losses = sells.value.filter((fill) => Number(fill.pnlPercent) < 0).length;
  return t('bots.quant.lattice.summary', { wins, losses });
});

const signalFor = (market: QuantMarketResult) => loop.signals.value[market.asset.symbol];
/** The strongest ready market whose exact rule is in its buy zone right now. */
const hotMarket = computed(
  () =>
    deployMarkets.value.find((market) => {
      const signal = signalFor(market);
      return signal?.source === 'live' && signal.state === 'entry';
    }) ?? null
);
/** A ready-made bot in its buy zone, or else a live-only market whose dip rule would buy now. */
const banner = computed(() => {
  const ready = hotMarket.value;
  if (ready)
    return {
      symbol: ready.asset.symbol,
      address: ready.asset.address,
      gauge: gaugeFor(ready),
      start: () => prepare(ready, 'live'),
    };
  const live = liveMarkets.value.find((market) => liveSignal(market)?.state === 'entry' && liveReady(market));
  return live
    ? {
        symbol: live.asset.symbol,
        address: live.asset.address,
        gauge: liveGauge(live),
        start: () => prepareLive(live, 'live'),
      }
    : null;
});
/** Frequency and holding time from the tests, so users expect rare, multi-day trades. */
function cadenceText(market: QuantMarketResult): string {
  const cadence = market.walkForward?.cadence;
  if (!cadence?.daysPerEpisode || !cadence.holdHours) return '';
  const hold =
    cadence.holdHours.max >= 48
      ? t('bots.quant.cadence.holdDays', {
          min: Math.max(1, Math.round(cadence.holdHours.min / 24)),
          max: Math.ceil(cadence.holdHours.max / 24),
        })
      : t('bots.quant.cadence.holdHours', { min: cadence.holdHours.min, max: cadence.holdHours.max });
  const parts = [t('bots.quant.cadence.every', { days: cadence.daysPerEpisode }), hold];
  if (cadence.lastEntryAt) parts.push(t('bots.quant.cadence.last', { date: formatDate(cadence.lastEntryAt) }));
  return parts.join(' · ');
}
function signalSource(market: QuantMarketResult): string {
  return sourceOf(signalFor(market));
}
/** "Checked Oct 13, 03:00 AM UTC": when the signal's close completed and where it came from. */
function sourceOf(signal: QuantSignal | undefined): string {
  if (!signal?.observedAt) return '';
  const when = new Date(signal.observedAt).toLocaleString(locale.value, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'UTC',
  });
  return t(signal.source === 'live' ? 'bots.quant.signalLive' : 'bots.quant.signalArchive', { time: `${when} UTC` });
}
/** Gauge data comes from the exact entry-rule evidence; exits share the same mean when possible. */
function gaugeFor(market: QuantMarketResult) {
  return gaugeOf(signalFor(market), market.final?.candidate.rules);
}
function gaugeOf(signal: QuantSignal | undefined, rules: StrategyRules | undefined) {
  const deviation = signal?.deviation;
  if (!deviation || !rules) return null;
  const exit = rules.exit?.conditions.find((leaf) => leaf.kind === 'deviation' && leaf.window === deviation.window);
  const value = Number(deviation.value);
  const text = signed(deviation.value);
  return {
    value,
    threshold: Number(deviation.threshold),
    exit: exit && 'threshold' in exit ? Number(exit.threshold) : null,
    window: deviation.window,
    text,
    aria: t('bots.quant.gaugeAria', {
      value: text,
      threshold: `${Number(deviation.threshold)}%`,
      window: deviation.window,
    }),
  };
}
/** Label the actual blind test period used for this market's results. */
function testPeriod(market: QuantMarketResult): string {
  const run = market.walkForward!;
  return t('bots.quant.test.title', {
    start: formatDate(run.startAt),
    end: formatDate(run.endAt),
    days: Math.round((run.endAt - run.startAt) / 86_400_000),
  });
}
/** "10 XOR became 14.35 XOR": the exact final value of the tested budget, in XOR. */
function growthText(market: QuantMarketResult): string {
  const last = market.walkForward?.equity.at(-1);
  if (!last) return '';
  return t('bots.quant.test.growth', {
    start: new FPNumber(capital).toLocaleString(0),
    end: new FPNumber(last.value).dp(2, HALF_UP).toLocaleString(2, true),
  });
}
/** Says what the percentages are measured in, then which choice did better in the same test. */
function unitNote(market: QuantMarketResult): string {
  const run = market.walkForward!;
  const symbol = market.asset.symbol;
  const unit = t('bots.quant.test.unit', { symbol });
  const bot = new FPNumber(run.returnPercent);
  const hold = new FPNumber(run.priceChangePercent);
  const verdict = FPNumber.gt(hold, bot) ? 'holdBetter' : FPNumber.gt(bot, hold) ? 'botBetter' : '';
  return verdict ? `${unit} ${t(`bots.quant.test.${verdict}`, { symbol })}` : unit;
}
/** A rule trigger as the rule chips show it, for example "-15%" or "+10%". */
const trigger = (value: number) => `${value > 0 ? '+' : ''}${value}%`;
/** What the rule means for a running bot right now, in one sentence. */
function nowText(market: QuantMarketResult): string {
  return nowTextOf(signalFor(market), market.final?.candidate.rules, market.asset.symbol);
}
function nowTextOf(signal: QuantSignal | undefined, rules: StrategyRules | undefined, symbol: string): string {
  if (!signal) return '';
  if (signal.state === 'warmup' || signal.state === 'unavailable') return t(`bots.quant.now.${signal.state}`);
  const gauge = gaugeOf(signal, rules);
  if (!gauge) return '';
  const params = { value: gauge.text, window: gauge.window, threshold: trigger(gauge.threshold) };
  if (signal.state === 'entry') return t('bots.quant.now.entry', params);
  if (signal.state === 'exit') return t('bots.quant.now.exit', { ...params, symbol });
  const entry = rules?.entry.conditions.find((leaf) => leaf.kind === 'deviation');
  return t(
    entry && 'direction' in entry && entry.direction === 'above'
      ? 'bots.quant.now.neutralAbove'
      : 'bots.quant.now.neutralBelow',
    params
  );
}
/** Runs need the tab open; warn when the chosen length is shorter than the tested time between buys. */
function sessionNote(market: QuantMarketResult): string {
  const note = t('bots.quant.session.note');
  const days = market.walkForward?.cadence?.daysPerEpisode;
  return days && sessionDays.value < days
    ? `${note} ${t('bots.quant.session.rare', { days: Math.round(days), count: sessionDays.value })}`
    : note;
}

type Leaf = StrategyRules['entry']['conditions'][number];
function leafText(leaf: Leaf): string {
  if (leaf.kind === 'breakout')
    return t(leaf.direction === 'above' ? 'bots.quant.rule.breakoutAbove' : 'bots.quant.rule.breakoutBelow', {
      window: leaf.window,
    });
  if (leaf.kind === 'deviation' || leaf.kind === 'momentum') {
    const value = Number(leaf.threshold);
    const key = `bots.quant.rule.${leaf.kind}${leaf.direction === 'above' ? 'Above' : 'Below'}`;
    return t(key, { window: leaf.window, value: `${value > 0 ? '+' : ''}${value}` });
  }
  return leaf.kind;
}

/** Observe fresh fees for this pair, then hand the exact template to the page's review flow. */
async function prepare(market: QuantMarketResult, mode: 'live' | 'paper'): Promise<void> {
  const current = result.value;
  if (!current || preparing.value) return;
  preparing.value = `${market.asset.symbol}:${mode}`;
  prepareError.value = null;
  try {
    const name = t('bots.quant.botName', { symbol: market.asset.symbol });
    const template = createQuantBot(market, props.assets, name, Date.now());
    const fees = await props.loadFees(template, { slippagePercent: template.policy.slippagePercent });
    if (result.value !== current) throw new Error('bots.errors.stale');
    const bot = createQuantBot(market, props.assets, name, Date.now(), fees);
    const payload: QuantDeployPayload = {
      bot,
      settings: quantResearchSettings(market, fees),
      research: quantResearchSnapshot(current, market, fees, Date.now()),
      denomination: quantDenomination(current),
      sessionDurationMs: sessionDays.value * 86_400_000,
      cadence: market.walkForward!.cadence,
    };
    if (mode === 'live') emit('live', payload);
    else emit('paper', payload);
  } catch (reason) {
    prepareError.value = {
      symbol: market.asset.symbol,
      message:
        reason instanceof Error && /^bots\.errors\.[\w-]+$/.test(reason.message) ? reason.message : 'bots.errors.quote',
    };
  } finally {
    preparing.value = null;
  }
}

/* Live-only bots: pools that are deep now but too new for a past test. */

const livePresets = ref<Record<string, QuantLivePresetId>>({});
const presetOf = (market: QuantLiveMarket) =>
  quantLivePreset(livePresets.value[market.asset.symbol] ?? QUANT_LIVE_DEFAULT_PRESET);
/** The chosen dip and budget at the pool's depth and the observed fees; null when it cannot trade. */
const livePlan = (market: QuantLiveMarket): QuantLivePlan | null =>
  loop.fees.value ? quantLivePlan(presetOf(market), market.depth, loop.fees.value) : null;
const liveRules = (market: QuantLiveMarket) => {
  const plan = livePlan(market);
  return plan ? quantLiveCandidate(plan).rules : undefined;
};
/** The planned rule evaluated on the latest live closes, exactly as a running bot would. */
const liveSignals = computed<Record<string, QuantSignal>>(() =>
  Object.fromEntries(
    liveMarkets.value.flatMap((market) => {
      const plan = livePlan(market);
      return plan ? [[market.asset.symbol, evaluateQuantSignal(quantLiveCandidate(plan), market.candles, 'live')]] : [];
    })
  )
);
const liveSignal = (market: QuantLiveMarket): QuantSignal | undefined => liveSignals.value[market.asset.symbol];
const liveGauge = (market: QuantLiveMarket) => gaugeOf(liveSignal(market), liveRules(market));
/** Trading needs a plan and fresh closes; a stale or failed read keeps the card but disables it. */
const liveReady = (market: QuantLiveMarket) => !!livePlan(market) && market.candles.length > 0 && !market.stale;
/** Pool amounts as plain numbers: whole XOR above 10, otherwise two places; tokens to four significant places. */
function poolAmount(value: string, xor = false): string {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return '—';
  if (xor) return number(amount, amount < 10 ? 2 : 0);
  return amount.toLocaleString(locale.value, { maximumSignificantDigits: 4 });
}

/**
 * Re-read the pool and its closes, then quote fees for the planned order and hand the untested
 * template to the page's review flow. Fresh fees can change the order size; the order is quoted
 * again until the quoted amount and the plan agree, so the saved fee evidence matches the bot.
 */
async function prepareLive(market: QuantLiveMarket, mode: 'live' | 'paper'): Promise<void> {
  const current = result.value;
  if (!current || preparing.value) return;
  const symbol = market.asset.symbol;
  preparing.value = `${symbol}:${mode}`;
  prepareError.value = null;
  try {
    const name = t('bots.quant.botName', { symbol });
    const fresh = await loop.refreshLiveMarket(symbol);
    if (result.value !== current) throw new Error('bots.errors.stale');
    const preset = presetOf(fresh);
    let plan = loop.fees.value ? quantLivePlan(preset, fresh.depth, loop.fees.value) : null;
    let quoted: { plan: QuantLivePlan; fees: ResearchFeeSnapshot } | null = null;
    for (let attempt = 0; attempt < 3 && plan && !quoted; attempt++) {
      const template = createQuantLiveBot(fresh, plan, props.assets, name, Date.now());
      const fees = await props.loadFees(template, { slippagePercent: template.policy.slippagePercent });
      if (result.value !== current) throw new Error('bots.errors.stale');
      const next = quantLivePlan(preset, fresh.depth, fees);
      if (next && next.order === plan.order) quoted = { plan: next, fees };
      else plan = next;
    }
    if (!quoted) throw new Error(plan ? 'bots.errors.quote' : 'bots.errors.amount');
    const bot = createQuantLiveBot(fresh, quoted.plan, props.assets, name, Date.now(), quoted.fees);
    const payload: QuantDeployPayload = {
      bot,
      settings: quantLiveSettings(fresh.asset, QUANT_LIVE_BUDGET_XOR, quoted.fees),
      research: quantLiveResearchSnapshot(fresh, quoted.fees, Date.now()),
      denomination: fresh.identity ?? quantDenomination(current),
      sessionDurationMs: sessionDays.value * 86_400_000,
      cadence: quantLiveCadence(),
    };
    if (mode === 'live') emit('live', payload);
    else emit('paper', payload);
  } catch (reason) {
    prepareError.value = {
      symbol,
      message:
        reason instanceof Error && /^bots\.errors\.[\w-]+$/.test(reason.message) ? reason.message : 'bots.errors.quote',
    };
  } finally {
    preparing.value = null;
  }
}
</script>

<style scoped lang="scss">
.quant {
  --q-positive: var(--s-color-status-success-text, #16725d);
  --q-negative: var(--s-color-status-error-text, #b91849);
  --q-mono: 'SFMono-Regular', 'Menlo', 'Consolas', monospace;
  --q-panel: color-mix(in srgb, var(--q-surface) 46%, var(--q-light));
  --q-rail: clamp(178px, 22%, 240px);
  --q-border: color-mix(in srgb, var(--q-muted) 19%, transparent);
  --q-pink: var(--s-color-theme-accent, #f8087b);
  --q-action: var(--s-color-action-fill, #bf065f);
  --q-on-action: var(--s-color-on-action, #fff);
  --q-ink: var(--s-color-base-content-primary, #2a171f);
  --q-muted: var(--s-color-base-content-secondary, #6e6168);
  --q-surface: var(--s-color-utility-surface, #fdf7fb);
  --q-recess: var(--s-color-base-background, #faf4f8);
  --q-violet: color-mix(in srgb, var(--s-color-status-info, #479aef) 45%, var(--s-color-theme-accent, #f8087b));
  --q-light: var(--s-shadow-color-light-dark, rgba(255, 255, 255, 0.8));
  --q-dark: var(--s-shadow-color-dark, rgba(0, 0, 0, 0.1));
  --q-raised: 10px 10px 28px var(--q-dark), -8px -8px 22px var(--q-light);
  --q-inset: inset 3px 3px 8px var(--q-dark), inset -3px -3px 8px var(--q-light);
  display: grid;
  grid-template-columns: #{'minmax(0, 1fr)'};
  gap: 20px;
  color: var(--q-ink);
  font-variant-numeric: tabular-nums;
  min-width: 0;
  overflow-wrap: anywhere;
  container-type: inline-size;
}

.quant-setup {
  display: grid;
  grid-template-columns: #{'minmax(0, 1fr)'};
  gap: inherit;
  min-width: 0;
}
.quant-heading {
  position: relative;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px 20px;
}
.quant-heading-copy {
  margin-inline-end: auto;
  p {
    margin: 4px 0 0;
    font-size: 13px;
    color: var(--q-muted);
    line-height: 1.5;
  }
}
.quant-title {
  margin: 0;
  font-size: 22px;
  font-weight: 700;
  line-height: 1.25;
  letter-spacing: -0.025em;
}
/* The verified close replaces progress in place, keeping the panels below the heading still. */
.quant-meta {
  time {
    font: 11px/1.5 var(--q-mono);
    text-transform: uppercase;
    letter-spacing: 0.02em;
  }
  font-size: 12px;
  line-height: 1.5;
  color: var(--q-muted);
}
.quant-status {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin: 0;
}
.quant-pulse {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--q-violet);
  &.error {
    background: var(--s-color-status-error, #f754a3);
  }
}
.quant-grid {
  display: grid;
  grid-template-columns: #{'minmax(0, 1fr)'};
  gap: 12px;
  .quant-panel {
    position: relative;
    gap: 12px;
    background: var(--q-panel);
    border: 1px solid var(--q-border);
    border-radius: 15px;
    padding: clamp(14px, 1.8cqi, 21px);
    box-shadow: 0 2px 7px color-mix(in srgb, var(--q-dark) 32%, transparent);
  }
  .quant-panel-heading > span {
    margin-inline-start: auto;
    font: 500 11px/1.5 var(--q-mono);
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }
  .quant-caption {
    margin: 0;
    font-size: 11px;
  }
}
.quant-panel {
  display: grid;
  grid-template-columns: #{'minmax(0, 1fr)'};
  gap: 14px;
  min-width: 0;
}
.quant-banner + .quant-radar {
  border-block-start: 1px solid var(--bot-border);
  padding-top: 22px;
}
.quant-panel-heading {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px 16px;
  h3 {
    margin: 0;
    font-size: 16px;
    font-weight: 800;
    letter-spacing: -0.01em;
  }
  > span {
    font-size: 12px;
    color: var(--q-muted);
  }
}
.quant-caption,
.quant-empty {
  margin: -6px 0 0;
  font-size: 12px;
  line-height: 1.55;
  color: var(--q-muted);
}

.quant-markets {
  display: grid;
  grid-template-columns: #{'repeat(auto-fit, minmax(min(100%, 400px), 1fr))'};
  gap: 16px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.quant-other {
  display: grid;
  gap: 8px;
  min-width: 0;
  h4 {
    margin: 6px 0 0;
    font-size: 13px;
    font-weight: 700;
    color: var(--q-muted);
  }
}
.quant-idle {
  display: grid;
  margin: 0;
  padding: 0;
  list-style: none;
}
.quant-idle-item {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 12px;
  min-width: 0;
  padding: 8px 0;
  border-block-start: 1px solid var(--bot-border);
  font-size: 12px;
  .quant-token {
    width: 24px;
    height: 24px;
    font-size: 11px;
    box-shadow: none;
  }
  strong {
    font-size: 13px;
  }
  .quant-badge {
    margin-inline-start: 0;
    box-shadow: none;
    background: var(--q-surface);
  }
  .quant-link {
    min-height: 32px;
    margin-inline-start: auto;
    font-size: 12px;
  }
}
.quant-idle-item--thin .quant-token {
  filter: grayscale(0.7);
  opacity: 0.7;
}
.quant-idle-note {
  flex: 1 1 260px;
  min-width: 0;
  color: var(--q-muted);
  line-height: 1.5;
}
.quant-market {
  display: grid;
  align-content: start;
  gap: 12px;
  min-width: 0;
  padding: 16px;
  border-radius: 22px;
  background: var(--q-surface);
  box-shadow: var(--q-raised);
  &--deploy {
    box-shadow:
      var(--q-raised),
      0 0 0 1px color-mix(in srgb, var(--q-pink) 26%, transparent),
      0 12px 32px color-mix(in srgb, var(--q-pink) 14%, transparent);
  }
  /* Live-only: same card, a cooler rim, so untested bots never look like tested ones. */
  &--live {
    box-shadow:
      var(--q-raised),
      0 0 0 1px color-mix(in srgb, var(--q-violet) 30%, transparent),
      0 12px 32px color-mix(in srgb, var(--q-violet) 12%, transparent);
  }
}
.quant-live-pool {
  margin: 0;
  font-size: 15px;
  font-weight: 800;
  color: var(--q-ink);
}
.quant-market-heading {
  display: flex;
  align-items: center;
  gap: 10px;
  h4 {
    margin: 0;
    font-size: 16px;
    font-weight: 800;
  }
}
.quant-token {
  display: grid;
  place-items: center;
  width: 30px;
  height: 30px;
  border-radius: 50%;
  font-size: 13px;
  font-weight: 800;
  color: var(--q-on-action);
  background: radial-gradient(
    circle at 32% 28%,
    color-mix(in srgb, var(--q-pink) 40%, #fff),
    var(--q-pink) 58%,
    var(--q-action)
  );
  box-shadow: 0 4px 12px color-mix(in srgb, var(--q-pink) 35%, transparent);
}
.quant-badge {
  margin-inline-start: auto;
  padding: 4px 10px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 700;
  background: var(--q-recess);
  box-shadow: var(--q-inset);
  color: var(--q-muted);
  &.deploy {
    color: var(--s-color-on-action, #fff);
    background: linear-gradient(120deg, var(--q-action), color-mix(in srgb, var(--q-action) 55%, var(--q-pink)));
    box-shadow: 0 4px 14px color-mix(in srgb, var(--q-pink) 35%, transparent);
  }
  &.live {
    color: var(--q-ink);
    background: color-mix(in srgb, var(--q-violet) 16%, var(--q-surface));
    box-shadow: 0 0 0 1px color-mix(in srgb, var(--q-violet) 40%, transparent);
  }
}
.quant-block-title {
  margin: 0;
  font-size: 11px;
  font-weight: 800;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--q-muted);
}
/* Past test: one recessed panel, so its numbers read as one result with one unit and period. */
.quant-test {
  display: grid;
  gap: 10px;
  min-width: 0;
  padding: 12px 14px;
  border-radius: 18px;
  background: var(--q-recess);
  box-shadow: var(--q-inset);
}
.quant-test-main {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 2px 12px;
  min-width: 0;
  strong {
    font-size: 28px;
    font-weight: 800;
    letter-spacing: -0.02em;
  }
}
.quant-test-label {
  flex: 1 0 100%;
  font-size: 12px;
  font-weight: 700;
  color: var(--q-muted);
}
.quant-test-growth {
  font-size: 13px;
  font-weight: 700;
  color: var(--q-ink);
}
.quant-number {
  direction: ltr;
  unicode-bidi: isolate;
  font-variant-numeric: tabular-nums;
}
.quant-test-note {
  margin: 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--q-muted);
}
.quant-test .up {
  color: var(--s-color-action-text, #ab0555);
}
.quant-test .down {
  color: color-mix(in srgb, var(--s-color-status-info, #479aef) 60%, var(--q-ink));
}
.quant-stats {
  display: grid;
  grid-template-columns: repeat(3, #{'minmax(0, 1fr)'});
  gap: 8px;
  margin: 0;
}
.quant-stat {
  min-width: 0;
  padding: 8px 10px;
  border-radius: 14px;
  background: var(--q-surface);
  dt {
    font-size: 11px;
    line-height: 1.35;
    color: var(--q-muted);
  }
  dd {
    margin: 2px 0 0;
    font-size: 15px;
    font-weight: 800;
  }
}
/* Right now: the live rule check, kept apart from the past test so the two percentages never mix. */
.quant-now {
  display: grid;
  gap: 12px;
  align-items: center;
  min-width: 0;
}
.quant-now--gauge {
  grid-template-columns: #{'minmax(110px, 150px) minmax(0, 1fr)'};
}
.quant-now-copy {
  display: grid;
  gap: 6px;
  min-width: 0;
}
.quant-now-source {
  margin: 0;
  font-size: 11px;
  color: var(--q-muted);
}
.quant-session-note {
  margin: -4px 0 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--q-muted);
}
.quant-signal {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 10px;
  margin: 0;
  font-size: 12px;
  color: var(--q-muted);
  span {
    flex: 1 1 220px;
    min-width: 0;
    line-height: 1.5;
    color: var(--q-ink);
  }
  strong {
    padding: 4px 10px;
    border-radius: 999px;
    font-size: 11px;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    background: var(--q-recess);
    box-shadow: var(--q-inset);
    color: var(--q-ink);
  }
  &.entry strong {
    color: var(--s-color-on-action, #fff);
    background: linear-gradient(120deg, var(--q-action), color-mix(in srgb, var(--q-action) 55%, var(--q-pink)));
    box-shadow: 0 0 18px color-mix(in srgb, var(--q-pink) 45%, transparent);
  }
  &.exit strong {
    color: var(--s-color-on-action, #fff);
    background: linear-gradient(120deg, color-mix(in srgb, var(--q-violet) 80%, var(--q-ink)), var(--q-violet));
  }
}
.quant-rule {
  display: grid;
  gap: 6px;
  margin: 0;
  > div {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }
  dt {
    padding-inline: 2px;
    font-size: 12px;
    font-weight: 700;
    color: var(--q-muted);
  }
  dd {
    margin: 0;
    padding: 4px 9px;
    border-radius: 10px;
    font-size: 12px;
    line-height: 1.4;
    background: color-mix(in srgb, var(--q-violet) 10%, var(--q-surface));
    color: var(--q-ink);
  }
}
.quant-facts {
  display: grid;
  gap: 2px;
  margin: 0;
  padding: 0;
  list-style: none;
  font-size: 12px;
  line-height: 1.55;
  color: var(--q-muted);
}
.quant-error {
  margin: 0;
  font-size: 12px;
  color: var(--s-color-status-error-text, #ab0555);
}
.quant-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}
.quant-primary,
.quant-secondary,
.quant-link,
.quant-tabs button {
  font: inherit;
  cursor: pointer;
  min-height: 44px;
  border: 0;
}
.quant-primary {
  padding: 0 22px;
  border-radius: 999px;
  font-weight: 800;
  letter-spacing: 0.01em;
  color: var(--q-on-action);
  background: linear-gradient(120deg, var(--q-action), color-mix(in srgb, var(--q-action) 55%, var(--q-pink)));
  box-shadow:
    0 10px 24px color-mix(in srgb, var(--q-pink) 38%, transparent),
    inset 0 1px 0 color-mix(in srgb, #fff 45%, transparent);
  &:hover:not(:disabled) {
    filter: brightness(1.05);
    box-shadow:
      0 14px 30px color-mix(in srgb, var(--q-pink) 48%, transparent),
      inset 0 1px 0 color-mix(in srgb, #fff 45%, transparent);
  }
}
.quant-secondary {
  padding: 0 18px;
  border-radius: 999px;
  font-weight: 700;
  color: var(--q-ink);
  background: var(--q-surface);
  box-shadow: var(--q-raised);
  &:hover:not(:disabled) {
    color: var(--s-color-action-text, #ab0555);
  }
}
.quant-link {
  padding: 0 4px;
  background: transparent;
  font-weight: 700;
  color: var(--s-color-action-text, #ab0555);
  &:hover {
    text-decoration: underline;
  }
}
.quant-primary:disabled,
.quant-secondary:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.quant-primary:focus-visible,
.quant-secondary:focus-visible,
.quant-link:focus-visible,
.quant-tabs button:focus-visible {
  outline: 2px solid var(--s-color-focus-ring, #ab0555);
  outline-offset: 3px;
}

.quant-tabs {
  display: flex;
  flex-wrap: wrap;
  min-width: 0;
  max-width: 100%;
  gap: 3px;
  padding: 3px;
  border-radius: 12px;
  background: var(--q-recess);
  border: 1px solid var(--q-border);
  button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    max-width: 100%;
    min-height: 38px;
    border-radius: 9px;
    padding: 3px 11px;
    font: 700 12px/1.2 var(--q-mono);
    color: var(--q-muted);
    background: transparent;
    &:hover {
      color: var(--q-ink);
    }
    &[aria-selected='true'] {
      color: var(--q-ink);
      background: var(--q-panel);
      box-shadow:
        0 1px 5px var(--q-dark),
        inset 0 0 0 1px var(--q-border);
      .market-preview {
        opacity: 1;
      }
    }
  }
}
.market-quote {
  display: grid;
  gap: 2px;
  text-align: start;
}
.market-change {
  font-size: 11px;
}
.market-change,
.market-preview {
  &.up {
    color: var(--q-positive);
  }
  &.down {
    color: var(--q-negative);
  }
}
.market-preview {
  display: block;
  width: 54px;
  opacity: 0.8;
  @media (prefers-reduced-motion: no-preference) {
    animation: market-trace 850ms ease-out;
    // A study that finishes during quiet mode must still show its entire price history.
    .quant--calm & {
      animation-duration: 0s;
    }
  }
}
@keyframes market-trace {
  from {
    clip-path: inset(0 100% 0 0);
  }
  to {
    clip-path: inset(0);
  }
}
@container (max-width: 850px) {
  .quant-tabs {
    width: 100%;
    button {
      flex: 1 1 auto;
      padding: 0 8px;
    }
  }
}
@media (max-width: 700px) {
  .quant {
    gap: 12px;
  }
}
@container (max-width: 530px) {
  .quant-heading {
    --market-height: 72px;
    gap: 3px 6px;
  }
  // Give the study status the same space as the market tabs so the scanner stays on the board.
  .quant-heading--running {
    .quant-meta {
      display: grid;
      align-content: center;
      min-height: var(--market-height);
      width: 100%;
      margin-top: 6px;
      padding: 0 12px 10px;
      border: 1px solid var(--q-border);
      border-radius: 12px;
      background: var(--q-panel);
    }
    .quant-progress {
      inset: auto 12px 13px;
    }
  }
  // The page title already identifies this view. Retain the section name for assistive technology.
  .quant-title {
    position: absolute;
    width: 1px;
    height: 1px;
    clip-path: inset(50%);
    overflow: hidden;
  }
  .quant-heading-copy p {
    margin: 0;
    font-size: 12px;
  }
  .quant-meta time {
    font-size: 10px;
    letter-spacing: 0;
  }
  .quant-tabs {
    display: grid;
    grid-template-columns: repeat(auto-fit, #{'minmax(min(100%, 62px), 1fr)'});
    gap: 4px;
    margin-top: 6px;
    padding: 0;
    border: 0;
    background: transparent;
    button {
      flex-direction: column;
      min-width: 0;
      gap: 3px;
      min-height: var(--market-height);
      padding: 7px 3px 4px;
      background: color-mix(in srgb, var(--q-panel) 68%, transparent);
      border: 1px solid var(--q-border);
      border-radius: 12px;
      color: var(--q-ink);
      &[aria-selected='true'] {
        border-color: var(--q-action);
        box-shadow:
          inset 0 0 0 0.5px var(--q-action),
          0 2px 6px var(--q-dark);
      }
    }
  }
  .market-quote {
    text-align: center;
    gap: 2px;
    max-width: 100%;
  }
  .market-change {
    font-size: 12px;
  }
  .market-preview {
    width: min(100%, 80px);
    height: 24px;
    opacity: 1;
  }
  .quant-grid {
    .quant-panel {
      padding: 12px;
      gap: 10px;
    }
    .quant-panel-heading {
      gap: 4px 8px;
      > span {
        font-size: 10px;
        letter-spacing: 0.01em;
      }
    }
    .distribution-mode {
      flex: 1 0 100%;
      button {
        flex: auto;
        min-height: 38px;
      }
    }
  }
}
@container (max-width: 350px) {
  .quant-meta {
    width: 100%;
  }
  .quant-heading--running .quant-meta {
    min-height: calc(var(--market-height) + 21px);
  }
}
.quant-linked {
  justify-self: end;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-wrap: wrap;
  gap: 4px 10px;
  background: var(--q-surface);
  border: 1px solid var(--q-border);
  border-radius: 9px;
  min-height: 36px;
  padding: 6px 10px;
  color: var(--q-ink);
  font-size: 13px;
  font-weight: 650;
  cursor: pointer;
  span,
  b {
    font: 600 12px var(--q-mono);
  }
  b,
  svg {
    color: var(--q-action);
  }
  svg {
    stroke: currentColor;
    stroke-width: 1.6;
    stroke-linecap: round;
    width: 15px;
    fill: none;
  }
  &:hover,
  &:focus-visible {
    border-color: var(--q-pink);
  }
}
.distribution-mode {
  display: flex;
  gap: 0;
  background: var(--q-recess);
  padding: 3px;
  border-radius: 9px;
  max-width: 100%;
  button {
    cursor: pointer;
    border: 0;
    padding: 5px 12px;
    border-radius: 7px;
    background: none;
    font: 600 12px/1.5 var(--q-mono);
    color: var(--q-muted);
    &[aria-pressed='true'] {
      color: var(--q-ink);
      background: var(--q-surface);
      box-shadow: 0 1px 4px var(--q-dark);
    }
    &:focus-visible {
      outline: 2px solid var(--q-pink);
    }
  }
}
.quant-disclaimer {
  margin: 0;
  font-size: 12px;
  line-height: 1.6;
  color: var(--q-muted);
}

.quant-banner {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 14px 20px;
  padding: 18px 22px;
  border-radius: 24px;
  background: linear-gradient(
    120deg,
    color-mix(in srgb, var(--q-pink) 18%, var(--q-surface)),
    color-mix(in srgb, var(--q-violet) 10%, var(--q-surface))
  );
  box-shadow:
    var(--q-raised),
    0 0 36px color-mix(in srgb, var(--q-pink) 28%, transparent);
  .quant-actions {
    margin-inline-start: auto;
  }
}
.quant-banner-dot {
  flex: 0 0 auto;
  width: 14px;
  height: 14px;
  border-radius: 50%;
  background: var(--q-pink);
  box-shadow: 0 0 0 6px color-mix(in srgb, var(--q-pink) 22%, transparent);
}
.quant-banner-copy {
  display: grid;
  gap: 4px;
  min-width: 0;
  flex: 1 1 260px;
  strong {
    font-size: 18px;
    font-weight: 800;
    letter-spacing: -0.01em;
  }
  span {
    font-size: 13px;
    line-height: 1.5;
    color: var(--q-muted);
  }
}
.quant-cadence {
  color: var(--q-ink);
  font-weight: 600;
}
.quant-session {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  padding: 4px;
  border-radius: 999px;
  width: fit-content;
  max-width: 100%;
  background: var(--q-recess);
  box-shadow: var(--q-inset);
  button {
    min-height: 32px;
    padding: 0 12px;
    border: 0;
    border-radius: 999px;
    font: inherit;
    font-size: 12px;
    font-weight: 700;
    color: var(--q-muted);
    background: transparent;
    cursor: pointer;
    &[aria-checked='true'] {
      color: var(--q-ink);
      background: var(--q-surface);
      box-shadow: var(--q-raised);
    }
    &:focus-visible {
      outline: 2px solid var(--s-color-focus-ring, #ab0555);
      outline-offset: 2px;
    }
  }
}
.quant-session-label {
  padding-inline: 8px 2px;
  font-size: 12px;
  font-weight: 700;
  color: var(--q-muted);
}

/* Research progress and loading placeholders. */
.quant-progress {
  position: absolute;
  inset: auto 0 -12px;
  height: 4px;
  border-radius: 999px;
  overflow: hidden;
  background: var(--q-recess);
  box-shadow: var(--q-inset);
  span {
    position: absolute;
    inset: 0;
    transform-origin: left center;
    border-radius: inherit;
    background: linear-gradient(90deg, var(--q-violet), var(--q-pink));
    box-shadow: 0 0 14px color-mix(in srgb, var(--q-pink) 55%, transparent);
    @media (prefers-reduced-motion: no-preference) {
      transition: transform 250ms ease-out;
    }
  }
}
@media (min-width: 1001px) and (max-height: 820px) {
  .quant {
    gap: 14px;
  }
  .quant-heading-copy {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 4px 12px;
  }
}
@media (max-width: 760px) {
  .quant-now--gauge {
    grid-template-columns: #{'minmax(0, 1fr)'};
    justify-items: center;
    .quant-gauge {
      max-width: 170px;
    }
    .quant-now-copy {
      justify-self: stretch;
    }
  }
  .quant-stats {
    grid-template-columns: repeat(2, #{'minmax(0, 1fr)'});
  }
  .quant-session {
    gap: 4px;
    button {
      padding: 0 8px;
    }
  }
}
@media (prefers-reduced-motion: reduce) {
  .quant-progress span {
    transition: none;
  }
}
</style>
