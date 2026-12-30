import { StakingChildPages } from './consts';

/** Keep the staking menu item active during validator selection. */
export function isStakingPage(name: Nullable<string>): boolean {
  return StakingChildPages.some((page) => page === name);
}
