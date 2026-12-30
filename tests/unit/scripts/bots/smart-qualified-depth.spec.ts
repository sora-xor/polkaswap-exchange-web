// @vitest-environment node
/** Reconcile the delayed depth sweep with both scored endpoints and its archived XOR results. */
import { execFileSync } from 'node:child_process';
import { readFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';
import type { qualifiedDepthStress } from '../../../../scripts/bots/smart-qualified-depth';
import { createSizingSnapshot } from '../../../../scripts/bots/smart-sizing-snapshot';

it('replays only admitted reductions with fixed signed amounts at every delayed sale depth', () => {
  const dir = resolve('docs/reports/smart-qualified');
  const cwd = createSizingSnapshot();
  try {
    const result = execFileSync(process.execPath, ['--import', 'tsx', 'scripts/bots/smart-qualified-depth.ts', dir], {
      cwd,
      encoding: 'utf8',
      maxBuffer: 8 * 1024 * 1024,
    });
    expect(result).toBe(readFileSync(dir + '/depth.json', 'utf8'));
    const trials: ReturnType<typeof qualifiedDepthStress> = JSON.parse(result);
    expect(trials.length).toBeGreaterThan(0);
    for (const trial of trials)
      expect(trial.rows.map((r) => r.depth)).toEqual(Array.from({ length: 91 }, (_, i) => i + 10));
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}, 240000);
