// @vitest-environment node
/** Independently reconstruct historical thresholds and keep subsequent sales separate. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { it } from 'vitest';
import { quoteSensitivity, verifyCoverage } from '../../../../scripts/bots/smart-margin-coverage';

it('rechecks every adjacent reserve and counts only the corresponding historical quote hours', () => {
  const original = { q: 100n, held: 10n };
  const smaller = { q: 90n, held: 9n };
  const costs = { buyFee: 2n, sellFee: 3n, buyRate: 0n, sellRate: 0n, slip: 5n * 10n ** 17n };
  const books = Array.from({ length: 503 }, () => ({ x: 4280n, t: 381n }));
  assert.deepEqual(verifyCoverage(books, original, smaller, costs, 2n), {
    pairs: 502,
    lost: 502,
    raised: 502,
    extraFeeSpan: 0,
  });
  assert.deepEqual(verifyCoverage(books, original, undefined, costs, 1n), {
    pairs: 502,
    lost: 0,
    raised: 0,
    extraFeeSpan: 0,
  });
  assert.throws(() => verifyCoverage(books.slice(1), original, smaller, costs, 2n));
  assert.throws(() => verifyCoverage(books, original, smaller, { ...costs, slip: 0n }, 1n));
});

it('removes every copy of one quote jointly while retaining unaltered and refused launches', () => {
  const u = 10n ** 18n;
  const rows = [
    { quoteUtc: 'a', delta: 6n * u },
    { quoteUtc: 'a', delta: 2n * u },
    { quoteUtc: 'b', delta: -3n * u },
    { delta: 0n },
  ];
  const result = quoteSensitivity(5, rows);
  assert.equal(result.meanCashDeltaXor, '1');
  assert.deepEqual(result.withoutQuote, [
    { quoteUtc: 'a', removed: 2, cashDeltaXor: '8', remainingMeanDeltaXor: '-1' },
    { quoteUtc: 'b', removed: 1, cashDeltaXor: '-3', remainingMeanDeltaXor: '2' },
  ]);
  assert.equal(quoteSensitivity(2, rows.slice(0, 2)).withoutQuote[0].remainingMeanDeltaXor, null);
  assert.throws(() => quoteSensitivity(2, rows));
});

it('verifies every logged comparison on both primary delay paths and the immediate path', () => {
  const stdout = execFileSync(process.execPath, ['--import', 'tsx', 'scripts/bots/smart-margin-coverage.ts'], {
    encoding: 'utf8',
  });
  assert.equal(stdout, readFileSync('docs/reports/smart-margin/coverage.json', 'utf8'));
}, 120000);

it('matches the independent failed-bid and cash totals for both delayed calendars and immediate fills', () => {
  const root = 'docs/reports/smart-margin/';
  const rows = JSON.parse(readFileSync(root + 'coverage.json', 'utf8')) as ReturnType<
    typeof import('../../../../scripts/bots/smart-margin-coverage').marginCoverage
  >;
  const score = JSON.parse(readFileSync(root + 'scorecard.json', 'utf8')).latency.rows;
  const paired = JSON.parse(readFileSync(root + 'comparison.json', 'utf8')).latency.rows;
  for (const { scenario, bidInterval, sensitivity } of rows) {
    const match = (r: { scenario: string; daily: boolean }) => r.scenario === scenario && r.daily;
    assert.equal(sensitivity.meanCashDeltaXor, paired.find(match).delta.cash.meanXor);
    assert.equal(bidInterval.failedBids.length, score.find(match).candidate.failedFirst);
    assert.equal(new Set(bidInterval.failedBids.map((f) => f.quoteUtc)).size, score.find(match).candidate.failedHours);
    assert.equal(bidInterval.lowXor, '1.00020612589707326');
    assert.equal(bidInterval.highXor, '3');
  }
});
