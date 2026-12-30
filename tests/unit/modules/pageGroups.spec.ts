import { describe, expect, it } from 'vitest';

import { isDashboardPage } from '@/modules/dashboard/router';
import { isStakingPage } from '@/modules/staking/router';
import { isVaultPage } from '@/modules/vault/router';

describe('menu page groups', () => {
  it.each([
    { group: 'dashboard', matches: isDashboardPage, pages: ['AssetOwner', 'AssetOwnerDetails'] },
    { group: 'staking', matches: isStakingPage, pages: ['Staking', 'Overview', 'ValidatorsType', 'SelectValidators'] },
    { group: 'vault', matches: isVaultPage, pages: ['Vaults', 'VaultsContainer', 'VaultDetails'] },
  ])('groups $group pages and ignores unrelated or unnamed routes', ({ matches, pages }) => {
    for (const page of pages) expect(matches(page)).toBe(true);
    for (const page of ['Pool', 'DataContainer', undefined, null]) expect(matches(page)).toBe(false);
  });
});
