/** Count reviews independently of the real five-cohort CSV comparisons in smart-depth-sweep. */
import { expect, it, vi } from 'vitest';
import { prepareDepthSweepCommand } from '../../../../scripts/bots/smart-depth-sweep';
import { launchReview } from '../../../../scripts/bots/super-smart-forward';
import { replayQuantCandidate } from '@/features/bot-trading/quant-loop';

vi.mock('../../../../scripts/bots/super-smart-compare', () => ({
  comparisonPanels: () => ({
    older: { timestamps: new Array(502 + 336 + 116 * 24) },
    recent: { timestamps: [] },
  }),
  smartTenForwardObservation: () => ({ fees: {} }),
}));
vi.mock('../../../../scripts/bots/super-smart-forward', () => ({
  grantPolicies: {
    eighteen: ['smart-v16', 'smart-v17', 'smart-v18'],
    'twenty-two': ['smart-v20', 'smart-v21', 'smart-v22'],
  },
  launchReview: vi.fn(() => ({ impacts: ['0', '0'], impactLimit: '1' })),
  outcome: () => ({ cashChangeXor: '0', heldDai: '0', losingTrips: 0, cashLoss: false }),
}));
vi.mock('@/features/bot-trading/quant-studio', () => ({
  defaultStudioState: () => ({}),
  studioCandidate: () => ({}),
  STUDIO_SMART_RECIPE: 'smart',
}));
vi.mock('@/features/bot-trading/quant-loop', () => ({
  prefixSums: () => [],
  replayQuantCandidate: vi.fn(() => ({ drawdownPercent: '0', trades: 0 })),
}));

it('reuses only matching launch reviews and still calculates every sale ledger', () => {
  const run = prepareDepthSweepCommand('eighteen');
  expect(launchReview).toHaveBeenCalledTimes(234);
  expect(replayQuantCandidate).not.toHaveBeenCalled();
  for (const depth of ['14', '49']) {
    expect(run(['--eighteen', depth, depth])).toContain(`${depth},smart-v18,117,`);
  }
  expect(launchReview).toHaveBeenCalledTimes(234);
  expect(replayQuantCandidate).toHaveBeenCalledTimes(468);
  expect(run(['14', '14'])).toContain('14,smart-v22,117,');
  expect(launchReview).toHaveBeenCalledTimes(468);
  expect(replayQuantCandidate).toHaveBeenCalledTimes(702);
  expect(() => run(['--eighteen', '49', '14'])).toThrow(/depths/);
  expect(replayQuantCandidate).toHaveBeenCalledTimes(702);
});
