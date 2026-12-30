/**
 * Test b: a sale without XOR.
 *
 *   node --import "$PWD/scripts/bots/smart-viability-guard.mjs" --import tsx scripts/chain-tests/test-b.ts \
 *     --endpoint ws://127.0.0.1:<port> --run <k> --out docs/reports/smart-chain-tests/evidence/b-run<k>.json
 *
 * S sells DAI for XOR and holds no XOR before each step. Steps 3, 4 and 5 use the same pair of orders. To make P's
 * swap run before S's sale in the same block, P submits first and signs with a shorter era: the pool offers orders of
 * equal priority by the block in which they expire.
 */
import { DAI, formatAmount, scaleAmount, UNIT, XOR } from './lib/amounts';
import {
  accountAt,
  accountAtFinal,
  best,
  blockExtrinsics,
  BLOCK_MS,
  finalized,
  findInBlocks,
  hashOf,
  multiplierAt,
  readInclusion,
  sourcesOf,
  waitForBlock,
  type AccountState,
} from './lib/blocks';
import { swapFee } from './lib/fee';
import {
  buildSwap,
  include,
  isWaiting,
  nextBlock,
  positionOf,
  quote,
  signOrder,
  submit,
  type SignedOrder,
  type Submission,
} from './lib/orders';
import { REFUSED, toRefusal } from './lib/rpc';
import {
  blockedByOld,
  classifyRace,
  edgeChecks,
  lostFunds,
  missedChecks,
  pushedPastLimit,
  unchanged,
  type CorrectionTry,
} from './lib/sales';
import { runTest } from './lib/script';
import { ANY_OUTPUT, setBalances, START_BALANCES } from './lib/setup';
import { equal, holds } from './lib/verdict';

const PERIOD = 64;
/** P's era. It expires earlier, so P's swap comes first in the block. */
const PEER_PERIOD = 16;
/** One sale of S: 10 DAI. */
const SALE = 10n * UNIT;
/** P buys XOR with this much DAI and moves the price far beyond S's limit. */
const PUSH = 100n * UNIT;
/** Attempts to make both meet. Each one leaves P's push in the pool, so the price drifts. */
const RACES = 5;
/** Blocks in which the corrected sale is tried again. */
const CORRECTION_BLOCKS = 30;

void runTest('b', async ({ api, rpc, fixture, evidence }) => {
  const { sudo, trader, seller, peer } = fixture;

  const quoted = async (amount: bigint) => {
    const answer = await quote(rpc, DAI, XOR, amount);
    if (!answer) throw new Error('No route from DAI to XOR');
    return answer.amountOut;
  };
  const sale = (minOut: bigint) => buildSwap(api, { assetIn: DAI, assetOut: XOR, amount: { exactIn: SALE, minOut } });
  const above = async () => scaleAmount(await quoted(SALE), 105n, 100n);
  const below = async () => scaleAmount(await quoted(SALE), 95n, 100n);
  const signSale = (minOut: bigint, signer = seller) => signOrder(api, sale(minOut), signer, { period: PERIOD });
  const setSellerXor = (amount: bigint) => setBalances(api, sudo, [{ address: seller.address, asset: XOR, amount }]);
  /** The account two final blocks after the current best block. */
  const later = async (address: string): Promise<AccountState> =>
    accountAtFinal(api, address, (await best(rpc)).number + 2);
  const told = ({ refusal, statuses }: Submission) =>
    refusal ? refusal.message : `accepted, then ${statuses.map(({ status }) => status).join(', ')}`;
  const lost: string[] = [];
  const watchLoss = (step: string, before: AccountState, after: AccountState) => {
    if (lostFunds(before, after)) lost.push(step);
  };

  const multiplier = async () => multiplierAt(api, (await best(rpc)).hash);
  if ((await quoted(SALE)) < 2n * swapFee({ multiplier: await multiplier(), bytes: 220 }))
    throw new Error('The sale is too small to pay a fee from its proceeds');

  // 1. Missed at submission.
  const start = await accountAtFinal(api, seller.address);
  const missed = await signSale(await above());
  const missedAnswer = await submit(rpc, missed);
  // Not part of the plan's step 1: does the pool forget the refused order, and what do the same bytes get?
  const keptByPool = await isWaiting(rpc, missed);
  const watchedAgain = await submit(rpc, missed);
  const unwatchedAgain = await rpc.send<string>('author_submitExtrinsic', [missed.hex]).then(
    (hash) => `accepted as ${hash}`,
    (error: unknown) => toRefusal(error)
  );
  const afterMissed = await later(seller.address);
  watchLoss('1', start, afterMissed);
  evidence.step('1', {
    title: 'Missed at submission: a minimum 5% above the quote',
    expected: 'Refused with error 1010 (cannot pay). Nothing charged, nonce unused',
    observed: told(missedAnswer),
    checks: missedChecks(missedAnswer.refusal, start, afterMissed),
    order: missed,
    refusal: missedAnswer.refusal,
    statuses: missedAnswer.statuses,
    afterRefusal: {
      waitingInPool: keptByPool,
      sameBytesWatched: watchedAgain.refusal ?? watchedAgain.statuses,
      sameBytesUnwatched: unwatchedAgain,
    },
    accounts: { before: start, after: afterMissed },
  });

  // 2. Corrected, with the same nonce.
  const corrected = await signSale(await below());
  const filled = await include(api, seller.address, corrected);
  const { inclusion } = filled;
  const proceeds = inclusion.exchanges.reduce((sum, { amountOut }) => sum + amountOut, 0n);
  evidence.step('2', {
    title: 'Corrected: a reachable minimum and the same nonce',
    expected: 'Included. Fee taken from the XOR received',
    observed: `Included in block ${inclusion.block}, received ${formatAmount(proceeds)} XOR, fee ${inclusion.balanceFee}`,
    checks: [
      equal('nonce of the missed order', missed.nonce, corrected.nonce),
      equal('swap succeeded', true, inclusion.success),
      equal('fee', swapFee(inclusion), inclusion.balanceFee),
      equal('XOR of S after', proceeds - swapFee(inclusion), inclusion.after.xor),
      equal('DAI paid', SALE, inclusion.before.dai - inclusion.after.dai),
    ],
    order: corrected,
    statuses: filled.submission.statuses,
    inclusion,
  });

  // 3, 4 and 5. P's swap and S's sale meet in one block.
  const attempts: unknown[] = [];
  for (let attempt = 1; attempt <= RACES; attempt++) {
    // Same pool, no XOR for S and enough DAI for both.
    await setBalances(api, sudo, [
      { address: seller.address, asset: XOR, amount: 0n },
      { address: seller.address, asset: DAI, amount: START_BALANCES.seller.dai },
      { address: peer.address, asset: DAI, amount: START_BALANCES.peer.dai },
    ]);
    const before = await accountAtFinal(api, seller.address);
    const fair = await quoted(SALE);
    const doomed = await signSale(scaleAmount(fair, 999n, 1_000n));
    const correction = await signSale(scaleAmount(fair, 1n, 2n));
    const push = await signOrder(
      api,
      buildSwap(api, { assetIn: DAI, assetOut: XOR, amount: { exactIn: PUSH, minOut: ANY_OUTPUT } }),
      peer,
      { period: PEER_PERIOD }
    );
    await nextBlock(rpc);
    const pushed = await submit(rpc, push);
    const waiting = await submit(rpc, doomed);
    const early = await submit(rpc, correction);
    const listed = await isWaiting(rpc, doomed);
    const headAfterSending = (await best(rpc)).number;

    // Act on the next block as soon as it exists. That it is final is checked further down.
    const block = waiting.sentAt + 1;
    await waitForBlock(rpc, 'best', block);
    const contents = await blockExtrinsics(rpc, await hashOf(rpc, block));
    const race = classifyRace({
      saleRefused: waiting.refusal !== null,
      saleSentAt: waiting.sentAt,
      saleBlock: contents.includes(doomed.hex) ? block : null,
      peerBlock: contents.includes(push.hex) ? block : null,
    });
    attempts.push({ attempt, race, sentAt: waiting.sentAt, peer: pushed.refusal, sale: waiting.refusal });
    if (race !== 'met') {
      // Nothing may still be waiting when the next attempt sets the balances.
      for (const submission of [pushed, waiting, early])
        if (!submission.refusal) await submission.untilOver(80 * BLOCK_MS);
      if (attempt < RACES) continue;
      for (const id of ['3', '4a', '4b', '5'])
        evidence.step(id, {
          title: 'P and S in one block',
          expected: 'See the plan',
          observed: `Not arranged in ${RACES} attempts`,
          checks: [],
          attempts,
        });
      break;
    }

    const tries: CorrectionTry[] = [];
    let accepted: Submission | undefined;
    while (!accepted && tries.length < CORRECTION_BLOCKS) {
      const firstWaiting = await isWaiting(rpc, doomed);
      const answer = await submit(rpc, correction);
      tries.push({ block: answer.sentAt, firstWaiting, refusal: answer.refusal });
      if (answer.refusal) await nextBlock(rpc);
      else accepted = answer;
    }
    const acceptedPosition = accepted && (await positionOf(rpc, accepted, 20 * BLOCK_MS));
    // The status of the first order may come much later than the block that made it invalid.
    const lastStatus = await waiting.untilOver(30 * BLOCK_MS);
    const read = await finalized(rpc);
    const found = await findInBlocks(rpc, [doomed.hex, push.hex], block, read.number);
    const dropState = await accountAt(
      api,
      seller.address,
      acceptedPosition ? await hashOf(rpc, acceptedPosition.block - 1) : read.hash
    );
    watchLoss('3', before, dropState);
    // Neither order names a source, like in the app. The events say which one filled them.
    const peerFill = await readInclusion(api, peer.address, push.hex, (found.get(push.hex) ?? [])[0]);
    const saleFill = acceptedPosition && (await readInclusion(api, seller.address, correction.hex, acceptedPosition));
    const quotes = {
      limit: scaleAmount(fair, 999n, 1_000n),
      parent: (await quote(rpc, DAI, XOR, SALE, await hashOf(rpc, block - 1)))?.amountOut,
      afterBlock: (await quote(rpc, DAI, XOR, SALE, await hashOf(rpc, block)))?.amountOut,
    };
    evidence.step('3', {
      title: 'Missed while waiting: P moves the price before S in the same block',
      expected: 'The block author drops the sale as invalid. Nothing charged',
      observed:
        `The sale was waiting when block ${block} was made. That block holds P's swap and not the sale. ` +
        `Status events of the sale: ${waiting.statuses.map(({ status }) => status).join(', ')}`,
      checks: [
        equal('listed as waiting before the block', true, listed),
        equal('XOR of S before', 0n, before.xor),
        equal(
          'final block of P',
          [block],
          found.get(push.hex)?.map((position) => position.block)
        ),
        equal(`blocks ${block} to ${read.number} that contain the sale`, [], found.get(doomed.hex)),
        ...pushedPastLimit(quotes.limit, quotes.parent, quotes.afterBlock),
        equal('source of P and of the same sale in 4b', sourcesOf(peerFill), saleFill && sourcesOf(saleFill)),
        holds(
          'dropped',
          'status invalid or dropped',
          lastStatus?.status ?? 'no final status',
          ['invalid', 'dropped'].includes(lastStatus?.status ?? '')
        ),
        ...unchanged(before, dropState),
      ],
      attempts,
      order: doomed,
      statuses: waiting.statuses,
      quotes,
      peer: { order: push, statuses: pushed.statuses, inclusion: peerFill },
      accounts: { before, after: dropState },
    });
    evidence.step('4a', {
      title: 'Corrected sale while the first one is still in the pool',
      expected: 'Refused with error 1014 (priority too low)',
      observed: told(early),
      checks:
        listed && headAfterSending === waiting.sentAt
          ? [equal('error code', REFUSED.priorityTooLow, early.refusal?.code ?? null)]
          : [],
      order: correction,
      refusal: early.refusal,
      statuses: early.statuses,
    });
    const banned = tries.filter(blockedByOld);
    evidence.step('4b', {
      title: 'The same corrected sale after the first one was dropped, tried once in every block',
      expected: 'Accepted: the ban covers one transaction hash only',
      observed: accepted
        ? `Accepted ${accepted.sentAt - block} blocks after P's block, after ${tries.length - 1} refusals. ` +
          (acceptedPosition ? `Included in block ${acceptedPosition.block}` : told(accepted))
        : `Refused ${tries.length} times, last with: ${tries.at(-1)?.refusal?.message}`,
      checks: [
        equal('accepted', true, accepted !== undefined),
        equal('refused although the first order was gone', [], banned),
        equal('included', true, acceptedPosition !== undefined),
      ],
      order: correction,
      tries,
      statuses: accepted?.statuses ?? [],
      inclusion: saleFill,
    });
    evidence.falsification(equal("In 4b the corrected order is refused for the old order's sake", [], banned));

    const beforeRepeat = await later(seller.address);
    const again = await submit(rpc, doomed);
    const afterRepeat = await later(seller.address);
    watchLoss('5', beforeRepeat, afterRepeat);
    evidence.step('5', {
      title: 'The identical bytes of the dropped order again',
      expected: 'Refused as temporarily banned (error 1012)',
      observed: told(again),
      checks: [
        equal('error code', REFUSED.banned, again.refusal?.code ?? null),
        ...unchanged(beforeRepeat, afterRepeat),
      ],
      transaction: doomed.hash,
      refusal: again.refusal,
      statuses: again.statuses,
      accounts: { before: beforeRepeat, after: afterRepeat },
    });
    break;
  }

  // 6. Control: T has XOR.
  await setBalances(api, sudo, [
    { address: trader.address, asset: XOR, amount: START_BALANCES.trader.xor },
    { address: trader.address, asset: DAI, amount: SALE },
  ]);
  const control = await include(api, trader.address, await signSale(await above(), trader));
  evidence.step('6', {
    title: 'Control: the missed sale of step 1 from T, who has XOR',
    expected: 'Included, fails and pays 0.100021 XOR',
    observed: `${control.inclusion.error ?? 'succeeded'}, fee ${control.inclusion.balanceFee}`,
    checks: [
      equal('swap failed', false, control.inclusion.success),
      equal('fee', swapFee(control.inclusion), control.inclusion.balanceFee),
      equal('DAI', control.inclusion.before.dai, control.inclusion.after.dai),
      equal('nonce', control.inclusion.before.nonce + 1, control.inclusion.after.nonce),
    ],
    order: control.submission.order,
    statuses: control.submission.statuses,
    inclusion: control.inclusion,
  });

  // 7. Edge: S holds one base unit less than the fee, exactly the fee, one unit more.
  for (const [id, extra] of [
    ['7-below', -1n],
    ['7-exact', 0n],
    ['7-above', 1n],
  ] as const) {
    // The fee depends on the encoded length, so the order is signed once to learn it.
    const probe: SignedOrder = await signSale(await above());
    const fee = swapFee({ multiplier: await multiplier(), bytes: probe.bytes });
    await setSellerXor(fee + extra);
    const before = await accountAtFinal(api, seller.address);
    const order = await signSale(await above());
    const answer = await submit(rpc, order);
    const position = await positionOf(rpc, answer, 20 * BLOCK_MS);
    const after = await accountAtFinal(api, seller.address, position?.block ?? (await finalized(rpc)).number + 2);
    const free = extra < 0n;
    evidence.step(id, {
      title: `Edge: the missed sale from S with ${free ? 'one base unit less than' : extra ? 'one unit more than' : 'exactly'} the fee`,
      expected: free ? 'Free: refused, nothing charged' : 'Included, fails and is charged',
      observed: `${position ? `Included in block ${position.block}` : told(answer)}, charged ${before.xor - after.xor}`,
      checks: [
        equal('encoded bytes as in the probe', probe.bytes, order.bytes),
        equal('XOR of S before', fee + extra, before.xor),
        ...edgeChecks(extra, answer.refusal, before, after),
      ],
      order,
      refusal: answer.refusal,
      statuses: answer.statuses,
      position,
      accounts: { before, after },
    });
  }

  evidence.falsification(equal('S loses DAI or XOR in step 1, 3 or 5', [], lost));
});
