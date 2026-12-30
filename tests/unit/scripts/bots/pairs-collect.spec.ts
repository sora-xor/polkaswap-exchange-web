import { describe, expect, it } from 'vitest';
import {
  BATCH,
  CEILING,
  CUTOFF,
  GENESIS,
  PARTS,
  POOLS,
  SEAL,
  SEAL_HEIGHT,
  createReader,
  decodeRow,
  listedHeights,
  nextHeights,
  unsigned,
  type Call,
} from '../../../../scripts/bots/pairs-collect';

const TOP = { height: 1_000, hash: `0x${'c'.repeat(64)}`, timestamp: CUTOFF - 60_000 };
const hashOf = (height: number) =>
  height === 0 ? GENESIS : height === TOP.height ? TOP.hash : `0x${height.toString(16).padStart(64, '0')}`;
const little = (value: bigint, bytes: number) =>
  `0x${value
    .toString(16)
    .padStart(bytes * 2, '0')
    .match(/../g)!
    .reverse()
    .join('')}`;

/** A stand-in for the archive with one block every six seconds. It records every height and state it is asked for. */
function archive(
  answer: (height: number) => string = hashOf,
  time = (h: number) => TOP.timestamp - (1_000 - h) * 6_000
) {
  const heights: number[] = [];
  const states: string[] = [];
  const post = async (calls: readonly Call[]) =>
    calls.map(([method, params]) => {
      if (method === 'chain_getBlockHash') {
        heights.push(params[0] as number);
        return answer(params[0] as number);
      }
      const [keys, hash] = params as [string[], string];
      states.push(hash);
      const height = hash === TOP.hash ? TOP.height : Number(BigInt(hash));
      const changes = keys.map((key, i) => [
        key,
        i === 0 ? little(BigInt(time(height)), 8) : i === 1 ? little(1n, 16) : null,
      ]);
      return [{ block: hash, changes }];
    });
  return { post, heights, states };
}

describe('pair history collector', () => {
  it('reads up to the ceiling and checks its hash before anything else', async () => {
    const a = archive();
    const read = createReader(a.post, TOP);
    const rows = await read([998, 999, 1_000]);
    expect(rows.map(({ height }) => height)).toEqual([998, 999, 1_000]);
    expect(a.heights).toEqual([0, 1_000, 998, 999, 1_000]);
    await read([5]);
    expect(a.heights.slice(5)).toEqual([5]);
  });

  it('sends nothing when a single height of a request is not allowed', async () => {
    const overshoot = Array.from({ length: BATCH }, (_, i) => 1_001 + i);
    for (const bad of [
      [1_001],
      [999, 1_000, 1_001],
      overshoot,
      [1_000, 999],
      [7, 7],
      [],
      [0],
      [-1],
      [1.5],
      [Number.NaN],
      Array.from({ length: BATCH + 1 }, (_, i) => i + 1),
    ]) {
      const a = archive();
      await expect(createReader(a.post, TOP)(bad), String(bad)).rejects.toThrow('Refused a request');
      expect([a.heights, a.states]).toEqual([[], []]);
    }
  });

  it('collects nothing without a confirmed ceiling', async () => {
    const wrong = `0x${'d'.repeat(64)}`;
    for (const at of [0, TOP.height]) {
      const a = archive((height) => (height === at ? wrong : hashOf(height)));
      await expect(createReader(a.post, TOP)([5])).rejects.toThrow('Archive identity mismatch');
      expect(a.heights).toEqual([0, 1_000]);
      expect(a.states).toEqual([]);
    }
    for (const bad of [
      { ...TOP, timestamp: CUTOFF + 1 },
      { ...TOP, timestamp: Number.NaN },
      { ...TOP, height: 0 },
    ])
      expect(() => createReader(archive().post, bad)).toThrow('Unusable ceiling');
  });

  it('asks for the ceiling first and never above it, even in a walk that would overshoot', async () => {
    const a = archive();
    const read = createReader(a.post, TOP);
    let height = 1;
    for (;;) {
      const next = nextHeights(height, 90, TOP.height);
      if (!next.length) break;
      height = (await read(next)).at(-1)!.height;
    }
    expect(Math.max(...a.heights)).toBe(TOP.height);
    expect(a.states).not.toContain(hashOf(1_001));
  });

  it('refuses a node whose times contradict the ceiling', async () => {
    const late = archive(hashOf, () => TOP.timestamp + 1);
    await expect(createReader(late.post, TOP)([5])).rejects.toThrow('Time did not advance');
    const still = archive(hashOf, () => 1_000);
    await expect(createReader(still.post, TOP)([5, 6])).rejects.toThrow('Time did not advance');
    const after = archive(hashOf, () => CUTOFF + 1);
    await expect(createReader(after.post, TOP)([5])).rejects.toThrow('Refused an observation after the cutoff');
  });

  it('pins a ceiling before the cutoff and the seal inside the sealed period', () => {
    expect(CEILING.timestamp).toBeLessThan(CUTOFF);
    expect(SEAL).toBeLessThan(CEILING.timestamp);
    expect(SEAL_HEIGHT).toBeLessThan(CEILING.height);
    expect(PARTS.after.lastHeight).toBe(CEILING.height);
  });

  it('walks in strides and stops at the last height of a part', () => {
    const { height, lastHeight } = PARTS.before;
    const heights = nextHeights(height, 150, lastHeight);
    expect(heights).toHaveLength(BATCH);
    expect(heights[1] - heights[0]).toBe(150);
    expect(nextHeights(100, 150, 400)).toEqual([250, 400]);
    expect(nextHeights(CEILING.height - 149, 150)).toEqual([]);
    expect(nextHeights(CEILING.height - 300, 150, Number.MAX_SAFE_INTEGER)).toEqual([
      CEILING.height - 150,
      CEILING.height,
    ]);
    expect(() => nextHeights(height, 0)).toThrow('Invalid stride');
  });

  it('keeps development lists and sealed lists apart, and both out of the recovery', () => {
    const { height, lastHeight } = PARTS.before;
    const { height: resumed } = PARTS.after;
    expect(listedHeights([height, height + 5, lastHeight, resumed, SEAL_HEIGHT - 1])).toHaveLength(5);
    expect(listedHeights([SEAL_HEIGHT, CEILING.height], true)).toHaveLength(2);
    for (const bad of [
      [],
      'x',
      [height + 1, height],
      [height, height],
      [lastHeight + 1],
      [resumed - 1],
      [height - 1],
      [height + 0.5],
      [SEAL_HEIGHT],
    ])
      expect(() => listedHeights(bad)).toThrow('Invalid height list');
    for (const bad of [[SEAL_HEIGHT - 1], [CEILING.height + 1], [resumed]])
      expect(() => listedHeights(bad, true)).toThrow('Invalid height list');
  });

  it('decodes little-endian amounts and refuses anything else', () => {
    expect(unsigned('0x0100000000000000', 8)).toBe(1n);
    expect(unsigned('0xff000000000000000000000000000001', 16)).toBe((1n << 120n) + 255n);
    for (const bad of [null, undefined, '0x', '0x01', '0xZZ00000000000000'])
      expect(() => unsigned(bad, 8)).toThrow('Malformed unsigned storage');
    expect(() => decodeRow(1, '0x', [])).toThrow('Malformed unsigned storage');
  });

  it('reads every requested pair against XOR', () => {
    const names = POOLS.map((pair) => pair.join('/'));
    expect(names).toEqual(expect.arrayContaining(['XOR/DAI', 'XOR/KUSD', 'XOR/VAL', 'XOR/ETH']));
  });
});
