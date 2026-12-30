/** Offline XOR/DAI execution quotes for Smart. Signals always use the separately verified hourly archive. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import type { QuantExecutionScenario } from '@/features/bot-trading/quant-loop';
import initial from '../../tests/fixtures/bot-trading/xorDaiQuarterHourly20261215.json';
import continuation from '../../tests/fixtures/bot-trading/xorDaiQuarterHourly20261216.json';
import forward from '../../tests/fixtures/bot-trading/xorDaiSmartForward20261216.json';

type Series = NonNullable<QuantExecutionScenario['intrahour']>;
type Capture = Pick<typeof initial, 'startAt' | 'endAt' | 'stepMs' | 'runs' | 'pairsSHA256' | 'lastBlock'>;
type Extension = Capture & Pick<typeof continuation, 'genesisHash' | 'denominator' | 'previousBlock'>;
type Pools = Map<number, readonly [bigint, bigint]>;

/** Verify continuity and the exact expanded transcript before admitting a segment. */
function append(pools: Pools, capture: Capture, prior?: Capture): void {
  assert.equal(capture.stepMs, 900_000);
  if (prior) assert.equal(capture.startAt, prior.endAt + capture.stepMs);
  const pairs: string[][] = [];
  for (const [count, x, t] of capture.runs) {
    assert(typeof count === 'number' && Number.isSafeInteger(count) && count > 0);
    assert(typeof x === 'string' && /^[1-9]\d{0,38}$/.test(x));
    assert(typeof t === 'string' && /^[1-9]\d{0,38}$/.test(t));
    const pair = Object.freeze([BigInt(x), BigInt(t)] as const);
    assert(pair[0] < 1n << 128n && pair[1] < 1n << 128n);
    for (let i = 0; i < count; i++) {
      const at = capture.startAt + pairs.length * capture.stepMs;
      assert(at <= capture.endAt);
      pools.set(at, pair);
      pairs.push([x, t]);
    }
  }
  assert.equal(capture.startAt + (pairs.length - 1) * capture.stepMs, capture.endAt);
  assert.equal(createHash('sha256').update(JSON.stringify(pairs)).digest('hex'), capture.pairsSHA256);
}

/** Refuse a continuation from another chain, denomination or preceding block. */
function extend(pools: Pools, prior: Capture, next: Extension): void {
  assert.equal(next.genesisHash, initial.genesisHash);
  assert.equal(next.denominator, initial.denominator);
  assert.equal(next.previousBlock, prior.lastBlock);
  append(pools, next, prior);
}

const pinned: Pools = new Map();
append(pinned, initial);
extend(pinned, initial, continuation);
assert.equal(continuation.endAt, forward.close.timestamp);
assert.equal(continuation.lastBlock, forward.close.blockHash);
assert.deepEqual(pinned.get(continuation.endAt), forward.close.pair.map(BigInt));

/** Pass `{ intrahour: smartIntrahour(15) }` as the replay scenario to execute 15 minutes after a signal. */
export function smartIntrahour(delayMinutes: Series['delayMinutes'], ...extensions: Extension[]): Series {
  const pools = new Map(pinned);
  let prior: Capture = continuation;
  for (const extension of extensions) {
    extend(pools, prior, extension);
    prior = extension;
  }
  return { delayMinutes, pools };
}
