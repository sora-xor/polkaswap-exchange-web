import { describe, expect, it } from 'vitest';

import shellComponentsSource from '@/app/shell/components.ts?raw';
import confirmBondingSource from '@/features/referrals/components/ConfirmBonding.vue?raw';
import confirmInviteUserSource from '@/features/referrals/components/ConfirmInviteUser.vue?raw';
import bondingPageSource from '@/features/referrals/pages/ReferralBondingPage.vue?raw';

describe('referrals feature component migration', () => {
  it('keeps the live referrals dialogs inside the feature boundary', () => {
    expect(confirmInviteUserSource).toContain("from '@/stores/referrals'");
    expect(confirmInviteUserSource).toContain("name: 'ReferralsConfirmInviteUser'");
    expect(confirmBondingSource).toContain("from '@/stores/referrals'");
    expect(confirmBondingSource).toContain("name: 'ReferralsConfirmBonding'");
  });

  it('imports the feature dialogs directly in the app shell and bonding page', () => {
    expect(shellComponentsSource).toContain("import('@/features/referrals/components/ConfirmInviteUser.vue')");
    expect(bondingPageSource).toContain("from '@/features/referrals/components/ConfirmBonding.vue'");
  });
});
