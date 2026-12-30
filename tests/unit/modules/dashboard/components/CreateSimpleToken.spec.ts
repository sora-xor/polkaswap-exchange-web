import { mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import SFloatInput from '@/lib/soramitsu-ui/components/Input/SFloatInput.vue';
import { FPNumber } from '@/lib/substrate/math';
import CreateSimpleToken from '@/modules/dashboard/components/CreateSimpleToken.vue';

const formatterMocks = vi.hoisted(() => ({
  formatStringValue: vi.fn((value: string) => `formatted-${value}`),
  getCorrectSupply: vi.fn((value: string) => `correct-${value}`),
}));

const registerAsset = vi.hoisted(() => vi.fn());

vi.mock('@/composables/useTranslation', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
  }),
}));

vi.mock('@/composables/useNumberFormatter', () => ({
  useNumberFormatter: () => formatterMocks,
}));

vi.mock('@/lib/soraneo-wallet/src/api', () => ({
  api: { assets: { register: registerAsset } },
}));

/** Keep the real amount input to exercise locale and precision handling. */
const mountComponent = () =>
  mount(CreateSimpleToken, {
    global: {
      components: { SFloatInput },
      stubs: {
        's-input': {
          props: ['modelValue'],
          emits: ['update:modelValue'],
          template:
            '<input class="s-input" :value="modelValue" @input="$emit(\'update:modelValue\', $event.target.value)" />',
        },
        's-switch': {
          props: ['modelValue'],
          emits: ['update:modelValue'],
          template:
            '<input type="checkbox" class="s-switch" :checked="modelValue" @change="$emit(\'update:modelValue\', $event.target.checked)" />',
        },
      },
      directives: {
        maska: () => undefined,
      },
    },
  });

describe('CreateSimpleToken.vue', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('preserves comma decimals through blur and registration with the real numeric input', async () => {
    const original = { ...FPNumber.DELIMITERS_CONFIG };
    Object.assign(FPNumber.DELIMITERS_CONFIG, { decimal: ',', thousand: '.' });
    try {
      const wrapper = mountComponent();
      const [symbol, name, supply] = wrapper.findAll('input');
      await symbol.setValue('FOO');
      await name.setValue('Sample');
      await supply.trigger('focus');
      await supply.setValue('1,25');
      await supply.trigger('blur');
      await wrapper.vm.registerAsset();
      expect(formatterMocks.getCorrectSupply).toHaveBeenCalledWith('1.25', 18);
      expect(registerAsset).toHaveBeenCalledWith('FOO', 'Sample', 'correct-1.25', false);
    } finally {
      Object.assign(FPNumber.DELIMITERS_CONFIG, original);
    }
  });

  it('formats the supply and requires a nonblank symbol and name', () => {
    const { vm } = mountComponent();
    expect(vm.isCreateDisabled).toBe(true);
    Object.assign(vm, { tokenSymbol: ' ', tokenName: ' ', tokenSupply: '10' });
    expect(vm.buttonTitle).toBe('createToken.enterSymbol');
    vm.tokenSymbol = 'AAA';
    expect(vm.buttonTitle).toBe('createToken.enterName');
    expect(vm.isCreateDisabled).toBe(true);
    vm.tokenName = 'Token';
    expect(vm.isCreateDisabled).toBe(false);
    expect(vm.formattedTokenSupply).toBe('formatted-10');
  });

  it('normalizes only for registration and clears the raw draft on reset', async () => {
    const { vm } = mountComponent();
    Object.assign(vm, { tokenSymbol: 'TKN', tokenName: ' Token ', tokenSupply: '123.45', extensibleSupply: true });
    expect(formatterMocks.getCorrectSupply).not.toHaveBeenCalled();
    await vm.registerAsset();
    expect(formatterMocks.getCorrectSupply).toHaveBeenCalledExactlyOnceWith('123.45', 18);
    expect(registerAsset).toHaveBeenCalledExactlyOnceWith('TKN', 'Token', 'correct-123.45', true);
    expect(vm.draft).toEqual(['TKN', ' Token ', '123.45', true]);
    vm.resetForm();
    expect(vm.draft).toEqual(['', '', '', false]);
  });

  it('rejects supply below one base unit before normalization', async () => {
    const { vm } = mountComponent();
    Object.assign(vm, { tokenSymbol: 'TKN', tokenName: 'Token', tokenSupply: '0.0000000000000000001' });
    expect(vm.hasPositiveSupply).toBe(false);
    expect(vm.buttonTitle).toBe('createToken.enterSupply');
    await vm.registerAsset();
    expect(formatterMocks.getCorrectSupply).not.toHaveBeenCalled();
    expect(registerAsset).not.toHaveBeenCalled();
  });
});
