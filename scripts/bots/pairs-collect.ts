/**
 * Read-only history of the XOR, KUSD and XSTUSD pools behind the Smart pair study.
 *
 * Nothing after CUTOFF is ever requested, not even a block time. CEILING is one finalized block from shortly before the
 * cutoff, and `createReader` is the only way to the archive: it refuses every height above that block, every state of a
 * block that it did not look up itself, and every other method. It first checks the ceiling's hash, and without that
 * answer it reads nothing.
 *
 * Two earlier versions were weaker. The first asked for the time and the pools together under a wrong height bound, so
 * its last request reached blocks shortly after the cutoff; `decodeRow` refused that batch by its times and nothing was
 * decoded or stored. The second read times first, which still would have asked for the time of a later block. Both are
 * kept in `docs/reports/smart-pairs/collector-history`.
 *
 *   node --import tsx scripts/bots/pairs-collect.ts --part=before
 *   node --import tsx scripts/bots/pairs-collect.ts --part=after
 *   node --import tsx scripts/bots/pairs-collect.ts --heights=LIST.json --out=NAME
 *
 * The last form reads a list of chosen blocks. Without `--sealed` they must lie in the development period.
 *
 * The archive gateway answers from two nodes, one for each side of the October 2026 recovery. Each part reads
 * from one of them with a single request at a time, then rests for as long as the last answer took.
 *
 * The Smart guard blocks sockets, so this one command runs without it. It opens no file besides its own output.
 * Blocks below SEAL_HEIGHT go to `development-<part>.ndjson`, later ones to `validation.ndjson`, which stays unread
 * until the protocol is frozen. A rerun resumes after the last row.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { blake2AsHex, xxhashAsHex } from '@polkadot/util-crypto';

export const ARCHIVE = 'https://mof2.sora.org/archive';
export const GENESIS = '0x7e4e32d0feafd4f9c9414b0be86373f9a1efa904809b683453a9af6856d38ad5';
/** End of the development data allowed by the Smart program. Later prices belong to the sealed study. */
export const CUTOFF = Date.UTC(2026, 11, 16, 6);
/** The last block this study may ask for. Its time is at or before the cutoff, so every lower block is as well. */
export const CEILING = {
  height: 28_742_200,
  hash: '0x7c25e06ad7304ba96a809784a3f86296000fcff4d24e0d2787eb6ffea1208b44',
  timestamp: 1_797_400_506_009,
} as const;
/** First moment of this study's own validation period. */
export const SEAL = Date.UTC(2026, 10, 8);
/** First block that can belong to it: the one below was read and lies 12 seconds before SEAL. */
export const SEAL_HEIGHT = 28_282_601;
/** Known blocks to start from, and the last height of each part. The first one is in the bundled archive. */
export const PARTS = {
  before: { height: 25_060_152, timestamp: 1_772_326_794_001, lastHeight: 28_191_800 },
  after: { height: 28_194_100, timestamp: Date.UTC(2026, 9, 31, 18, 18, 30), lastHeight: CEILING.height },
} as const;
export type Part = keyof typeof PARTS;
export const STRIDE = 150;
export const BATCH = 16;
const OUTPUT = 'docs/reports/smart-pairs/data';

const asset = (code: string) => `0x0200${code}${'0'.repeat(58)}`;
export const ASSETS = {
  XOR: asset('00'),
  VAL: asset('04'),
  PSWAP: asset('05'),
  DAI: asset('06'),
  ETH: asset('07'),
  XSTUSD: asset('08'),
  XST: asset('09'),
  TBCD: asset('0a'),
  KUSD: asset('0c'),
} as const;
export type PairAsset = keyof typeof ASSETS;
/** Base asset first, as the PoolXYK pallet stores it. */
export const POOLS: ReadonlyArray<readonly [PairAsset, PairAsset]> = [
  ['XOR', 'VAL'],
  ['XOR', 'PSWAP'],
  ['XOR', 'DAI'],
  ['XOR', 'ETH'],
  ['XOR', 'XSTUSD'],
  ['XOR', 'XST'],
  ['XOR', 'TBCD'],
  ['XOR', 'KUSD'],
  ['KUSD', 'DAI'],
  ['KUSD', 'ETH'],
  ['KUSD', 'VAL'],
  ['KUSD', 'PSWAP'],
  ['XSTUSD', 'DAI'],
  ['XSTUSD', 'ETH'],
];

/** One archived block: reserves are u128 base units in pool order, null while a pool does not exist. */
export interface PairRow {
  height: number;
  hash: string;
  timestamp: number;
  denominator: string;
  pools: Record<string, readonly [string, string] | null>;
}

const prefix = (pallet: string, item: string) => xxhashAsHex(pallet, 128) + xxhashAsHex(item, 128).slice(2);
const mapKey = (address: string) => blake2AsHex(address as `0x${string}`, 128).slice(2) + address.slice(2);
const TIME_KEY = prefix('Timestamp', 'Now');
const DENOMINATOR_KEY = prefix('Denomination', 'Denominator');
const POOL_KEYS = POOLS.map(
  ([base, target]) => prefix('PoolXYK', 'Reserves') + mapKey(ASSETS[base]) + mapKey(ASSETS[target])
);

/** The next heights of a walk, never above the last height of the part or the ceiling. */
export function nextHeights(height: number, stride: number, lastHeight: number = CEILING.height): number[] {
  if (!Number.isSafeInteger(stride) || stride < 1 || !Number.isSafeInteger(height) || height < 0)
    throw new Error('Invalid stride');
  const last = Math.min(lastHeight, CEILING.height);
  return Array.from({ length: BATCH }, (_, index) => height + stride * (index + 1)).filter((h) => h <= last);
}

/** Decode unsigned little-endian SCALE bytes. */
export function unsigned(raw: unknown, bytes: number): bigint {
  if (typeof raw !== 'string' || !new RegExp(`^0x[0-9a-f]{${bytes * 2}}$`).test(raw))
    throw new Error('Malformed unsigned storage');
  return BigInt(`0x${raw.slice(2).match(/../g)!.reverse().join('')}`);
}

/** Decode one storage answer. Refuses a block after the cutoff before any reserve is decoded. */
export function decodeRow(height: number, hash: string, changes: ReadonlyArray<readonly [string, unknown]>): PairRow {
  const storage = new Map(changes);
  const timestamp = Number(unsigned(storage.get(TIME_KEY), 8));
  if (timestamp > CUTOFF) throw new Error('Refused an observation after the cutoff');
  const pools: PairRow['pools'] = {};
  POOLS.forEach(([base, target], index) => {
    const raw = storage.get(POOL_KEYS[index]);
    if (raw === null || raw === undefined) pools[`${base}/${target}`] = null;
    else if (typeof raw !== 'string' || !/^0x[0-9a-f]{64}$/.test(raw)) throw new Error('Malformed reserve tuple');
    else
      pools[`${base}/${target}`] = [
        unsigned(raw.slice(0, 34), 16).toString(),
        unsigned(`0x${raw.slice(34)}`, 16).toString(),
      ];
  });
  return { height, hash, timestamp, denominator: unsigned(storage.get(DENOMINATOR_KEY), 16).toString(), pools };
}

export type Call = [method: 'chain_getBlockHash' | 'state_queryStorageAt', params: unknown[]];
/** Sends one batch and returns the results in order. */
export type Post = (calls: readonly Call[]) => Promise<unknown[]>;

/** One request at a time, idle for at least as long as the last answer took, because production reads this archive. */
function createPost(): Post {
  let pause = 250;
  let last = 0;
  return async (calls) => {
    for (let attempt = 0; ; attempt++) {
      const wait = last + pause - Date.now();
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
      const startedAt = Date.now();
      try {
        const response = await fetch(ARCHIVE, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(calls.map(([method, params], id) => ({ jsonrpc: '2.0', id: id + 1, method, params }))),
          signal: AbortSignal.timeout(30_000),
        });
        if (!response.ok) throw new Error(`Archive HTTP ${response.status}`);
        const rows: Array<{ id: number; result?: unknown; error?: { message: string } }> = await response.json();
        if (!Array.isArray(rows) || rows.length !== calls.length) throw new Error('Incomplete batch');
        const results = calls.map((_, id) => {
          const row = rows.find((value) => value.id === id + 1);
          if (!row || row.error) throw new Error(`Archive RPC: ${row?.error?.message ?? 'missing answer'}`);
          return row.result;
        });
        last = Date.now();
        pause = Math.max(250, last - startedAt);
        return results;
      } catch (error) {
        last = Date.now();
        if (attempt === 5) throw error;
        await new Promise((resolve) => setTimeout(resolve, 5_000 * 2 ** attempt));
      }
    }
  };
}

type StorageAnswer = Array<{ block: string; changes: Array<[string, unknown]> }>;

/**
 * The only door to the archive. A height above the ceiling, a repeated or unordered height, more than one batch, or a
 * missing pin throws before anything is sent.
 */
export function createReader(
  post: Post = createPost(),
  ceiling: { height: number; hash: string; timestamp: number } = CEILING
) {
  if (!Number.isSafeInteger(ceiling.height) || ceiling.height < 1 || !(ceiling.timestamp <= CUTOFF))
    throw new Error('Unusable ceiling');
  let pinned = false;
  const pin = async (): Promise<void> => {
    if (pinned) return;
    const [genesis, top] = await post([
      ['chain_getBlockHash', [0]],
      ['chain_getBlockHash', [ceiling.height]],
    ]);
    if (genesis !== GENESIS || top !== ceiling.hash) throw new Error('Archive identity mismatch');
    pinned = true;
  };
  return async (heights: readonly number[]): Promise<PairRow[]> => {
    if (
      !heights.length ||
      heights.length > BATCH ||
      heights.some((h, i) => !Number.isSafeInteger(h) || h < 1 || h > ceiling.height || (i > 0 && h <= heights[i - 1]))
    )
      throw new Error('Refused a request outside the allowed blocks');
    await pin();
    const hashes = await post(heights.map((height) => ['chain_getBlockHash', [height]]));
    if (hashes.length !== heights.length || hashes.some((h) => typeof h !== 'string' || !/^0x[0-9a-f]{64}$/.test(h)))
      throw new Error('Missing block hash');
    const keys = [TIME_KEY, DENOMINATOR_KEY, ...POOL_KEYS];
    const answers = await post(hashes.map((hash) => ['state_queryStorageAt', [keys, hash]]));
    const rows = heights.map((height, index) => {
      const [set] = answers[index] as StorageAnswer;
      if (set.block !== hashes[index]) throw new Error('State hash mismatch');
      return decodeRow(height, set.block, set.changes);
    });
    rows.forEach((row, i) => {
      if (row.timestamp > ceiling.timestamp || (i > 0 && row.timestamp <= rows[i - 1].timestamp))
        throw new Error('Time did not advance');
    });
    return rows;
  };
}

/** Only the last line is parsed, and only its height and time are used. */
function lastRow(part: Part): PairRow | undefined {
  for (const name of part === 'after' ? ['validation', 'development-after'] : ['development-before']) {
    const file = `${OUTPUT}/${name}.ndjson`;
    if (!existsSync(file)) continue;
    const line = readFileSync(file, 'utf8').trimEnd().split('\n').at(-1);
    if (line) return JSON.parse(line);
  }
  return undefined;
}

/** Append rows up to the last height of the part. Prints progress without any price. */
export async function collect(part: Part, read = createReader()): Promise<void> {
  mkdirSync(OUTPUT, { recursive: true });
  const { lastHeight } = PARTS[part];
  let known: { height: number; timestamp: number } = lastRow(part) ?? PARTS[part];
  let count = 0;
  for (;;) {
    const heights = nextHeights(known.height, STRIDE, lastHeight);
    if (!heights.length) break;
    const rows = await read(heights);
    if (rows[0].timestamp <= known.timestamp) throw new Error('Time did not advance');
    const split: Array<[string, PairRow[]]> = [
      [`development-${part}`, rows.filter((row) => row.timestamp < SEAL)],
      ['validation', rows.filter((row) => row.timestamp >= SEAL)],
    ];
    for (const [name, chunk] of split)
      if (chunk.length)
        appendFileSync(`${OUTPUT}/${name}.ndjson`, chunk.map((row) => JSON.stringify(row) + '\n').join(''));
    known = rows.at(-1)!;
    count += rows.length;
    if (count % 1_600 < BATCH) console.log(count, known.height, new Date(known.timestamp).toISOString());
  }
  console.log('done', count, known.height, new Date(known.timestamp).toISOString());
}

/**
 * Heights of a list job: whole, ascending and unique. A development job must stay below SEAL_HEIGHT. A sealed job
 * must start at or above it, so that one file never mixes both periods. No list may pass the ceiling.
 */
export function listedHeights(value: unknown, sealed = false): number[] {
  if (!Array.isArray(value) || !value.length || value.length > 20_000) throw new Error('Invalid height list');
  const [first, last] = sealed ? [SEAL_HEIGHT, CEILING.height] : [PARTS.before.height, SEAL_HEIGHT - 1];
  value.forEach((height, index) => {
    const recovery = height > PARTS.before.lastHeight && height < PARTS.after.height;
    if (
      !Number.isSafeInteger(height) ||
      height < first ||
      height > last ||
      recovery ||
      (index > 0 && height <= value[index - 1])
    )
      throw new Error('Invalid height list');
  });
  return value;
}

/** Read chosen blocks into `<name>.ndjson`. A rerun skips what the file already holds. */
export async function collectHeights(heights: number[], name: string, read = createReader()): Promise<void> {
  if (!/^[a-z][a-z-]{2,30}$/.test(name) || name === 'validation') throw new Error('Invalid output name');
  mkdirSync(OUTPUT, { recursive: true });
  const file = `${OUTPUT}/${name}.ndjson`;
  const text = existsSync(file) ? readFileSync(file, 'utf8').trimEnd() : '';
  const have = new Set(text ? text.split('\n').map((line) => (JSON.parse(line) as PairRow).height) : []);
  const missing = heights.filter((height) => !have.has(height));
  for (let offset = 0; offset < missing.length; offset += BATCH) {
    const rows = await read(missing.slice(offset, offset + BATCH));
    appendFileSync(file, rows.map((row) => JSON.stringify(row) + '\n').join(''));
  }
  console.log('done', missing.length, name);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const option = (name: string) => process.argv.find((value) => value.startsWith(`--${name}=`))?.slice(name.length + 3);
  const part = option('part');
  const list = option('heights');
  if (list === undefined && part !== 'before' && part !== 'after') throw new Error('Choose --part or --heights');
  const job =
    list === undefined
      ? collect(part as Part)
      : collectHeights(
          listedHeights(JSON.parse(readFileSync(list, 'utf8')), process.argv.includes('--sealed')),
          option('out') ?? ''
        );
  job.catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
