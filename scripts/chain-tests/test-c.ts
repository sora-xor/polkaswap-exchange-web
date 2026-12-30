/**
 * Test c: fee and encoded length.
 *
 *   node --import "$PWD/scripts/bots/smart-viability-guard.mjs" --import tsx scripts/chain-tests/test-c.ts \
 *     --endpoint ws://127.0.0.1:<port> --run <k> --out docs/reports/smart-chain-tests/evidence/c-run<k>.json
 *
 * T sends the orders of `lib/lengths.ts` one by one, then the same swap in an otherwise empty block, in a block that is
 * full by bytes and in a block that is full by weight. Every expected fee is computed from the multiplier in force.
 *
 * The block is filled by weight with root calls that declare a weight and do nothing. The runtime books the declared
 * weight, which is all that a fee could depend on, but the block takes no longer to run.
 */
import { DAI, ETH, UNIT, XOR } from './lib/amounts';
import { BLOCK_MS, multiplierAt, readInclusion, type Inclusion } from './lib/blocks';
import { feeChecks, planDifference } from './lib/fee';
import { blockLimits, blockUse, fullness, ranBehind, weightFillers, type BlockUse } from './lib/full-block';
import { caseBytes, fillers, LENGTH_CASES, lengthParts, NORMAL_BLOCK_BYTES } from './lib/lengths';
import {
  buildSwap,
  include,
  nextBlock,
  nextNonce,
  positionOf,
  quote,
  signOrder,
  submit,
  type SignedOrder,
  type Tx,
} from './lib/orders';
import { runTest } from './lib/script';
import { ANY_OUTPUT, developmentKey, ensurePool, LOT, setBalances } from './lib/setup';
import { equal, holds } from './lib/verdict';

const FULL_BLOCK_TRIES = 5;
/** The fillers before the swap expire first, so the pool offers them first. */
const EARLY_PERIOD = 16;
const WEIGHT_FILLERS = 2;
/** A block counts as full from 95.0% on, in tenths of a percent. */
const FULL = 950;

void runTest('c', async ({ api, rpc, fixture, evidence }) => {
  const { trader, sudo } = fixture;
  await ensurePool(api, sudo, ETH, { xor: 80n * UNIT, other: UNIT });
  await setBalances(api, sudo, [
    { address: trader.address, asset: XOR, amount: 10n * UNIT },
    { address: trader.address, asset: DAI, amount: 10n * UNIT },
  ]);

  const differences: Record<'plain' | 'tipped', string[]> = { plain: [], tipped: [] };
  const lengths: Record<'plain' | 'tipped', Set<number>> = { plain: new Set(), tipped: new Set() };
  /** The checks of one fee. Remembers its length and any difference to the plan's formula. */
  const checkFee = (id: string, inclusion: Inclusion, tip = 0n) => {
    const kind = tip ? 'tipped' : 'plain';
    const difference = planDifference(inclusion, tip);
    if (difference) differences[kind].push(`${id}: ${difference}`);
    lengths[kind].add(inclusion.bytes);
    return feeChecks(inclusion, tip);
  };

  for (const entry of LENGTH_CASES) {
    const { id, title, order, period, tip } = entry;
    const route =
      'exactIn' in order.amount ? await quote(rpc, order.assetIn, order.assetOut, order.amount.exactIn) : null;
    const signed = await signOrder(api, buildSwap(api, order), trader, { period, tip });
    const { submission, inclusion } = await include(api, trader.address, signed);
    evidence.step(id, {
      title,
      expected: `99999812589707326 + 100000000000 × bytes${tip ? `, and the tip of ${tip}` : ''}`,
      observed: `${inclusion.bytes} bytes, fee ${inclusion.balanceFee}`,
      checks: [
        equal('encoded bytes by the transaction format', caseBytes(entry, signed.nonce), inclusion.bytes),
        ...checkFee(id, inclusion, tip),
        ...(id === 'two-hops' ? [equal('assets on the route', 3, route?.route.length)] : []),
      ],
      lengthParts: lengthParts(entry, signed.nonce),
      route: route?.route,
      order: signed,
      statuses: submission.statuses,
      inclusion,
    });
  }

  const swap = () => buildSwap(api, { assetIn: XOR, assetOut: DAI, amount: { exactIn: LOT, minOut: ANY_OUTPUT } });
  /** Where the swap is, for a reader who wants to look it up on the chain. */
  const placeOf = (order: SignedOrder, { block, hash, index }: Inclusion) => ({
    transaction: order.hash,
    block,
    blockHash: hash,
    index,
  });

  // The same swap in an empty block.
  await nextBlock(rpc);
  const alone = await include(api, trader.address, await signOrder(api, swap(), trader, { period: 64 }));
  const emptyBlock = await blockUse(api, alone.inclusion.hash);
  const emptyShare = fullness(emptyBlock);
  evidence.step('empty-block', {
    title: 'One swap in an otherwise empty block',
    expected: 'The fee of its length',
    observed: `${alone.inclusion.bytes} bytes, fee ${alone.inclusion.balanceFee}. The block is ${emptyShare.text}`,
    checks: [
      ...checkFee('empty-block', alone.inclusion),
      holds(
        'block is empty apart from the swap',
        'less than 1% full by bytes and by weight',
        emptyShare,
        emptyShare.bytes < 10 && emptyShare.weight < 10
      ),
    ],
    swap: placeOf(alone.submission.order, alone.inclusion),
    blockUse: emptyBlock,
    order: alone.submission.order,
    statuses: alone.submission.statuses,
    inclusion: alone.inclusion,
  });

  interface Filled {
    order: SignedOrder;
    inclusion: Inclusion;
    use: BlockUse;
    multiplierAfter: bigint;
    statuses: unknown;
  }
  /**
   * Sends fillers and the swap in one block interval until all are in one block, with at least `ahead` fillers in front
   * of the swap. The fillers are signed for every attempt again.
   */
  const inFullBlock = async (sign: () => Promise<SignedOrder[]>, ahead: number) => {
    const attempts: unknown[] = [];
    for (let attempt = 1; attempt <= FULL_BLOCK_TRIES; attempt++) {
      const signed = await sign();
      const order = await signOrder(api, swap(), trader, { period: 64 });
      await nextBlock(rpc);
      const filling = await Promise.all(signed.map((filler) => submit(rpc, filler)));
      const submission = await submit(rpc, order);
      const position = await positionOf(rpc, submission, 40 * BLOCK_MS);
      const positions = await Promise.all(filling.map((filler) => positionOf(rpc, filler, 40 * BLOCK_MS)));
      attempts.push({
        attempt,
        swapBlock: position?.block,
        fillers: positions.map((filler, index) => ({
          transaction: signed[index].hash,
          bytes: signed[index].bytes,
          block: filler?.block,
          index: filler?.index,
          refusal: filling[index].refusal,
        })),
      });
      if (!position || !ranBehind(position, positions, ahead)) continue;
      const full: Filled = {
        order,
        inclusion: await readInclusion(api, trader.address, order.hex, position),
        use: await blockUse(api, position.hash),
        multiplierAfter: await multiplierAt(api, position.hash),
        statuses: submission.statuses,
      };
      return { attempts, full };
    }
    return { attempts, full: undefined };
  };
  const recordFull = (
    id: string,
    by: 'bytes' | 'weight',
    { attempts, full }: Awaited<ReturnType<typeof inFullBlock>>,
    extra: Record<string, unknown>
  ) => {
    const filled = full && fullness(full.use);
    evidence.step(id, {
      title: `The same swap in a block that is full by ${by}`,
      expected: 'The same fee as in the empty block',
      observed:
        full && filled
          ? `${full.inclusion.bytes} bytes, fee ${full.inclusion.balanceFee}. Of the room for ordinary transactions, ` +
            `the block is ${filled.text}`
          : `Not arranged in ${FULL_BLOCK_TRIES} attempts`,
      checks:
        full && filled
          ? [
              ...checkFee(id, full.inclusion),
              holds(`full by ${by}`, '95% or more', filled, filled[by] >= FULL),
              equal('bytes as in the empty block', alone.inclusion.bytes, full.inclusion.bytes),
              equal('fee as in the empty block', alone.inclusion.balanceFee, full.inclusion.balanceFee),
              equal('multiplier after the block', full.inclusion.multiplier, full.multiplierAfter),
            ]
          : [],
      ...extra,
      attempts,
      swap: full && placeOf(full.order, full.inclusion),
      blockUse: full?.use,
      order: full?.order,
      statuses: full?.statuses,
      inclusion: full?.inclusion,
    });
  };

  // Full by bytes: remarks with a long text, most of them in front of the swap.
  const { before, after } = fillers();
  const sizes = [...before, ...after];
  const limits = blockLimits(api);
  if (limits.bytes !== NORMAL_BLOCK_BYTES) throw new Error(`The runtime allows ${limits.bytes} bytes in a block`);
  const keys = await Promise.all(sizes.map((_, index) => developmentKey(`Filler//${index}`)));
  const byBytes = await inFullBlock(async () => {
    await setBalances(
      api,
      sudo,
      keys.map(({ address }) => ({ address, asset: XOR, amount: 1_000n * UNIT }))
    );
    return Promise.all(
      sizes.map((size, index) =>
        signOrder(api, api.tx.system.remark(`0x${'00'.repeat(size)}`) as Tx, keys[index], {
          period: index < before.length ? EARLY_PERIOD : 0,
        })
      )
    );
  }, before.length);
  recordFull('full-by-bytes', 'bytes', byBytes, { filledWith: 'system.remark with up to 1,000,000 bytes' });

  // Full by weight: root calls that declare a weight and do nothing, all in front of the swap.
  const weightOf = async ({ hex }: SignedOrder) => {
    const { weight } = await rpc.send<{ weight: { ref_time: number | string } }>('payment_queryInfo', [hex]);
    return BigInt(weight.ref_time);
  };
  const idle = (index: number, refTime: bigint) =>
    api.tx.sudo.sudoUncheckedWeight(api.tx.system.remark(`0x0${index}`), { refTime, proofSize: 0 }) as Tx;
  const declared = await weightOf(await signOrder(api, swap(), trader, { period: 64 }));
  // Any filler shows what the runtime adds to a declared weight for its checks around the call.
  const overhead = (await weightOf(await signOrder(api, idle(0, 1_000n), sudo, { period: 64 }))) - 1_000n;
  const weights = weightFillers(limits, declared, WEIGHT_FILLERS, overhead);
  const byWeight = await inFullBlock(async () => {
    const nonce = await nextNonce(rpc, sudo.address);
    return Promise.all(
      weights.map((refTime, index) =>
        signOrder(api, idle(index, refTime), sudo, { period: EARLY_PERIOD, nonce: nonce + index })
      )
    );
  }, weights.length);
  recordFull('full-by-weight', 'weight', byWeight, {
    filledWith: 'sudo.sudoUncheckedWeight around an empty system.remark. The weight is declared and booked, not worked',
    fillerWeights: weights,
    addedToEachFiller: overhead,
    declaredWeightOfSwap: declared,
  });

  const list = (values: Set<number>) => [...values].sort((a, b) => a - b).join(', ');
  evidence.note(`Encoded lengths with a measured fee, without a tip: ${list(lengths.plain)}.`);
  evidence.note(`Encoded lengths with a measured fee, with a tip: ${list(lengths.tipped)}.`);
  evidence.falsification(
    equal('A fee without a tip differs from the formula by one unit or more', [], differences.plain)
  );
  evidence.falsification(
    equal('A fee with a tip differs from the formula plus the tip by one unit or more', [], differences.tipped)
  );
});
