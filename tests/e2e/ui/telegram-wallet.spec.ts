import { expect, test } from '@playwright/test';

import { ensureAppLoaded, expectHash, ipfsEntryUrl, preparePage } from './support/ipfs';

const telegramSdk = 'https://telegram.org/js/telegram-web-app.js';

test.use({ viewport: { width: 390, height: 800 }, locale: 'es-ES' });

test('a fresh Telegram launch preserves SORA Wallet and the recovery form after navigating to Wallet', async ({
  page,
}) => {
  await preparePage(page, { stubRuntimeEnv: true });
  // Read the fragment when the SDK executes so a premature router redirect fails this test.
  await page.route(telegramSdk, (route) =>
    route.fulfill({
      contentType: 'application/javascript',
      body: `window.Telegram = { WebApp: {
        initData: new URLSearchParams(location.hash.slice(1)).get('tgWebAppData') || '',
        setHeaderColor() {}, setBackgroundColor() {}
      } };`,
    })
  );

  await page.goto(`${ipfsEntryUrl}#tgWebAppData=synthetic&tgWebAppVersion=8.0&tgWebAppPlatform=android`);
  await ensureAppLoaded(page);
  await expectHash(page, '#/swap');
  await page.goto(`${ipfsEntryUrl}#/wallet`);
  await page.getByRole('button', { name: /^SORA Wallet/ }).click();
  await page.getByRole('button', { name: 'Importar cuenta' }).click();
  await expect(page.getByPlaceholder('Frase mnemónica')).toBeEditable();
  await expect(page.locator('.upload-json')).toBeVisible();
});

test('a regular mobile launch keeps browser wallets without requesting Telegram', async ({ page }) => {
  await preparePage(page, { stubRuntimeEnv: true });
  const requests: string[] = [];
  page.on('request', (request) => {
    if (request.url() === telegramSdk) requests.push(request.url());
  });
  await page.goto(`${ipfsEntryUrl}#/wallet`);
  await ensureAppLoaded(page);
  await expect(page.getByRole('button', { name: /^Fearless Wallet/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /^SORA Wallet/ })).toHaveCount(0);
  expect(requests).toEqual([]);
});
