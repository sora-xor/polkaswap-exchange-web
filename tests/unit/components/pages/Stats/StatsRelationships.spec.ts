import { mount } from '@vue/test-utils';
import { nextTick, ref } from 'vue';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { chartLinkKey, createChartLink } from '@/components/shared/Chart/chartInspection';
import { createRelationshipSources, relationshipKey, type Source } from '@/components/shared/Chart/relationshipSources';
import { NETWORK_STATS_FILTERS } from '@/consts/snapshots';
import StatsRelationships from '@/features/misc/components/stats/StatsRelationships.vue';
import { FPNumber } from '@/lib/substrate/math';

vi.mock('@/composables/useTranslation', () => ({
  useTranslation: () => ({ t: (key: string) => key, TranslationConsts: { TVL: 'TVL' } }),
}));
vi.mock('@/components/shared/Widget/Base.vue', () => ({
  default: { template: '<section><slot name="filters"/><slot/></section>' },
}));

const hour = 3_600_000;
const start = Date.UTC(2026, 11, 15, 5);

/** Four observed pairs with two exact ties, one absent hour and a nonlinear association. */
function series(amounts: (string | null)[], unit: Source['unit']): Source {
  return {
    filter: ref({ ...NETWORK_STATS_FILTERS[0] }),
    points: amounts.map((amount, i) => ({
      timestamp: start + i * hour,
      value: amount !== null ? FPNumber.fromNatural(amount) : null,
    })),
    requestedAt: start + 23 * hour + 1000,
    step: hour,
    unit,
    loading: false,
  };
}

async function setup(
  view: 'volatility' | 'shifts' | 'anomalies' | 'shocks' | 'joint' | 'rolling' | 'trends' | 'scatter' = 'scatter'
) {
  const sources = createRelationshipSources();
  sources.volume = series(['0', '0', null, '1', '2'], { currency: '€', rate: 2 });
  sources.fees = series(['0', '0', '1', '1', '4'], { token: 'XOR' });
  sources.tvl = series(['4', '4', '2', '1', '0'], { currency: '$', rate: 1 });
  const link = createChartLink();
  const wrapper = mount(StatsRelationships, {
    global: { provide: { [relationshipKey]: sources, [chartLinkKey]: link } },
  });
  if (view !== 'volatility') await wrapper.get(`[data-mode="${view}"]`).trigger('click');
  return { sources, link, wrapper };
}

describe('Statistics relationship explorer', () => {
  afterEach(() => vi.useRealTimers());

  it('compares horizons at the exact UTC slot and switches between percentile and downside share', async () => {
    const { wrapper, sources, link } = await setup('volatility');
    sources.volume = series(
      Array.from({ length: 23 }, (_, i) => String(i + 1)),
      { currency: '$', rate: 1 }
    );
    await nextTick();
    const horizons = wrapper.findAll('.horizon');
    expect(horizons.map((h) => h.attributes('data-size'))).toEqual(['3', '6', '12']);
    expect(horizons.map((h) => h.get('bdi').text())).toEqual(['50%', '50%', '50%']);
    expect(horizons[1].attributes('aria-pressed')).toBe('true');
    const strip = horizons[2].get('.stripe');
    vi.spyOn(strip.element, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 0, 230, 25));
    await strip.trigger('pointerdown', { clientX: 155 });
    expect(wrapper.get('.interactive').attributes('aria-valuenow')).toBe('15');
    await horizons[2].trigger('click');
    await nextTick();
    expect(link.cursor.value?.bucket).toBe(start / hour + 14);
    expect(horizons[2].attributes('aria-pressed')).toBe('true');
    expect(wrapper.get('.windows [aria-pressed=true]').text()).toBe('12');
    expect(wrapper.get('[data-stat="level"]').text()).toBe('$15');
    await wrapper.get('[data-map="downside"]').trigger('click');
    expect(horizons.map((h) => h.get('bdi').text())).toEqual(['0%', '0%', '0%']);
    expect(wrapper.get('.interactive').attributes('aria-valuetext')).toContain('downside 0%');
    expect(horizons[2].get('path').attributes('d').match(/M/g)).toHaveLength(11);
    await strip.trigger('pointermove', { clientX: 55 });
    expect(wrapper.findAll('.stripe .marker')).toHaveLength(1);
    expect(horizons[2].get('bdi').text()).toBe('—');
    await wrapper.get('[data-map="percentile"]').trigger('click');
    expect(horizons[0].get('bdi').text()).toBe('50%');
    wrapper.unmount();
  });

  it('keeps keyboard inspection through the heatmap and clears the guide when focus leaves the group', async () => {
    const { wrapper, sources, link } = await setup('volatility');
    sources.volume = series(
      Array.from({ length: 23 }, (_, i) => String(i + 1)),
      { currency: '$', rate: 1 }
    );
    await nextTick();
    const slider = wrapper.get('.interactive');
    await slider.trigger('keydown', { key: 'End' });
    await slider.trigger('keydown', { key: 'ArrowLeft' });
    const row = wrapper.get('.horizon[data-size="12"]');
    await slider.trigger('focusout', { relatedTarget: row.element });
    await row.trigger('click');
    await nextTick();
    expect(slider.attributes('aria-valuenow')).toBe('22');
    expect(link.cursor.value?.bucket).toBe(start / hour + 21);
    await row.trigger('focusout', { relatedTarget: wrapper.get('.play').element });
    expect(link.cursor.value).toBeNull();
    wrapper.unmount();
  });

  it('distinguishes missing or entirely flat windows from declines and drops old horizons on a source change', async () => {
    const { wrapper, sources, link } = await setup('volatility');
    const levels: (string | null)[] = Array.from({ length: 23 }, (_, i) => String(23 - i));
    levels[17] = null;
    sources.volume = series(levels, { currency: '$', rate: 1 });
    await nextTick();
    await wrapper.get('[data-map="downside"]').trigger('click');
    const rows = wrapper.findAll('.horizon');
    expect(rows.map((row) => row.get('bdi').text())).toEqual(['100%', '—', '—']);
    const strip = rows[0].get('.stripe');
    vi.spyOn(strip.element, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 0, 230, 25));
    await strip.trigger('pointerdown', { clientX: 185 });
    await rows[0].trigger('click');
    await nextTick();
    expect(link.cursor.value).toBeNull();
    expect(wrapper.get('.interactive').attributes('aria-valuenow')).toBe('18');
    expect(wrapper.find('.stripe .marker').exists()).toBe(false);
    await wrapper.findAll('.adjust button')[1].trigger('click');
    sources.volume = series(Array(23).fill('7'), { currency: '$', rate: 1 });
    await nextTick();
    await wrapper.findAll('.adjust button')[0].trigger('click');
    expect(rows.every((row) => row.get('bdi').text() === '—')).toBe(true);
    expect(wrapper.get('[data-stat="sigma"]').text()).toBe('$0');
    wrapper.unmount();
  });

  it('jumps to the largest MAD breach, then leaves zero-deviation baselines unscored', async () => {
    const { wrapper, sources, link } = await setup('anomalies');
    sources.volume = series(['1', '2', '3', '4', '5', '6', '20', '4', '3', '2', '1', '2', '3', '60'], {
      currency: '€',
      rate: 2,
    });
    await nextTick();
    await wrapper.findAll('.adjust button')[2].trigger('click');
    expect(wrapper.get('.inner').attributes('d')).toBe('');
    const peaks = wrapper.findAll('.peaks button');
    expect(peaks).toHaveLength(2);
    await peaks[0].trigger('click');
    expect(link.cursor.value?.bucket).toBe(start / hour + 13);
    expect(peaks[0].attributes('aria-pressed')).toBe('true');
    await peaks[1].trigger('click');
    expect(link.cursor.value?.bucket).toBe(start / hour + 6);
    expect(wrapper.get('[data-stat="mad"]').text()).toBe('€3');
    expect(wrapper.get('[data-stat="score"]').text()).toBe('7.42');
    expect(wrapper.get('.interactive').attributes('aria-valuetext')).toContain('modifiedZ 7.42');
    sources.volume = series([...Array(22).fill('1'), '20'], { currency: '€', rate: 2 });
    await nextTick();
    expect(wrapper.find('.peaks').exists()).toBe(false);
    expect(wrapper.get('[data-stat="score"]').text()).toBe('—');
    expect(wrapper.get('.play').attributes('disabled')).toBeDefined();
    await wrapper.findAll('.adjust button')[0].trigger('click');
    expect(wrapper.findAll('.peaks button')).toHaveLength(1);
    expect(wrapper.find('.score-line').exists()).toBe(false);
    wrapper.unmount();
  });

  it('jumps by shock direction and recalculates shares at the same hour when the threshold changes', async () => {
    const { wrapper, sources, link } = await setup('shocks');
    delete sources.fees;
    sources.volume = series(['0', '1', '0', '1', '3', '0', '5', '6'], { currency: '€', rate: 2 });
    await nextTick();
    expect(wrapper.findAll('select')).toHaveLength(2);
    await wrapper.findAll('.windows button')[0].trigger('click');
    const stat = (key: string) => wrapper.get('[data-stat="' + key + '"]').text();
    expect(wrapper.get('.flags bdi').text()).toBe('2 / 4');
    await wrapper.get('.breakdown button.up').trigger('click');
    expect(link.cursor.value?.bucket).toBe(start / hour + 6);
    expect(stat('change')).toBe('+€10');
    expect(stat('up')).toBe('74.3%');
    expect(stat('down')).toBe('17.8%');
    expect(stat('total')).toBe('92.1%');
    await wrapper.get('[data-scale="log"]').trigger('click');
    expect(wrapper.findAll('.tick.mid')).toHaveLength(2);
    expect(stat('change')).toBe('+€10');
    expect(stat('total')).toBe('92.1%');
    expect(wrapper.get('.note').text()).toContain('logScaleHint');
    await wrapper.get('[data-scale="linear"]').trigger('click');
    expect(wrapper.findAll('.tick.mid')).toHaveLength(0);
    await wrapper.get('.breakdown button.up').trigger('focusout', { relatedTarget: wrapper.get('.flags').element });
    expect(link.cursor.value?.bucket).toBe(start / hour + 6);
    await wrapper.get('.breakdown button.down').trigger('click');
    expect(link.cursor.value?.bucket).toBe(start / hour + 5);
    expect(stat('change')).toBe('−€6');
    expect(stat('multiple')).toBe('2.12×');
    expect(wrapper.get('.interactive').attributes('aria-valuetext')).toContain('downShocks 69.2%');
    await wrapper.findAll('.factors button')[1].trigger('click');
    expect(link.cursor.value?.bucket).toBe(start / hour + 5);
    expect(stat('down')).toBe('0%');
    expect(stat('other')).toBe('100%');
    expect(wrapper.get('.flags').attributes('disabled')).toBeDefined();
    expect(wrapper.get('.breakdown button.down').attributes('disabled')).toBeDefined();
    await wrapper.findAll('.factors button')[0].trigger('click');
    await wrapper.get('.flags').trigger('click');
    expect(link.cursor.value?.bucket).toBe(start / hour + 6);
    await wrapper.get('.flags').trigger('click');
    expect(link.cursor.value?.bucket).toBe(start / hour + 5);
    wrapper.unmount();
  });

  it('never assigns a shock score to the seed or a gap and discards the cursor on source replacement', async () => {
    const { wrapper, sources, link } = await setup('shocks');
    sources.volume = series(['3', '3', '3', '3', '3', '5', null, '7'], { token: 'XOR' });
    await nextTick();
    expect(wrapper.get('.play').attributes('disabled')).toBeDefined();
    expect(wrapper.get('.notice').text()).toContain('insufficient');
    await wrapper.findAll('.windows button')[0].trigger('click');
    await wrapper.get('.flags').trigger('click');
    expect(wrapper.get('[data-stat="multiple"]').text()).toBe('—');
    expect(wrapper.get('[data-stat="total"]').text()).toBe('100%');
    expect(wrapper.get('[data-stat="change"]').text()).toBe('+2 XOR');
    const timeline = wrapper.get('.shocks .timeline');
    vi.spyOn(timeline.element, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 230, 300));
    await timeline.trigger('pointermove', { clientX: 65 });
    expect(link.cursor.value).toBeNull();
    expect(wrapper.find('.slice').exists()).toBe(false);
    expect(wrapper.get('[data-stat="level"]').text()).toBe('—');
    await timeline.trigger('pointerdown', { clientX: 35 });
    expect(wrapper.get('[data-stat="rms"]').text()).toBe('0 XOR');
    expect(wrapper.get('[data-stat="prior"]').text()).toBe('—');
    expect(wrapper.get('.summary').text()).toContain('noBaseline');
    sources.volume = series(['4', '4', '4', '4', '4', '4', null, '0'], { token: 'XOR' });
    await nextTick();
    expect(link.cursor.value).toBeNull();
    expect(wrapper.get('.flags bdi').text()).toBe('0 / 2');
    await wrapper.get('.interactive').trigger('keydown', { key: 'End' });
    expect(wrapper.get('[data-stat="change"]').text()).toBe('—');
    wrapper.unmount();
  });

  it('opens on the primary metric, preserves its units and links its most volatile interval without a second chart', async () => {
    const { wrapper, sources, link } = await setup('volatility');
    delete sources.fees;
    expect(wrapper.get('[data-mode="volatility"]').attributes('aria-pressed')).toBe('true');
    const levels = Array(23).fill('1');
    levels[6] = '4';
    sources.volume = series(levels, { currency: '€', rate: 2 });
    await nextTick();
    expect(wrapper.findAll('select')).toHaveLength(2);
    expect(wrapper.get('.coverage bdi').text()).toBe('23 / 23');
    expect(wrapper.get('[data-stat="sigma"]').text()).toBe('€0');
    expect(wrapper.get('[data-stat="change"]').text()).toBe('€0');
    expect(wrapper.get('.peak bdi').text()).toBe('€3.46');
    await wrapper.get('.peak').trigger('click');
    expect(link.cursor.value?.bucket).toBe(start / hour + 7);
    expect(wrapper.get('[data-stat="sigma"]').text()).toBe('€3.46');
    expect(wrapper.get('[data-stat="change"]').text()).toBe('−€6');
    expect(wrapper.get('[data-stat="level"]').text()).toBe('€2');
    expect(wrapper.get('.window').attributes('style')).toContain('width');
    const slider = wrapper.get('.interactive');
    await slider.trigger('keydown', { key: 'ArrowLeft' });
    expect(slider.attributes('aria-valuetext')).toContain('+€6');
    await wrapper.findAll('.adjust button')[1].trigger('click');
    expect(link.cursor.value).toBeNull();
    expect(wrapper.get('[data-stat="sigma"]').text()).toBe('0%');
    await slider.trigger('keydown', { key: 'Home' });
    expect(wrapper.get('[data-stat="change"]').text()).toBe('—');
    expect(wrapper.find('.window').exists()).toBe(false);
    wrapper.unmount();
  });

  it('keeps signed changes visible when zeros interrupt every percentage window and clears stale data on load', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const { wrapper, sources, link } = await setup('volatility');
    sources.volume = series(
      Array.from({ length: 23 }, (_, i) => (i % 2 ? '1' : '0')),
      { currency: '$', rate: 1 }
    );
    await nextTick();
    await wrapper.get('.play').trigger('click');
    expect(link.cursor.value?.bucket).toBe(start / hour + 6);
    await wrapper.findAll('.adjust button')[1].trigger('click');
    expect(vi.getTimerCount()).toBe(0);
    expect(link.cursor.value).toBeNull();
    expect(wrapper.get('.peak').attributes('disabled')).toBeDefined();
    expect(wrapper.get('.empty').text()).toContain('insufficient');
    expect(wrapper.get('[data-stat="change"]').text()).toBe('−100%');
    expect(wrapper.get('[data-stat="sigma"]').text()).toBe('—');
    await wrapper.get('.interactive').trigger('keydown', { key: 'ArrowLeft' });
    sources.volume = { ...sources.volume!, loading: true };
    await nextTick();
    expect(link.cursor.value).toBeNull();
    expect(wrapper.find('.drawing').exists()).toBe(false);
    expect(wrapper.get('.pending').exists()).toBe(true);
    wrapper.unmount();
  });

  it('compares only to the preceding window, wraps through flags, and clears the cursor on threshold changes', async () => {
    const { wrapper, sources, link } = await setup('anomalies');
    sources.volume = series(['1', '2', '3', '4', '5', '6', '10', '0', '20'], { currency: '$', rate: 1 });
    await nextTick();
    const button = wrapper.get('button.flags');
    expect(button.get('bdi').text()).toBe('2 / 3');
    expect(wrapper.get('[data-stat="level"]').text()).toBe('—');
    await button.trigger('click');
    expect(link.cursor.value?.bucket).toBe(start / hour + 6);
    expect(wrapper.get('.main.high').text()).toContain('↑');
    expect(wrapper.get('.pin.high').exists()).toBe(true);
    expect(wrapper.get('[data-stat="level"]').text()).toBe('$10');
    expect(wrapper.get('[data-stat="limits"]').text()).toBe('−$1.5 – $8.5');
    expect(wrapper.get('[data-stat="median"]').text()).toBe('$3.5');
    expect(wrapper.get('.outer').attributes('fill-rule')).toBe('evenodd');
    expect(wrapper.get('.window').attributes('style')).toContain('left: 0%');
    expect(wrapper.get('.interactive').attributes('aria-valuetext')).toContain('flagged');
    await button.trigger('click');
    expect(link.cursor.value?.bucket).toBe(start / hour + 8);
    await button.trigger('click');
    expect(link.cursor.value?.bucket).toBe(start / hour + 6);
    await wrapper.findAll('.adjust button')[1].trigger('click');
    expect(link.cursor.value).toBeNull();
    expect(button.get('bdi').text()).toBe('1 / 3');
    await wrapper.get('[data-mode="volatility"]').trigger('click');
    expect(wrapper.find('.outer').exists()).toBe(false);
    expect(wrapper.find('.changes').exists()).toBe(true);
    wrapper.unmount();
  });

  it('distinguishes a tiny downward flag from its flat token baseline and keeps pair selection valid', async () => {
    const { wrapper, sources } = await setup('anomalies');
    sources.fees = series([...Array(6).fill('34970000'), '34969999.999999999999999999'], { token: 'XOR' });
    const [axis, period] = wrapper.findAll('select');
    await axis.setValue('fees');
    await wrapper.get('button.flags').trigger('click');
    expect(wrapper.get('.main.low').text()).toContain('↓');
    expect(wrapper.get('[data-stat="level"]').text()).not.toBe(wrapper.get('[data-stat="limits"]').text());
    await period.setValue('1W');
    expect(sources.volume!.filter.value.label).toBe('1D');
    expect(sources.fees!.filter.value.label).toBe('1W');
    expect(wrapper.get('.field').classes()).toContain('dense');
    await wrapper.get('[data-mode="rolling"]').trigger('click');
    expect(wrapper.findAll('select').map((el) => el.element.value)).toEqual(['fees', 'volume', '']);
    wrapper.unmount();
  });

  it('inspects the two windows of a shift and retains the inspected slot on threshold and scale changes', async () => {
    const { wrapper, sources, link } = await setup('shifts');
    expect(wrapper.findAll('select')).toHaveLength(2);
    expect(wrapper.findAll('.windows button').map((b) => b.text())).toEqual(['3', '6']);
    expect(wrapper.get('.windows [aria-pressed=true]').text()).toBe('6');
    const levels = Array(23).fill('0');
    levels[7] = '10';
    sources.volume = series(levels, { currency: '€', rate: 2 });
    await nextTick();
    const stat = (key: string) => wrapper.get('[data-stat="' + key + '"]').text();
    expect(stat('high')).toBe('1 / 11');
    expect(stat('low')).toBe('6 / 11');
    expect(wrapper.get('.run').attributes('data-start')).toBe('14');
    await wrapper.get('.run').trigger('click');
    expect(link.cursor.value?.bucket).toBe(start / hour + 14);
    expect(stat('recent')).toBe('€0');
    // Both +10 and −10 fall inside the previous six changes. σ = 2 × √(200/6) in euros.
    expect(stat('prior')).toBe('€11.55');
    expect(stat('ratio')).toBe('0×');
    expect(wrapper.get('.run').attributes('aria-current')).toBe('true');
    expect(wrapper.get('.run-span.low').attributes('style')).toContain('26.0869');
    expect(wrapper.findAll('.block')).toHaveLength(2);
    expect(wrapper.get('.block.recent').attributes('style')).toContain('39.1304');
    expect(wrapper.get('.block.prior').attributes('style')).toContain('13.0434');
    await wrapper.get('.jump.high').trigger('click');
    expect(stat('recent')).toBe('€11.55');
    expect(stat('prior')).toBe('€0');
    expect(wrapper.get('.run-span.high').attributes('style')).toContain('4.3478');
    expect(stat('ratio')).toBe('—');
    expect(wrapper.get('.interactive').attributes('aria-valuetext')).toContain('highShift');
    await wrapper.get('.factors button').trigger('click');
    await wrapper.get('[data-scale="log"]').trigger('click');
    expect(stat('recent')).toBe('€11.55');
    expect(link.cursor.value?.bucket).toBe(start / hour + 12);
    expect(wrapper.findAll('.tick')).toHaveLength(3);
    await wrapper.get('.jump.low').trigger('click');
    expect(link.cursor.value?.bucket).toBe(start / hour + 14);
    await wrapper.get('.jump.low').trigger('click');
    expect(link.cursor.value?.bucket).toBe(start / hour + 15);
    await wrapper.get('.windows button').trigger('click');
    expect(link.cursor.value).toBeNull();
    wrapper.unmount();
  });

  it('skips incomplete comparisons and withdraws shift readouts after a source change', async () => {
    const { wrapper, sources, link } = await setup('shifts');
    expect(wrapper.get('.notice').text()).toContain('insufficient');
    expect(wrapper.get('.play').attributes('disabled')).toBeDefined();
    expect(wrapper.get('[data-stat="high"]').text()).toBe('—');
    expect(wrapper.find('.run').exists()).toBe(false);
    expect(wrapper.find('.run-span').exists()).toBe(false);
    const flat = Array(13).fill('1');
    sources.volume = series([...flat, null, ...flat.slice(0, 9)], { token: 'XOR' });
    await nextTick();
    expect(wrapper.get('[data-stat="high"]').text()).toBe('0 / 1');
    expect(wrapper.get('.jump.high').attributes('disabled')).toBeDefined();
    await wrapper.get('.play').trigger('click');
    expect(wrapper.get('.interactive').attributes('aria-valuenow')).toBe('13');
    expect(wrapper.get('[data-stat="prior"]').text()).toBe('0 XOR');
    expect(wrapper.get('[data-stat="ratio"]').text()).toBe('—');
    const timeline = wrapper.get('.timeline');
    vi.spyOn(timeline.element, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 230, 90));
    await timeline.trigger('pointermove', { clientX: 135 });
    expect(link.cursor.value).toBeNull();
    expect(wrapper.get('[data-stat="recent"]').text()).toBe('—');
    expect(wrapper.find('.block').exists()).toBe(false);
    await timeline.trigger('pointerdown', { clientX: 195 });
    expect(wrapper.get('[data-stat="recent"]').text()).toBe('—');
    expect(wrapper.find('.block').exists()).toBe(false);
    await timeline.trigger('pointermove', { clientX: 205 });
    expect(wrapper.get('[data-stat="recent"]').text()).toBe('0 XOR');
    expect(wrapper.get('[data-stat="prior"]').text()).toBe('—');
    expect(wrapper.findAll('.block')).toHaveLength(1);
    sources.volume = { ...sources.volume!, loading: true };
    await nextTick();
    expect(wrapper.find('.shifts').exists()).toBe(false);
    expect(link.cursor.value).toBeNull();
    expect(wrapper.find('.pending').exists()).toBe(true);
    wrapper.unmount();
  });

  it('shows matched shock counts, direction, expected counts and lift, and links only simultaneous events', async () => {
    const { wrapper, sources, link } = await setup('joint');
    sources.volume = series(['10', '10', '10', '10', '11', '11', '7', '7', '7', '23', '23', '23'], {
      currency: '€',
      rate: 2,
    });
    sources.fees = series(['0', '0', '0', '0', '1', '5', '21', '21', '21', '21', '85', '85'], { token: 'XOR' });
    await nextTick();
    await wrapper.findAll('.windows button')[0].trigger('click');
    const stat = (key: string) => wrapper.get('[data-stat="' + key + '"]').text();
    expect(stat('both')).toBe('2 / 8');
    expect(stat('aligned')).toBe('1 / 2');
    expect(stat('lift')).toBe('1.33×');
    expect(stat('phi')).toBe('+0.258');
    expect(stat('expected')).toBe('1.5');
    expect(wrapper.findAll('[data-lag]')).toHaveLength(7);
    const jump = wrapper.get('.joint-jump');
    await jump.trigger('click');
    expect(link.cursor.value?.bucket).toBe(start / hour + 4);
    expect(stat('multiple')).toBe('—');
    expect(stat('change')).toBe('+€2');
    expect(wrapper.get('.date').text()).toBe('12-15 09:00 UTC');
    await jump.trigger('click');
    expect(link.cursor.value?.bucket).toBe(start / hour + 6);
    expect(wrapper.get('.interactive').attributes('aria-valuetext')).toContain('chartStatistics.joint');
    await wrapper.get('[data-lag="1"]').trigger('click');
    expect(link.cursor.value).toBeNull();
    expect(stat('offset')).toBe('+chartStatistics.oneHour');
    expect(wrapper.get('.interactive').attributes('aria-valuemax')).toBe('22');
    await jump.trigger('click');
    expect(link.cursor.value).toBeNull();
    expect(wrapper.get('.date').text()).toBe('12-15 09:00 → 12-15 10:00 UTC');
    expect(wrapper.get('[data-side="right"] [data-stat="change"]').text()).toBe('+4 XOR');
    const visitor = Symbol('other');
    link.select(visitor, hour, start + hour);
    await nextTick();
    expect(wrapper.get('.date').text()).toBe('12-15 09:00 → 12-15 10:00 UTC');
    await wrapper.get('.interactive').trigger('keydown', { key: 'Home' });
    expect(link.cursor.value?.owner).toBe(visitor);
    expect(wrapper.get('.date').text()).toBe('12-15 05:00 → 12-15 06:00 UTC');
    expect(wrapper.get('.interactive').attributes('aria-valuetext')).toContain('noBaseline');
    await wrapper.get('[data-lag="-1"]').trigger('click');
    await wrapper.get('.interactive').trigger('keydown', { key: 'Home' });
    expect(wrapper.get('.date').text()).toBe('12-15 06:00 → 12-15 05:00 UTC');
    wrapper.unmount();
  });

  it('withdraws joint results on new sources, uncovered history and incompatible grids', async () => {
    const { wrapper, sources } = await setup('joint');
    const levels = ['1', '2', '3', '4', '5', '6', '7', '100', '100'];
    sources.volume = series(levels, { token: 'XOR' });
    sources.fees = series(levels, { token: 'XOR' });
    await nextTick();
    expect(wrapper.get('.joint-jump bdi').text()).toBe('1 / 2');
    await wrapper.findAll('.factors button')[2].trigger('click');
    expect(wrapper.get('.joint-jump bdi').text()).toBe('1 / 2');
    sources.fees = series(Array(9).fill('1'), { token: 'XOR' });
    await nextTick();
    await wrapper.findAll('.factors button')[0].trigger('click');
    expect(wrapper.get('.joint-jump bdi').text()).toBe('0 / 2');
    expect(wrapper.get('[data-stat="lift"]').text()).toBe('—');
    expect(wrapper.get('[data-stat="phi"]').text()).toBe('—');
    expect(wrapper.get('[data-stat="expected"]').text()).toBe('0');
    expect(wrapper.get('.joint-jump').attributes('disabled')).toBeDefined();
    sources.fees = series(['0', null, '2'], { token: 'XOR' });
    await nextTick();
    expect(wrapper.get('.joint-jump bdi').text()).toBe('—');
    expect(wrapper.get('.notice').text()).toContain('insufficient');
    expect(wrapper.get('.play').attributes('disabled')).toBeDefined();
    sources.fees = { ...sources.fees!, loading: true };
    await nextTick();
    expect(wrapper.find('.joint').exists()).toBe(false);
    expect(wrapper.find('.pending').exists()).toBe(true);
    sources.fees = { ...sources.fees!, loading: false, step: 24 * hour };
    await nextTick();
    expect(wrapper.get('.waiting').text()).toContain('jointMissing');
    wrapper.unmount();
  });

  it('opens on a six-hour trailing window and changes the window without carrying over playback', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const { wrapper, sources, link } = await setup('rolling');
    expect(wrapper.get('[data-mode="rolling"]').attributes('aria-pressed')).toBe('true');
    const values = Array.from({ length: 23 }, (_, i) => String(i + 1));
    sources.volume = series(values, { currency: '€', rate: 2 });
    sources.fees = series([...values].reverse(), { token: 'XOR' });
    await nextTick();
    const windows = wrapper.findAll('.windows button');
    expect(windows.map((button) => button.text())).toEqual(['3', '6', '12']);
    expect(windows[1].attributes('aria-pressed')).toBe('true');
    const slider = wrapper.get('.interactive');
    expect(wrapper.get('.date').text()).toBe('12-15 22:00 – 12-16 03:00 UTC');
    expect(wrapper.findAll('[data-coefficient]').map((el) => el.text())).toEqual(['−1', '−1']);
    expect(wrapper.findAll('.profile .reading bdi').map((el) => el.text())).toEqual(['€46', '1 XOR']);
    expect(wrapper.findAll('.profile .highlight')).toHaveLength(2);
    expect(wrapper.findAll('.dates span')).toHaveLength(5);
    await slider.trigger('keydown', { key: 'Home' });
    expect(wrapper.get('[data-coefficient="pearson"]').text()).toBe('—');
    expect(wrapper.find('.window').exists()).toBe(false);
    expect(slider.attributes('aria-valuetext')).toContain('unavailable');
    await slider.trigger('keydown', { key: 'Escape' });
    await wrapper.get('.play').trigger('click');
    expect(link.cursor.value?.bucket).toBe(start / hour + 5);
    await vi.advanceTimersByTimeAsync(700);
    expect(link.cursor.value?.bucket).toBe(start / hour + 6);
    await windows[2].trigger('click');
    expect(vi.getTimerCount()).toBe(0);
    expect(link.cursor.value).toBeNull();
    expect(wrapper.get('.date').text()).toBe('12-15 16:00 – 12-16 03:00 UTC');
    await slider.trigger('keydown', { key: 'End' });
    expect(slider.attributes('aria-valuetext')).toContain('€46');
    expect(slider.attributes('aria-valuetext')).toContain('spearman −1');
    expect(wrapper.get('.window').attributes('style')).toContain('--end: 0%');
    wrapper.unmount();
  });

  it('keeps original observations accessible without any eligible window and navigates around a missing slot', async () => {
    const { wrapper, link } = await setup('rolling');
    expect(wrapper.get('.empty').text()).toContain('noWindow');
    expect(wrapper.get('.play').attributes('disabled')).toBeDefined();
    expect(wrapper.find('.traces').exists()).toBe(false);
    const timeline = wrapper.get('.timeline');
    const slider = wrapper.get('.interactive');
    vi.spyOn(timeline.element, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 0, 230, 20));
    await timeline.trigger('pointerdown', { clientX: 35 });
    expect(slider.attributes('aria-valuenow')).toBe('3');
    expect(wrapper.get('.profile bdi').text()).toBe('—');
    await slider.trigger('keydown', { key: 'ArrowLeft' });
    expect(link.cursor.value?.bucket).toBe(start / hour + 1);
    expect(wrapper.get('.profile bdi').text()).toBe('€0');
    await timeline.trigger('pointermove', { clientX: 35 });
    await slider.trigger('keydown', { key: 'ArrowRight' });
    expect(link.cursor.value?.bucket).toBe(start / hour + 3);
    await wrapper.get('[data-mode="trends"]').trigger('click');
    expect(link.cursor.value).toBeNull();
    expect(wrapper.get('.levels bdi').text()).toBe('—');
    wrapper.unmount();
  });

  it('fits elapsed UTC time, keeps flat series distinct from missing ones and links both rows to the same slot', async () => {
    const { wrapper, sources, link } = await setup('trends');
    sources.volume = series(['0', '1', null, '3', '4'], { currency: '€', rate: 2 });
    sources.fees = series(['1', '1', '1', '1', '1'], { token: 'XOR' });
    await nextTick();
    expect(wrapper.findAll('.slope bdi').map((el) => el.text())).toEqual(['+€2', '0 XOR']);
    expect(wrapper.findAll('.fit bdi').map((el) => el.text())).toEqual(['100%', '€0', '—', '0 XOR']);
    expect(wrapper.findAll('.band')).toHaveLength(2);
    expect(wrapper.findAll('.fitted-line')).toHaveLength(2);
    const timeline = wrapper.findAll('.timeline')[1];
    vi.spyOn(timeline.element, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 0, 230, 20));
    await timeline.trigger('pointermove', { clientX: 45 });
    expect(link.cursor.value?.bucket).toBe(start / hour + 3);
    expect(wrapper.findAll('.levels bdi').map((el) => el.text())).toEqual(['€6', '€6', '1 XOR', '1 XOR']);
    expect(wrapper.findAll('.pin.estimate')).toHaveLength(2);
    await timeline.trigger('pointerdown', { clientX: 35 });
    expect(wrapper.find('.residual').exists()).toBe(false);
    expect(wrapper.findAll('.levels bdi').every((el) => el.text() === '—')).toBe(true);
    expect(link.cursor.value).toBeNull();
    wrapper.unmount();
  });

  it('preserves sub-codec-unit slopes in either direction and distinguishes nearby fitted levels', async () => {
    const { wrapper, sources } = await setup('trends');
    const amounts = ['0', '0', '0.000000000000000001'];
    sources.volume = series(amounts, { currency: '$', rate: 1 });
    sources.fees = series([...amounts].reverse(), { token: 'XOR' });
    await nextTick();
    expect(wrapper.findAll('.slope bdi').map((el) => el.text())).toEqual(['+$5.00e-19', '−5.00e-19 XOR']);
    sources.fees = series(['34970000', '34970001', '34970010'], { token: 'XOR' });
    await nextTick();
    await wrapper.get('.interactive').trigger('keydown', { key: 'End' });
    const [observed, fitted] = wrapper.findAll('.trend')[1].findAll('.levels bdi');
    expect(observed.text()).not.toBe(fitted.text());
    expect(observed.attributes('title')).toBe('34,970,010 XOR');
    wrapper.unmount();
  });

  it('starts with midranks, then changes the axes, line, and explained variation together', async () => {
    const { wrapper } = await setup();
    expect(wrapper.get('.coverage bdi').text()).toBe('4 / 23');
    expect(wrapper.findAll('.point')).toHaveLength(3);
    expect(wrapper.get('.stack').text()).toBe('2');
    expect(wrapper.get('.fit bdi').text()).toBe('100%');
    expect(wrapper.get('.x-extrema').text()).toContain('#1.5');
    const buttons = wrapper.findAll('button.measure');
    expect(buttons[1].attributes('aria-pressed')).toBe('true');
    const line = wrapper.get('.line line').attributes();
    await buttons[0].trigger('click');
    expect(buttons[0].attributes('aria-pressed')).toBe('true');
    expect(wrapper.get('.x-extrema').text()).toContain('€4');
    expect(wrapper.get('.y-extrema').text()).toContain('4 XOR');
    expect(wrapper.get('.line line').attributes()).not.toEqual(line);
    expect(wrapper.get('.fit bdi').text()).not.toBe('100%');
    await buttons[1].trigger('click');
    expect(wrapper.get('.fit bdi').text()).toBe('100%');
    wrapper.unmount();
  });

  it('applies a shared preset only to the chosen charts, clearing stale results on a loading or missing source', async () => {
    const { wrapper, sources } = await setup();
    const [x, y, period] = wrapper.findAll('select');
    expect(x.get('option[value="fees"]').attributes('disabled')).toBeDefined();
    await y.setValue('tvl');
    expect(wrapper.get('button.measure bdi').text()).toContain('−');
    await period.setValue('1W');
    expect(sources.volume!.filter.value.label).toBe('1W');
    expect(sources.tvl!.filter.value.label).toBe('1W');
    expect(sources.fees!.filter.value.label).toBe('1D');
    await y.setValue('fees');
    expect(period.element.value).toBe('');
    sources.fees = { ...sources.fees!, loading: true };
    await nextTick();
    expect(wrapper.find('.scatter').exists()).toBe(false);
    expect(wrapper.get('.pending').text()).toContain('loading');
    delete sources.fees;
    await nextTick();
    expect(wrapper.get('.waiting').text()).toContain('pairMissing');
    sources.fees = series(['0', '0', '0', '0', '0'], { token: 'XOR' });
    await nextTick();
    expect(wrapper.find('.measure').exists()).toBe(false);
    wrapper.unmount();
  });

  it('keeps each tied observation reachable by keyboard and links the correct UTC timestamp through gaps', async () => {
    const { wrapper, link } = await setup();
    const slider = wrapper.get('[role="slider"]');
    await slider.trigger('keydown', { key: 'Home' });
    expect(wrapper.get('.reading').text()).toContain('05:00 UTC');
    expect(link.cursor.value?.bucket).toBe(start / hour);
    await slider.trigger('keydown', { key: 'ArrowRight' });
    expect(wrapper.get('.reading').text()).toContain('06:00 UTC');
    await slider.trigger('keydown', { key: 'ArrowUp' });
    expect(wrapper.get('.reading').text()).toContain('08:00 UTC');
    expect(slider.attributes('aria-valuetext')).toContain('€2');
    await slider.trigger('keydown', { key: 'End' });
    expect(slider.attributes('aria-valuenow')).toBe('4');
    await slider.trigger('keydown', { key: 'ArrowLeft' });
    expect(link.cursor.value?.bucket).toBe(start / hour + 3);
    await slider.trigger('keydown', { key: 'Escape' });
    expect(link.cursor.value).toBeNull();
    expect(wrapper.find('.reading').exists()).toBe(false);
    wrapper.unmount();
  });

  it('scrubs by time, leaves holes empty and selects actual points by proximity on touch', async () => {
    const { wrapper, link } = await setup();
    const strip = wrapper.get('.scrub');
    const field = wrapper.get('.field');
    vi.spyOn(strip.element, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 0, 230, 20));
    vi.spyOn(field.element, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 10, 230, 100));
    await strip.trigger('pointerdown', { clientX: 25 });
    expect(link.cursor.value?.bucket).toBe(start / hour + 1);
    await strip.trigger('pointermove', { clientX: 35 });
    expect(link.cursor.value).toBeNull();
    await field.trigger('pointerdown', { clientX: 239, clientY: 11 });
    expect(link.cursor.value?.bucket).toBe(start / hour + 4);
    await wrapper.get('.scatter').trigger('pointerleave', { pointerType: 'touch' });
    expect(wrapper.get('.reading').text()).toContain('4 XOR');
    await wrapper.get('.scatter').trigger('pointerleave', { pointerType: 'mouse' });
    expect(link.cursor.value).toBeNull();
    wrapper.unmount();
  });

  it('pauses and resumes, yields to linked inspection, then releases its timer and cursor on source changes', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const { wrapper, link, sources } = await setup();
    const play = wrapper.get('.play');
    await play.trigger('click');
    expect(play.attributes('title')).toContain('Pause');
    await vi.advanceTimersByTimeAsync(700);
    await play.trigger('click');
    await vi.advanceTimersByTimeAsync(3000);
    expect(wrapper.get('.reading').text()).toContain('06:00 UTC');
    expect(play.attributes('title')).toContain('Resume');
    await play.trigger('click');
    await vi.advanceTimersByTimeAsync(1500);
    expect(wrapper.get('.reading').text()).toContain('09:00 UTC');
    expect(vi.getTimerCount()).toBe(0);
    await play.trigger('click');
    const other = Symbol('fees');
    link.select(other, hour, start + 3 * hour);
    await nextTick();
    expect(vi.getTimerCount()).toBe(0);
    expect(wrapper.get('.reading').text()).toContain('08:00 UTC');
    link.select(other, hour, start + 2 * hour);
    await nextTick();
    expect(wrapper.find('.reading').exists()).toBe(false);
    await play.trigger('click');
    sources.fees = { ...sources.fees!, loading: true };
    await nextTick();
    expect(vi.getTimerCount()).toBe(0);
    expect(link.cursor.value).toBeNull();
    wrapper.unmount();
  });

  it('shows small differences and near-perfect fits without rounding them to equality', async () => {
    const { wrapper, sources } = await setup();
    sources.fees = series(['4', '4', null, '2', '0.000001'], { token: 'XOR' });
    sources.volume = series(['12345678.01', '12345678.01', null, '12345678.02', '12345678.03'], {
      currency: '$',
      rate: 1,
    });
    await nextTick();
    await wrapper.get('button.measure').trigger('click');
    expect(wrapper.get('.x-extrema').text()).toContain('$12,345,678.01');
    expect(wrapper.get('.x-extrema').text()).toContain('$12,345,678.03');
    expect(wrapper.get('button.measure bdi').text()).toBe('>−1');
    expect(wrapper.get('.fit bdi').text()).toBe('<100%');
    wrapper.unmount();
  });
});
