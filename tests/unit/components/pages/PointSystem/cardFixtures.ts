/** Import before a Points component to keep card interactions real and stub only the wallet and translations. */
import { vi } from 'vitest';

import type { CategoryProps } from '@/features/rewards/components/point-system/categoryProgress';
import type { CalculateCategoryPointResult } from '@/types/pointSystem';
import { pointsService } from '@/utils/pointSystem';

vi.mock('@/lib/soraneo-wallet/src/components/DialogBase.vue', async () => ({
  default: (await import('@stubs/walletComponents')).dialogBaseStub,
}));

vi.mock('@/lib/soraneo-wallet/src/components/TokenLogo.vue', async () => {
  const { tokenLogoStub } = await import('@stubs/walletComponents');
  return { default: { ...tokenLogoStub, props: ['token', 'size'] } };
});

vi.mock('@/composables/useTranslation', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    tc: (key: string, count: number) => `${key}-${count}`,
  }),
}));

/** Start halfway through the first liquidity level and override the fields a case exercises. */
export function cardProps(overrides: Partial<CalculateCategoryPointResult> = {}): CategoryProps {
  const { liquidityProvision } = pointsService.calculateCategoryPoints({ liquidityProvision: 50 });
  return { categoryName: 'liquidityProvision', pointsForCategory: { ...liquidityProvision, ...overrides } };
}
