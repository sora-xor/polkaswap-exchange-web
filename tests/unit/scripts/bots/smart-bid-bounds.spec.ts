// @vitest-environment node
/** Verify that transporting any historic two-hour move stays within codec range on these panels. */
import { expect, it } from 'vitest';
import early from '../../../fixtures/bot-trading/xorDaiSmartTiming20261216.json';
import middle from '../../../fixtures/bot-trading/xorDaiSmartSix20261216.json';
import fourth from '../../../fixtures/bot-trading/xorDaiSmartEight20261216.json';
import { smartIntrahour } from '../../../../scripts/bots/smart-intrahour';
import {
  comparisonPanels,
  smartNineForwardObservation,
  smartTenForwardObservation,
} from '../../../../scripts/bots/super-smart-compare';

it('bounds every transported reserve for the frozen hourly and intrahour inputs', () => {
  const { older, recent } = comparisonPanels('smart-ten-forward');
  const { pools } = smartIntrahour(
    15,
    early.quarter,
    middle.quarter,
    fourth.quarter,
    smartNineForwardObservation().quarter,
    smartTenForwardObservation().quarter
  );
  const end = Date.UTC(2026, 11, 16, 6);
  expect(recent.timestamps.at(-1)).toBe(end);
  const entries = [...pools.values()];
  expect(Math.max(...pools.keys())).toBe(end);
  for (const [i, name] of (['xorReserves', 'tokenReserves'] as const).entries()) {
    const values = [...older[name], ...recent[name], ...entries.map((p) => p[i])];
    const low = values.reduce((a, b) => (a < b ? a : b));
    const high = values.reduce((a, b) => (a > b ? a : b));
    expect((low * low) / high).toBeGreaterThan(1n);
    expect((high * high) / low).toBeLessThan(1n << 128n);
  }
});
