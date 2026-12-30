import { reactive } from 'vue';
import { describe, expect, it, vi } from 'vitest';

import {
  DEFAULT_SLIPPAGE_TABS_LIST,
  getTabName,
  prepareInputValue,
  slippageToleranceExtremeValues,
  useSlippageToleranceModel,
} from '@/components/shared/Settings/useSlippageToleranceModel';

/** Exercise the same reactive reads and writes as the settings store. */
function setup(slippageTolerance: string) {
  const settingsStore = reactive({
    language: 'en',
    slippageTolerance,
    setSlippageTolerance: vi.fn((value: string) => {
      settingsStore.slippageTolerance = value;
    }),
    setTransactionDeadline: vi.fn(),
  });
  return { settingsStore, model: useSlippageToleranceModel({ settingsStore }) };
}

describe('useSlippageToleranceModel', () => {
  it('keeps tab names stable when localized labels and delimiters change', () => {
    const { settingsStore, model } = setup('0.5');
    expect(model.tabs.value).toEqual([
      { name: 'slippage-0-1', label: '0.1%' },
      { name: 'slippage-0-5', label: '0.5%' },
      { name: 'slippage-1', label: '1%' },
    ]);
    settingsStore.language = 'de';
    expect(model.delimiters.value).toEqual({ decimal: ',', thousand: '.' });
    expect(model.percentage.value).toBe('0,5%');
    expect(model.tabs.value[1]).toEqual({ name: 'slippage-0-5', label: '0,5%' });
    expect(model.selectedTab.value).toBe('slippage-0-5');
    expect(model.customSlippage.value).toBe('');
    expect(settingsStore.setSlippageTolerance).not.toHaveBeenCalled();
  });

  it('preserves intermediate input and accepts only known presets', () => {
    const { settingsStore, model } = setup('1.5');
    expect(model.selectedTab.value).toBe('');
    expect(model.customSlippage.value).toBe('1.5%');
    model.handleSlippageToleranceOnFocus();
    expect(model.customSlippage.value).toBe('1.5');
    model.customSlippage.value = '001.25%';
    expect(settingsStore.slippageTolerance).toBe('1.25');
    model.handleSlippageToleranceOnBlur();
    model.selectTab('slippage-100');
    expect(settingsStore.setSlippageTolerance).toHaveBeenCalledTimes(1);
    model.selectTab('slippage-1');
    expect(settingsStore.slippageTolerance).toBe('1');
    expect(model.selectedTab.value).toBe('slippage-1');
    model.handleSetTransactionDeadline(45);
    expect(settingsStore.setTransactionDeadline).toHaveBeenCalledWith(45);
  });

  it.each([
    ['0.005', 'error'],
    ['0.01', 'warning'],
    ['0.1', 'warning'],
    ['0.100000000000000001', ''],
    ['1', ''],
    ['4.999999999999999999', ''],
    ['5', 'frontrun'],
    ['10', 'frontrun'],
    ['10.000000000000000001', 'error'],
  ])('checks the exact warning boundaries for %s', (value, expected) => {
    expect(setup(value).model.validation.value).toBe(expected);
  });

  it.each(['', '0', '0.005'])('clamps %s only after editing ends', (value) => {
    const { settingsStore, model } = setup('1.5');
    model.handleSlippageToleranceOnFocus();
    model.customSlippage.value = value;
    expect(settingsStore.slippageTolerance).toBe(value);
    model.handleSlippageToleranceOnBlur();
    expect(settingsStore.slippageTolerance).toBe(String(slippageToleranceExtremeValues.min));
    expect(model.customSlippage.value).toBe('0.01%');
  });

  it('keeps a single leading zero on partial edits', () => {
    expect(DEFAULT_SLIPPAGE_TABS_LIST).toEqual(['0.1', '0.5', '1']);
    expect(getTabName('0.1')).toBe('slippage-0-1');
    expect(prepareInputValue('001%')).toBe('1');
    expect(prepareInputValue('00')).toBe('0');
    expect(prepareInputValue('00.05')).toBe('0.05');
    expect(prepareInputValue('05')).toBe('05');
    expect(prepareInputValue('%')).toBe('');
    expect(slippageToleranceExtremeValues).toEqual({ min: 0.01, max: 10 });
  });
});
