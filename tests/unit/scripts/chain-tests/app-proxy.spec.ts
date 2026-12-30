import { describe, expect, it, vi } from 'vitest';
import { WebSocket, WebSocketServer } from 'ws';

import { ProxyRules, startProxy } from '../../../../scripts/chain-tests/app/proxy';

import type { AddressInfo } from 'node:net';

const block = (height: number) => ({ block: { header: { number: `0x${height.toString(16)}` }, extrinsics: [] } });
const ask = (id: number, hash: string) => ({ jsonrpc: '2.0', id, method: 'chain_getBlock', params: [hash] });

describe('proxy rules', () => {
  it('passes messages through unchanged and records the blocks that the app received', () => {
    const rules = new ProxyRules(() => 7);
    const connection = rules.connection();
    expect(connection.route(ask(1, '0xaa'))).toBe('node');
    const answer = { jsonrpc: '2.0', id: 1, result: block(12) };
    expect(connection.answer(answer)).toBe(answer);
    expect(rules.reads).toEqual([{ at: 7, height: 12, hash: '0xaa', served: true }]);
    const notification = { jsonrpc: '2.0', method: 'chain_newHead', params: {} };
    expect(connection.answer(notification)).toBe(notification);
  });

  it('withholds exactly one block, as an error or as null, until the fault is lifted', () => {
    const rules = new ProxyRules(() => 0);
    const connection = rules.connection();
    const read = (id: number, height: number) => {
      connection.route(ask(id, `0x${height}`));
      return connection.answer({ jsonrpc: '2.0', id, result: block(height) });
    };
    rules.unreadable = { height: 30, fault: 'error' };
    expect(read(1, 30)).toEqual({ jsonrpc: '2.0', id: 1, error: { code: -32000, message: expect.any(String) } });
    expect(read(2, 31).result).toBeDefined();
    rules.unreadable = { height: 30, fault: 'null' };
    expect(read(3, 30)).toEqual({ jsonrpc: '2.0', id: 3, result: null });
    rules.unreadable = null;
    expect(read(4, 30).result).toEqual(block(30));
    expect(rules.reads.map(({ height, served }) => [height, served])).toEqual([
      [30, false],
      [31, true],
      [30, false],
      [30, true],
    ]);
  });

  it('sends an order to the cut-off node and closes its watch there', () => {
    const rules = new ProxyRules(() => 3);
    const connection = rules.connection();
    rules.submitTo = 'cutoff';
    expect(connection.route({ id: 1, method: 'author_submitAndWatchExtrinsic', params: ['0x01'] })).toBe('cutoff');
    connection.answer({ id: 1, result: 'watch-1' });
    rules.submitTo = 'node';
    expect(connection.route({ id: 2, method: 'author_submitAndWatchExtrinsic', params: ['0x02'] })).toBe('node');
    connection.answer({ id: 2, result: 'watch-2' });
    expect(connection.route({ id: 3, method: 'author_unwatchExtrinsic', params: ['watch-1'] })).toBe('cutoff');
    expect(connection.route({ id: 4, method: 'author_unwatchExtrinsic', params: ['watch-2'] })).toBe('node');
    expect(rules.submissions).toEqual([
      { at: 3, hex: '0x01', to: 'cutoff' },
      { at: 3, hex: '0x02', to: 'node' },
    ]);
  });

  it('times the requests that read blocks, and no others', () => {
    let now = 0;
    const rules = new ProxyRules(() => now);
    const connection = rules.connection();
    connection.route(ask(1, '0xaa'));
    connection.route({ id: 2, method: 'system_health', params: [] });
    connection.route({ id: 3, method: 'chain_getHeader', params: ['0xaa'] });
    now = 5;
    for (const id of [3, 2]) connection.answer({ id, result: {} });
    now = 9;
    connection.answer({ id: 1, result: block(12) });
    expect(rules.calls).toEqual([
      { method: 'chain_getHeader', at: 0, answeredAt: 5 },
      { method: 'chain_getBlock', at: 0, answeredAt: 9, height: 12 },
    ]);
  });

  it('refuses an address outside this machine before it opens a socket', async () => {
    await expect(startProxy({ node: 'ws://127.0.0.1:1', cutoff: 'wss://ws.mof.sora.org' })).rejects.toThrow(
      'not local'
    );
  });

  it('holds one order back until the hook of a test is done, and lets the next one pass', async () => {
    const received: string[] = [];
    const node = new WebSocketServer({ host: '127.0.0.1', port: 0 });
    node.on('connection', (socket) =>
      socket.on('message', (data) => received.push((JSON.parse(String(data)) as { method: string }).method))
    );
    await new Promise((done) => node.once('listening', done));
    const url = `ws://127.0.0.1:${(node.address() as AddressInfo).port}`;
    const proxy = await startProxy({ node: url, cutoff: url });
    const app = new WebSocket(proxy.url);
    const send = (id: number, method: string, params: unknown[] = []) =>
      app.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
    try {
      await new Promise((done) => app.once('open', done));
      let release = () => {};
      proxy.rules.beforeSubmit = () => new Promise((done) => (release = done));
      send(1, 'author_submitAndWatchExtrinsic', ['0x01']);
      send(2, 'chain_getHeader');
      await vi.waitFor(() => expect(received).toEqual(['chain_getHeader']));
      expect(proxy.rules.beforeSubmit).toBeNull();
      release();
      await vi.waitFor(() => expect(received).toEqual(['chain_getHeader', 'author_submitAndWatchExtrinsic']));
      send(3, 'author_submitAndWatchExtrinsic', ['0x02']);
      await vi.waitFor(() => expect(received).toHaveLength(3));
      expect(proxy.rules.submissions.map(({ hex }) => hex)).toEqual(['0x01', '0x02']);
    } finally {
      app.terminate();
      await proxy.close();
      await new Promise((done) => node.close(done));
    }
  });
});
