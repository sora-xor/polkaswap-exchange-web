import { expect, test, type Page } from '@playwright/test';

import {
  ensureAppLoaded,
  filterKnownWalletConsoleNoise,
  ipfsEntryUrl,
  preparePage,
  trackConsole,
} from './support/ipfs';
import { assertRouteRendering, createVisualMaskLocators } from './support/render-assertions';
import {
  AUTHENTICATED_WALLET_STATE,
  protectedAuthRouteAuditCases,
  protectedRedirectRouteAuditCases,
  publicRouteAuditCases,
  snapshotRouteAuditCases,
} from './support/route-matrix';

import type { RouteAuditCase } from './support/route-matrix';

const viewports = [
  { id: 'desktop', width: 1366, height: 900 },
  { id: 'mobile', width: 390, height: 844 },
] as const;

const snapshotRouteCaseIds = new Set(snapshotRouteAuditCases.map((route) => route.id));

const applyAuthState = async (page: Page, authenticated: boolean): Promise<void> => {
  await page.addInitScript(
    ({ shouldAuthenticate, state }) => {
      const keys = ['sora.address', 'sora.name', 'sora.source', 'sora.isExternal'];
      for (const key of keys) {
        localStorage.removeItem(key);
      }

      if (!shouldAuthenticate) return;

      localStorage.setItem('sora.address', state.address);
      localStorage.setItem('sora.name', state.name);
      localStorage.setItem('sora.source', state.source);
      localStorage.setItem('sora.isExternal', state.isExternal);
    },
    { shouldAuthenticate: authenticated, state: AUTHENTICATED_WALLET_STATE }
  );
};

const toScreenshotName = (viewportId: string, route: RouteAuditCase): string => {
  return `route-${viewportId}-${route.id}.png`;
};

test.beforeEach(async ({ page }) => {
  await preparePage(page, { stubRuntimeEnv: true });
});

test.describe('route rendering matrix', () => {
  for (const viewport of viewports) {
    test.describe(viewport.id, () => {
      for (const route of [...publicRouteAuditCases, ...protectedAuthRouteAuditCases]) {
        test(`renders ${route.id}`, async ({ page }) => {
          await page.setViewportSize({ width: viewport.width, height: viewport.height });
          await applyAuthState(page, route.mode === 'protected-auth');

          const consoleErrors = trackConsole(page, {
            extraAllowedPatterns: route.extraAllowedConsolePatterns,
          });

          await page.goto(`${ipfsEntryUrl}${route.hash}`);
          await ensureAppLoaded(page);
          await assertRouteRendering(page, route);

          if (snapshotRouteCaseIds.has(route.id)) {
            // The route class can be present while the main controls are still loading.
            if (route.expectedClassToken === 'app-main--swap') {
              await expect(page.locator('.swap-form .token-input input')).toHaveCount(2, { timeout: 15_000 });
            } else if (route.id === 'polkamarkt') {
              // With the stub socket the board settles to an empty list after its initial loading state.
              await expect(page.locator('.polkamarkt-empty')).toBeVisible({ timeout: 15_000 });
            } else if (route.id === 'wallet') {
              await expect(page.getByRole('heading', { name: /account/i }).first()).toBeVisible({ timeout: 15_000 });
            } else if (route.expectedClassToken === 'app-main--staking') {
              await expect(page.locator('.staking-sora-card .token-logo .asset-logo').first()).toHaveCSS(
                'background-image',
                /url\(/,
                { timeout: 15_000 }
              );
            } else if (route.id === 'deposit-transfer-from-cex') {
              // Document width alone misses a fixed-width widget clipped by its container.
              const widget = page.locator('#cede-widget #cede-layout');
              await expect(widget).toBeVisible({ timeout: 15_000 });
              const widths = viewport.id === 'mobile' ? [320, 360, viewport.width] : [viewport.width];
              for (const width of widths) {
                await page.setViewportSize({ width, height: viewport.height });
                const host = await page.locator('#cede-widget').evaluate((el) => {
                  const { left, right } = el.getBoundingClientRect();
                  return { left, right };
                });
                const layout = await widget.evaluate((el) => {
                  const { left, right } = el.getBoundingClientRect();
                  return { left, right };
                });
                expect(layout.left).toBeGreaterThanOrEqual(Math.max(0, host.left));
                expect(layout.right).toBeLessThanOrEqual(Math.min(width, host.right));
              }
            } else if (route.expectedClassToken === 'app-main--vaults') {
              const search = page.locator('.collaterals-search');
              await expect(search.locator('input')).toBeVisible({ timeout: 15_000 });
              const icon = await search.locator('.s-input__prefix').evaluate((el) => el.getBoundingClientRect().right);
              const text = await search.locator('input').evaluate((el) => {
                return el.getBoundingClientRect().left + parseFloat(getComputedStyle(el).paddingLeft);
              });
              expect(text).toBeGreaterThan(icon);
            }
            if (['app-main--swap', 'app-main--wallet', 'app-main--vaults'].includes(route.expectedClassToken)) {
              await expect(page.locator('.app-main .el-loading-mask:visible')).toHaveCount(0, { timeout: 15_000 });
            }
            // A visible full-screen menu would obscure both the page and its snapshot.
            if (viewport.id === 'mobile') await expect(page.locator('.app-menu')).toBeHidden();
            await expect(page.locator('.app-main')).toHaveScreenshot(toScreenshotName(viewport.id, route), {
              animations: 'disabled',
              caret: 'hide',
              mask: createVisualMaskLocators(page),
              maxDiffPixelRatio: 0.02,
            });
          }

          const normalizedErrors =
            route.mode === 'protected-auth' ? filterKnownWalletConsoleNoise(consoleErrors) : consoleErrors;

          expect(normalizedErrors).toEqual([]);
        });
      }

      for (const route of protectedRedirectRouteAuditCases) {
        test(`redirects unauthenticated ${route.id}`, async ({ page }) => {
          await page.setViewportSize({ width: viewport.width, height: viewport.height });
          await applyAuthState(page, false);

          const consoleErrors = trackConsole(page, {
            extraAllowedPatterns: route.extraAllowedConsolePatterns,
          });

          await page.goto(`${ipfsEntryUrl}${route.hash}`);
          await ensureAppLoaded(page);
          await assertRouteRendering(page, route);

          expect(consoleErrors).toEqual([]);
        });
      }
    });
  }
});
