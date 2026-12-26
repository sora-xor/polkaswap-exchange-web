import { mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import QuantEquity from '@/features/bot-trading/components/quant/QuantEquity.vue';
import QuantStudySummary from '@/features/bot-trading/components/quant/QuantStudySummary.vue';
import type { QuantMarketResult } from '@/features/bot-trading/quant-loop';
import { FPNumber } from '@/lib/substrate/math';

vi.mock('@/composables/useTranslation', () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) => (values ? `${key} ${JSON.stringify(values)}` : key),
  }),
}));

const day = 86_400_000;
const start = Date.UTC(2026, 10, 23, 13);
const end = Date.UTC(2026, 11, 14, 12);

/** One watch-only replay, with both inactive and trading periods, from the same UTC window. */
function market(result = '3.91'): QuantMarketResult {
  return {
    asset: { symbol: 'VAL', address: '0x1234', decimals: 18 },
    status: 'watch',
    final: null,
    medianXorDepth: 120,
    folds: ['9.57', '-5.17', '0.00', '0.00'].map((returnPercent, index) => ({
      startAt: start + index * 5 * day,
      endAt: index === 3 ? end : start + (index + 1) * 5 * day - 3_600_000,
      family: index < 2 ? 'reversion' : null,
      candidateId: null,
      robust: 0,
      trades: index < 2 ? 1 : 0,
      priceChangePercent: '0.00',
      returnPercent,
    })),
    walkForward: {
      startAt: start,
      endAt: end,
      returnPercent: result,
      priceChangePercent: '-2.77',
      drawdownPercent: '33.72',
      trades: 2,
      fills: [],
      equity: [
        { timestamp: start, value: '10', price: '1' },
        { timestamp: end, value: '10.391', price: '0.9723' },
      ],
      cadence: { episodes: 1, daysPerEpisode: 21, holdHours: { min: 2, max: 2 }, lastEntryAt: start },
    },
  };
}

/** Mount the real historical curve to also exercise market and locale propagation. */
function render(study = market()) {
  return mount(QuantStudySummary, { props: { market: study, locale: 'en-US' } });
}

const delimiters = FPNumber.DELIMITERS_CONFIG;
afterEach(() => {
  FPNumber.DELIMITERS_CONFIG = delimiters;
});

describe('QuantStudySummary', () => {
  it('shows the three first-failure counts per UTC period separately from qualified but idle strategies', async () => {
    const study = market('0.00');
    study.folds.forEach((fold, i) => {
      fold.robust = i < 2 ? 4 : 0;
      fold.trades = 0;
      fold.rejections = {
        tested: 672,
        insufficientTrades: 600 + i,
        unprofitable: 70 - i - fold.robust,
        inconsistent: 2,
      };
    });
    const wrapper = render(study);
    const values = (key: string) =>
      wrapper
        .get(`[data-testid="selection-${key}"]`)
        .findAll('td')
        .map((cell) => cell.text());
    const table = wrapper.get('[data-testid="quant-selection"]');
    expect(table.get('thead').text()).toContain('Nov 23 – Nov 28');
    expect(table.text()).toContain('bots.quant.selection.activity {"min":8}');
    expect(table.text()).toContain('bots.quant.selection.consistency {"min":3,"total":4}');
    expect(values('tested')).toEqual(['672', '672', '672', '672']);
    expect(values('insufficientTrades')).toEqual(['600', '601', '602', '603']);
    expect(values('unprofitable')).toEqual(['66', '65', '68', '67']);
    expect(values('inconsistent')).toEqual(['2', '2', '2', '2']);
    expect(values('qualified')).toEqual(['4', '4', '0', '0']);
    expect(wrapper.get('[data-testid="study-period-0"]').text()).toContain('bots.quant.equity.trades {"count":0}');
    expect(wrapper.get('[data-testid="study-period-3"]').text()).toContain('bots.quant.equity.idle');
    await wrapper.get('[data-testid="study-period-3"]').trigger('click');
    expect(table.get('thead th:last-child').classes()).toContain('inspecting');
    const legacy = market();
    legacy.folds[1].rejections = study.folds[1].rejections;
    await wrapper.setProps({ market: legacy });
    expect(values('tested')).toEqual(['—', '672', '—', '—']);
    await wrapper.setProps({ market: market() });
    expect(wrapper.find('[data-testid="quant-selection"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('distinguishes a losing sale from a profitable full run and relays clearing the selection', async () => {
    const selected = market();
    selected.walkForward!.fills = [
      {
        timestamp: start,
        side: 'buy',
        input: '1',
        output: '1',
        fee: '0',
        price: '1',
        pnlPercent: '0',
        impactPercent: '0',
      },
      {
        timestamp: end,
        side: 'sell',
        input: '1',
        output: '.99',
        fee: '0',
        price: '.99',
        pnlPercent: '-1.00',
        impactPercent: '0',
      },
    ];
    const wrapper = render(selected);
    await wrapper.setProps({ highlight: { label: '−5…0%', rows: [1] } });
    const chart = wrapper.getComponent(QuantEquity);
    expect(chart.classes()).toContain('linked-down');
    expect(chart.get('.equity-fill.sell').classes()).toContain('matched');
    expect(wrapper.get('[data-testid="quant-study-return"]').text()).toBe('+3.9%');
    const clear = chart.get('[data-testid="equity-clear-highlight"]');
    expect(clear.text()).toContain('bots.studio.chart.sells 1');
    expect(clear.attributes('aria-label')).toContain('bots.studio.parallel.clear');
    await clear.trigger('click');
    expect(wrapper.emitted('clearHighlight')).toEqual([[]]);
    await wrapper.setProps({ highlight: null });
    expect(chart.find('.matched').exists()).toBe(false);
    wrapper.unmount();
  });

  it('ties the matrix, comparison, sampled chart and period to the selected simulation', () => {
    const selected = market();
    const wrapper = render(selected);
    const summary = wrapper.get('[data-testid="quant-test-VAL"]');
    expect(summary.get('h4').text()).toBe('bots.quant.test.title {"start":"Nov 23","end":"Dec 14","days":21}');
    expect(summary.get('dt').text()).toContain('bots.playground.return');
    expect(summary.get('dt').text()).toContain('XOR / VAL');
    expect(summary.findAll('dd').map((node) => node.text())).toEqual(['+3.9%', '-2.8%', '2', '33.7%']);
    expect(summary.get('[data-testid="quant-return-VAL"]').text()).toBe('+3.9%');
    expect(summary.get('[data-testid="quant-hold-VAL"]').text()).toBe('-2.8%');
    expect(summary.get('.study-matrix').attributes('aria-hidden')).toBe('true');
    expect(summary.findAll('.study-matrix g')).toHaveLength(5);
    expect(summary.findAll('.study-matrix g.accent')).toHaveLength(2);
    expect(summary.get('.study-matrix g').findAll('circle')).toHaveLength(9);
    const chart = wrapper.getComponent(QuantEquity);
    expect(chart.props('points')).toEqual(selected.walkForward!.equity);
    expect(chart.props('fills')).toEqual(selected.walkForward!.fills);
    expect(chart.props('folds')).toEqual(selected.folds);
    expect(chart.props('capital')).toBe('10');
    expect(chart.props('priceLabel')).toBe('bots.quant.priceChange {"symbol":"VAL"}');
    expect(chart.props('locale')).toBe('en-US');
  });

  it('marks losses, idle periods and trades and does not reuse identifiers from deployable market cards', () => {
    const wrapper = render({ ...market(), status: 'deploy' });
    expect(wrapper.find('[data-testid="quant-test-VAL"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="quant-return-VAL"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="quant-hold-VAL"]').exists()).toBe(false);
    const periods = wrapper.findAll('.quant-folds li');
    expect(periods).toHaveLength(4);
    expect(periods[0].get('strong').text()).toBe('+9.6%');
    expect(periods[0].get('time').text()).toBe('Nov 23 – Nov 28');
    expect(periods[0].text()).toContain('bots.quant.equity.trades {"count":1}');
    expect(periods[1].get('strong').text()).toBe('-5.2%');
    expect(periods[1].classes()).toContain('down');
    expect(periods[2].get('strong').text()).toBe('bots.quant.equity.idle');
    expect(periods[2].get('strong').classes()).toContain('idle');
    expect(periods[2].text()).not.toContain('bots.quant.equity.trades');
  });

  it('distinguishes zero from small losses and keeps the complete result when motion is paused', async () => {
    const wrapper = render(market('0.00'));
    const headline = wrapper.get('[data-testid="quant-study-return"]');
    expect(headline.classes()).toContain('flat');
    expect(headline.text()).toBe('0.0%');
    expect(headline.findAll('g')).toHaveLength(4);
    expect(wrapper.get('.equity.flat').classes()).toContain('hold-down');
    const inactive = market('0.00');
    inactive.walkForward!.priceChangePercent = '1.25';
    await wrapper.setProps({ market: inactive });
    expect(wrapper.get('.equity.flat').classes()).toContain('hold-up');
    await wrapper.setProps({ market: market('-0.01'), paused: true });
    expect(wrapper.classes()).toContain('paused');
    expect(headline.text()).toBe('-0.01%');
    expect(headline.classes()).toContain('down');
    expect(headline.get('g').findAll('circle')).toHaveLength(5);
    expect(wrapper.findComponent(QuantEquity).exists()).toBe(true);
    await wrapper.setProps({ market: market('0.05'), paused: false });
    expect(headline.text()).toBe('+0.1%');
    expect(headline.classes()).toContain('up');
    expect(wrapper.classes()).not.toContain('paused');
  });

  it('renders localized decimal and grouping marks and falls back to text for unsupported glyphs', () => {
    FPNumber.DELIMITERS_CONFIG = { thousand: '\u202f', decimal: ',' };
    const wrapper = render(market('1234.56'));
    const headline = wrapper.get('[data-testid="quant-study-return"]');
    expect(headline.text()).toBe('+1\u202f234,6%');
    expect(headline.findAll('g')).toHaveLength(9);
    expect(headline.findAll('g')[6].findAll('circle')).toHaveLength(3);
    FPNumber.DELIMITERS_CONFIG = { thousand: '’', decimal: '.' };
    const fallback = render(market('1234.56'));
    expect(fallback.get('[data-testid="quant-study-return"]').text()).toBe('+1’234.6%');
    expect(fallback.find('.study-matrix').exists()).toBe(false);
    expect(fallback.find('.study-accessible').exists()).toBe(false);
  });

  it('withdraws the entire summary if a market has no walk-forward test', async () => {
    const wrapper = render();
    await wrapper.setProps({ market: { ...market(), walkForward: null, status: 'thin' } });
    expect(wrapper.find('[data-testid="quant-study-summary"]').exists()).toBe(false);
    expect(wrapper.findComponent(QuantEquity).exists()).toBe(false);
  });

  it('gives a 24-row history a taller touch target and retains every directional count', async () => {
    const closes = Array.from({ length: 961 }, (_, i) => BigInt(i % 2 ? 2 : 1));
    const wrapper = mount(QuantStudySummary, { props: { market: market(), closes, locale: 'en-US' } });
    const grid = wrapper.get('.hour-grid');
    expect(grid.classes()).toContain('dense');
    expect(grid.get('svg').attributes('viewBox')).toBe('0 0 41 24');
    expect(wrapper.get('.hour-counts .up').text()).toBe('↑ 480');
    expect(wrapper.get('.hour-counts .down').text()).toBe('↓ 480');
    expect(wrapper.get('.hour-counts .flat').text()).toBe('→ 0');
    await wrapper.setProps({ closes: closes.slice(0, 960) });
    expect(grid.classes()).not.toContain('dense');
    expect(grid.get('svg').attributes('viewBox')).toBe('0 0 80 12');
    expect(wrapper.get('.hour-counts .down').text()).toBe('↓ 479');
    wrapper.unmount();
  });

  it('releases a pinned heatmap close when a finger switches to the chart', async () => {
    const wrapper = mount(QuantStudySummary, {
      props: { market: market(), closes: Array<bigint>(504).fill(1n), locale: 'en-US' },
      attachTo: document.body,
    });
    const grid = wrapper.get('.hour-grid');
    const plot = wrapper.get('.equity-plot');
    const bounds = new DOMRect(0, 0, 320, 64);
    vi.spyOn(grid.element, 'getBoundingClientRect').mockReturnValue(bounds);
    vi.spyOn(wrapper.get('.equity-track').element, 'getBoundingClientRect').mockReturnValue(bounds);
    await grid.trigger('pointerdown', { pointerType: 'touch', clientX: 0, clientY: 0 });
    await grid.trigger('pointerleave', { pointerType: 'touch' });
    expect(wrapper.find('.hour-lens').exists()).toBe(true);
    await plot.trigger('pointerdown', { pointerType: 'touch', clientX: 318 });
    expect(wrapper.find('.hour-lens').exists()).toBe(false);
    expect(plot.attributes('aria-valuenow')).toBe('1');
    expect(wrapper.get('.equity-cursor').attributes('style')).toContain('left: 100%');
    wrapper.unmount();
  });

  it('magnifies the selected hour and restores the original chart selection on leave or cancellation', async () => {
    const study = market();
    const closes = Array<bigint>(504).fill(10n ** 36n);
    closes[13] = 12345675n * 10n ** 29n;
    study.walkForward!.equity.splice(1, 0, { timestamp: start + 13 * 3_600_000, value: '11', price: '1.2345675' });
    const wrapper = mount(QuantStudySummary, { props: { market: study, closes, locale: 'en-US' } });
    const grid = wrapper.get('[data-testid="hour-grid"]');
    const chart = wrapper.get('.equity-plot');
    const lens = '[data-testid="hour-lens"]';
    vi.spyOn(grid.element, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 20, 420, 120));
    await chart.trigger('keydown', { key: 'Home' });
    await wrapper.vm.$nextTick();
    expect(grid.attributes('aria-valuenow')).toBe('0');
    expect(wrapper.find(lens).exists()).toBe(false);
    await grid.trigger('pointermove', { clientX: 25, clientY: 35, pointerType: 'mouse' });
    expect(grid.attributes('aria-valuenow')).toBe('13');
    expect(grid.attributes('aria-valuetext')).toContain('1.234568 XOR / VAL');
    expect(wrapper.get(lens).get('time').text()).toContain('02:00 UTC');
    expect(wrapper.get(lens).get('use').attributes('href')).toBe('#' + grid.get('g').attributes('id'));
    expect(grid.get('path.up').attributes('fill')).toBe('var(--q-positive)');
    expect(grid.get('path.down').attributes('fill')).toBe('var(--q-negative)');
    expect(grid.get('path.flat').attributes('opacity')).toBe('0.115');
    expect(wrapper.get(lens).get('svg').attributes('viewBox')).toBe('-1 -1 4.78 4.78');
    expect(chart.attributes('aria-valuenow')).toBe('1');
    expect(wrapper.get('.legend-strategy strong').text()).toBe('+10.0%');
    await grid.trigger('pointerleave', { pointerType: 'mouse' });
    expect(wrapper.find(lens).exists()).toBe(false);
    expect(chart.attributes('aria-valuenow')).toBe('0');
    await grid.trigger('pointerdown', { clientX: 25, clientY: 35, pointerType: 'touch' });
    await grid.trigger('pointerleave', { pointerType: 'touch' });
    expect(wrapper.get(lens).get('strong').text()).toBe('1.234568 XOR');
    await grid.trigger('pointercancel');
    expect(wrapper.find(lens).exists()).toBe(false);
    expect(chart.attributes('aria-valuenow')).toBe('0');
    wrapper.unmount();
  });

  it('skips blank cells and navigates by hour or column without inventing missing valuations', async () => {
    const study = market();
    const closes = Array<bigint>(961).fill(1n);
    study.walkForward!.endAt = start + 960 * 3_600_000;
    const wrapper = mount(QuantStudySummary, { props: { market: study, closes, locale: 'en-US', paused: true } });
    const grid = wrapper.get('.hour-grid');
    const lens = '[data-testid="hour-lens"]';
    const key = (key: string) => grid.trigger('keydown', { key });
    vi.spyOn(grid.element, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 410, 240));
    await key('Home');
    expect(wrapper.get(lens).get('strong').text()).toBe('1e-36 XOR');
    expect(wrapper.find('.equity-cursor').exists()).toBe(true);
    await key('ArrowRight');
    expect(wrapper.find('.equity-cursor').exists()).toBe(false);
    expect(grid.attributes('aria-valuenow')).toBe('1');
    await key('PageUp');
    expect(grid.attributes('aria-valuenow')).toBe('25');
    await key('PageDown');
    await key('ArrowLeft');
    await key('ArrowLeft');
    expect(grid.attributes('aria-valuenow')).toBe('0');
    await key('End');
    await key('ArrowUp');
    expect(grid.attributes('aria-valuenow')).toBe('960');
    await grid.trigger('pointermove', { clientX: 405, clientY: 15 });
    expect(wrapper.find(lens).exists()).toBe(false);
    await key('Home');
    await key('Escape');
    expect(wrapper.find(lens).exists()).toBe(false);
    await key('Home');
    await grid.trigger('blur');
    expect(wrapper.find(lens).exists()).toBe(false);
    await key('Home');
    await wrapper.setProps({ closes: [1n, 2n] });
    expect(wrapper.find(lens).exists()).toBe(false);
    expect(grid.attributes('aria-valuenow')).toBe('1');
    wrapper.unmount();
  });

  it('links the compact candles and hourly grid to period inspection while retaining the full return', async () => {
    const study = market();
    const test = study.walkForward!;
    test.equity = study.folds.flatMap((f) =>
      [f.startAt, f.endAt].map((timestamp) => ({ timestamp, price: '1', value: '10' }))
    );
    const closes = Array.from({ length: 504 }, (_, i) => BigInt(i + 1));
    const wrapper = mount(QuantStudySummary, { props: { market: study, closes, locale: 'en-US' } });
    expect(wrapper.get('.hour-label b').text()).toBe('504');
    expect(wrapper.get('.hour-counts .up').text()).toContain('503');
    expect(wrapper.findAll('.study-close svg rect')).toHaveLength(96);
    const second = wrapper.get('[data-testid="study-period-1"]');
    await second.trigger('click');
    await wrapper.vm.$nextTick();
    expect(second.attributes('aria-pressed')).toBe('true');
    expect(wrapper.get('.study-hours rect').attributes('x')).toBe('19');
    expect(wrapper.get('.equity-plot').attributes('aria-valuenow')).toBe('3');
    expect(wrapper.get('[data-testid="quant-study-return"]').text()).toBe('+3.9%');
    await second.trigger('click');
    await wrapper.vm.$nextTick();
    expect(wrapper.find('.study-hours rect').exists()).toBe(false);
    expect(wrapper.find('.equity-cursor').exists()).toBe(false);
    await wrapper.setProps({ closes: [] });
    expect(wrapper.find('.study-hours').exists()).toBe(false);
    expect(wrapper.find('.study-close').exists()).toBe(false);
    wrapper.unmount();
  });
});
