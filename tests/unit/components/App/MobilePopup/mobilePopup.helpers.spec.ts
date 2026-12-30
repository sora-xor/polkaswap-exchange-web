import { mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';

import MobilePopup from '@/components/App/MobilePopup.vue';
import { buildMobilePopupHeadline } from '@/components/App/MobilePopup/mobilePopup.helpers';

vi.mock('@/lib/soraneo-wallet/src/components/DialogBase.vue', async () => ({
  default: (await import('@tests/stubs/walletComponents')).dialogBaseStub,
}));
vi.mock('@/consts', () => ({ app: { name: '<Polkaswap>' }, StoreLinks: {} }));
vi.mock('@/composables/useTranslation', () => ({
  useTranslation: () => ({
    t: (key: string, params?: Record<string, string>) =>
      key === 'mobilePopup.header' ? `<strong title="extra">Try</strong> ${params?.polkaswapHighlight}<img>` : key,
  }),
}));

it('renders only the allowed headline markup and treats the app name as text', () => {
  const wrapper = mount(MobilePopup, { props: { visible: true }, global: { stubs: { SButton: true } } });
  expect(wrapper.get('.popup-info__headline').element.innerHTML).toBe(
    '<strong>Try</strong> <span class="popup-info__headline--highlight">&lt;Polkaswap&gt;</span>'
  );
  wrapper.unmount();
});

describe('buildMobilePopupHeadline', () => {
  const translate = (key: string, params?: Record<string, unknown>): string => {
    if (key === 'mobilePopup.header') {
      return `Hello ${params?.polkaswapHighlight ?? ''}`;
    }
    return key;
  };

  it('escapes app name and injects highlight span', () => {
    const result = buildMobilePopupHeadline({ appName: '<Polkaswap>', translate });

    expect(result).toContain('popup-info__headline--highlight');
    expect(result).not.toContain('<Polkaswap>');
    expect(result).toContain('&lt;Polkaswap&gt;');
  });

  it('allows overriding sanitize options', () => {
    const result = buildMobilePopupHeadline({
      appName: 'Polkaswap',
      translate,
      sanitizeOptions: {
        allowedTags: ['strong'],
        allowedAttributes: {},
      },
    });

    expect(result).toBe('Hello Polkaswap');
  });
});
