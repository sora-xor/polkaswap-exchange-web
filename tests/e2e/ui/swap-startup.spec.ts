import { expect, test } from '@playwright/test';

import { ensureAppLoaded, ipfsEntryUrl, preparePage, trackConsole } from './support/ipfs';

test('renders mobile Swap before loading Polkadot WASM, then starts the node handshake', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 850 });
  await preparePage(page, { stubRuntimeEnv: true });
  const errors = trackConsole(page);
  await page.route(/\/env(?:\.dev)?\.json(?:\?.*)?$/, (route) =>
    route.fulfill({
      json: {
        NETWORK_TYPE: 'Prod',
        DEFAULT_NETWORKS: [{ chain: 'SORA', name: 'Test node', address: 'wss://startup.invalid' }],
        POLKASWAP_INDEXER_ENDPOINT: '',
        FEATURE_FLAGS: {},
      },
    })
  );
  await page.addInitScript(() => {
    // Observe the real instance without replacing its imports or crypto routines.
    WebAssembly.instantiate = new Proxy(WebAssembly.instantiate, {
      async apply(instantiate, receiver, args) {
        const result = await Reflect.apply(instantiate, receiver, args);
        const instance = result instanceof WebAssembly.Instance ? result : result.instance;
        if (
          ['ext_blake2b', 'ext_sha256', 'ext_sr_verify'].every((name) => typeof instance.exports[name] === 'function')
        ) {
          document.documentElement.dataset.polkadotWasm = 'ready';
        }
        return result;
      },
    });
  });

  const release = Promise.withResolvers<void>();
  let blocked = false;
  await page.route(/\/assets\/wasm-[\w-]+\.js(?:\?.*)?$/, async (route) => {
    blocked = true;
    await release.promise;
    await route.continue();
  });
  const html = page.locator('html');
  try {
    await page.goto(`${ipfsEntryUrl}#/swap`, { waitUntil: 'commit' });
    await ensureAppLoaded(page);
    await expect.poll(() => blocked, { timeout: 15_000 }).toBe(true);
    const inputs = page.locator('.swap-form .token-input input');
    await expect(inputs).toHaveCount(2);
    await expect(inputs.first()).toBeVisible();
    await expect(inputs.last()).toBeVisible();
    await inputs.first().fill('1.25');
    await expect(inputs.first()).toHaveValue('1.25');
    await expect(html).not.toHaveAttribute('data-polkadot-wasm');

    // preparePage installs an in-memory socket. Observe the SDK's first metadata request.
    await page.evaluate(() => {
      const send = WebSocket.prototype.send;
      WebSocket.prototype.send = function (data) {
        if (
          this.url === 'wss://startup.invalid' &&
          typeof data === 'string' &&
          JSON.parse(data).method === 'state_getRuntimeVersion'
        ) {
          document.documentElement.dataset.polkadotRpc = 'requested';
        }
        send.call(this, data);
      };
    });
  } finally {
    release.resolve();
  }
  await expect(html).toHaveAttribute('data-polkadot-wasm', 'ready');
  await expect(html).toHaveAttribute('data-polkadot-rpc', 'requested');
  await expect(page.locator('.swap-form .token-input input').first()).toHaveValue('1.25');
  expect(errors).toEqual([]);
});

test('keeps mobile JavaScript through the first Swap render below 2.5 MB', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Use Chromium resource sizes for repeatable comparisons.');
  await page.setViewportSize({ width: 390, height: 850 });
  await preparePage(page, { stubRuntimeEnv: true });
  await page.addInitScript(() => {
    performance.setResourceTimingBufferSize(1000);
    const observer = new MutationObserver(() => {
      if (document.querySelectorAll('.swap-form .token-input input').length !== 2) return;
      performance.mark('swap-amount-fields');
      observer.disconnect();
    });
    observer.observe(document, { childList: true, subtree: true });
  });
  await page.goto(`${ipfsEntryUrl}#/swap`);
  await expect(page.locator('.swap-form .token-input input')).toHaveCount(2);

  // Measure decoded bytes so the check is independent of gateway compression and machine speed.
  const bytes = await page.evaluate(() => {
    const end = performance.getEntriesByName('swap-amount-fields')[0].startTime;
    const resources = performance.getEntriesByType('resource') as PerformanceResourceTiming[];
    return resources
      .filter((item) => item.responseEnd <= end && new URL(item.name).pathname.endsWith('.js'))
      .reduce((total, item) => total + item.decodedBodySize, 0);
  });
  expect(bytes).toBeGreaterThan(0);
  expect(bytes).toBeLessThan(2_500_000);
});

test('loads the mobile chart and Explore table only when they are opened', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 850 });
  await preparePage(page, { stubRuntimeEnv: true });
  const errors = trackConsole(page);
  const scripts: string[] = [];
  page.on('request', (request) => {
    const filename = new URL(request.url()).pathname.split('/').pop();
    if (filename?.endsWith('.js')) scripts.push(filename);
  });

  await page.goto(`${ipfsEntryUrl}#/swap`);
  await ensureAppLoaded(page);
  await expect(page.locator('.swap-form .token-input input')).toHaveCount(2);
  const disclosure = page.locator('.swap-chart-disclosure');
  await expect(disclosure).toBeVisible();
  await expect(disclosure).not.toHaveAttribute('open');
  expect(
    scripts.filter((file) => /^(PriceChart|TokenPriceChart|SupplyChart|Transactions|SDatePicker|STable)[.-]/.test(file))
  ).toEqual([]);

  await disclosure.locator('summary').click();
  await expect(disclosure.locator('.base-widget')).toBeVisible();
  expect(scripts.some((file) => /^PriceChart[.-]/.test(file))).toBe(true);

  await page.goto(`${ipfsEntryUrl}#/explore/tokens`);
  await expect(page.locator('.explore-table .explore-table-item-index--head')).toBeVisible();
  expect(scripts.some((file) => /^STable[.-]/.test(file))).toBe(true);
  expect(errors).toEqual([]);
});
