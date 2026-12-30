/**
 * Test d: two swaps in one batch.
 *
 *   node --import "$PWD/scripts/bots/smart-viability-guard.mjs" --import tsx scripts/chain-tests/test-d.ts \
 *     --endpoint ws://127.0.0.1:<port> --run <k> --out docs/reports/smart-chain-tests/evidence/d-run<k>.json
 *
 * T sends every shape of batch with `utility.batch`, `batchAll` and `forceBatch`. A nested batch is always a plain
 * `utility.batch`, because the utility pallet itself refuses a `batchAll` inside a `batchAll`, which would hide the
 * filter that this test is about.
 *
 * The node takes the fee for the largest possible weight first and pays back the rest. That advance is more than the
 * 10 XOR which T has in the plan. So the first step sends one batch with 10 XOR, and T gets more XOR for the others.
 */
import { DAI, formatAmount, parseAmount, UNIT, XOR } from './lib/amounts';
import {
  BATCH_CASES,
  BATCH_FEE_BASIS,
  BATCH_KINDS,
  batchChecks,
  batchFalsifies,
  batchResult,
  planBalanceChecks,
  type BatchKind,
  type BatchShape,
} from './lib/batches';
import {
  accountAtFinal,
  best,
  BLOCK_MS,
  dispatchErrorName,
  eventsAt,
  readInclusion,
  readOutcome,
  sourcesOf,
} from './lib/blocks';
import { buildSwap, positionOf, signOrder, submit, type SignedOrder, type Tx } from './lib/orders';
import { runTest } from './lib/script';
import { ANY_OUTPUT, setBalances, START_BALANCES } from './lib/setup';
import { equal } from './lib/verdict';

const BUY = parseAmount('0.05');
const SELL = parseAmount('0.5');
const SENT = parseAmount('0.01');
/** Enough for the advance of every batch. */
const AMPLE = 1_000n * UNIT;

void runTest('d', async ({ api, rpc, fixture, evidence }) => {
  const { trader, peer, sudo } = fixture;
  const buy = () => buildSwap(api, { assetIn: XOR, assetOut: DAI, amount: { exactIn: BUY, minOut: ANY_OUTPUT } });
  const sell = () => buildSwap(api, { assetIn: DAI, assetOut: XOR, amount: { exactIn: SELL, minOut: ANY_OUTPUT } });
  const transfer = () => api.tx.assets.transfer(XOR, peer.address, SENT) as Tx;
  const batchOf = (kind: BatchKind, content: Tx[]) => api.tx.utility[kind](content) as Tx;
  const calls: Record<BatchShape, () => Tx[]> = {
    'two-swaps': () => [buy(), sell()],
    'one-swap': () => [buy()],
    'nested-swap': () => [batchOf('batch', [buy()])],
    'swap-and-transfer': () => [buy(), transfer()],
    'nested-two-swaps': () => [batchOf('batch', [buy(), sell()])],
  };
  /** Errors of calls inside a batch that was itself executed. */
  const innerErrors = async (hash: string, index: number): Promise<string[]> =>
    (await eventsAt(api, hash))
      .filter(({ phase }) => phase.isApplyExtrinsic && phase.asApplyExtrinsic.toNumber() === index)
      .filter(({ event }) => event.section === 'utility' && ['BatchInterrupted', 'ItemFailed'].includes(event.method))
      .map(({ event }) => dispatchErrorName(api, event.data[event.data.length - 1] as never));

  /** Fee that the node asks for before it runs the order, for the largest possible weight. */
  const advance = async ({ hex }: SignedOrder): Promise<bigint> =>
    BigInt((await rpc.send<{ partialFee: string }>('payment_queryInfo', [hex])).partialFee);
  const fund = (xor: bigint) =>
    setBalances(api, sudo, [
      { address: trader.address, asset: XOR, amount: xor },
      { address: trader.address, asset: DAI, amount: 10n * UNIT },
    ]);

  await fund(START_BALANCES.trader.xor);
  const beforePoor = await accountAtFinal(api, trader.address);
  const poor = await signOrder(api, batchOf('batch', calls['two-swaps']()), trader, { period: 64 });
  const poorAnswer = await submit(rpc, poor);
  await poorAnswer.untilOver(poorAnswer.refusal ? 0 : 20 * BLOCK_MS);
  const poorAdvance = await advance(poor);
  const afterPoor = await accountAtFinal(api, trader.address, (await best(rpc)).number + 2);
  const charged = beforePoor.xor - afterPoor.xor;
  evidence.step('plan-balance', {
    title: 'utility.batch with a purchase and a sale, from T with the 10 XOR of the plan',
    expected:
      'Plan: probably included in a block and charged by weight. Consequence of the advance, which the plan does not ' +
      'mention: T cannot pay it, so the pool refuses the batch with 1010 and it costs nothing',
    observed:
      `The node asks for ${formatAmount(poorAdvance)} XOR in advance and T has ${formatAmount(beforePoor.xor)}. ` +
      `${poorAnswer.refusal ? `Refused by the pool: ${poorAnswer.refusal.message}` : `Accepted: ${poorAnswer.statuses.map(({ status }) => status).join(', ')}`}. ` +
      `Charged ${charged}, nonce ${beforePoor.nonce} before and ${afterPoor.nonce} after`,
    checks: planBalanceChecks(poorAnswer.refusal, poorAdvance, beforePoor, afterPoor),
    feeBasis: BATCH_FEE_BASIS,
    order: poor,
    advance: poorAdvance,
    charged,
    refusal: poorAnswer.refusal,
    statuses: poorAnswer.statuses,
    accounts: { before: beforePoor, after: afterPoor },
  });
  await fund(AMPLE);

  const cheap: string[] = [];
  const bothFilled: string[] = [];
  for (const { shape, plan, title, planResult, sourceResult, swaps } of BATCH_CASES) {
    for (const kind of BATCH_KINDS) {
      const id = `${plan ?? 'extra'}-${shape}-${kind}`;
      const order = await signOrder(api, batchOf(kind, calls[shape]()), trader, { period: 64 });
      const upFront = await advance(order);
      const submission = await submit(rpc, order);
      const position = await positionOf(rpc, submission, 20 * BLOCK_MS);
      const step = {
        title: `utility.${kind} with ${title}`,
        expected:
          planResult === 'filtered'
            ? 'CallFiltered. Probably included and charged by weight. No swap happens'
            : 'Works, at 1.496 XOR or more per swap',
        sourceSuggests: sourceResult,
        order,
        feeBasis: BATCH_FEE_BASIS,
        advance: upFront,
        affordableWithPlanBalance: upFront <= START_BALANCES.trader.xor,
        refusal: submission.refusal,
        statuses: submission.statuses,
      };
      if (!position) {
        evidence.step(id, {
          ...step,
          observed: submission.refusal
            ? `Refused by the pool: ${submission.refusal.message}`
            : `Not included: ${submission.statuses.map(({ status }) => status).join(', ')}`,
          checks: [equal('included in a block', true, false)],
        });
        continue;
      }
      const errors = await innerErrors(position.hash, position.index);
      const { exchanges } = readOutcome(api, await eventsAt(api, position.hash), position.index);
      // A transfer inside a batch counts only if the batch reached it.
      const sent = shape === 'swap-and-transfer' && exchanges.length && !errors.length ? SENT : 0n;
      const inclusion = await readInclusion(api, trader.address, order.hex, position, sent);
      const result = batchResult(inclusion, swaps, errors);
      const fee = inclusion.balanceFee;
      const falsifies = batchFalsifies({ swaps }, inclusion);
      if (falsifies.cheap) cheap.push(id);
      if (falsifies.bothFilled) bothFilled.push(id);
      evidence.step(id, {
        ...step,
        observed:
          `${result}, ${inclusion.exchanges.length} swaps filled. Advance ${formatAmount(upFront)} XOR, fee ` +
          `${formatAmount(fee)} XOR by a weight of ${inclusion.refTime}, on this route and in this state of the chain`,
        checks: batchChecks({ planResult, swaps }, result, inclusion),
        result,
        fee,
        weight: inclusion.refTime,
        route: sourcesOf(inclusion),
        innerErrors: errors,
        inclusion,
      });
    }
  }

  evidence.falsification(equal('A batch with a purchase and a sale fills both', [], bothFilled));
  evidence.falsification(equal('A batch with a swap costs less than 0.100021 XOR', [], cheap));
});
