import { describe, expect, it } from 'vitest';

import { codecToAmountInput, parsePolkamarktAmount } from '@/features/polkamarkt/lib/amounts';
import {
  formatMarketDay,
  formatMarketTime,
  formatTimeLeft,
  marketDateLocale,
} from '@/features/polkamarkt/lib/marketDates';
import { drawnProbability, resolvedOutcome } from '@/features/polkamarkt/lib/marketOutcome';
import { estimateWinningPayout } from '@/features/polkamarkt/lib/payout';
import {
  FUTURE_COUNT,
  NO_PORT,
  PORT_SPREAD,
  YES_PORT,
  canAnimateFutures,
  futureEnd,
  futureSeed,
  futureThreads,
  yesFutures,
} from '@/features/polkamarkt/lib/futures';
import type { BuyQuote, MarketState } from '@/lib/substrate/sdk/polkamarkt';

describe('possible futures', () => {
  it.each([
    [60, 60],
    [59.86, 60],
    [0, 0],
    [100, 100],
    // Possible but unlikely is not the same as impossible.
    [0.01, 1],
    [99.99, 99],
  ])('turns a %s%% chance into %s of 100 futures', (probability, count) => {
    expect(yesFutures(probability)).toBe(count);
  });

  it.each([undefined, Number.NaN, Number.POSITIVE_INFINITY, -1, 101])('leaves the chance %s unknown', (probability) => {
    expect(yesFutures(probability)).toBeUndefined();
    const threads = futureThreads({ probability, count: 10, width: 100, height: 50 });
    expect(threads.every(({ outcome }) => outcome === undefined)).toBe(true);
  });

  it('lands every future inside its own outcome', () => {
    for (let index = 0; index < FUTURE_COUNT; index += 1) {
      const { y, outcome } = futureEnd(index, FUTURE_COUNT, 60);
      expect(outcome).toBe(index < 60 ? 'YES' : 'NO');
      expect(Math.abs(y - (outcome === 'YES' ? YES_PORT : NO_PORT))).toBeLessThanOrEqual(PORT_SPREAD / 2);
    }
  });

  it('draws the same finite paths on every visit', () => {
    const options = { probability: 60, count: 20, width: 200, height: 100, startX: 12 };
    const threads = futureThreads(options);
    expect(threads).toEqual(futureThreads(options));
    expect(threads.filter(({ outcome }) => outcome === 'YES')).toHaveLength(12);
    for (const { path } of threads) {
      expect(path).toMatch(/^M12\.0 /);
      expect(path).toMatch(/L200\.0 [\d.]+$/);
      expect(path).not.toMatch(/NaN|Infinity/);
    }
    expect(futureSeed(3, 1)).toBe(futureSeed(3, 1));
    expect(futureSeed(3, 1)).not.toBe(futureSeed(4, 1));
  });

  it('stays still for reduced motion, data saving and small devices', () => {
    const able = { reducedMotion: false, hardwareConcurrency: 8, deviceMemory: 8 };
    expect(canAnimateFutures(able)).toBe(true);
    // Browsers that do not say how strong the device is are not held back.
    expect(canAnimateFutures({ reducedMotion: false })).toBe(true);
    expect(canAnimateFutures({ ...able, reducedMotion: true })).toBe(false);
    expect(canAnimateFutures({ ...able, saveData: true })).toBe(false);
    expect(canAnimateFutures({ ...able, hardwareConcurrency: 2 })).toBe(false);
    expect(canAnimateFutures({ ...able, deviceMemory: 2 })).toBe(false);
  });
});

describe('payout estimate', () => {
  const state = {
    marketId: 42,
    virtualDepth: '100000000000000000000',
    dpmCollateral: '100000000000000000000',
    realYesShares: '26000000000000000000',
    realNoShares: '74000000000000000000',
  } as MarketState;
  const quote = {
    marketId: 42,
    outcome: 'Yes',
    collateralIn: '1000000000000000000',
    pricingCollateral: '990000000000000000',
    feeAmount: '10000000000000000',
    sharesOut: '2000000000000000000',
  } as BuyQuote;

  it('divides the market, this purchase included, between the winning shares and rounds down', () => {
    // (100 + 0.99) * 2 / (26 + 2) and (100 + 0.99) * 2 / (74 + 2), to the last codec digit.
    expect(estimateWinningPayout(state, quote)).toBe('7213571428571428571');
    expect(estimateWinningPayout(state, { ...quote, outcome: 'No' })).toBe('2657631578947368421');
  });

  it('reads the hexadecimal numbers of the typed RPC like the decimal ones of the raw RPC', () => {
    const hex = (value: string) => `0x${BigInt(value).toString(16).padStart(32, '0')}`;
    const typed = {
      ...state,
      virtualDepth: hex(state.virtualDepth),
      dpmCollateral: hex(state.dpmCollateral),
      realYesShares: hex(state.realYesShares),
    };
    expect(estimateWinningPayout(typed, quote)).toBe(estimateWinningPayout(state, quote));
  });

  it('pays the first buyer the whole market', () => {
    const empty = { ...state, realYesShares: '0' } as MarketState;
    expect(estimateWinningPayout(empty, quote)).toBe('100990000000000000000');
  });

  it.each([
    ['no state', null, quote],
    ['no quote', state, null],
    ['another market', { ...state, marketId: 41 }, quote],
    ['a state the node did not return', { ...state, virtualDepth: '0' }, quote],
    ['a malformed pool', { ...state, dpmCollateral: '1.5' }, quote],
    ['malformed shares', { ...state, realYesShares: '-1' }, quote],
    ['an empty hexadecimal number', { ...state, realYesShares: '0x' }, quote],
    ['no shares received', state, { ...quote, sharesOut: '0' }],
  ])('gives no figure for %s', (_, badState, badQuote) => {
    expect(estimateWinningPayout(badState as MarketState | null, badQuote as BuyQuote | null)).toBeNull();
  });
});

describe('amount field', () => {
  it.each([
    ['1', '0.000000000000000001'],
    ['1000000000000000000', '1'],
    ['1500000000000000000', '1.5'],
    ['12345678901234567890123', '12345.678901234567890123'],
    ['0', '0'],
  ])('writes %s as %s and reads it back unchanged', (codec, text) => {
    expect(codecToAmountInput(codec)).toBe(text);
    expect(parsePolkamarktAmount(text)).toBe(codec);
  });
});

describe('market dates', () => {
  const date = new Date(2027, 0, 16, 21, 5);

  it('follows the language of the app and not of the computer', () => {
    expect(formatMarketDay(date, 'en')).toBe('Jan 16, 2027');
    expect(formatMarketDay(date, 'de')).toBe('16.01.2027');
    expect(formatMarketDay(date, 'zh_CN')).toBe(formatMarketDay(date, 'zh-CN'));
    expect(formatMarketTime(date, 'en')).toMatch(/^Jan 16, 2027, 9:05\sPM GMT/);
    // Akkadian and Egyptian have no date support in browsers.
    expect(marketDateLocale('akk')).toBe('en');
    expect(marketDateLocale('egy')).toBe('en');
    expect(marketDateLocale(undefined)).toBe('en');
    expect(marketDateLocale('not a language')).toBe('en');
  });

  it('counts the time left in fitting units and stops at the end', () => {
    const now = date.getTime();
    const hour = 3_600_000;
    const left = (hours: number) => formatTimeLeft(new Date(now + hours * hour), 'en', now);
    expect(left(0.1)).toBe('in 1 hour');
    expect(left(30)).toBe('in 30 hours');
    expect(left(24 * 22)).toBe('in 22 days');
    expect(left(24 * 365)).toBe('in 12 months');
    expect(left(0)).toBe('');
    expect(left(-5)).toBe('');
  });

  it('shows nothing for a missing or invalid date', () => {
    for (const bad of [undefined, new Date('invalid')]) {
      expect(formatMarketDay(bad, 'en')).toBe('');
      expect(formatMarketTime(bad, 'en')).toBe('');
      expect(formatTimeLeft(bad, 'en')).toBe('');
    }
  });
});

describe('market result', () => {
  it('draws the result once it is known and the chance until then', () => {
    expect(resolvedOutcome({ resolutionOutcome: 'Yes' })).toBe('YES');
    expect(resolvedOutcome({ resolutionOutcome: ' no ' })).toBe('NO');
    expect(resolvedOutcome({ resolutionOutcome: 'Cancelled' })).toBeUndefined();
    expect(resolvedOutcome(undefined)).toBeUndefined();
    expect(drawnProbability({ resolutionOutcome: 'YES', probability: 30 })).toBe(100);
    expect(drawnProbability({ resolutionOutcome: 'NO', probability: 30 })).toBe(0);
    expect(drawnProbability({ probability: 30 })).toBe(30);
    expect(drawnProbability(undefined)).toBeUndefined();
  });
});
