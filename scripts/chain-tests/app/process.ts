/**
 * Entry of the app process. `client.ts` starts it; it is never run by hand.
 *
 * It installs the browser stand-ins, imports the bundled app and answers commands. Killing this process is the
 * test's way of closing the tab: only the ledger file survives.
 */
import { pathToFileURL } from 'node:url';

import { installBrowser } from './browser';
import { errorText, type Commands, type FromApp, type ProcessOptions, type ToApp } from './protocol';
import { createExtension } from './wallet';

import type { AppSession } from './session';

const options = JSON.parse(process.argv[2]) as ProcessOptions;
const send = (message: FromApp) => void process.send?.(message);

let requests = 0;
const signatures = new Map<number, (answer: Extract<ToApp, { kind: 'signature' }>) => void>();
const extension = createExtension(
  { address: options.address, name: 'Chain test' },
  (payload) =>
    new Promise((resolve, reject) => {
      const id = ++requests;
      signatures.set(id, ({ signature, error }) => (signature ? resolve(signature) : reject(new Error(error))));
      send({ kind: 'sign', id, payload });
    })
);

let session: AppSession | undefined;
const opened = (): AppSession => {
  if (!session) throw new Error('The app is not open');
  return session;
};
const commands: { [Name in keyof Commands]: (...args: Commands[Name][0]) => Promise<Commands[Name][1]> } = {
  async open() {
    installBrowser(options);
    const app = (await import(pathToFileURL(options.bundle).href)) as typeof import('./session');
    const { endpoint, address, builtIn, indexer } = options;
    session = await app.openSession({ endpoint, address, builtIn, indexer }, extension);
    return session.snapshot();
  },
  createBot: (bot) => opened().createBot(bot),
  launchPair: (symbol) => opened().launchPair(symbol),
  startBot: (id, password) => opened().startBot(id, password),
  resumeBot: (id, password) => opened().resumeBot(id, password),
  stopBot: (id) => opened().stopBot(id),
  snapshot: async () => opened().snapshot(),
};

process.on('message', (message: ToApp) => {
  if (message.kind === 'signature') {
    signatures.get(message.id)?.(message);
    signatures.delete(message.id);
    return;
  }
  const run = commands[message.name] as (...args: unknown[]) => Promise<unknown>;
  run(...message.args).then(
    (result) => send({ kind: 'result', id: message.id, result }),
    (error: unknown) => {
      console.error(`[${message.name}]`, error);
      send({ kind: 'result', id: message.id, error: errorText(error) });
    }
  );
});
// Without the test process nothing may keep trading.
process.on('disconnect', () => process.exit(0));
