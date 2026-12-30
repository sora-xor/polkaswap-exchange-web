// @vitest-environment node
/** A paid failure must affect just one fee bucket. */
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { cashReport, positionCash } from '../../../../scripts/bots/smart-regime-accounting';
import { toCodec } from '@/features/bot-trading/amounts';

const units = (s: string) => (s.startsWith('-') ? -BigInt(toCodec(s.slice(1), 18)) : BigInt(toCodec(s, 18)));

it('partitions mixed accounts before and after selling the final position', () => {
  const t: Parameters<typeof positionCash>[0] = {
    arm: 'regime',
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

it('removes a pair with either quote hour and reconciles cash down to a single base unit', () => {
  const paid = '0.000000000000000001';
  const receipt = (arm: string, at: number): Parameters<typeof positionCash>[0] => ({
    arm,
    phase: 0,
    panel: 'older',
    scenario: 'delay',
    startMs: 0,
    events: [{ action: 'submit', side: 'buy', at, input: '1', minimum: '2', fee: '1' }],
    failed: [{ side: 'buy', quotedAt: at, timestamp: at + 3600000, fee: paid, reason: 'slippage' }],
    fills: [],
    heldDai: '0',
  });
  const hours = [0, 7200000].map((at) => new Date(at).toISOString());
  const audit = ['direct', 'delay', 'delayHalf'].flatMap((scenario) =>
    [false, true].map((daily) => {
      const count = Number(scenario === 'delay');
      const side = { cashXor: count ? '-' + paid : '0' };
      return {
        scenario,
        daily,
        scheduled: count + 1,
        accepted: count,
        refused: 1,
        wait: side,
        regime: side,
        cashDeltaXor: '0',
        omitEither: count ? hours.map((hourUtc) => ({ hourUtc, removed: 1, kept: 1, cashDeltaXor: '0' })) : [],
      };
    })
  );
  const read = (path: string) => {
    const files: Record<string, unknown> = {
      'docs/reports/smart-wait/fills.json': [receipt('wait', 0)],
      'docs/reports/smart-regime/fills.json': [receipt('regime', 7200000)],
      'docs/reports/smart-regime/regime-audit.json': audit,
    };
    expect(path in files).toBe(true);
    return JSON.stringify(files[path]);
  };
  const report = cashReport(read);
  expect(report[2].wait.unattachedFees).toBe(paid);
  expect(report[2].regime.cash).toBe('-' + paid);
  expect(report[2].changed).toEqual([]);
  expect(report[3].omitEither.map((o) => [o.hour, o.removed, o.scheduled, o.delta.cash])).toEqual(
    hours.map((hour) => [hour, 1, 1, '0'])
  );
  audit[2].omitEither[0].removed++;
  expect(() => cashReport(read)).toThrow('First bid group mismatch');
});

it('reconciles all major scenarios and both calendars with matched quote exclusions', () => {
  const reports = cashReport();
  expect(reports).toHaveLength(6);
  expect(reports).toEqual(JSON.parse(readFileSync('docs/reports/smart-regime/accounting.json', 'utf8')));
});
