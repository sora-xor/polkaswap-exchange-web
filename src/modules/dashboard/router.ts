import { DashboardPageNames } from './consts';

/** Keep the dashboard menu item active on asset owner and detail pages. */
export function isDashboardPage(name: Nullable<string>): boolean {
  return Object.values(DashboardPageNames).some((page) => page === name);
}
