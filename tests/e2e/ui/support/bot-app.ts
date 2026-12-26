import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { expect, type Page, type TestInfo } from '@playwright/test';
import { ipfsBasePath } from './ipfs';

/** The Playwright output directory is cleared on each run. Build just once across concurrent browser workers. */
export async function prepareBotFixture(info: TestInfo): Promise<void> {
  // Only the shared build hook needs a longer timeout. Individual browser assertions retain their normal limits.
  const serverTimeout = Number(process.env.PS_PLAYWRIGHT_WEB_SERVER_TIMEOUT_MS);
  const timeout = Math.max(20 * 60_000, Number.isFinite(serverTimeout) ? serverTimeout : 0);
  info.setTimeout(timeout);
  const directory = join(info.project.outputDir, 'bot-fixture');
  const ready = join(directory, 'ready');
  const failed = join(directory, 'failed');
  await mkdir(info.project.outputDir, { recursive: true });
  const owner = await mkdir(directory, { recursive: true });
  if (owner) {
    try {
      await promisify(execFile)(process.execPath, ['tests/e2e/ui/support/build-bot-fixture.mjs', directory]);
      await writeFile(ready, 'ok');
    } catch (error) {
      await writeFile(failed, 'failed');
      throw error;
    }
  }
  await expect.poll(() => existsSync(ready) || existsSync(failed), { timeout: timeout - 5_000 }).toBe(true);
  if (existsSync(failed)) throw new Error('The shared offline bot application failed to build.');
}

/** Serve only the offline application entry and its compiled assets. Keep the same preview host and IPFS prefix. */
export async function mountBotFixture(page: Page, info: TestInfo): Promise<void> {
  const directory = join(info.project.outputDir, 'bot-fixture');
  await page.route(
    (url) => url.hostname === '127.0.0.1',
    async (route) => {
      const { pathname } = new URL(route.request().url());
      const relative = pathname.startsWith(`${ipfsBasePath}/`) ? pathname.slice(ipfsBasePath.length) : pathname;
      if (relative === '/') return route.fulfill({ path: join(directory, 'index.html') });
      if (/^\/assets\/[\w.-]+\.[\w]+$/.test(relative)) return route.fulfill({ path: join(directory, relative) });
      return route.fallback();
    }
  );
}
