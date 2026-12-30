import { computed, ref } from 'vue';

import { formatDecimalDisplay } from '@/lib/soramitsu-ui/components/Input/amountDisplay';
import { FPNumber } from '@/lib/substrate/sdk';
import { useSettingsStore } from '@/stores/settings';

export const DEFAULT_SLIPPAGE_TABS_LIST = ['0.1', '0.5', '1'] as const;
export const slippageToleranceExtremeValues = { min: 0.01, max: 10 } as const;

type Settings = Pick<
  ReturnType<typeof useSettingsStore>,
  'language' | 'slippageTolerance' | 'setSlippageTolerance' | 'setTransactionDeadline'
>;

/** Tab identifiers stay stable when the decimal separator changes. */
export function getTabName(value: string): string {
  return `slippage-${value.replace('.', '-')}`;
}

/** Strip the display suffix and redundant leading zeros, keeping a single leading zero while editing. */
export function prepareInputValue(value: string): string {
  const input = value.replace('%', '');
  return input.startsWith('00') ? input.replace(/^0+(?=\d)/, '') : input;
}

/** Keep the stored decimal independent of the localized display and the custom input's focus state. */
export function useSlippageToleranceModel({ settingsStore = useSettingsStore() }: { settingsStore?: Settings } = {}) {
  const editing = ref(false);
  const { min, max } = slippageToleranceExtremeValues;
  const tolerance = computed(() => new FPNumber(settingsStore.slippageTolerance).value);

  // The language is available before the wallet's number formatter initializes.
  const delimiters = computed(() => {
    const parts = new Intl.NumberFormat(settingsStore.language).formatToParts(12345.6);
    return {
      decimal: parts.find((part) => part.type === 'decimal')?.value ?? '.',
      thousand: parts.find((part) => part.type === 'group')?.value ?? '',
    };
  });

  const format = (value: string | number) => formatDecimalDisplay(String(value), delimiters.value.decimal, '');
  const placeholder = computed(() => `${format(min)}–${format(max)}%`);
  const percentage = computed(() => `${format(settingsStore.slippageTolerance || '0')}%`);
  const tabs = computed(() =>
    DEFAULT_SLIPPAGE_TABS_LIST.map((value) => ({
      name: getTabName(value),
      label: `${format(value)}%`,
    }))
  );
  const selectedTab = computed(() => {
    const match = DEFAULT_SLIPPAGE_TABS_LIST.find((value) => value === settingsStore.slippageTolerance);
    return match ? getTabName(match) : '';
  });

  const customSlippage = computed({
    get: () => {
      if (editing.value) return settingsStore.slippageTolerance;
      return selectedTab.value ? '' : percentage.value;
    },
    set: (value: string) => {
      // Typing 1 in 1.25 should not hide the input just because 1 is a preset.
      editing.value = true;
      settingsStore.setSlippageTolerance(prepareInputValue(value));
    },
  });

  const validation = computed(() => {
    const value = tolerance.value;
    if (value.lt(min) || value.gt(max)) return 'error';
    if (value.lte('0.1')) return 'warning';
    if (value.gte(5)) return 'frontrun';
    return '';
  });

  /** Only a known preset may update the setting. */
  function selectTab(name: string) {
    const value = DEFAULT_SLIPPAGE_TABS_LIST.find((item) => getTabName(item) === name);
    if (value) settingsStore.setSlippageTolerance(value);
  }

  /** Preserve the range hint when the current value is already a preset. */
  function handleSlippageToleranceOnFocus() {
    editing.value = !selectedTab.value;
  }

  /** Allow intermediate values below the minimum until editing finishes. */
  function handleSlippageToleranceOnBlur() {
    if (tolerance.value.lt(min)) settingsStore.setSlippageTolerance(String(min));
    editing.value = false;
  }

  return {
    delimiters,
    placeholder,
    percentage,
    tabs,
    selectedTab,
    customSlippage,
    validation,
    selectTab,
    handleSlippageToleranceOnBlur,
    handleSlippageToleranceOnFocus,
    handleSetTransactionDeadline: settingsStore.setTransactionDeadline,
  };
}
