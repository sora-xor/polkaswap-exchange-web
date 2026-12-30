// @vitest-environment node
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import initial from '../../../../docs/reports/bots-smart-v22-forward-initial.json';
import plan from '../../../../docs/reports/bots-smart-v22-forward-manifest.json';
import {
  finalHoldoutCommand,
  holdoutGrants,
  validateHoldoutReceipt,
  writeHoldoutOnce,
} from '../../../../scripts/bots/smart-validation-holdout';

const hour = 3_600_000;
const grant = 336;
const tempDirs: string[] = [];
type Windows = Parameters<typeof holdoutGrants>[1];

/** Create a new output directory per test, never sharing the actual forward study. */
function outputPath() {
  const dir = mkdtempSync(join(tmpdir(), 'smart-holdout-test-'));
  tempDirs.push(dir);
  return join(dir, 'report.json');
}

afterEach(() => {
  vi.restoreAllMocks();
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** Generate made-up page IDs for all hours after the publicly pinned six warmup hashes. */
function receiptFixture() {
  const newPages = Array.from({ length: 7 }, (_, index) =>
    createHash('sha256')
      .update('synthetic' + index)
      .digest('hex')
  );
  const sources = [...initial.sources, ...newPages];
  const evidenceSha256 = createHash('sha256')
    .update(JSON.stringify({ manifestSha256: initial.manifestSha256, sources }))
    .digest('hex');
  return { ...initial, sources, evidenceSha256, warmupHours: 502, scoredHoursAvailable: 672, missingHours: 0 };
}

/** Simulate a refused v21 launch and distinct fee-net outcomes for prefixes, full grants and stress scenarios. */
function windowFixture(): Windows {
  return [168, grant, 168, grant].map((hours, index) => {
    const firstClose = plan.firstScoredClose + Math.floor(index / 2) * grant * hour;
    const reviews = Object.keys(plan.costs).flatMap((cost) =>
      plan.candidates.map(({ quotePolicy: policy }) =>
        policy === 'smart-v21' && cost === 'ordinary'
          ? { cost, policy, rejection: 'impact-limit' }
          : { cost, policy, impactLimit: '5' }
      )
    );
    return {
      firstClose,
      lastClose: firstClose + (hours - 1) * hour,
      expiresAt: firstClose + grant * hour,
      hours,
      reviews,
      outcomes: reviews
        .flatMap((review) =>
          review.rejection
            ? []
            : plan.scenarios.map(({ name, ...scenario }) => ({
                ...review,
                ...scenario,
                scenario: name,
                cashChangeXor:
                  hours === grant && name === 'direct' && review.cost === 'ordinary' ? '-0.000000000000000001' : '1',
                markedChangeXor: '0.123456789123456789',
              }))
        )
        .reverse(),
    };
  });
}

describe('sealed Smart v22 forward study', () => {
  it('rejects early scores before touching the given file, or attempts to override the clock or evidence', () => {
    vi.spyOn(Date, 'now').mockReturnValue(plan.lastScoredClose - 1);
    const args = ['--receipt', 'nonexistent', '--evidence-sha256', 'a'.repeat(64)];
    expect(() => finalHoldoutCommand(args)).toThrow('Holdout sealed');
    expect(() => finalHoldoutCommand([...args, '--now'])).toThrow('Expected --receipt');
    expect(() => finalHoldoutCommand(args.slice(0, 2))).toThrow('Expected --receipt');
  });

  it('refuses a partial receipt even at the final close', () => {
    vi.spyOn(Date, 'now').mockReturnValue(plan.lastScoredClose);
    const path = outputPath();
    writeFileSync(path, JSON.stringify(initial));
    expect(() => finalHoldoutCommand(['--receipt', path, '--evidence-sha256', initial.evidenceSha256])).toThrow(
      'Incomplete page count'
    );
  });

  it('binds the warmup prefix and every ordered page to an independently supplied digest', () => {
    const complete = receiptFixture();
    const verify = () => validateHoldoutReceipt(complete, complete.evidenceSha256);
    expect(verify()).toEqual(complete);
    expect(() => validateHoldoutReceipt(complete, initial.evidenceSha256)).toThrow('Unreviewed');
    complete.sources.push(complete.sources[6]);
    expect(verify).toThrow('Invalid page hashes');
    complete.sources.pop();
    [complete.sources[6], complete.sources[7]] = [complete.sources[7], complete.sources[6]];
    expect(verify).toThrow('reordered');
    complete.sources[0] = 'f'.repeat(64);
    expect(verify).toThrow('Changed v22 warmup prefix');
  });

  it.each([
    { scoredHoursAvailable: 671, missingHours: 1 },
    { warmupHours: 501 },
    { lastScoredClose: '2027-01-14T15:00:00.000Z' },
    { windows: [] },
    { manifestSha256: 'a'.repeat(64) },
  ])('rejects altered coverage, plans and pre-scored payloads %j', (modification) => {
    const receipt = receiptFixture();
    expect(() => validateHoldoutReceipt({ ...receipt, ...modification }, receipt.evidenceSha256)).toThrow(
      'complete v22 capture'
    );
  });

  it('compares only full direct grants, preserves uninvested capital and separates cash from marks', () => {
    const grants = holdoutGrants(plan, windowFixture());
    expect(grants).toHaveLength(2);
    expect(grants[0].firstClose).toBe(initial.firstScoredClose);
    expect(grants[1].lastClose).toBe(initial.lastScoredClose);
    for (const { comparisons } of grants) {
      expect(comparisons).toMatchObject([
        {
          policy: 'smart-v22',
          status: 'accepted',
          cashChangeXor: '-0.000000000000000001',
          markedChangeXor: '0.123456789123456789',
        },
        {
          policy: 'smart-v21',
          status: 'refused',
          rejection: 'impact-limit',
          cashXor: '10',
          cashChangeXor: '0',
          fills: 0,
        },
        { policy: 'smart-v20', status: 'accepted', cost: 'ordinary', scenario: 'direct' },
        { policy: 'hold-xor', status: 'holding', cashXor: '10', markedChangeXor: '0', fills: 0 },
      ]);
    }
  });

  it('requires two complete grant and prefix pairs with identical approvals', () => {
    const windows = windowFixture();
    expect(() => holdoutGrants(plan, windows.slice(1))).toThrow('two grants');
    windows[0].lastClose += hour;
    expect(() => holdoutGrants(plan, windows)).toThrow();
    windows[0].lastClose -= hour;
    windows[1].reviews[0].impactLimit = '4';
    expect(() => holdoutGrants(plan, windows)).toThrow('Changed review');
    windows[0].reviews[0].impactLimit = '6';
    expect(() => holdoutGrants(plan, windows)).toThrow('Invalid impact approval');
  });

  it('checks both fee schedules, every depth and exact decimal outcomes, even for diagnostic prefixes', () => {
    const windows = windowFixture();
    const results = windows[2].outcomes;
    const thin = results.find((o) => o.cost === 'higher' && o.exitDepthPercent === 14)!;
    thin.exitDepthPercent = 15;
    expect(() => holdoutGrants(plan, windows)).toThrow('Incomplete or unexpected');
    thin.exitDepthPercent = 14;
    thin.markedChangeXor = 'NaN';
    expect(() => holdoutGrants(plan, windows)).toThrow('Invalid fee-net');
    thin.markedChangeXor = '0';
    thin.cashChangeXor = '0.0000000000000000001';
    expect(() => holdoutGrants(plan, windows)).toThrow('Invalid fee-net');
    thin.cashChangeXor = '0';
    results.pop();
    expect(() => holdoutGrants(plan, windows)).toThrow('Incomplete or unexpected');
  });

  it('writes the exact hashed report only once and locks before any scoring', () => {
    const path = outputPath();
    const second = vi.fn();
    const receipt = receiptFixture();
    const result = writeHoldoutOnce(path, () => {
      expect(() => writeHoldoutOnce(path, second)).toThrow('EEXIST');
      expect(existsSync(path)).toBe(false);
      return {
        receipt: validateHoldoutReceipt(receipt, receipt.evidenceSha256),
        primaryDirect: holdoutGrants(plan, windowFixture()),
      };
    });
    const bytes = readFileSync(path);
    expect(result).toEqual({ path, reportSha256: createHash('sha256').update(bytes).digest('hex') });
    expect(JSON.parse(bytes.toString()).primaryDirect).toHaveLength(2);
    expect(() => writeHoldoutOnce(path, second)).toThrow('already published');
    expect(second).not.toHaveBeenCalled();
    expect(readFileSync(path)).toEqual(bytes);
    expect(existsSync(path + '.pending')).toBe(false);
  });

  it('does not publish failed output or clobber a racing publication', () => {
    const path = outputPath();
    expect(() =>
      writeHoldoutOnce(path, () => {
        throw new Error('missing proof');
      })
    ).toThrow('missing proof');
    expect(existsSync(path)).toBe(false);
    expect(existsSync(path + '.pending')).toBe(false);
    expect(() =>
      writeHoldoutOnce(path, () => {
        writeFileSync(path, 'original');
        return {};
      })
    ).toThrow('EEXIST');
    expect(readFileSync(path, 'utf8')).toBe('original');
    expect(existsSync(path + '.pending')).toBe(false);
  });
});
