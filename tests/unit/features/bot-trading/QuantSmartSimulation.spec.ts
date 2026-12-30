import { mount } from '@vue/test-utils';
import { afterEach, expect, it, vi } from 'vitest';
import QuantSmartSimulation from '@/features/bot-trading/components/quant/QuantSmartSimulation.vue';
import { FPNumber } from '@/lib/substrate/math';

vi.mock('@/composables/useTranslation', () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) => (values ? `${key} ${JSON.stringify(values)}` : key),
  }),
}));

const config = FPNumber.DELIMITERS_CONFIG;
afterEach(() => {
  FPNumber.DELIMITERS_CONFIG = config;
});

it('keeps the pinned Smart run, its delay assumptions and its two liquidity scenarios distinct', () => {
  const wrapper = mount(QuantSmartSimulation, { props: { locale: 'en-US' } });
  expect(wrapper.get('h3').text()).toContain('XOR/DAI');
  expect(wrapper.get('header').text()).toContain('bots.quant.atlas.rejected');
  expect(wrapper.get('time').attributes('datetime')).toBe('2026-12-16T06:00:00.000Z');
  expect(wrapper.text()).toContain('bots.quant.smartSimulation.delay {"min":12,"max":60}');
  expect(wrapper.text()).toContain('{"sessions":"2,520","days":14,"capital":"10","approved":"1,800"}');
  expect(wrapper.text()).toContain('{"scenarios":24,"starts":14}');
  const ordinary = wrapper.get('[data-testid="smart-ordinary"]');
  const carry = wrapper.get('[data-testid="smart-carry"]');
  expect(ordinary.get('strong').text()).toBe('+0.2054%');
  expect(ordinary.get('strong').classes()).toContain('gain');
  expect(ordinary.get('.net bdi').text()).toBe('+0.020538 XOR');
  expect(ordinary.findAll('dd').map((d) => d.text())).toEqual([
    '1,011',
    '492',
    '1,436 / 1,800',
    '9',
    '0.043735 XOR',
    '7.91%',
    '27',
    '8',
  ]);
  expect(carry.get('strong').text()).toBe('+0.2175%');
  expect(carry.get('.net bdi').text()).toBe('+0.021754 XOR');
  expect(carry.findAll('dd').map((d) => d.text())).toEqual([
    '881',
    '431',
    '1,506 / 1,800',
    '5',
    '0.037999 XOR',
    '7.91%',
    '19',
    '0',
  ]);
  wrapper.unmount();
});
it('keeps the small after-fee change visible in a decimal-comma locale', () => {
  FPNumber.DELIMITERS_CONFIG = { thousand: '.', decimal: ',' };
  const wrapper = mount(QuantSmartSimulation, { props: { locale: 'de-DE' } });
  expect(wrapper.get('strong').text()).toBe('+0,2054%');
  expect(wrapper.get('.net bdi').text()).toBe('+0,020538 XOR');
  expect(wrapper.get('dd').text()).toBe('1.011');
  wrapper.unmount();
});
