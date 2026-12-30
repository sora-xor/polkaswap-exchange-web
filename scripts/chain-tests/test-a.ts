/**
 * Test a: an order that expires. Needs a second node that the script cuts off through its RPC:
 *
 *   node --import "$PWD/scripts/bots/smart-viability-guard.mjs" --import tsx scripts/chain-tests/test-a.ts \
 *     --endpoint ws://127.0.0.1:<port> --observer ws://127.0.0.1:<port + 1> --run <k> \
 *     --out docs/reports/smart-chain-tests/evidence/a-run<k>.json
 *
 * With `--birth-phase <0 to 63>` the script waits for a birth block B with that value of B mod 64, for example 0 or 63,
 * where the era of the app starts again. Without it, B is the last final block.
 *
 * The four orders share the birth block B. Each has its own account with T's start balance, so an included order
 * cannot make another one fail by its nonce. A run takes about ten minutes.
 */
import { DAI, XOR } from './lib/amounts';
import { accountAt, best, BLOCK_MS, findInBlocks, finalized, hashOf, readInclusion, waitForBlock } from './lib/blocks';
import { birthAt, eraCheck, mortalEra, nextInPhase } from './lib/era';
import {
  changedWithoutInclusion,
  landedTooLate,
  lastChanceChecks,
  lateChecks,
  oneLaterChecks,
  untouched,
  type Trace,
} from './lib/expiry';
import { observerLink, peers } from './lib/nodes';
import { buildSwap, isWaiting, signOrder, submit, type SignedOrder, type Submission } from './lib/orders';
import { poll, rpcOf } from './lib/rpc';
import { runTest } from './lib/script';
import { ANY_OUTPUT, developmentKey, LOT, setBalances, START_BALANCES } from './lib/setup';
import { equal, holds } from './lib/verdict';

const PERIOD = 64;
/** The plan watches until B + 80. */
const WATCH = 80;
const ROLES = ['late', 'stuck', 'last-chance', 'one-later'] as const;
type Role = (typeof ROLES)[number];

/** The era as the library decodes it from the signed bytes, the same code that the app signs with. */
interface LibraryEra {
  birth(current: number): number;
  death(current: number): number;
}

void runTest('a', async ({ api, rpc, observer, fixture, evidence, options }) => {
  if (!observer) throw new Error('Test a needs --observer, a node that can be cut off');
  const cutOffRpc = rpcOf(observer);
  const link = await observerLink(rpc, cutOffRpc);

  const pairs = await Promise.all(ROLES.map((role) => developmentKey(`Expiry//${role}`)));
  await setBalances(
    api,
    fixture.sudo,
    pairs.flatMap(({ address }) => [
      { address, asset: XOR, amount: START_BALANCES.trader.xor },
      { address, asset: DAI, amount: START_BALANCES.trader.dai },
    ])
  );

  // The cut-off node must know the birth block, so B is a block that it has finalized.
  const now = (await finalized(rpc)).number;
  const chosen = options.birthPhase === undefined ? now : nextInPhase(now, options.birthPhase, PERIOD);
  await waitForBlock(rpc, 'finalized', chosen);
  await waitForBlock(cutOffRpc, 'finalized', chosen);
  const birth = { number: chosen, hash: await hashOf(cutOffRpc, chosen) };
  if ((await hashOf(rpc, chosen)) !== birth.hash) throw new Error('The nodes disagree about the birth block');
  const era = mortalEra(birth.number, PERIOD);
  const B = era.birth;
  const purchase = buildSwap(api, { assetIn: XOR, assetOut: DAI, amount: { exactIn: LOT, minOut: ANY_OUTPUT } });
  const orders = Object.fromEntries(
    await Promise.all(
      ROLES.map(async (role, index) => [role, await signOrder(api, purchase, pairs[index], { period: PERIOD, birth })])
    )
  ) as Record<Role, SignedOrder>;
  const before = await Promise.all(pairs.map(({ address }) => accountAt(api, address, birth.hash)));
  const library = api.registry.createType('Extrinsic', orders.late.hex).era.asMortalEra as unknown as LibraryEra;
  const libraryView = {
    birthInFirstBlock: library.birth(B + 1),
    birthInLastBlock: library.birth(B + 63),
    birthOneLater: library.birth(B + 64),
    firstBlockWithout: library.death(B + 1),
  };
  evidence.step('signed', {
    title: 'Four purchases signed at the same birth block',
    expected: `Era of ${PERIOD} blocks from birth block B, last possible block B + 63`,
    observed: `B = ${B} (B mod ${PERIOD} = ${B % PERIOD}), last possible block ${era.lastBlock}`,
    checks: [
      equal('last possible block', B + 63, era.lastBlock),
      ...(options.birthPhase === undefined ? [] : [equal(`B mod ${PERIOD}`, options.birthPhase, B % PERIOD)]),
      equal(
        'birth block by the library, from the signed bytes',
        {
          birthInFirstBlock: B,
          birthInLastBlock: B,
          birthOneLater: birthAt(era, B + 64),
          firstBlockWithout: era.lastBlock + 1,
        },
        libraryView
      ),
    ],
    era,
    birthPhase: B % PERIOD,
    birthHash: birth.hash,
    orders,
    accounts: Object.fromEntries(ROLES.map((role, index) => [role, before[index]])),
  });

  // Stuck: the order goes to a node without any connection.
  await link.cut();
  const stuck = await submit(cutOffRpc, orders.stuck);
  const cutAt = stuck.sentAt;
  evidence.step('stuck-submitted', {
    title: 'Stuck: submitted to the node that is cut off',
    expected: 'Accepted into the pool of that node',
    observed: stuck.refusal ? `Refused: ${stuck.refusal.message}` : `Accepted at its best block ${cutAt}`,
    checks: [
      equal('refusal', null, stuck.refusal),
      equal('peers of the cut-off node', 0, await peers(cutOffRpc)),
      equal('waiting in its pool', true, await isWaiting(cutOffRpc, orders.stuck)),
    ],
    transaction: orders.stuck.hash,
  });

  // Last chance: sent when B + 62 is the best block, so B + 63 is the only block left for it.
  await waitForBlock(rpc, 'best', B + 62);
  const lastChance = await submit(rpc, orders['last-chance']);
  // One block later: B + 63 exists, so the next block would be B + 64.
  await waitForBlock(rpc, 'best', B + 63);
  const oneLater = await submit(rpc, orders['one-later']);
  // Late: only after B + 64.
  await waitForBlock(rpc, 'best', B + 65);
  const late = await submit(rpc, orders.late);

  const stillWaiting = await isWaiting(cutOffRpc, orders.stuck);
  const beforeJoin = { best: (await best(cutOffRpc)).number, peers: await peers(cutOffRpc) };
  await link.join();
  const joinedAt = (await best(rpc)).number;
  const gone = await poll(
    async () => ((await isWaiting(cutOffRpc, orders.stuck)) ? undefined : (await best(cutOffRpc)).number),
    60 * BLOCK_MS
  );
  const end = Math.max(B + WATCH, gone ?? 0);
  await waitForBlock(cutOffRpc, 'finalized', end);
  const last = await waitForBlock(rpc, 'finalized', end);

  const found = await findInBlocks(
    rpc,
    ROLES.map((role) => orders[role].hex),
    B + 1,
    last.number
  );
  const after = await Promise.all(pairs.map(({ address }) => accountAt(api, address, last.hash)));
  const positions = (role: Role) => found.get(orders[role].hex) ?? [];
  const accounts = (role: Role) => ({ before: before[ROLES.indexOf(role)], after: after[ROLES.indexOf(role)] });
  const trace = (role: Role): Trace => ({ positions: positions(role), ...accounts(role) });
  const record = (submission: Submission) => ({
    transaction: submission.order.hash,
    sentAt: `B + ${submission.sentAt - B}`,
    refusal: submission.refusal,
    statuses: submission.statuses,
  });
  const words = ({ refusal, statuses }: Submission) =>
    refusal ? refusal.message : `accepted, then ${statuses.map(({ status }) => status).join(', ')}`;

  evidence.step('late', {
    title: 'Late: submitted only after B + 64',
    expected: 'Refused at once with error 1010, probably "bad signature". Nothing charged',
    observed: words(late),
    checks: lateChecks(era, late.sentAt, late.refusal, trace('late')),
    ...record(late),
    accounts: accounts('late'),
  });
  evidence.step('stuck-expired', {
    title: 'Stuck: the pool of the cut-off node after the last possible block',
    expected: 'The pool drops the order when its validity ends',
    observed:
      `At block B + ${late.sentAt - B} of the chain, the cut-off node was at its block B + ${beforeJoin.best - B} and ` +
      `the order was ${stillWaiting ? 'still waiting' : 'gone'}`,
    checks: [
      equal('peers of the cut-off node', 0, beforeJoin.peers),
      equal('still waiting in its pool', false, stillWaiting),
    ],
    observer: beforeJoin,
    statuses: [...stuck.statuses],
  });
  evidence.step('stuck', {
    title: 'Stuck: the cut-off node is connected again after B + 64',
    expected: 'The pool drops the order. Never included, nothing charged',
    observed:
      `Cut off at block ${cutAt}. Before reconnecting at B + ${joinedAt - B} the order was ` +
      `${stillWaiting ? 'still waiting' : 'gone'}. ` +
      (gone === undefined ? 'It never left the pool' : `It left the pool by its block B + ${gone - B}`),
    checks: [
      holds('left the pool', 'dropped by the pool', gone ?? 'still waiting', gone !== undefined),
      ...untouched(trace('stuck')),
    ],
    ...record(stuck),
    accounts: accounts('stuck'),
  });
  const [included] = positions('last-chance');
  const inclusion = included && (await readInclusion(api, pairs[2].address, orders['last-chance'].hex, included));
  evidence.step('last-chance', {
    title: 'Last chance: submitted so that it can enter block B + 63',
    expected: 'Included in block B + 63 and charged one fee',
    observed: included ? `Included in block B + ${included.block - B}` : words(lastChance),
    checks: lastChanceChecks(era, lastChance.sentAt, trace('last-chance'), inclusion),
    ...record(lastChance),
    inclusion,
    accounts: accounts('last-chance'),
  });
  evidence.step('one-later', {
    title: 'The fourth order, submitted one block later',
    expected: 'Not included, nothing charged',
    observed: words(oneLater),
    checks: oneLaterChecks(era, oneLater.sentAt, trace('one-later')),
    ...record(oneLater),
    eraCheck: eraCheck(era, oneLater.sentAt + 1),
    accounts: accounts('one-later'),
  });

  const traces = Object.fromEntries(ROLES.map((role) => [role, trace(role)]));
  evidence.falsification(
    equal(
      `An order appears after block B + 63 (blocks B + 1 to B + ${last.number - B} read)`,
      [],
      landedTooLate(era, traces)
    )
  );
  evidence.falsification(
    equal('A balance or nonce changes for an order that was not included', [], changedWithoutInclusion(traces))
  );
});
