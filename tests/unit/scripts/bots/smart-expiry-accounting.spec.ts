// @vitest-environment node
/** A paid failure must affect just one fee bucket. */
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { cashReport, positionCash } from '../../../../scripts/bots/smart-expiry-accounting';
import { units } from '../../../../scripts/bots/smart-validation-replay';

it('partitions mixed accounts before and after selling the final position', () => {
  const t: Parameters<typeof positionCash>[0] = {
    arm: 'expiry',
    phase: 0,
    panel: 'older',
    scenario: 'direct',
    startMs: 0,
    events: [],
    fills: [],
    failed: [],
    heldDai: '0',
  };
  const sign = (side: 'buy' | 'sell', failed = false) => {
    const at = (t.events.length + 1) * 3600000;
    const input = side === 'buy' ? '1' : '10',
      output = side === 'buy' ? '10' : '1.5';
    const receipt = { side, quotedAt: at, timestamp: at, fee: '0.1' };
    t.events.push({
      side,
      at,
      input: String(units(input)),
      minimum: String(units(output)),
      action: 'submit',
      fee: String(units('0.1')),
    });
    if (failed) t.failed.push({ ...receipt, reason: 'failed' });
    else {
      t.fills.push({ ...receipt, input, output, swapFeeXor: '0.01' });
      t.heldDai = side === 'buy' ? '10' : '0';
    }
  };
  sign('buy', true);
  expect(positionCash(t).unattachedFees).toBe(units('0.1'));
  sign('buy');
  sign('sell', true);
  expect(positionCash(t)).toMatchObject({ openPrincipal: units('1'), openFees: units('0.3'), cash: units('-1.3') });
  sign('sell');
  sign('buy');
  expect(positionCash(t)).toEqual({
    closed: units('0.1'),
    openPrincipal: units('1'),
    openFees: units('0.1'),
    unattachedFees: 0n,
    cash: units('-1'),
  });
});

it('reconciles all major scenarios and both calendars with matched quote exclusions', () => {
  const reports = cashReport();
  expect(reports).toHaveLength(6);
  expect(reports).toEqual(JSON.parse(readFileSync('docs/reports/smart-expiry/accounting.json', 'utf8')));
});
