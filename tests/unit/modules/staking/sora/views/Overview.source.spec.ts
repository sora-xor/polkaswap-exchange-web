import { describe, expect, it } from 'vitest';

import overviewSource from '@/features/staking/pages/SoraOverviewPage.vue?raw';

describe('SORA staking overview imports', () => {
  it('loads wallet amounts and staking controls directly from their feature modules', () => {
    expect(overviewSource).not.toMatch(/soraStakingLazyComponent\(|SoraStakingComponents\.|walletComponents\./);
    for (const component of ['FormattedAmountWithFiatValue', 'InfoLine', 'TokenLogo']) {
      expect(overviewSource).toContain(`from '@/lib/soraneo-wallet/src/components/${component}.vue'`);
    }
    for (const component of ['BackButton', 'StakeDialog', 'ClaimRewardsDialog', 'WithdrawDialog', 'ValidatorsDialog']) {
      expect(overviewSource).toContain(`from '@/modules/staking/sora/components/${component}.vue'`);
    }
  });
});
