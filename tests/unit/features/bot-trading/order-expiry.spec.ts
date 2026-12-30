import { describe, expect, it, vi } from 'vitest';
vi.unmock('@polkadot/util-crypto');
import { TypeRegistry } from '@polkadot/types/create';
import {
  BOT_ERA_READ_SLACK_BLOCKS,
  BOT_EXPIRY_MARGIN_BLOCKS,
  BOT_EXPIRY_SCAN_LEAD_BLOCKS,
  BOT_LEGACY_EXPIRY_BLOCKS,
  BOT_RECEIPT_SCAN_LEAD_BLOCKS,
  botOrderEraEnd,
  botOrderExpiryWindow,
  provesBotOrderExpired,
  validBotOrderEraEnd,
} from '@/features/bot-trading/order-expiry';

/** The Polkadot SDK rule: the block whose hash a transaction must have signed to enter block `n`. */
const sdkBirth = (n: number, period: number, phase: number) =>
  Math.floor((Math.max(n, phase) - phase) / period) * period + phase;

describe('mortal era end of a signed order', () => {
  it.each([
    [{ period: 64, phase: 40 }, 42, 104],
    [{ period: 64, phase: 42 }, 42, 106],
    // Before the first phase the era counts from the phase itself, as in @polkadot/types.
    [{ period: 64, phase: 51 }, 42, 115],
    [{ period: 64, phase: 0 }, 1000, 1024],
    [{ period: 64, phase: 63 }, 1000, 1023],
    // Phase 48 begins at block 1008, the last height still allowed for the signing header.
    [{ period: 64, phase: 48 }, 1000, 1072],
    [{ period: 64, phase: 49 }, 1000, 1009],
    [{ period: 4, phase: 3 }, 100, 111],
    [{ period: 64, phase: 0 }, 0, 64],
  ])('ends era %o read at block %i at block %i', (era, signedAtBlock, end) => {
    expect(botOrderEraEnd(era, signedAtBlock)).toBe(end);
  });

  it('is never early for any signing header up to the slack above the height that was read', () => {
    const early: number[][] = [];
    for (const period of [4, 8, 16, 32, 64])
      for (let signedAtBlock = 200; signedAtBlock < 200 + 2 * period; signedAtBlock++)
        for (let header = signedAtBlock - 6; header <= signedAtBlock + BOT_ERA_READ_SLACK_BLOCKS; header++) {
          const phase = header % period;
          const end = botOrderEraEnd({ period, phase }, signedAtBlock);
          if (end < header + period) early.push([period, signedAtBlock, header]);
          // No later block can derive the signed header again, so the order stays invalid for good.
          for (let block = end; block < end + 2 * period; block++)
            if (sdkBirth(block, period, phase) === header) early.push([period, signedAtBlock, header]);
        }
    expect(early).toEqual([]);
  });

  it('is exact for every header the app signs with, so an order does not wait another era', () => {
    for (let signedAtBlock = 1000; signedAtBlock < 1064; signedAtBlock++)
      for (let header = signedAtBlock - 6; header <= signedAtBlock + 6; header++)
        expect(botOrderEraEnd({ period: 64, phase: header % 64 }, signedAtBlock)).toBe(header + 64);
  });

  it('agrees with the era that @polkadot/types encodes', () => {
    const registry = new TypeRegistry();
    for (const current of [42, 63, 64, 65, 28_348_406]) {
      const era = registry.createType('ExtrinsicEra', { current, period: 64 }).asMortalEra;
      const plain = { period: era.period.toNumber(), phase: era.phase.toNumber() };
      expect(plain).toEqual({ period: 64, phase: current % 64 });
      expect(botOrderEraEnd(plain, current)).toBe(era.death(current + BOT_ERA_READ_SLACK_BLOCKS));
    }
  });

  it.each([
    [{ period: 2, phase: 0 }, 100],
    [{ period: 48, phase: 0 }, 100],
    [{ period: 128, phase: 0 }, 100],
    [{ period: 0, phase: 0 }, 100],
    [{ period: -64, phase: 0 }, 100],
    [{ period: Number.NaN, phase: 0 }, 100],
    [{ period: 64, phase: 64 }, 100],
    [{ period: 64, phase: -1 }, 100],
    [{ period: 64, phase: 1.5 }, 100],
    [{ period: 64, phase: Number.NaN }, 100],
    [{ period: 64, phase: 0 }, -1],
    [{ period: 64, phase: 0 }, 100.5],
    [{ period: 64, phase: 0 }, Number.NaN],
    [{ period: 64, phase: 0 }, Number.MAX_SAFE_INTEGER],
  ])('refuses era %o at block %d', (era, signedAtBlock) => {
    expect(() => botOrderEraEnd(era, signedAtBlock)).toThrow('bots.errors.intent');
  });
});

describe('blocks that must be read before an absent order counts as expired', () => {
  it('covers the whole era of a new order and a margin beyond it', () => {
    expect(botOrderExpiryWindow({ signedAtBlock: 1000, expiresAtBlock: 1072 })).toEqual({
      from: 1000 - BOT_EXPIRY_SCAN_LEAD_BLOCKS,
      through: 1072 + BOT_EXPIRY_MARGIN_BLOCKS,
    });
  });
  it('waits for the old scan limit when an earlier version did not store the era', () => {
    expect(botOrderExpiryWindow({ signedAtBlock: 1000 })).toEqual({
      from: 1000 - BOT_EXPIRY_SCAN_LEAD_BLOCKS,
      through: 1000 + BOT_LEGACY_EXPIRY_BLOCKS + BOT_EXPIRY_MARGIN_BLOCKS,
    });
  });
  it('starts at the first block of the chain at the earliest', () => {
    expect(botOrderExpiryWindow({ signedAtBlock: 0, expiresAtBlock: 64 })).toEqual({ from: 1, through: 66 });
    expect(botOrderExpiryWindow({ signedAtBlock: 73, expiresAtBlock: 137 })?.from).toBe(1);
    expect(botOrderExpiryWindow({ signedAtBlock: 74, expiresAtBlock: 138 })?.from).toBe(2);
  });
  it('looks further back for an expiry proof than for an ordinary receipt', () => {
    expect(BOT_EXPIRY_SCAN_LEAD_BLOCKS).toBe(72);
    expect(BOT_RECEIPT_SCAN_LEAD_BLOCKS).toBe(8);
  });
  it('contains every block that accepts the signature, for any era and signing header allowed for', () => {
    const missed: number[][] = [];
    for (const period of [4, 8, 16, 32, 64])
      for (let signedAtBlock = 200; signedAtBlock < 264; signedAtBlock++)
        for (let header = signedAtBlock - 8; header <= signedAtBlock + BOT_ERA_READ_SLACK_BLOCKS; header++)
          // A wallet may choose any phase. The signed birth can then lie up to a whole period below the header.
          for (let phase = 0; phase < period; phase++) {
            const birth = sdkBirth(header, period, phase);
            const expiresAtBlock = botOrderEraEnd({ period, phase }, signedAtBlock);
            const { from, through } = botOrderExpiryWindow({ signedAtBlock, expiresAtBlock })!;
            if (from > birth + 1 || through < birth + period - 1) missed.push([period, signedAtBlock, header, phase]);
          }
    expect(missed).toEqual([]);
  });
  it('trusts a stored era end only above every signing height allowed for', () => {
    const bound = 100 + BOT_ERA_READ_SLACK_BLOCKS;
    expect(validBotOrderEraEnd(100, bound)).toBe(false);
    expect(validBotOrderEraEnd(100, bound + 1)).toBe(true);
    for (const end of [undefined, null, '170', 170.5, Number.NaN, Number.POSITIVE_INFINITY])
      expect(validBotOrderEraEnd(100, end)).toBe(false);
    // The smallest era end that a real signature can give is accepted.
    const smallest = Math.min(...[0, 1, 2, 3].map((phase) => botOrderEraEnd({ period: 4, phase }, 100)));
    expect(smallest).toBe(bound + 1);
    expect(botOrderExpiryWindow({ signedAtBlock: 100, expiresAtBlock: smallest })).toEqual({ from: 28, through: 111 });
  });
  it.each([
    {},
    { expiresAtBlock: 100 },
    { signedAtBlock: -1 },
    { signedAtBlock: 1.5 },
    { signedAtBlock: Number.NaN },
    { signedAtBlock: 100, expiresAtBlock: 0 },
    { signedAtBlock: 100, expiresAtBlock: -5 },
    { signedAtBlock: 100, expiresAtBlock: 5 },
    { signedAtBlock: 100, expiresAtBlock: 100 },
    { signedAtBlock: 100, expiresAtBlock: 108 },
    { signedAtBlock: 100, expiresAtBlock: 170.5 },
    { signedAtBlock: 100, expiresAtBlock: Number.POSITIVE_INFINITY },
    { signedAtBlock: Number.MAX_SAFE_INTEGER },
  ])('never lets %o expire', (order) => {
    expect(botOrderExpiryWindow(order)).toBeUndefined();
    expect(
      provesBotOrderExpired(order, {
        finalizedBlock: Number.MAX_SAFE_INTEGER,
        scannedFrom: 1,
        scannedThrough: Number.MAX_SAFE_INTEGER,
      })
    ).toBe(false);
  });
});

describe('expiry proof', () => {
  const order = { signedAtBlock: 1000, expiresAtBlock: 1072 };
  const proof = { finalizedBlock: 1074, scannedFrom: 928, scannedThrough: 1074 };

  it('accepts the exact window and anything wider', () => {
    expect(provesBotOrderExpired(order, proof)).toBe(true);
    expect(provesBotOrderExpired(order, { finalizedBlock: 5000, scannedFrom: 1, scannedThrough: 4000 })).toBe(true);
  });

  it.each([
    ['starts one block late', { ...proof, scannedFrom: 929 }],
    ['covers only the ordinary receipt scan', { ...proof, scannedFrom: 992 }],
    ['ends one block early', { ...proof, scannedThrough: 1073 }],
    ['reads beyond the finalized block', { ...proof, finalizedBlock: 1073 }],
    ['starts before the first block', { ...proof, scannedFrom: 0 }],
    ['has no finalized block', { scannedFrom: 928, scannedThrough: 1074 }],
    ['has no start', { finalizedBlock: 1074, scannedThrough: 1074 }],
    ['has no end', { finalizedBlock: 1074, scannedFrom: 928 }],
    ['holds text', { ...proof, scannedThrough: '1074' }],
    ['holds a fraction', { ...proof, scannedThrough: 1074.5, finalizedBlock: 1075 }],
    ['is not a number', { ...proof, scannedFrom: Number.NaN }],
    ['is null', null],
    ['is missing', undefined],
    ['is a flag', true],
    ['is empty', {}],
  ])('refuses a proof that %s', (_reason, item) => {
    expect(provesBotOrderExpired(order, item)).toBe(false);
  });

  it('needs the longer window for a legacy order', () => {
    const legacy = { signedAtBlock: 1000 };
    expect(provesBotOrderExpired(legacy, proof)).toBe(false);
    expect(provesBotOrderExpired(legacy, { finalizedBlock: 1130, scannedFrom: 928, scannedThrough: 1130 })).toBe(true);
    expect(provesBotOrderExpired(legacy, { finalizedBlock: 1129, scannedFrom: 928, scannedThrough: 1129 })).toBe(false);
  });
});
