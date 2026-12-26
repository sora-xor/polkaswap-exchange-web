import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { BotDefinition } from '@/features/bot-trading/types';
import { verifyBotHistory } from './support/bot-history';
import { ensureAppLoaded, ipfsBasePath, trackConsole } from './support/ipfs';

test.use({ trace: 'off' });

test.skip(process.env.PS_E2E_LIVE_NETWORK !== '1', 'Explicit opt-in required: this suite reads the live SORA network.');

/** Wait for the real pool catalog after entering the advanced workspace. */
async function openBacktesting(page: Page): Promise<void> {
  await page.getByTestId('backtesting-tab').click();
  await expect(page.getByTestId('research-token-in')).toHaveValue(`0x0200${'0'.repeat(60)}`, { timeout: 90_000 });
  await expect(page.getByTestId('research-token-out')).toHaveValue(`0x020004${'0'.repeat(58)}`, { timeout: 90_000 });
}

/** Scrub recorded candidate arrivals. The completed ledger and monetary results must remain immutable. */
async function verifyAccounting(page: Page, count: number): Promise<void> {
  const distribution = page.getByTestId('trade-distribution');
  const metrics = page.locator('.research-metrics');
  const costs = page.getByTestId('research-costs');
  const statistics = page.getByTestId('distribution-statistics');
  const histogram = page.getByTestId('distribution-bin-data');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.getByTestId('distribution-view-all').click();
  await expect(distribution).toHaveAttribute('data-candidate-count', String(count));
  await expect(metrics).toHaveAttribute('data-processed-trades', String(count));
  await expect(page.getByTestId('playground-return')).toHaveText(/^[+-]?\d+\.\d{2}%$/);
  await expect(statistics).toContainText('XOR');
  await expect(costs).toContainText('XOR');
  await expect(page.getByTestId('research-swap-cost-total')).toContainText('XOR');
  const bins = await histogram.locator('tbody tr').evaluateAll((rows) =>
    rows.map((row) => ({
      count: Number(row.getAttribute('data-count')),
      selected: Number(row.getAttribute('data-selected-count')),
      excluded: Number(row.getAttribute('data-excluded-count')),
    }))
  );
  expect(bins.reduce((total, bin) => total + bin.count, 0)).toBe(count);
  expect(bins.every((bin) => bin.count === bin.selected + bin.excluded)).toBe(true);
  expect(bins.reduce((total, bin) => total + bin.selected, 0)).toBe(
    Number(await page.getByTestId('research-executions').textContent())
  );
  const complete = await Promise.all([
    metrics.textContent(),
    costs.textContent(),
    statistics.textContent(),
    histogram.innerHTML(),
  ]);
  await page.getByTestId('distribution-replay').click();
  const seek = page.getByTestId('distribution-seek');
  for (const position of [0, 800, 0, 1000]) {
    await seek.fill(String(position));
    await expect(page.getByTestId('distribution-pause')).toHaveAttribute('aria-pressed', 'true');
    await expect(distribution).toHaveAttribute('data-calculation-progress', (position / 1000).toFixed(3));
    const landed = Number(await distribution.getAttribute('data-landed-count'));
    const incoming = Number(await distribution.getAttribute('data-incoming-count'));
    expect(landed + incoming).toBe(count);
    if (position === 800) {
      expect(landed).toBeGreaterThan(0);
      expect(landed).toBeLessThan(count);
    } else expect(landed).toBe(position === 0 ? 0 : count);
    expect(
      await Promise.all([metrics.textContent(), costs.textContent(), statistics.textContent(), histogram.innerHTML()])
    ).toEqual(complete);
  }
  await page.getByTestId('distribution-replay').click();
  await expect(distribution).toHaveAttribute('data-flow-mode', 'idle');
}

/** Inspect only this isolated browser context's bot definitions and simulated ledger. */
async function savedState(page: Page): Promise<{ bots: BotDefinition[]; orders: unknown[] }> {
  return page.evaluate(
    () =>
      new Promise<{ bots: BotDefinition[]; orders: unknown[] }>((resolve, reject) => {
        const request = indexedDB.open('polkaswap-bots-v1', 2);
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const transaction = db.transaction('ledger', 'readonly');
          const read = transaction.objectStore('ledger').get('state');
          read.onerror = () => reject(read.error);
          read.onsuccess = () => resolve(read.result ?? { bots: [], orders: [] });
          transaction.oncomplete = () => db.close();
        };
      })
  );
}

for (const browserName of ['chromium', 'webkit'] as const) {
  for (const mobile of [false, true]) {
    test(`Live SORA real history ${browserName} ${mobile ? 'mobile' : 'desktop'}: March history, directional fees, animated accounting and bot creation`, async ({
      playwright,
      baseURL,
    }) => {
      test.setTimeout(900_000);
      const output = path.resolve('output/playwright/bots-real-history');
      await mkdir(output, { recursive: true });
      const browser = await playwright[browserName].launch(browserName === 'chromium' ? { channel: 'chromium' } : {});
      const recordReplay = browserName === 'chromium' && !mobile;
      const context = await browser.newContext({
        viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 1000 },
        screen: mobile ? { width: 390, height: 844 } : { width: 1440, height: 1000 },
        isMobile: mobile,
        locale: 'en-US',
        timezoneId: 'UTC',
        reducedMotion: 'reduce',
        // Scale only the recording. The full-size viewport and screenshots still exercise desktop layout.
        ...(recordReplay ? { recordVideo: { dir: path.join(output, 'video') } } : {}),
      });
      const page = await context.newPage();
      const recordingStarted = Date.now();
      const consoleErrors = trackConsole(page, { mode: 'live' });
      const websockets: string[] = [];
      const historyResponses: string[] = [];
      const failedAppRequests: string[] = [];
      page.on('websocket', (socket) => websockets.push(socket.url()));
      page.on('response', (response) => {
        if (/bot.*histor|histor.*bot/i.test(response.url()) && response.ok()) historyResponses.push(response.url());
        if (response.status() >= 400 && response.url().startsWith(baseURL!))
          failedAppRequests.push(`${response.status()} ${response.url()}`);
      });
      page.on('requestfailed', (request) => {
        if (request.url().startsWith(baseURL!))
          failedAppRequests.push(`${request.failure()?.errorText} ${request.url()}`);
      });
      try {
        // The only initial state change accepts the UI disclaimer in this disposable browser context.
        // No request interception, fake clock, WebSocket replacement, API seam, or imported rows are used.
        await page.addInitScript(() => localStorage.setItem('dexSettings.disclaimerApprove', 'true'));
        await page.goto(`${baseURL}${ipfsBasePath}/#/bots/lab`, { waitUntil: 'domcontentloaded', timeout: 30_000 });
        await ensureAppLoaded(page);
        await openBacktesting(page);
        await expect(page.getByTestId('research-history-range')).toContainText('2026-03-01');
        // Request all three folds and training before the first full-period study starts.
        await page.getByTestId('research-validation').selectOption('walk-forward');
        await page.getByTestId('research-folds').selectOption('3');
        await page.getByTestId('research-optimize').check();
        await expect(page.getByTestId('distribution-canvas')).toBeVisible({ timeout: 120_000 });
        await expect(page.getByTestId('bot-playground')).toHaveAttribute('aria-busy', 'false', { timeout: 360_000 });
        await expect(page.getByTestId('playground-save')).toBeEnabled({ timeout: 360_000 });
        await expect(page.getByTestId('playground-error')).toHaveCount(0);
        await expect(page.getByTestId('research-entry-price')).not.toContainText('0.00 ·');
        await expect(page.getByTestId('research-mark-price')).not.toContainText('0.00 ·');
        await expect(page.getByTestId('playground-data-label')).toContainText('Historical');
        const candidateCount = Number(await page.getByTestId('research-ledger').locator('h3 small').textContent());
        expect(candidateCount).toBeGreaterThan(1000);
        expect(candidateCount).toBeLessThanOrEqual(10000);
        await expect(page.getByTestId('distribution-count')).toContainText(String(candidateCount));
        for (const id of ['research-network-fee', 'research-sell-network-fee']) {
          const value = (await page.getByTestId(id).textContent())!.trim();
          expect(value).toMatch(/^0\.1\d*$/);
          expect(value).not.toBe('0.0007');
          expect(await page.getByTestId(id).evaluate((element) => element.tagName)).toBe('OUTPUT');
        }
        await expect(page.getByTestId('research-fee-provenance')).toContainText(/block/i);
        const currentNode = () =>
          page.evaluate(
            () =>
              (
                window as unknown as {
                  PolkaswapAgent: {
                    status: () => { node: { connected: boolean; endpoint: string; genesisHash: string } };
                  };
                }
              ).PolkaswapAgent.status().node
          );
        const connectedNode = await currentNode();
        expect(connectedNode.connected).toBe(true);
        expect(connectedNode.genesisHash).toBe('0x7e4e32d0feafd4f9c9414b0be86373f9a1efa904809b683453a9af6856d38ad5');
        expect(['wss://ws.mof.sora.org', 'wss://mof2.sora.org']).toContain(new URL(connectedNode.endpoint).origin);
        expect(websockets.map((url) => new URL(url).origin)).toContain(new URL(connectedNode.endpoint).origin);
        await page.screenshot({
          path: path.join(output, `${browserName}-${mobile ? 'mobile' : 'desktop'}-overview.png`),
        });
        await verifyAccounting(page, candidateCount);
        console.info(
          `${browserName} ${mobile ? 'mobile' : 'desktop'}: live history, fees and replay accounting verified (${candidateCount} candidates)`
        );

        let replayStartedAtSeconds: number | undefined;
        if (recordReplay) {
          await page.getByTestId('distribution-canvas').scrollIntoViewIfNeeded();
          replayStartedAtSeconds = (Date.now() - recordingStarted) / 1000;
          await page.getByTestId('distribution-replay').click();
          await page.getByTestId('distribution-canvas').scrollIntoViewIfNeeded();
          // Frame the whole ladder below the sticky profit counters after the replay button scrolls into view.
          await page.getByTestId('distribution-canvas').evaluate((element) => {
            const metrics = document.querySelector('.research-metrics')!;
            const offset = element.getBoundingClientRect().top - metrics.getBoundingClientRect().bottom - 16;
            let container = element.parentElement;
            while (container) {
              if (
                container.scrollHeight > container.clientHeight &&
                /auto|scroll/.test(getComputedStyle(container).overflowY)
              ) {
                container.scrollBy(0, offset);
                return;
              }
              container = container.parentElement;
            }
            window.scrollBy(0, offset);
          });
          await page.screenshot({ path: path.join(output, 'replay-framing.png') });
          await expect(page.getByTestId('trade-distribution')).toHaveAttribute('data-flow-mode', 'idle', {
            timeout: 100_000,
          });
          await expect(page.getByTestId('trade-distribution')).toHaveAttribute(
            'data-landed-count',
            String(candidateCount)
          );
        }
        const history = await verifyBotHistory(page, candidateCount, recordingStarted);
        // Scrolling the chart under the replay pointer can replace keyboard inspection with a bin hover.
        const canvas = page.getByTestId('distribution-canvas');
        await page.mouse.move(0, 0);
        await canvas.focus();
        await expect(canvas).toBeFocused();
        await canvas.press('End');
        await expect(page.getByTestId('distribution-focused')).toContainText(
          `Decision ${candidateCount} of ${candidateCount}`
        );
        await expect(page.getByTestId('research-inspector')).toContainText(history.lastId);
        console.info(`${browserName}: every candidate verified`);
        await page.getByTestId('research-trade-filter').selectOption('excluded');
        await expect(page.getByTestId('research-ledger').locator('tbody tr')).not.toHaveCount(0);
        await page.getByTestId('research-ledger').locator('tbody tr td:first-child button').first().click();
        await expect(page.getByTestId('research-inspector').locator('.constraint-list li')).toHaveCount(5);
        await expect(
          page.getByTestId('research-inspector').locator('.constraint-list li:not(.passed)')
        ).not.toHaveCount(0);
        await expect(page.getByTestId('distribution-count')).toContainText(String(candidateCount));

        await page.emulateMedia({ reducedMotion: 'reduce' });
        await expect(page.getByTestId('research-validation-results').locator('tbody tr')).toHaveCount(3, {
          timeout: 60_000,
        });
        await expect(
          page.getByTestId('validation-report').locator('.timeline-gap[title="One-candle gap"]')
        ).toHaveCount(3);
        await expect(page.getByTestId('research-apply-trained')).toBeEnabled();
        await page.getByTestId('research-apply-trained').click();
        await expect(page.getByTestId('research-validation')).toHaveValue('none');
        await expect(page.getByTestId('distribution-canvas')).toBeVisible({ timeout: 120_000 });
        await expect(page.getByTestId('playground-save')).toBeEnabled({ timeout: 360_000 });
        await expect(page.getByTestId('research-validation-results').locator('tbody tr')).toHaveCount(0);
        await expect(page.getByTestId('trade-distribution')).toHaveAttribute('data-calculation-progress', '1.000');
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
        const metricPositions = await page.locator('.research-metrics > div').evaluateAll((elements) =>
          elements.map((element) => ({
            left: element.getBoundingClientRect().left,
            top: element.getBoundingClientRect().top,
          }))
        );
        expect(new Set(metricPositions.map(({ top }) => Math.round(top))).size).toBe(mobile ? 2 : 1);
        await page.getByTestId('distribution-canvas').scrollIntoViewIfNeeded();
        await page.screenshot({
          path: path.join(output, `${browserName}-${mobile ? 'mobile' : 'desktop'}-distribution.png`),
        });

        console.info(`${browserName}: validation and training verified`);
        await page.getByTestId('research-bot-name').fill('March 2026 real history');
        await page.getByTestId('playground-save').click();
        await expect(page.locator('.bots-error')).toHaveCount(0);
        await expect(page.getByTestId('your-bots-tab')).toHaveAttribute('aria-current', 'page', { timeout: 30_000 });
        await expect(page.getByTestId('mode')).toHaveValue('paper');
        const saved = await savedState(page);
        expect(saved.bots).toHaveLength(1);
        const bot = saved.bots[0];
        expect(bot.mode).toBe('paper');
        expect(bot.status).toBe('idle');
        expect(bot.portfolio.trades).toBe(0);
        expect(bot.portfolio.feesPaidCodec).toBe('0');
        expect(bot.portfolio.holdings).toEqual(bot.portfolio.initial);
        expect(bot.equity).toEqual([]);
        expect(saved.orders).toHaveLength(0);
        expect(bot.research?.source).toBe('historical');
        expect(bot.research?.startAt).toBeGreaterThanOrEqual(Date.parse('2026-03-01T00:00:00Z'));
        expect(bot.research?.startAt).toBeLessThanOrEqual(Date.parse('2026-03-01T01:00:00Z'));
        expect(bot.research?.validation).toBe('none');
        expect(bot.research?.feeObservation?.endpoint).toBe(new URL(connectedNode.endpoint).origin);
        expect(bot.research?.feeObservation?.blockNumber).toBeGreaterThan(27_000_000);
        expect(bot.research?.sellNetworkFeeXor).toMatch(/^0\.1\d*$/);
        await expect(page.getByTestId('consent-form')).toHaveCount(0);
        await page.reload({ waitUntil: 'domcontentloaded', timeout: 30_000 });
        await ensureAppLoaded(page);
        await page.getByTestId('your-bots-tab').click();
        await expect(page.getByTestId('mode')).toHaveValue('paper', { timeout: 30_000 });
        expect(await savedState(page)).toEqual(saved);
        // Saving is local. A fresh backtest also needs the restored live mainnet connection.
        await expect
          .poll(currentNode, { timeout: 90_000 })
          .toMatchObject({ connected: true, genesisHash: connectedNode.genesisHash });
        await page.getByTestId('backtest').click();
        await expect(page.getByTestId('bot-backtest-range')).toContainText('2026-03-01');
        await expect(page.getByTestId('backtest-form').locator('select')).toHaveCount(0);
        await page.getByTestId('backtest-form').locator('button[type="submit"]').click();
        await expect(page.getByTestId('backtest-form')).toHaveCount(0, { timeout: 120_000 });
        expect(await savedState(page)).toEqual(saved);
        expect(failedAppRequests).toEqual([]);
        expect(consoleErrors).toEqual([]);
        expect(historyResponses.some((url) => url.includes('/bot-history/sora-mainnet-hourly-2026-03-01.json'))).toBe(
          true
        );
        await writeFile(
          path.join(output, `${browserName}-${mobile ? 'mobile' : 'desktop'}-evidence.json`),
          JSON.stringify(
            {
              candidateCount,
              history,
              connectedNode,
              websockets,
              historyResponses,
              feeObservation: bot.research?.feeObservation,
              networkFeeXor: bot.research?.networkFeeXor,
              sellNetworkFeeXor: bot.research?.sellNetworkFeeXor,
              swapFeePercent: bot.research?.swapFeePercent,
              sellSwapFeePercent: bot.research?.sellSwapFeePercent,
              replayStartedAtSeconds,
              failedAppRequests,
              consoleErrors,
            },
            null,
            2
          )
        );
      } catch (error) {
        console.error('Visible errors', await page.locator('[role="alert"]').allTextContents());
        console.error('Browser errors', consoleErrors);
        console.error('Live browser failure', String(error));
        throw error;
      } finally {
        const video = page.video();
        await context.close();
        if (recordReplay && video) await video.saveAs(path.join(output, 'video', 'chromium-desktop.webm'));
        await browser.close();
      }
    });
  }
}

for (const browserName of ['chromium', 'webkit'] as const) {
  test(`Live SORA intermediate XOR fees ${browserName}: VAL/PSWAP backtesting`, async ({ playwright, baseURL }) => {
    test.setTimeout(480_000);
    const browser = await playwright[browserName].launch(browserName === 'chromium' ? { channel: 'chromium' } : {});
    const context = await browser.newContext({
      viewport: { width: 1440, height: 1000 },
      locale: 'en-US',
      timezoneId: 'UTC',
      reducedMotion: 'reduce',
    });
    const page = await context.newPage();
    const startedAt = Date.now();
    const errors = trackConsole(page, { mode: 'live' });
    try {
      await page.addInitScript(() => localStorage.setItem('dexSettings.disclaimerApprove', 'true'));
      await page.goto(`${baseURL}${ipfsBasePath}/#/bots/lab`, { waitUntil: 'domcontentloaded' });
      await ensureAppLoaded(page);
      // Token changes immediately schedule a fee quote. Wait for the live node before changing the pair.
      await expect(page.getByRole('button', { name: 'Node connected', exact: true })).toBeVisible({ timeout: 90_000 });
      await openBacktesting(page);
      await page.getByTestId('research-token-out').selectOption(`0x020005${'0'.repeat(58)}`);
      await page.getByTestId('research-token-in').selectOption(`0x020004${'0'.repeat(58)}`);
      await expect(page.getByTestId('distribution-canvas')).toBeVisible({ timeout: 120_000 });
      await expect(page.getByTestId('playground-save')).toBeEnabled({ timeout: 360_000 });
      const count = Number(await page.getByTestId('research-ledger').locator('h3 small').textContent());
      const history = await verifyBotHistory(page, count, startedAt);
      await expect(page.getByTestId('research-history-range')).toContainText('2026-03-01');
      const fees: Record<string, string> = {};
      for (const id of [
        'research-network-fee',
        'research-sell-network-fee',
        'research-swap-fee',
        'research-sell-swap-fee',
      ])
        fees[id] = (await page.getByTestId(id).textContent())!.trim();
      expect(fees['research-network-fee']).toMatch(/^0\.1\d*$/);
      expect(fees['research-sell-network-fee']).toMatch(/^0\.1\d*$/);
      for (const id of ['research-swap-fee', 'research-sell-swap-fee']) {
        expect(Number(fees[id])).toBeGreaterThan(1.19);
        expect(Number(fees[id])).toBeLessThan(1.2);
      }
      await expect(page.getByTestId('trade-distribution')).toHaveAttribute('data-calculation-progress', '1.000');
      await expect(page.getByTestId('research-swap-cost-total')).toContainText('VAL');
      await expect(page.getByTestId('research-costs')).toContainText('XOR');
      await page.getByTestId('research-bot-name').fill('Real VAL PSWAP route');
      await page.getByTestId('playground-save').click();
      await expect(page.getByTestId('your-bots-tab')).toHaveAttribute('aria-current', 'page', { timeout: 30_000 });
      const state = await savedState(page);
      expect(state.bots).toHaveLength(1);
      expect(state.bots[0].research).toMatchObject({
        startAt: history.startAt,
        endAt: history.endAt,
        coverage: history.coverage,
      });
      expect(state.bots[0].assetIn.symbol).toBe('VAL');
      expect(state.bots[0].assetOut.symbol).toBe('PSWAP');
      expect(state.bots[0].portfolio.trades).toBe(0);
      expect(state.bots[0].portfolio.holdings).toEqual(state.bots[0].portfolio.initial);
      expect(state.orders).toEqual([]);
      expect(errors).toEqual([]);
      const output = path.resolve('output/playwright/bots-real-history');
      await mkdir(output, { recursive: true });
      await writeFile(
        path.join(output, `${browserName}-intermediate-xor-fees.json`),
        JSON.stringify({ fees, research: state.bots[0].research, errors }, null, 2)
      );
    } finally {
      await context.close();
      await browser.close();
    }
  });
}
