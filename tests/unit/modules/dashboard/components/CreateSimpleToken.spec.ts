import SFloatInput from '@/lib/soramitsu-ui/components/Input/SFloatInput.vue';
import { FPNumber } from '@/lib/substrate/math';
import { flushPromises, mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const formatterMocks = vi.hoisted(() => ({
  formatStringValue: vi.fn((value: string) => `formatted-${value}`),
  getCorrectSupply: vi.fn((value: string) => `correct-${value}`),
}));

const walletMocks = vi.hoisted(() => ({
  registerAsset: vi.fn(async () => undefined),
}));

vi.mock('@/composables/useTranslation', () => ({
  __esModule: true,
  useTranslation: () => ({
    t: (key: string) => key,
  }),
}));

vi.mock('@/composables/useNumberFormatter', () => ({
  __esModule: true,
  useNumberFormatter: () => formatterMocks,
}));

vi.mock('@/lib/soraneo-wallet/src/api', () => ({
  api: {
    assets: {
      register: walletMocks.registerAsset,
    },
  },
}));

import CreateSimpleToken from '@/modules/dashboard/components/CreateSimpleToken.vue';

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
    formatterMocks.getCorrectSupply.mockClear();
    walletMocks.registerAsset.mockClear();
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
      await (wrapper.vm as unknown as { registerAsset(): Promise<void> }).registerAsset();
      expect(formatterMocks.getCorrectSupply).toHaveBeenCalledWith('1.25', 18);
      expect(walletMocks.registerAsset).toHaveBeenCalledWith('FOO', 'Sample', 'correct-1.25', false);
    } finally {
      Object.assign(FPNumber.DELIMITERS_CONFIG, original);
    }
  });
  it('computes disabled state and formats supply', async () => {
    const wrapper = mountComponent();
    const exposed = (wrapper.vm as any).$?.exposed!;

    expect(exposed.isCreateDisabled.value).toBe(true);

    exposed.tokenSymbol.value = 'AAA';
    exposed.tokenName.value = 'Token';
    exposed.tokenSupply.value = '10';

    await flushPromises();

    expect(exposed.isCreateDisabled.value).toBe(false);
    expect(exposed.formattedTokenSupply.value).toBe('formatted-10');
  });

  it('registers a simple token with normalized supply', async () => {
    const wrapper = mountComponent();
    const exposed = (wrapper.vm as any).$?.exposed!;

    exposed.tokenSymbol.value = 'TKN';
    exposed.tokenName.value = ' Token ';
    exposed.tokenSupply.value = '123.45';
    exposed.extensibleSupply.value = true;

    await flushPromises();
    await exposed.registerAsset();

    expect(formatterMocks.getCorrectSupply).toHaveBeenCalledWith('123.45', exposed.decimals);
    expect(walletMocks.registerAsset).toHaveBeenCalledWith('TKN', 'Token', 'correct-123.45', true);
  });
});
