// @vitest-environment node
/** Verify the selected amount separately from unsubmitted alternatives and prior watches. */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { checkSizingChoice } from '../../../../scripts/bots/smart-sizing-forecast';

const ordinary = { paths: 4, sold: 2, episodes: 2, cash: '2', trimmed: '1', failures: 1 };
const sample = { ordinary, retry: ordinary, recent: true, recentRetry: false };
const signal = { full: sample, half: sample };
const input = {
  at: 7200000,
  admitted: true,
  input: '1000',
  timing: { action: 'confirmed' as const, from: 3600000 },
  sizing: { original: '1100', proposed: '1000', reason: 'release', originalAdmitted: false },
};
it('refuses a reduced authorization without a confirmed watch and independent sale evidence', () => {
  checkSizingChoice(input, signal, signal, true);
  expect(() => checkSizingChoice(input, signal, signal, false)).toThrow(/repeated exits/);
  expect(() => checkSizingChoice({ ...input, at: 7200010 }, signal, signal, true)).toThrow(/earlier watch/);
  expect(() => checkSizingChoice({ ...input, input: '1100' }, signal, signal, true)).toThrow(/selected amount/);
  const original = { ...input, input: '1100', sizing: { ...input.sizing, reason: 'floor' } };
  expect(() => checkSizingChoice(original, signal, signal, true)).toThrow(/admission change/);
  const resize = { ...input, sizing: { ...input.sizing, originalAdmitted: true, reason: 'resize' } };
  expect(() => checkSizingChoice(resize, signal, signal, true)).toThrow(/Lost historical recovery/);
  checkSizingChoice(resize, signal, { ...signal, full: { ...sample, ordinary: { ...ordinary, failures: 0 } } }, true);
});
it('reconstructs the archived amount decisions using only the then-visible inputs', () => {
  const dir = 'docs/reports/smart-sizing';
  const actual = execFileSync(process.execPath, ['--import', 'tsx', 'scripts/bots/smart-sizing-forecast.ts', dir], {
    encoding: 'utf8',
    maxBuffer: 4 * 1024 * 1024,
  });
  expect(actual).toEqual(readFileSync(dir + '/forecast.json', 'utf8'));
}, 240000);
