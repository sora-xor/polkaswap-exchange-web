/** Import before a liquidity form or review to exercise its real amount formatters with lightweight wallet controls. */
import { vi } from 'vitest';

vi.mock('@/components/shared/TransactionDetails.vue', () => ({
  default: { template: '<div class="positions"><slot /></div>' },
}));
vi.mock('@/lib/soraneo-wallet/src/components/DialogBase.vue', async () => ({
  default: {
    ...(await import('@tests/stubs/walletComponents')).dialogBaseStub,
    template: '<div v-if="visible" class="review"><slot/><slot name="footer"/></div>',
  },
}));
vi.mock('@/lib/soraneo-wallet/src/components/TokenLogo.vue', async () => ({
  default: (await import('@tests/stubs/walletComponents')).tokenLogoStub,
}));
vi.mock('@/lib/soraneo-wallet/src/components/Account/Settings/ConfirmationOption.vue', () => ({
  default: { render: () => null },
}));
vi.mock('@/lib/soraneo-wallet/src/components/InfoLine.vue', async () => ({
  default: {
    ...(await import('@tests/stubs/walletComponents')).infoLineStub,
    props: ['label', 'value', 'assetSymbol', 'fiatValue'],
    template: '<p class="info-line" :data-fiat="fiatValue" :data-asset="assetSymbol">{{ label }} {{ value }}</p>',
  },
}));
