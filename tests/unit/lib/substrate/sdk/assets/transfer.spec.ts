// @vitest-environment node
// Keep TextEncoder and Uint8Array in one realm for SS58 checksums and SCALE bytes.
import { TypeRegistry } from '@polkadot/types/create';
import { decodeAddress, encodeAddress } from '@polkadot/util-crypto/address';
import { fromCodec } from '@sora/sora-pay/core';
import { describe, expect, it, vi } from 'vitest';

import { AssetsModule } from '@/lib/substrate/sdk/assets';
import { isTransferRecipient, transferUnits } from '@/lib/substrate/sdk/assets/transfer';

import type { Api } from '@/lib/substrate/sdk/api';

const senderKey = new Uint8Array(32).fill(1);
const sender = encodeAddress(senderKey, 42);
const recipient = encodeAddress(new Uint8Array(32).fill(2), 69);
const asset = { address: '0xasset', symbol: 'TOK', name: 'Token', decimals: 6, isMintable: false };

/** Mock the two extrinsics and signer while exercising the SDK's real amount and address parsing. */
function setup() {
  const transfer = vi.fn();
  const xorlessTransfer = vi.fn();
  const submitExtrinsic = vi.fn(async () => undefined);
  const root = {
    account: { pair: { address: sender } },
    api: { tx: { assets: { transfer }, liquidityProxy: { xorlessTransfer } } },
    formatAddress: (address: string) => address && encodeAddress(decodeAddress(address), 69),
    submitExtrinsic,
  };
  return { assets: new AssetsModule(root as unknown as Api), transfer, xorlessTransfer, submitExtrinsic };
}

describe('Transfer validation', () => {
  it('accepts exact units up to the u128 boundary, including zero-decimal assets and numeric input', () => {
    const max = (1n << 128n) - 1n;
    expect(transferUnits(max.toString(), 0)).toBe(max);
    expect(transferUnits('340282366920938463463374607431768.21145500', 6)).toBe(max);
    expect(transferUnits('1.0000', 0)).toBe(1n);
    expect(transferUnits('1.01', 0)).toBe(0n);
    expect(transferUnits(1e-7, 7)).toBe(1n);
    expect(transferUnits(1e-7, 6)).toBe(0n);
    expect(transferUnits(Number.MAX_SAFE_INTEGER + 1, 0)).toBe(0n);
    expect(transferUnits('1', 19)).toBe(0n);
    expect(transferUnits('1', -1)).toBe(0n);
  });

  it('accepts AccountId32 hex and SS58, comparing aliases only when a sender is available', () => {
    const hex = '0x' + '01'.repeat(32);
    expect(isTransferRecipient(hex)).toBe(true);
    expect(isTransferRecipient(hex, recipient)).toBe(true);
    expect(isTransferRecipient(hex, sender)).toBe(false);
    expect(isTransferRecipient(sender, hex)).toBe(false);
    expect(isTransferRecipient(sender, undefined)).toBe(true);
    expect(isTransferRecipient(hex.slice(0, -2))).toBe(false);
    expect(isTransferRecipient(hex + '00')).toBe(false);
    expect(isTransferRecipient(recipient.slice(0, -1) + (recipient.endsWith('A') ? 'B' : 'A'))).toBe(false);
    expect(isTransferRecipient(recipient, 'bad')).toBe(false);
  });
});

describe.each(['simpleTransfer', 'transfer'] as const)('AssetsModule.%s', (method) => {
  it.each(['', '0', '-1', '0.0000001', '1.0000001', '1e3', '1,5', '340282366920938463463374607431768.211456'])(
    'rejects an invalid or unrepresentable amount %j before building a transaction',
    (amount) => {
      const { assets, transfer, xorlessTransfer, submitExtrinsic } = setup();
      expect(() => assets[method](asset, recipient, amount)).toThrow();
      expect(transfer).not.toHaveBeenCalled();
      expect(xorlessTransfer).not.toHaveBeenCalled();
      expect(submitExtrinsic).not.toHaveBeenCalled();
    }
  );

  it.each(['', 'cnInvalid', encodeAddress(new Uint8Array([1]), 69), encodeAddress(senderKey, 69)])(
    'rejects an empty, malformed, short or self recipient %j',
    (address) => {
      const { assets, submitExtrinsic } = setup();
      expect(() => assets[method](asset, address, '1')).toThrow();
      expect(submitExtrinsic).not.toHaveBeenCalled();
    }
  );

  it('preserves the recipient and token precision in the transaction and history', async () => {
    const { assets, transfer, xorlessTransfer, submitExtrinsic } = setup();
    const alias = encodeAddress(decodeAddress(recipient), 42);
    await assets[method](asset, alias, '12.000001');
    if (method === 'simpleTransfer') expect(transfer).toHaveBeenCalledWith(asset.address, alias, '12000001');
    else expect(xorlessTransfer).toHaveBeenCalledWith(0, asset.address, alias, '12000001', 0, 0, [], 'Disabled', null);
    expect(submitExtrinsic).toHaveBeenCalledWith(
      undefined,
      { address: sender },
      expect.objectContaining({ amount: '12.000001', decimals: 6, to: recipient })
    );
  });
});

describe('XORless transfer comments', () => {
  it('matches the Store adapter’s native XOR amount, recipient and Sora Pay reference bytes', async () => {
    const { assets, xorlessTransfer } = setup();
    const to = 'cnWUWKLZmNjQXGzYAF7YuRSiW1pKTRTzu4fmcYmWQX6UMGQUZ';
    const xor = { ...asset, address: '0x02' + '00'.repeat(31), decimals: 18, symbol: 'XOR' };
    const reference = 'sp_' + 'a'.repeat(32);
    const amount = '1234567000000000000';
    await assets.transfer(xor, to, fromCodec(amount, 18), { feeType: 'xor', comment: reference });
    expect(xorlessTransfer.mock.calls[0].slice(0, 8)).toEqual([0, xor.address, to, amount, 0, 0, [], 'Disabled']);
    const registry = new TypeRegistry();
    const bytes = registry.createType('Option<Bytes>', xorlessTransfer.mock.calls[0][8]);
    expect(bytes.toHex()).toBe(registry.createType('Option<Bytes>', reference).toHex());
    expect(bytes.unwrap().toHex()).toBe('0x' + Buffer.from(reference).toString('hex'));
  });

  it.each(['0x1234', 'sp_0123456789abcdef0123456789abcdef', '旅'.repeat(42) + 'ab'])(
    'encodes literal UTF-8 text even when the comment resembles hex',
    async (comment) => {
      const { assets, xorlessTransfer } = setup();
      await assets.transfer(asset, recipient, '1', { feeType: 'xor', comment });
      const bytes = new TypeRegistry().createType('Option<Bytes>', xorlessTransfer.mock.calls[0][8]);
      expect(bytes.unwrap().toUtf8()).toBe(comment);
    }
  );

  it('treats an empty comment as absent', async () => {
    const { assets, xorlessTransfer } = setup();
    await assets.transfer(asset, recipient, '1', { feeType: 'xor', comment: '' });
    expect(xorlessTransfer.mock.calls[0][8]).toBeNull();
  });

  it.each(['x'.repeat(129), '旅'.repeat(43)])('rejects a comment over the runtime limit of 128 bytes', (comment) => {
    const { assets, xorlessTransfer, submitExtrinsic } = setup();
    expect(() => assets.transfer(asset, recipient, '1', { feeType: 'xor', comment })).toThrow();
    expect(xorlessTransfer).not.toHaveBeenCalled();
    expect(submitExtrinsic).not.toHaveBeenCalled();
  });
});
