/** An AI connection belongs to the provider, model and address it was made for. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BotDefinition } from '@/features/bot-trading/types';
import { browser, interruptedBot } from './browser-window-fixtures';

vi.mock('@polkadot/util-crypto', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@polkadot/util-crypto')>()),
  cryptoWaitReady: async () => true,
  sha256AsU8a: () => new Uint8Array(32),
}));

let app: ReturnType<typeof browser>;
beforeEach(() => {
  // Promises run normally; the scheduler runs only when a test calls it.
  vi.useFakeTimers({ toFake: ['Date', 'setInterval'], now: Date.UTC(2026, 11, 15, 14, 7) });
  Object.defineProperty(document, 'hidden', { configurable: true, value: false });
});
afterEach(() => {
  app.close();
  vi.useRealTimers();
});

const OLD = { provider: 'custom', model: 'old-model', endpoint: 'https://old.example/decide' } as const;
const edits = [
  ['provider', { provider: 'openai' }],
  ['model', { model: 'new-model' }],
  ['address', { endpoint: 'https://new.example/decide' }],
] as const;
const neverRan = { status: 'idle', sessionExpiresAt: 0 } as const;

/** A paper AI bot, connected in this window with its old settings. */
async function connected(changes: Partial<BotDefinition>) {
  const bot = interruptedBot(changes);
  app = browser({
    ...bot,
    ...OLD,
    mode: 'paper',
    account: 'paper',
    network: 'paper',
    strategy: { ...bot.strategy, kind: 'ai', prompt: 'Trade carefully.' },
  });
  const here = await app.openPage();
  const there = await app.openPage();
  const connection = { apiKey: 'unit-test', model: OLD.model, endpoint: OLD.endpoint };
  await here.controller.connectProvider('bot-1', connection);
  return { here, there, connection };
}
const asked = (page: Awaited<ReturnType<typeof app.openPage>>) =>
  page.propose.mock.calls.length + page.suggest.mock.calls.length;

describe.each(edits)('a connection made before another window changed the %s', (_name, edit) => {
  it.each([
    ['a new start', neverRan, {}],
    ['a continued run', { status: 'paused' }, { continueRun: true }],
  ] as const)('is not used by %s', async (_start, changes, options) => {
    const { here, there } = await connected(changes);
    await there.controller.updateBot({ ...app.bot()!, ...edit });
    await expect(here.controller.startBot('bot-1', options)).rejects.toThrow('bots.errors.provider');
    await here.controller.tick();
    expect({ status: app.bot()!.status, asked: asked(here) }).toEqual({ status: changes.status, asked: 0 });
  });

  it('is not used for a suggestion', async () => {
    const { here, there } = await connected(neverRan);
    await there.controller.updateBot({ ...app.bot()!, ...edit });
    await expect(here.controller.suggestStrategy('bot-1')).rejects.toThrow('bots.errors.provider');
    expect(asked(here)).toBe(0);
  });

  it('is not used by a run that is going on', async () => {
    const { here } = await connected(neverRan);
    await here.controller.startBot('bot-1');
    // As left by a window in which the user stopped, edited and started the bot since the last turn.
    app.db.write({ ...app.db.read(), bots: [{ ...app.bot()!, ...edit }] });
    await here.controller.tick();
    expect(asked(here)).toBe(0);
    expect(here.controller.error.value).toBe('bots.errors.provider');
  });
});

describe('a connection', () => {
  it('is used after a change of the name only', async () => {
    const { here, there } = await connected(neverRan);
    await there.controller.updateBot({ ...app.bot()!, name: 'New name' });
    await here.controller.startBot('bot-1');
    await here.controller.tick();
    expect(asked(here)).toBe(1);
  });

  it.each(['connectProvider', 'connectProviderClient'] as const)(
    'works again when it is made anew (%s)',
    async (how) => {
      const { here, there, connection } = await connected(neverRan);
      await there.controller.updateBot({ ...app.bot()!, model: 'new-model' });
      if (how === 'connectProvider')
        await here.controller.connectProvider('bot-1', { ...connection, model: 'new-model' });
      else
        await here.controller.connectProviderClient(
          'bot-1',
          { propose: here.propose, suggest: here.suggest, disconnect: () => undefined } as never,
          { ...OLD, model: 'new-model' }
        );
      await here.controller.startBot('bot-1');
      await here.controller.tick();
      expect(asked(here)).toBe(1);
    }
  );
});
