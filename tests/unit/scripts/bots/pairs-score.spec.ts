import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  EXPECTED,
  LOCK,
  LOCKED,
  SEALED_FROM,
  assertComplete,
  changedFiles,
  digest,
  fetchedFiles,
  heightAt,
  hourBlocks,
  missingBlocks,
  scorePair,
  sealedSessions,
  verdict,
} from '../../../../scripts/bots/pairs-score';
import type { PairRow } from '../../../../scripts/bots/pairs-collect';
import { oldSmartMarket, oldSmartSessions } from '../../../../scripts/bots/pairs-old-smart';
import { HOUR, buildSeries } from '../../../../scripts/bots/pairs-study';

const E18 = 10n ** 18n;
/** Made-up rows: the hourly state and the two states after it. Prices are percent of the usual one. */
function market(prices: Record<number, number>, hours: number, minutes = [0, 1, 2], before = 60): PairRow[] {
  const rows: PairRow[] = [];
  for (let hour = -before; hour < hours; hour++)
    for (const minute of minutes) {
      const token = (480n * E18 * 100n) / BigInt(prices[hour] ?? 100);
      rows.push({
        height: 28_000_000 + (hour + before) * 600 + minute * 10,
        hash: '0x',
        timestamp: SEALED_FROM + hour * HOUR + minute * 60_000,
        denominator: '1',
        pools: { 'XOR/DAI': [(120n * E18).toString(), token.toString()] },
      } as unknown as PairRow);
    }
  return rows;
}

describe('pair score', () => {
  it('preserves the frozen replay source without reading sealed prices or scoring again', () => {
    const lock = JSON.parse(readFileSync(LOCK, 'utf8'));
    const replay = readFileSync('docs/reports/smart-pairs/sources/quant-loop.ts.txt', 'utf8');
    expect(digest(replay)).toBe(lock['src/features/bot-trading/quant-loop.ts']);
    const studio = readFileSync('docs/reports/smart-viability/sources/quant-studio.ts.txt', 'utf8');
    expect(digest(studio)).toBe(lock['src/features/bot-trading/quant-studio.ts']);
    const quotes = readFileSync('docs/reports/smart-pairs/sources/quote-target.ts.txt', 'utf8');
    expect(digest(quotes)).toBe(lock['src/features/bot-trading/quote-target.ts']);
  });

  it('names every locked file that changed', () => {
    const files = Object.fromEntries(LOCKED.map((path) => [path, `text of ${path}`]));
    const lock = Object.fromEntries(LOCKED.map((path) => [path, digest(files[path])]));
    expect(changedFiles(lock, (path) => files[path])).toEqual([]);
    files[LOCKED[1]] += ' ';
    expect(changedFiles(lock, (path) => files[path])).toEqual([LOCKED[1]]);
    expect(changedFiles({}, (path) => files[path])).toEqual(LOCKED);
  });

  it('starts sessions only inside the sealed period, with an average before the first', () => {
    const series = buildSeries(market({}, 385), 'XOR/DAI');
    expect(sealedSessions(series, 24)).toHaveLength(3);
    expect(sealedSessions(series, 336)).toHaveLength(1);
    expect(() => sealedSessions(series, 24, SEALED_FROM - 24 * HOUR)).toThrow('Not enough closes');
  });

  it('estimates the block of a time from the blocks around it, whatever the block time is', () => {
    const rows = [0, 150, 300].map((height) => ({ height, timestamp: height * 7_200 }));
    expect(heightAt(rows, 60 * 7_200)).toBe(60);
    expect(heightAt(rows, 60 * 7_200 + 7_199)).toBe(60);
    expect(heightAt(rows, -1)).toBeUndefined();
    expect(heightAt(rows, 300 * 7_200)).toBeUndefined();
  });

  it('asks for a block at every hour whose close is old, and for none twice', () => {
    const chain = (height: number) => ({ height, timestamp: SEALED_FROM + (height - 100) * 7_200 });
    const rows = Array.from({ length: 20 }, (_, i) => chain(i * 150));
    const wanted = hourBlocks(rows, SEALED_FROM, SEALED_FROM + 3 * HOUR);
    // Block 600 is one of the known rows.
    expect(wanted).toEqual([100, 1_100, 1_600]);
    const read = [...rows, ...wanted.map(chain)].sort((a, b) => a.height - b.height);
    expect(hourBlocks(read, SEALED_FROM, SEALED_FROM + 3 * HOUR)).toEqual([]);
  });

  it('asks for the blocks after a decision that were not read, and for no others', () => {
    const rows = market({ 100: 75 }, 340, [0]);
    const series = buildSeries(rows, 'XOR/DAI');
    const base = 28_000_000 + 160 * 600;
    expect(missingBlocks(rows, series, sealedSessions(series, 336))).toEqual([11, 21, 31, 41].map((n) => base + n));
    expect(scorePair(market({ 100: 75 }, 340), 'XOR/DAI').missing).toEqual([]);
  });

  it('asks for closer blocks when a quote came minutes later than the bot would ask for it', () => {
    // The states lie 5 and 8 minutes after the hour. The order still counts, but only until closer ones are read.
    const rows = market({ 100: 75 }, 340, [0, 5, 8]);
    const score = scorePair(rows, 'XOR/DAI');
    expect(score.late).toBe(0);
    expect(score.trades[0]).toMatchObject({ side: 'buy' });
    expect(score.missing.length).toBeGreaterThan(0);
    const old = oldSmartSessions(buildSeries(market({ 100: 60 }, 340, [0, 5, 8], 172), 'XOR/DAI'), 172, 336);
    expect(old.late).toEqual([]);
    expect(old.slow).toContain(272);
  });

  it('records the hash of what it fetched, or that nothing was needed', () => {
    const [hours, trades] = Object.keys(fetchedFiles(() => false));
    expect([hours, trades]).toEqual([
      expect.stringContaining('validation-hours.ndjson'),
      expect.stringContaining('validation-trades.ndjson'),
    ]);
    expect(
      fetchedFiles(
        (path) => path === hours,
        () => 'rows'
      )
    ).toEqual({ [hours]: digest('rows'), [trades]: null });
  });

  it('places no order while the chain stands still, and says so', () => {
    // The chain makes no block between the close of hour 100 and 20 minutes later.
    const rows = market({ 100: 75, 101: 75 }, 340).map((row) => {
      const late = row.timestamp > SEALED_FROM + 100 * HOUR && row.timestamp < SEALED_FROM + 101 * HOUR;
      return late ? { ...row, timestamp: row.timestamp + 20 * 60_000 } : row;
    });
    const score = scorePair(rows, 'XOR/DAI');
    expect(score.late).toBeGreaterThan(0);
    expect(score.trades[0]).toMatchObject({
      side: 'buy',
      at: new Date(SEALED_FROM + 101 * HOUR + 120_000).toISOString(),
    });
    const old = oldSmartSessions(buildSeries(market({ 100: 60 }, 340, [0], 172), 'XOR/DAI'), 172, 336);
    expect(old).toMatchObject({ late: expect.arrayContaining([272]), table: { trades: 0 } });
  });

  it('refuses a result from fewer sessions than the period holds', () => {
    expect(() => assertComplete(EXPECTED)).not.toThrow();
    expect(() => assertComplete({ daily: 0, separate: 0 })).toThrow('Data are missing');
    expect(() => assertComplete({ ...EXPECTED, daily: 24 })).toThrow('Data are missing');
  });

  it('passes a pair only for a gain without a large single loss, and never without a trade', () => {
    expect(verdict({ mean: 0.1, worst: -1, buys: 2 })).toBe('pass');
    expect(verdict({ mean: 0.1, worst: -2.01, buys: 2 })).toBe('fail');
    expect(verdict({ mean: 0, worst: 0, buys: 2 })).toBe('fail');
    expect(verdict({ mean: 0, worst: 0, buys: 0 })).toBe('untested');
  });

  it('scores a recovery as a gain and a fall without one as a loss', () => {
    const up = scorePair(market({ 100: 75 }, 340), 'XOR/DAI');
    expect(up).toMatchObject({ verdict: 'pass', missingHours: 0, late: 0 });
    expect(up.trades.map(({ side }) => side)).toEqual(['buy', 'sell']);
    expect(up.purchases).toBe(1);
    const fall = Object.fromEntries(Array.from({ length: 240 }, (_, i) => [100 + i, i ? 40 : 75]));
    expect(scorePair(market(fall, 340), 'XOR/DAI').verdict).toBe('fail');
    expect(scorePair(market({}, 340), 'XOR/DAI').verdict).toBe('untested');
  });

  it('replays the old rule on the same states and reports the blocks it lacks', () => {
    const quiet = buildSeries(market({}, 340, [0, 1, 2], 172), 'XOR/DAI');
    expect(oldSmartSessions(quiet, 172, 336)).toMatchObject({
      late: [],
      table: { sessions: 1, mean: 0, worst: 0, down: 0, trades: 0 },
    });
    expect(() => oldSmartSessions(quiet, 100, 336)).toThrow('Not enough closes');
    const dip = { 100: 60, 101: 60, 102: 60 };
    const read = oldSmartSessions(buildSeries(market(dip, 340, [0, 1, 2], 172), 'XOR/DAI'), 172, 336);
    expect(read.table.trades).toBeGreaterThan(0);
    expect(read.late).toEqual([]);
    const unread = oldSmartSessions(buildSeries(market(dip, 340, [0], 172), 'XOR/DAI'), 172, 336);
    expect(unread.late.length).toBeGreaterThan(0);
  });

  it('keeps the last known state through a missing hour for the old rule', () => {
    const rows = market({ 5: 90 }, 10, [0]).filter(({ timestamp }) => timestamp !== SEALED_FROM + 6 * HOUR);
    const { closeUnits, timestamps } = oldSmartMarket(buildSeries(rows, 'XOR/DAI'));
    expect(closeUnits[66]).toBe(closeUnits[65]);
    expect(closeUnits[67]).not.toBe(closeUnits[65]);
    expect(timestamps[66] - timestamps[65]).toBe(HOUR);
  });
});
