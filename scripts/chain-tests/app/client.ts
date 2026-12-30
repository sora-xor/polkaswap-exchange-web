/** Test side of the app process: start it, send commands, sign for its account, kill it like a closed tab. */
import { fork, type ChildProcess } from 'node:child_process';
import { closeSync, openSync } from 'node:fs';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import { errorText, type Commands, type FromApp, type ProcessOptions, type ToApp } from './protocol';
import { signPayload } from './wallet';

import type { KeyringPair } from '@polkadot/keyring/types';
import type { SignerPayloadJSON } from '@polkadot/types/types';
import type { AddressInfo } from 'node:net';

const ROOT = new URL('../../../', import.meta.url);
/** Static files that the page may fetch. Everything else is answered with 404. */
const PAGE_FILES = new Set(['whitelist.json']);

/** Serve the shipped token list the way the static site does. */
export async function servePage(): Promise<{ url: string; close(): Promise<void> }> {
  const server = createServer((request, response) => {
    const name = new URL(request.url ?? '/', 'http://127.0.0.1').pathname.slice(1);
    if (!PAGE_FILES.has(name)) return void response.writeHead(404).end();
    readFile(new URL(`public/${name}`, ROOT)).then(
      (body) => response.writeHead(200, { 'content-type': 'application/json' }).end(body),
      () => response.writeHead(500).end()
    );
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

export interface AppClientOptions extends Omit<ProcessOptions, 'address'> {
  /** Development key of the account that the app uses. */
  pair: KeyringPair;
  /** Genesis of the private chain; a payload for any other chain is refused. */
  genesis: string;
  /** File for the console output of the app. */
  log: string;
}

/** One signature that the app asked for. */
export interface SignRequest {
  at: number;
  payload: SignerPayloadJSON;
}

/** A running app process. */
export class AppClient {
  readonly signed: SignRequest[] = [];
  private readonly child: ChildProcess;
  private readonly waiting = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>();
  private readonly ended: Promise<void>;
  private commands = 0;

  constructor(private readonly options: AppClientOptions) {
    const { pair, bundle, endpoint, page, ledger, journal, log, builtIn, indexer } = options;
    const args: ProcessOptions = { bundle, endpoint, page, ledger, journal, builtIn, indexer, address: pair.address };
    const output = openSync(log, 'a');
    this.child = fork(fileURLToPath(new URL('process.ts', import.meta.url)), [JSON.stringify(args)], {
      cwd: fileURLToPath(ROOT),
      execArgv: ['--import', new URL('scripts/bots/smart-viability-guard.mjs', ROOT).href, '--import', 'tsx'],
      stdio: ['ignore', output, output, 'ipc'],
    });
    closeSync(output);
    this.ended = new Promise((resolve) => this.child.once('exit', () => resolve()));
    this.child.once('exit', (code, signal) => {
      for (const { reject } of this.waiting.values()) reject(new Error(`The app process ended (${signal ?? code})`));
      this.waiting.clear();
    });
    this.child.on('message', (message: FromApp) => this.receive(message));
  }

  get pid(): number | undefined {
    return this.child.pid;
  }

  /** Run one command in the app and wait for its result. */
  call<Name extends keyof Commands>(name: Name, ...args: Commands[Name][0]): Promise<Commands[Name][1]> {
    const id = ++this.commands;
    if (!this.child.connected) return Promise.reject(new Error('The app process is closed'));
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve: resolve as (value: unknown) => void, reject });
      this.send({ kind: 'command', id, name, args });
    });
  }

  /** End the process at once. It gets no chance to save, pause or say goodbye. */
  async kill(): Promise<void> {
    if (this.child.exitCode === null && this.child.signalCode === null) this.child.kill('SIGKILL');
    await this.ended;
  }

  private send(message: ToApp): void {
    if (this.child.connected) this.child.send(message);
  }

  private receive(message: FromApp): void {
    if (message.kind === 'result') {
      const waiting = this.waiting.get(message.id);
      this.waiting.delete(message.id);
      if (message.error === undefined) waiting?.resolve(message.result);
      else waiting?.reject(new Error(message.error));
      return;
    }
    const { id, payload } = message;
    try {
      const signature = signPayload(this.options.pair, payload, this.options.genesis);
      this.signed.push({ at: Date.now(), payload });
      this.send({ kind: 'signature', id, signature });
    } catch (error) {
      this.send({ kind: 'signature', id, error: errorText(error) });
    }
  }
}
