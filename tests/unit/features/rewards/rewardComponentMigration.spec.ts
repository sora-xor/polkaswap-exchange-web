import { describe, expect, it } from 'vitest';

import constsSource from '@/consts/index.ts?raw';
import amountHeaderSource from '@/features/rewards/components/rewards/AmountHeader.vue?raw';
import amountTableSource from '@/features/rewards/components/rewards/AmountTable.vue?raw';
import gradientBoxSource from '@/features/rewards/components/rewards/GradientBox.vue?raw';
import itemTooltipSource from '@/features/rewards/components/rewards/ItemTooltip.vue?raw';
import rewardsPageSource from '@/features/rewards/pages/RewardsPage.vue?raw';

describe('rewards feature component migration', () => {
  it('keeps the live rewards components inside the feature boundary', () => {
    expect(gradientBoxSource).toContain('Gradient container');
    expect(amountHeaderSource).toContain("name: 'RewardsAmountHeader'");
    expect(amountTableSource).toContain("import RewardsItemTooltip from './ItemTooltip.vue';");
    expect(amountTableSource).toContain("name: 'RewardsAmountTable'");
    expect(itemTooltipSource).toContain("name: 'RewardsItemTooltip'");
  });

  it.each(['AmountHeader', 'AmountTable', 'GradientBox'])('imports %s directly on the rewards page', (name) => {
    expect(rewardsPageSource).toContain(`from '@/features/rewards/components/rewards/${name}.vue'`);
  });

  it('removes dead rewards and point-system component registry entries', () => {
    expect(constsSource).not.toContain('pages/Rewards/');
    expect(constsSource).not.toContain('pages/PointSystem/');
  });
});
