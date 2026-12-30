// @vitest-environment node
/** Reconcile vetoed quotes and newly active starts without counting repeated hours as independent. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { it } from 'vitest';
import { idleAudit, idleSummary } from '../../../../scripts/bots/smart-tempo-idle';

it('separates unavailable bids, vetoes, activations and overlapping starts', () => {
  const fail = { at: 100, received: null, fills: false, full: false, half: false };
  const fill = { at: 200, received: '88', fills: true, full: true, half: false };
  const rows = idleSummary([
    { before: 'idle', after: 'idle', deferred: [] },
    { before: 'failed', after: 'idle', deferred: [fail, fill] },
    { before: 'idle', after: 'idle', deferred: [fail] },
    { before: 'idle', after: 'failed', deferred: [fill] },
    { before: 'idle', after: 'filled', deferred: [] },
  ]);
  assert.deepEqual(rows, {
    previousIdle: 4,
    activated: 2,
    firstFilled: 1,
    firstFailed: 1,
    newlyIdle: 1,
    idle: 3,
    noEligibleOffer: 1,
    vetoedOffers: 3,
    distinctQuoteHours: 2,
    possibleDelayedBuy: 1,
    possibleFullExit: 1,
    possibleHalfExit: 0,
  });
});

it('matches the frozen starts and every independently reconstructed veto', () => {
  const dir = 'docs/reports/smart-tempo/';
  const report = idleAudit();
  assert.deepEqual(report, JSON.parse(readFileSync(dir + 'idle.json', 'utf8')));
  const paired = JSON.parse(readFileSync(dir + 'scorecard.json', 'utf8')).arrival.rows;
  for (const daily of [false, true]) {
    const { baseline, candidate } = paired.find(
      (r: { daily: boolean; scenario: string }) => r.daily === daily && r.scenario === 'delay'
    );
    const result = daily ? report.daily : report.primary;
    assert.equal(result.previousIdle, baseline.idle);
    assert.equal(result.idle, candidate.idle);
    assert.equal(result.idle, result.previousIdle - result.activated + result.newlyIdle);
    assert.equal(result.activated, result.firstFilled + result.firstFailed);
    assert(result.possibleDelayedBuy <= result.idle - result.noEligibleOffer);
    assert(
      result.possibleFullExit <= result.possibleDelayedBuy && result.possibleHalfExit <= result.possibleDelayedBuy
    );
  }
});
