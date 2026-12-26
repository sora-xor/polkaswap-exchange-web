import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { hexToU8a, u8aToHex } from '@polkadot/util';
import { cryptoWaitReady, mnemonicGenerate, signatureVerify } from '@polkadot/util-crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Page } from '@playwright/test';

import {
  createLocalSignerAccount,
  installLocalSignerProvider,
  LOCAL_SIGNER_SOURCE,
} from '../../../e2e/ui/support/local-signer';

describe('local e2e signer support', () => {
  let tempDir = '';
  let mnemonicFile = '';

  beforeEach(async () => {
    await cryptoWaitReady();
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'polkaswap-local-signer-'));
    mnemonicFile = path.join(tempDir, 'mnemonic.txt');
    await fs.writeFile(mnemonicFile, mnemonicGenerate(), 'utf8');
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('derives a SORA account and signs raw payloads without persisting the secret', async () => {
    const account = await createLocalSignerAccount({ mnemonicFile });
    const payload = { data: u8aToHex(new TextEncoder().encode('polkaswap-local-signer-test')) };
    const result = account.signRaw(payload);

    expect(account.address.startsWith('cn')).toBe(true);
    expect(account.recipientAddress.startsWith('cn')).toBe(true);
    expect(account.recipientAddress).not.toBe(account.address);
    expect(account.source).toBe(LOCAL_SIGNER_SOURCE);
    expect(result.signature.startsWith('0x01')).toBe(true);
    expect(signatureVerify(hexToU8a(payload.data), result.signature, account.address).isValid).toBe(true);
  });

  it('rejects an unexpected derived address before a live signer can be installed', async () => {
    await expect(
      createLocalSignerAccount({
        mnemonicFile,
        expectedAddress: 'cnRuw2R6EVgQW3e4h8XeiFym2iU17fNsms15zRGcg9YEJndAs',
      })
    ).rejects.toThrow(/address mismatch/i);
  });

  it('restricts a reviewed live call to the expected network, signer, frame and one signature', async () => {
    const account = await createLocalSignerAccount({ mnemonicFile });
    const expectedGenesis = '0x' + 'ab'.repeat(32);
    vi.stubEnv('PS_AGENT_SIGNER_EXPECTED_ORIGIN', 'http://127.0.0.1:38990');
    vi.stubEnv('PS_AGENT_SIGNER_EXPECTED_CALL', '0x1201');
    vi.stubEnv('PS_AGENT_SIGNER_EXPECTED_GENESIS', expectedGenesis);
    const frame = { url: () => 'http://127.0.0.1:38990/#/wallet' };
    const exposeBinding = vi.fn();
    const addInitScript = vi.fn();
    await installLocalSignerProvider(
      { mainFrame: () => frame, exposeBinding, addInitScript } as unknown as Page,
      account
    );
    const sign = exposeBinding.mock.calls[0][1];
    const payload = { address: account.address, type: 'payload', data: '0x1201' + expectedGenesis.slice(2) };
    expect(Object.keys(addInitScript.mock.calls[0][1]).sort()).toEqual(['address', 'name', 'source']);
    expect(() => sign({ frame: { ...frame } }, payload)).toThrow(/frame/);
    expect(() => sign({ frame }, { ...payload, address: account.recipientAddress })).toThrow(/signer/);
    expect(() => sign({ frame }, { ...payload, type: 'bytes' })).toThrow(/payload type/);
    expect(() => sign({ frame }, { ...payload, data: '0x1202' + expectedGenesis.slice(2) })).toThrow(/reviewed call/);
    expect(() => sign({ frame }, { ...payload, data: '0x1201' })).toThrow(/genesis/);
    expect(sign({ frame }, payload).signature).toMatch(/^0x01/);
    expect(() => sign({ frame }, payload)).toThrow(/already signed/);
  });
});
