import { afterEach, describe, expect, it } from 'vitest';

import {
  hourRow,
  HOUR_S,
  madeUpHour,
  PriceHistory,
  servePrices,
  type HourClose,
} from '../../../../scripts/chain-tests/app/indexer';
import { parseIndexedPoolHistory } from '@/features/bot-trading/pool-history';
import { DAI, XOR } from '@/lib/substrate/sdk/assets/consts';
import { pairBot } from '../../features/bot-trading/pair-fixtures';

const GENESIS = `0x${'ab'.repeat(32)}`;
const START = 1_790_000_000 - (1_790_000_000 % HOUR_S);
const xor = { address: XOR.address, symbol: XOR.symbol, decimals: XOR.decimals };
const dai = { address: DAI.address, symbol: DAI.symbol, decimals: DAI.decimals };
const chain = { genesisHash: GENESIS, denominator: '1', xor };
const QUERY = 'query BotClosedPoolPrices { data: assetSnapshots { edges { node { timestamp closeEvidence } } } }';
const E18 = 10n ** 18n;

const hour = (index: number, xorReserve = 120n): HourClose =>
  madeUpHour(START + (index + 1) * HOUR_S, 1 + 2 * index, {
    [DAI.address]: [`${xorReserve * E18}`, `${480n * E18}`],
  });

function history(hours: number) {
  const prices = new PriceHistory([xor, dai], chain, () => 7);
  for (let index = 0; index < hours; index++) prices.add(hour(index));
  return prices;
}

const variables = (asset: string, hours: number, rest = {}) => ({
  first: 100,
  after: '',
  filter: {
    assetId: { equalTo: asset },
    type: { equalTo: 'HOUR' },
    timestamp: { greaterThanOrEqualTo: START, lessThanOrEqualTo: START + hours * HOUR_S - 1 },
  },
  ...rest,
});

type Answer = { data: { data: { pageInfo: { hasNextPage: boolean; endCursor: string }; edges: { node: object }[] } } };

describe('local price server of the chain tests', () => {
  const open: { close(): Promise<void> }[] = [];
  afterEach(async () => {
    await Promise.all(open.splice(0).map((server) => server.close()));
  });

  it("writes rows that the app's own parser accepts, with the price of the pool", () => {
    const rows = (asset: typeof xor) =>
      [0, 1, 2].map((index) => hourRow(hour(index, 120n + BigInt(index)), asset, chain));
    const parsed = parseIndexedPoolHistory(
      new Map([
        [XOR.address, rows(xor)],
        [DAI.address, rows(dai)],
      ]) as never,
      pairBot(START * 1000),
      { startAt: START * 1000, endAt: (START + 3 * HOUR_S) * 1000, genesisHash: GENESIS, denominator: '1' }
    );
    expect(parsed.missing).toBe(0);
    expect(parsed.denominationVerified).toBe(true);
    expect(parsed.candles.map(({ timestamp }) => timestamp / 1000)).toEqual([1, 2, 3].map((n) => START + n * HOUR_S));
    expect(Number(parsed.candles[0].close)).toBeCloseTo(0.25, 12);
    expect(Number(parsed.candles[2].close)).toBeCloseTo(122 / 480, 12);
  });

  it('answers in pages, oldest hour first, and notes what was asked', () => {
    const prices = history(130);
    const first = prices.answer(QUERY, variables(DAI.address, 130)) as Answer;
    expect(first.data.data.edges).toHaveLength(100);
    expect(first.data.data.pageInfo).toEqual({ hasNextPage: true, endCursor: '100' });
    const second = prices.answer(QUERY, variables(DAI.address, 130, { after: '100' })) as Answer;
    expect(second.data.data.edges).toHaveLength(30);
    expect(second.data.data.pageInfo.hasNextPage).toBe(false);
    expect(prices.requests).toEqual([
      { at: 7, asset: 'DAI', rows: 100, last: START + 100 * HOUR_S },
      { at: 7, asset: 'DAI', rows: 30, last: START + 130 * HOUR_S },
    ]);
  });

  it('keeps an hour back until it was added, and refuses every other query', () => {
    const prices = history(2);
    const rows = () => (prices.answer(QUERY, variables(DAI.address, 3)) as Answer).data.data.edges.length;
    expect(rows()).toBe(2);
    prices.add(hour(2));
    expect(rows()).toBe(3);
    expect(prices.answer('query Other { historyElements { id } }', {})).toHaveProperty('errors');
    expect(prices.answer(QUERY, variables(`0x${'9'.repeat(64)}`, 3))).toHaveProperty('errors');
  });

  it('serves GET and POST, and refuses text that is no request', async () => {
    const server = await servePrices(history(2));
    open.push(server);
    expect(server.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/$/);
    const body = { query: QUERY, variables: variables(XOR.address, 2) };
    const post = await fetch(server.url, { method: 'POST', body: JSON.stringify(body) });
    const get = await fetch(
      `${server.url}?query=${encodeURIComponent(QUERY)}&variables=${encodeURIComponent(JSON.stringify(body.variables))}`
    );
    const answer = (await post.json()) as Answer;
    expect(answer.data.data.edges).toHaveLength(2);
    expect(answer.data.data.edges[0].node).toMatchObject({ closeEvidence: { xorPool: null } });
    expect(await get.json()).toEqual(answer);
    expect((await fetch(server.url, { method: 'POST', body: 'no' })).status).toBe(400);
  });
});
