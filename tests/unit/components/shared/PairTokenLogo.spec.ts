import { mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';

const TokenLogoStub = vi.hoisted(() => ({
  name: 'TokenLogoStub',
  props: ['token', 'size'],
  template: '<div class="token-logo-stub" :data-size="size"></div>',
}));

const LogoSize = vi.hoisted(
  () =>
    ({
      MINI: 'mini',
      SMALL: 'small',
      MEDIUM: 'medium',
      BIG: 'big',
      BIGGER: 'bigger',
      LARGE: 'large',
    }) as const
);

vi.mock('@/shared/ui/async', () => ({
  createAsyncComponent: vi.fn(() => TokenLogoStub),
}));

vi.mock('@/lib/soraneo-wallet/src/components/TokenLogo.vue', () => ({
  default: TokenLogoStub,
}));

// Import component after mocking dependencies
import PairTokenLogo from '@/components/shared/PairTokenLogo.vue';
import pairTokenLogoSource from '@/components/shared/PairTokenLogo.vue?raw';

describe('PairTokenLogo', () => {
  it('keeps the gap between the logos and their label in both LTR and RTL', () => {
    expect(pairTokenLogoSource).toContain('margin-inline-end: $inner-spacing-mini;');
    expect(pairTokenLogoSource).not.toMatch(/margin-(left|right):/);
  });

  it('applies default medium class and renders both logos', () => {
    const wrapper = mount(PairTokenLogo);

    expect(wrapper.classes()).toContain('pair-logo');
    expect(wrapper.classes()).toContain('pair-logo--medium');
    expect(wrapper.findAll('.token-logo-stub')).toHaveLength(2);
  });

  it('applies size modifier when provided', () => {
    const wrapper = mount(PairTokenLogo, {
      props: {
        size: LogoSize.SMALL,
      },
    });

    expect(wrapper.classes()).toContain('pair-logo--small');
  });
});
