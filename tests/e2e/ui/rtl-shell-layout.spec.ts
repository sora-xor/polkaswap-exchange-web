import { expect, test } from '@playwright/test';

import { ensureAppLoaded, ipfsEntryUrl, preparePage } from './support/ipfs';

for (const locale of ['en', 'ar']) {
  test(`${locale}: Staking controls and expanded statistics fit a narrow phone`, async ({ page }) => {
    await preparePage(page, { stubRuntimeEnv: true });
    await page.addInitScript((language) => localStorage.setItem('dexSettings.language', language), locale);
    await page.setViewportSize({ width: 320, height: 700 });
    await page.goto(`${ipfsEntryUrl}#/staking/sora`);
    const card = page.locator('.staking-overview');
    await expect(card).toBeVisible({ timeout: 15_000 });
    await expect(card.locator('.actions button')).toHaveCount(1);
    await card.locator('summary').click();
    const stats = card.locator('.overview-info');
    await expect(stats).toBeVisible();
    await page.evaluate(() => document.fonts.ready);

    const positions = await card.locator('header > *').evaluateAll((items) =>
      items.map((item) => {
        const { y, height } = item.getBoundingClientRect();
        return y + height / 2;
      })
    );
    expect(positions).toHaveLength(3);
    expect(Math.max(...positions) - Math.min(...positions)).toBeLessThan(2);
    expect(await card.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    expect(await stats.evaluate((el) => el.clientWidth)).toBeGreaterThan(220);
    await card.locator('.back-button').click();
    await expect(page).toHaveURL(/#\/staking(?:\/list)?$/);
  });

  test(`${locale}: Staking loader stays centered on desktop and mobile`, async ({ page }) => {
    // Keep the configured node pending with the mock socket so the real loading mask stays visible.
    await preparePage(page);
    await page.addInitScript((language) => localStorage.setItem('dexSettings.language', language), locale);
    await page.goto(`${ipfsEntryUrl}#/staking/sora`);
    const spinner = page.locator('.sora-staking-container > .el-loading-mask > .el-loading-spinner');
    await expect(spinner).toHaveCSS('direction', locale === 'ar' ? 'rtl' : 'ltr');

    for (const width of [1366, 390]) {
      await page.setViewportSize({ width, height: 844 });
      await expect(spinner).toBeVisible();
      const offset = await spinner.evaluate((element) => {
        const card = element.closest('.sora-staking-container')!.getBoundingClientRect();
        const box = element.getBoundingClientRect();
        return {
          x: box.x + box.width / 2 - (card.x + card.width / 2),
          y: box.y + box.height / 2 - (card.y + card.height / 2),
        };
      });
      expect(Math.abs(offset.x)).toBeLessThan(1);
      expect(Math.abs(offset.y)).toBeLessThan(1);
    }
  });

  test(`${locale}: sidebar controls stay inside the viewport across responsive and zoom widths`, async ({ page }) => {
    await preparePage(page, { stubRuntimeEnv: true });
    await page.addInitScript((language) => {
      localStorage.setItem('dexSettings.language', language);
      Object.defineProperty(screen, 'orientation', {
        configurable: true,
        value: { type: 'portrait-primary', addEventListener() {}, removeEventListener() {} },
      });
    }, locale);
    await page.setViewportSize({ width: 390, height: 1000 });
    await page.goto(process.env.PS_RTL_TEST_URL ?? `${ipfsEntryUrl}#/swap`);
    await ensureAppLoaded(page);
    await expect(page.locator('.swap-widget')).toBeVisible();

    for (const width of [528, 720, 768, 1024, 1440, 720]) {
      await page.setViewportSize({ width, height: 600 });
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth))
        .toBeLessThanOrEqual(1);
      const menu = await page.locator('.app-menu').boundingBox();
      const body = await page.locator('.app-body').boundingBox();
      expect(menu).not.toBeNull();
      expect(body).not.toBeNull();
      if (locale === 'ar') {
        expect(menu!.x).toBeGreaterThan(body!.x);
      } else {
        expect(menu!.x).toBeLessThan(body!.x);
      }
      const collapse = await page.locator('.collapse-button').boundingBox();
      expect(collapse).not.toBeNull();
      expect(collapse!.x).toBeGreaterThanOrEqual(0);
      expect(collapse!.x + collapse!.width).toBeLessThanOrEqual(width);
    }
  });
}

for (const [locale, direction] of Object.entries({ en: 'ltr', dv: 'rtl' })) {
  test(`${locale}: the selected Polkamarkt icon keeps its gap on the label side`, async ({ page }) => {
    await preparePage(page, { stubRuntimeEnv: true });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.addInitScript((language) => localStorage.setItem('dexSettings.language', language), locale);
    await page.goto(`${ipfsEntryUrl}#/polkamarkt`);

    const item = page.locator('.app-sidebar .is-active a[href="#/polkamarkt"]');
    const label = item.locator('.sidebar-item-content__label');
    await label.waitFor({ state: 'visible' });
    await expect(item).toHaveCSS('direction', direction);
    const gap = await item.evaluate((row, dir) => {
      const icon = row.querySelector('.icon-container')!.getBoundingClientRect();
      const text = row.querySelector('.sidebar-item-content__label')!.getBoundingClientRect();
      return dir === 'rtl' ? icon.left - text.right : text.left - icon.right;
    }, direction);
    expect(gap).toBeCloseTo(12);

    await page.setViewportSize({ width: 720, height: 800 });
    await expect(item.locator('.icon-container')).toBeVisible();
    await expect(label).toBeHidden();
  });
}
