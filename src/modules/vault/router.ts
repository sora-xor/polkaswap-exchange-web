import { VaultPageNames } from './consts';

/** Keep the vault menu item active across the vault list and detail pages. */
export function isVaultPage(name: Nullable<string>): boolean {
  return Object.values(VaultPageNames).some((page) => page === name);
}
