/**
 * A loopback WebSocket proxy between the app and the nodes of one private chain.
 *
 * It passes JSON-RPC messages through unchanged, with two exceptions that a test can switch while the app is
 * connected: submissions can go to the cut-off node instead, and one block can be made unreadable. It also
 * writes down what was submitted and which block bodies the app received, as evidence that does not depend on
 * the app's own records.
 */
import { createServer } from 'node:http';
import { WebSocket, WebSocketServer, type RawData } from 'ws';

import type { AddressInfo } from 'node:net';

/** `node` follows the chain. `cutoff` is the node that the test disconnects from the validator. */
export type Upstream = 'node' | 'cutoff';

export interface RpcMessage {
  jsonrpc?: string;
  id?: number | string | null;
  method?: string;
  params?: unknown;
  result?: unknown;
  error?: { code: number; message: string };
}

/** One signed order that the app sent. */
export interface Submission {
  at: number;
  hex: string;
  to: Upstream;
}

/** One full block that the app received, or that the test withheld. */
export interface BlockRead {
  at: number;
  height: number;
  hash: string | null;
  served: boolean;
}

/** One request that belongs to reading blocks, with the time of its answer. */
export interface ChainCall {
  method: string;
  at: number;
  answeredAt: number;
  /** Set for a block body. */
  height?: number;
}

/** How a withheld block looks to the app: a node error, or the `null` of a node that does not have it. */
export type BlockFault = 'error' | 'null';

/** What the app and polkadot-js send to read blocks. */
const CHAIN_READS = new Set([
  'chain_getFinalizedHead',
  'chain_getHeader',
  'chain_getBlockHash',
  'chain_getBlock',
  'state_getRuntimeVersion',
]);
const SUBMIT = new Set(['author_submitAndWatchExtrinsic', 'author_submitExtrinsic']);

const blockHeight = (result: unknown): number | null => {
  const height = (result as { block?: { header?: { number?: unknown } } } | null)?.block?.header?.number;
  return typeof height === 'string' ? Number(BigInt(height)) : null;
};

/** The switches and records of one proxy, without any socket. */
export class ProxyRules {
  /** Where the next submission goes. */
  submitTo: Upstream = 'node';
  /** Height of the block that the app cannot read, and how the refusal looks. */
  unreadable: { height: number; fault: BlockFault } | null = null;
  /** Runs before the next order is passed on, then is dropped. A test uses it to change the pool in between. */
  beforeSubmit: (() => Promise<void>) | null = null;
  /** Extra time for every answer, to stand for a node that is far away. */
  latencyMs = 0;
  readonly submissions: Submission[] = [];
  readonly reads: BlockRead[] = [];
  readonly calls: ChainCall[] = [];

  constructor(private readonly now: () => number = Date.now) {}

  /** State of one app connection: calls without an answer, and subscriptions of the cut-off node. */
  connection() {
    const calls = new Map<string, { method: string; params: unknown[]; to: Upstream; at: number }>();
    const foreign = new Set<unknown>();
    return {
      /** Decide which node gets a message of the app. */
      route: (message: RpcMessage): Upstream => {
        const params = Array.isArray(message.params) ? message.params : [];
        const { method = '' } = message;
        let to: Upstream = 'node';
        if (SUBMIT.has(method)) {
          to = this.submitTo;
          this.submissions.push({ at: this.now(), hex: String(params[0]), to });
        } else if (method === 'author_unwatchExtrinsic' && foreign.delete(params[0])) to = 'cutoff';
        if (message.id !== undefined && message.id !== null)
          calls.set(String(message.id), { method, params, to, at: this.now() });
        return to;
      },
      /** The message that the app gets for a node's answer; the same object when nothing changes. */
      answer: (message: RpcMessage): RpcMessage => {
        const call = message.id === undefined || message.id === null ? undefined : calls.get(String(message.id));
        if (!call) return message;
        calls.delete(String(message.id));
        if (call.method === 'author_submitAndWatchExtrinsic' && call.to === 'cutoff') foreign.add(message.result);
        const height = call.method === 'chain_getBlock' ? blockHeight(message.result) : null;
        if (CHAIN_READS.has(call.method))
          this.calls.push({
            method: call.method,
            at: call.at,
            answeredAt: this.now(),
            ...(height === null ? {} : { height }),
          });
        if (height === null) return message;
        const served = height !== this.unreadable?.height;
        const hash = typeof call.params[0] === 'string' ? call.params[0] : null;
        this.reads.push({ at: this.now(), height, hash, served });
        if (served) return message;
        return this.unreadable?.fault === 'null'
          ? { jsonrpc: '2.0', id: message.id, result: null }
          : { jsonrpc: '2.0', id: message.id, error: { code: -32000, message: 'Block body not available' } };
      },
    };
  }
}

export interface ChainProxy {
  url: string;
  rules: ProxyRules;
  close(): Promise<void>;
}

const loopback = (url: string): string => {
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname)) throw new Error(`${url} is not local`);
  return url;
};

/** Start the proxy on a free loopback port. */
export async function startProxy(upstreams: Record<Upstream, string>): Promise<ChainProxy> {
  const urls = { node: loopback(upstreams.node), cutoff: loopback(upstreams.cutoff) };
  const rules = new ProxyRules();
  const http = createServer((_request, response) => response.writeHead(404).end());
  const server = new WebSocketServer({ server: http });
  server.on('connection', (app) => {
    const state = rules.connection();
    const nodes = new Map<Upstream, { socket: WebSocket; waiting: string[] }>();
    const connect = (to: Upstream) => {
      const known = nodes.get(to);
      if (known) return known;
      const node = { socket: new WebSocket(urls[to], { maxPayload: 0 }), waiting: [] as string[] };
      nodes.set(to, node);
      node.socket.on('open', () => node.waiting.splice(0).forEach((text) => node.socket.send(text)));
      node.socket.on('message', (data: RawData) => {
        const text = String(data);
        const deliver = () => {
          const message = JSON.parse(text) as RpcMessage;
          const answer = state.answer(message);
          if (app.readyState === WebSocket.OPEN) app.send(answer === message ? text : JSON.stringify(answer));
        };
        // Timers with the same delay run in order, so the messages stay in order too.
        if (rules.latencyMs) setTimeout(deliver, rules.latencyMs);
        else deliver();
      });
      // Losing a node ends the app's connection, as it would without the proxy.
      node.socket.on('error', () => app.terminate());
      node.socket.on('close', () => app.close());
      return node;
    };
    connect('node');
    app.on('message', (data) => {
      const text = String(data);
      const message = JSON.parse(text) as RpcMessage;
      const node = connect(state.route(message));
      const pass = () => {
        if (node.socket.readyState === WebSocket.OPEN) node.socket.send(text);
        else node.waiting.push(text);
      };
      const held = SUBMIT.has(message.method ?? '') ? rules.beforeSubmit : null;
      if (!held) return pass();
      rules.beforeSubmit = null;
      void held().then(pass, pass);
    });
    app.on('error', () => app.terminate());
    app.on('close', () => nodes.forEach(({ socket }) => socket.terminate()));
  });
  await new Promise<void>((resolve, reject) => {
    http.once('error', reject);
    http.listen(0, '127.0.0.1', resolve);
  });
  return {
    url: `ws://127.0.0.1:${(http.address() as AddressInfo).port}`,
    rules,
    close: () =>
      new Promise((resolve) => {
        server.clients.forEach((client) => client.terminate());
        server.close(() => http.close(() => resolve()));
      }),
  };
}
