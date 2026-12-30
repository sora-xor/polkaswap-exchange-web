// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { describe, expect, it, vi } from 'vitest';
import { executionResult, executionStudy } from '../../../../scripts/bots/smart-execution';
import { executionSources } from '../../../../scripts/bots/smart-execution-ledger';
import { comparisonPanels, smartTenForwardObservation } from '../../../../scripts/bots/super-smart-compare';
import { replayQuantCandidate } from '@/features/bot-trading/quant-loop';
import { HOURS, validationCandidate } from '../../../../scripts/bots/smart-validation-replay';

vi.unmock('@/lib/substrate/sdk/assets/consts');

describe('isolated Smart execution study', () => {
  it('charges failed attempts, rejects inconsistent receipts and keeps settled XOR separate', () => {
    const { recent } = comparisonPanels('smart-ten-forward');
    const n = recent.timestamps.length;
    const replay = replayQuantCandidate(
      recent,
      validationCandidate('smart-v22'),
      n - HOURS,
      n,
      { ...smartTenForwardObservation().fees, slippagePercent: '0.5' },
      undefined,
      { production: { grantHours: HOURS, quoteMinute: 0, inclusionMinutes: 60 }, impactLimit: 5n }
    );
    expect(executionResult(replay)).toMatchObject({
      fees: 318343355971596351n,
      cash: 366533146498499443n,
      failures: 1,
    });
    expect(() => executionResult({ ...replay, failedFeesXor: '0' })).toThrow();
    expect(() => executionResult({ ...replay, failedSwaps: 2 })).toThrow();
  });
  it('cannot overwrite an existing study', () => {
    const dir = mkdtempSync(join(tmpdir(), 'smart-no-replace-'));
    try {
      expect(() => executionStudy(dir)).toThrow(/EEXIST/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  it('uses only available observations, including the first receipt and first week of shocked grants', () => {
    expect(
      execFileSync(
        process.execPath,
        ['--import', 'tsx', 'tests/unit/scripts/bots/fixtures/smart-execution-causality.ts'],
        { encoding: 'utf8' }
      )
    ).toBe('');
  }, 20000);
  it('reproduces both historical experiments, control ledger, trade receipts and predeclared results', () => {
    const dir = mkdtempSync(join(tmpdir(), 'smart-reproduce-'));
    try {
      const out = join(dir, 'checked');
      const before = executionSources();
      execFileSync(process.execPath, ['--import', 'tsx', 'scripts/bots/smart-execution.ts', out], {
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: 210000,
      });
      expect(executionSources()).toEqual(before);
      for (const name of ['summary.json', 'initial.json', 'fills.json', 'grants.csv']) {
        const actual = readFileSync(join(out, name));
        expect(actual.equals(readFileSync(join('docs/reports/smart-execution', name))), name).toBe(true);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 240000);
});
