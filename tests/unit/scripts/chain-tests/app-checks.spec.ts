import { describe, expect, it } from 'vitest';

import {
  botVersions,
  checkContinued,
  checkExpiry,
  checkKeptRunning,
  checkLateFill,
  checkSecondBot,
  checkUnreadable,
  checkWaited,
  latestEvent,
  missingBlocks,
  orderVersions,
  parseJournal,
  payloadEra,
  scanTiming,
  type ExpiryEvidence,
  type LedgerCommit,
  type StoredBot,
  type StoredOrder,
  type TraceBlock,
} from '../../../../scripts/chain-tests/app/checks';

import type { Check } from '../../../../scripts/chain-tests/lib/verdict';

/** Birth 100, so blocks 101 to 163 can hold the order. */
const ERA = { birth: 100, period: 64, last: 163 };
const HASH = '0xfeed';
const at = (height: number) => height * 6_000;
const hashOf = (height: number) => `0xb${height}`;

function chain(through: number, change: (block: TraceBlock) => void = () => undefined): TraceBlock[] {
  return Array.from({ length: through - 89 }, (_, index) => {
    const height = 90 + index;
    const block: TraceBlock = {
      height,
      hash: hashOf(height),
      at: at(height),
      account: { nonce: 4, xor: '10000000000000000000', dai: '0' },
      orders: [],
    };
    change(block);
    return block;
  });
}
const include =
  (height: number, hash = HASH, nonce = 4) =>
  (block: TraceBlock) => {
    if (block.height === height) block.orders.push({ hash, index: 1, nonce, success: true, events: [] });
  };

const bot = (changes: Partial<StoredBot> = {}, id = 'A'): StoredBot => ({
  id,
  name: id,
  status: 'running',
  sessionExpiresAt: 9e12,
  portfolio: { holdings: { xor: '3000000000000000000' }, feesPaidCodec: '0', trades: 0 },
  activity: [],
  ...changes,
});
const order = (changes: Partial<StoredOrder> = {}): StoredOrder => ({
  id: 'o1',
  botId: 'A',
  status: 'submitted',
  createdAt: at(102),
  inputCodec: '500000000000000000',
  txHash: HASH,
  signedAtBlock: 102,
  expiresAtBlock: 164,
  ...changes,
});
const RELEASE = at(168);
const released = order({
  status: 'failed',
  actualFeeCodec: '0',
  expired: { finalizedBlock: 167, scannedFrom: 30, scannedThrough: 166 },
});
const commits = (last: StoredOrder = released, bots = [bot()]): LedgerCommit[] => [
  { at: at(102), bots: [bot()], orders: [order({ status: 'signed' })] },
  { at: at(103), bots: [bot()], orders: [order()] },
  { at: RELEASE, bots, orders: [last] },
];
const reads = (missing?: number, readAt = RELEASE - 1_000) =>
  Array.from({ length: 63 }, (_, index) => 101 + index)
    .filter((height) => height !== missing)
    .map((height) => ({ at: readAt, height, hash: hashOf(height), served: true }));
const evidence = (changes: Partial<ExpiryEvidence> = {}): ExpiryEvidence => ({
  order: { id: 'o1', hash: HASH, era: ERA },
  commits: commits(),
  trace: chain(180),
  reads: reads(),
  ...changes,
});
const failed = (checks: Check[]) => checks.filter(({ ok }) => !ok).map(({ what }) => what);

describe('records', () => {
  it('reads the journal and leaves out the unfinished line of a killed process', () => {
    const state = { bots: [bot()], orders: [order()] };
    const line = JSON.stringify({ at: 1, stored: { 'polkaswap-bots-v1': { ledger: [['state', state]] } } });
    expect(parseJournal(`${line}\n${line.slice(0, 40)}`)).toEqual([{ at: 1, ...state }]);
    expect(parseJournal(`${JSON.stringify({ at: 2, stored: { other: {} } })}\n`)).toEqual([]);
    expect(parseJournal('')).toEqual([]);
  });

  it('lists each version of an order and of a bot once', () => {
    const history = [...commits(), ...commits().slice(-1)];
    expect(orderVersions(history, 'o1').map((version) => version.order.status)).toEqual([
      'signed',
      'submitted',
      'failed',
    ]);
    const paused = bot({
      status: 'paused',
      activity: [
        { message: 'new', timestamp: 2 },
        { message: 'old', timestamp: 1 },
      ],
    });
    expect(botVersions(commits(released, [paused]), 'A').map(({ status, event }) => [status, event])).toEqual([
      ['running', undefined],
      ['paused', 'new'],
    ]);
  });

  it('takes the era from the signed payload', () => {
    // Period 64 is stored as 5, phase 36 in the upper bits.
    expect(payloadEra({ blockNumber: '0x00000064', era: '0x4502' })).toEqual(ERA);
    expect(() => payloadEra({ blockNumber: '0x00000065', era: '0x4502' })).toThrow('does not start');
    expect(() => payloadEra({ blockNumber: '0x00000064', era: '0x00' })).toThrow('Not a mortal era');
  });

  it('takes the first of two events with the same time, because the app stores the newest first', () => {
    const events = [
      { message: 'pause', timestamp: 5 },
      { message: 'scheduled', timestamp: 5 },
      { message: 'old', timestamp: 1 },
    ];
    expect(latestEvent({ activity: events })?.message).toBe('pause');
    expect(latestEvent({ activity: [] })).toBeUndefined();
  });

  it('measures the last scan before the release and counts what had to wait', () => {
    const call = (method: string, sent: number, answeredAt: number, height?: number) => ({
      method,
      at: sent,
      answeredAt,
      ...(height ? { height } : {}),
    });
    const scan = [
      call('chain_getFinalizedHead', 100, 110),
      call('chain_getHeader', 110, 120),
      // Two blocks side by side: hash and body are one after another, the blocks are not.
      call('chain_getBlockHash', 120, 130),
      call('chain_getBlockHash', 120, 131),
      call('chain_getBlock', 130, 140, 7),
      call('chain_getBlock', 131, 145, 8),
      call('chain_getFinalizedHead', 145, 150),
    ];
    const older = [call('chain_getFinalizedHead', 10, 11), call('chain_getBlock', 12, 13, 7)];
    const later = call('chain_getBlock', 160, 200, 9);
    expect(scanTiming([...older, ...scan, later], 170)).toEqual({
      durationMs: 50,
      requests: 7,
      rounds: 5,
      blocks: 2,
    });
    expect(scanTiming(scan, 120)).toBeNull();
  });

  it('names the blocks that the test did not read', () => {
    expect(missingBlocks(chain(100).slice(0, 5), 90, 96)).toEqual([95, 96]);
  });
});

describe('expiry', () => {
  it('passes a correct release', () => expect(failed(checkExpiry(evidence()))).toEqual([]));

  it('finds an order that is in a block after all, also after the release', () => {
    expect(failed(checkExpiry(evidence({ trace: chain(180, include(175)) })))).toEqual([
      'order is in no block up to the end of the run',
    ]);
  });

  it.each([
    ['never read', reads(130)],
    ['read after the release', [...reads(130), { at: RELEASE + 1, height: 130, hash: hashOf(130), served: true }]],
    ['refused', [...reads(130), { at: RELEASE - 1, height: 130, hash: hashOf(130), served: false }]],
    ['read on another fork', [...reads(130), { at: RELEASE - 1, height: 130, hash: '0xother', served: true }]],
  ])('finds a release with a block %s', (_name, bodies) => {
    expect(failed(checkExpiry(evidence({ reads: bodies })))).toEqual([
      'every possible block read by the app before the release',
    ]);
  });

  it('finds a release before the era was over', () => {
    const early = { ...released, expired: { finalizedBlock: 162, scannedFrom: 30, scannedThrough: 162 } };
    expect(failed(checkExpiry(evidence({ commits: commits(early) })))).toContain(
      'released after the last possible block was final'
    );
  });

  it('finds a charge on the chain, a booked fee and a changed holding', () => {
    const charged = chain(180, (block) => {
      if (block.height >= 150) block.account.xor = '9899979387410292674';
    });
    expect(failed(checkExpiry(evidence({ trace: charged })))).toEqual(['account unchanged from signing to the proof']);
    expect(failed(checkExpiry(evidence({ commits: commits({ ...released, actualFeeCodec: '1' }) })))).toEqual([
      'no fee booked',
    ]);
    const poorer = bot({ portfolio: { holdings: { xor: '1' }, feesPaidCodec: '0', trades: 0 } });
    expect(failed(checkExpiry(evidence({ commits: commits(released, [poorer]) })))).toEqual([
      'bot holdings unchanged by the release',
    ]);
  });

  it('does not accept a release without a proof, an open order or a gap in the test record', () => {
    const { expired: _expired, ...unproved } = released;
    expect(failed(checkExpiry(evidence({ commits: commits(unproved) })))).toEqual(['released as expired']);
    const open = evidence({ commits: commits(order()) });
    expect(failed(checkExpiry(open))).toEqual(['released as expired']);
    expect(failed(checkExpiry({ ...open, trace: chain(180, include(150)) }))).toHaveLength(2);
    const gap = chain(180).filter((block) => block.height !== 140);
    expect(failed(checkExpiry(evidence({ trace: gap })))).toContain('test read every block itself');
  });
});

describe('other runs', () => {
  it('counts orders sent while the first one was open', () => {
    const sent = (time: number) => ({ at: time, hex: '0x', to: 'node' as const });
    expect(checkWaited([sent(1), sent(RELEASE + 1)], commits(), 'o1').ok).toBe(true);
    expect(checkWaited([sent(1), sent(RELEASE - 1)], commits(), 'o1').ok).toBe(false);
    expect(checkWaited([sent(1), sent(9e12)], commits(order()), 'o1').ok).toBe(false);
  });

  it('notices a bot that was paused while it waited, even if it runs again at the end', () => {
    const paused = { at: at(115), bots: [bot({ status: 'paused' }), bot({}, 'B')], orders: [order()] };
    const [signed, sent, release] = commits();
    expect(checkKeptRunning(['A', 'B'], at(103), commits(), 'o1').ok).toBe(true);
    const seen = checkKeptRunning(['A', 'B'], at(103), [signed, sent, paused, release], 'o1');
    expect([seen.ok, seen.observed]).toEqual([false, 'paused 72 s after sending (undefined)']);
    // A pause after the order was resolved is another matter.
    expect(checkKeptRunning(['A'], at(103), [...commits(), { ...paused, at: RELEASE + 1 }], 'o1').ok).toBe(true);
  });

  it('requires every bot to be active again within two checks of the app', () => {
    expect(checkContinued(29_600, '')).toMatchObject({ ok: true, observed: 'active after 30 s' });
    expect(checkContinued(66_000, '').ok).toBe(false);
    expect(checkContinued(null, 'A: password')).toMatchObject({ ok: false, observed: 'not active (A: password)' });
  });

  it('requires the withheld block to be read before the release', () => {
    const refusal = (time: number) => ({ at: time, height: 130, hash: hashOf(130), served: false });
    const served = { at: RELEASE - 500, height: 130, hash: hashOf(130), served: true };
    const check = (liftedAt: number, bodies: Parameters<typeof checkUnreadable>[2]) =>
      failed(checkUnreadable(130, liftedAt, bodies, commits(), { id: 'o1', era: ERA }, chain(180)));
    const refusals = [refusal(at(164)), refusal(at(165))];
    expect(check(RELEASE - 1_000, [...refusals, served])).toEqual([]);
    expect(check(RELEASE - 1_000, refusals)).toEqual(['released after the block was read']);
    expect(check(RELEASE + 1_000, [...refusals, served])).toHaveLength(2);
    expect(check(RELEASE - 1_000, [refusal(at(140)), served])).toEqual(['app asked for the withheld block']);
  });

  it('accepts a late fill only within the era and with a running session', () => {
    const filled = order({
      status: 'confirmed',
      finalized: { blockHash: hashOf(150), blockNumber: 150, extrinsicIndex: 1 },
    });
    const check = (stored: StoredOrder, active: string[], height = 150, bots = [bot()]) =>
      failed(
        checkLateFill(
          { id: 'o1', hash: HASH, era: ERA, submittedAt: at(103) },
          commits(stored, bots),
          chain(180, include(height)),
          active,
          90_000
        )
      );
    expect(check(filled, ['A'])).toEqual([]);
    expect(check(filled, [])).toEqual(['session not ended']);
    expect(check(filled, ['A'], 150, [bot({ status: 'paused' })])).toEqual(['session not ended']);
    expect(check(filled, ['A'], 110)).toHaveLength(2);
    expect(check(released, ['A'])).toEqual(['settled as filled from that block']);
  });

  it('checks the nonces after the release and the order of the second bot', () => {
    const next = (id: string, botId: string, delay: number) =>
      order({ id, botId, txHash: `0x${id}`, createdAt: RELEASE + delay, status: 'confirmed' });
    const later = [next('o2', 'A', 1), next('o3', 'B', 2)];
    const check = (nonces: [number, number], orders = later) => {
      const trace = chain(180, (block) => {
        include(172, '0xo2', nonces[0])(block);
        include(174, '0xo3', nonces[1])(block);
      });
      const ledger = [...commits(), { at: RELEASE + 9, bots: [bot()], orders: [released, ...orders] }];
      return failed(checkSecondBot('B', 4, RELEASE, ledger, trace));
    };
    expect(check([4, 5])).toEqual([]);
    expect(check([4, 5], later.slice(1))).toEqual(['later orders use the nonces from the free one on']);
    expect(check([5, 6])).toEqual(['later orders use the nonces from the free one on']);
    expect(check([4, 5], later.slice(0, 1))).toEqual(['order of the second bot is included and filled']);
    expect(check([4, 5], [])).toHaveLength(2);
  });
});
