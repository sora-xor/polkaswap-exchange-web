// @vitest-environment node
/** Single-sale reversals must reproduce the original account before the intervention. */
import { execFileSync } from 'node:child_process';
import { readFileSync, rmSync } from 'node:fs';
import { it, expect } from 'vitest';
import { summarizeForks } from '../../../../scripts/bots/smart-survival-forks';
import { createSizingSnapshot } from '../../../../scripts/bots/smart-sizing-snapshot';

const saving = {
  at: 0,
  cashDeltaXor: '0.1',
  markedDeltaXor: '0.1',
  drawdownDeltaBps: 0,
  failureDelta: -1,
  openDelta: 0,
  closedDelta: 0,
  exposedDeltaHours: -1,
};
it('requires gains without additional failure exposure, drawdown or lost sales on the same fork', () => {
  const sample = [
    saving,
    saving,
    { ...saving, markedDeltaXor: '-0.000000000000000001' },
    { ...saving, openDelta: 1 },
    { ...saving, closedDelta: -1 },
    { ...saving, drawdownDeltaBps: 1 },
    { ...saving, exposedDeltaHours: 1 },
    { ...saving, cashDeltaXor: '0' },
    { ...saving, failureDelta: 0 },
  ];
  expect(summarizeForks(sample)).toMatchObject({
    decisions: 9,
    quoteHours: 1,
    jointImprovement: 2,
    jointHours: 1,
    lostRound: 1,
    moreOpen: 1,
    worseDrawdown: 1,
  });
});
it('independently reproduces every single-sale branch and original grants from Screen', () => {
  const cwd = createSizingSnapshot();
  try {
    const data = execFileSync(process.execPath, ['--import', 'tsx', 'scripts/bots/smart-survival-forks.ts'], {
      cwd,
      encoding: 'utf8',
      maxBuffer: 4 * 1024 * 1024,
    });
    expect(data).toEqual(readFileSync('docs/reports/smart-survival/forks.json', 'utf8'));
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}, 240000);
