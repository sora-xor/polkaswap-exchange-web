// @vitest-environment node
/** Check the optimized report calculations against the original formulas and independent audit. */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { binomialCdf, exactInterval } from '../../../../scripts/bots/smart-prospect-power';
import {
  dismissalEvidence,
  dismissalRule,
  gainEvidence,
  gainRule,
  type Value,
} from '../../../../scripts/bots/smart-prospect-sequence';

describe('prospect report calculations', () => {
  it('keeps the independently audited implementations available byte for byte', () => {
    const audit = readFileSync('docs/reports/smart-viability/verification/audited-files-4.sha256', 'utf8').split('\n');
    for (const name of ['power', 'report', 'sequence']) {
      const file = `smart-prospect-${name}.ts`;
      const original = readFileSync(`docs/reports/smart-prospect/sources/${file}.txt`);
      expect(audit).toContain(`${createHash('sha256').update(original).digest('hex')}  scripts/bots/${file}`);
    }
  });

  it('updates every book at every look, including a missed start and a gain above the cap', () => {
    const gain = gainRule(1, 0.5);
    const dismiss = dismissalRule(0.036, 0.25, 0.5);
    const streams: Value[][] = [[], [], []];
    const decisions = new Set<boolean>();
    const dismissals = new Set<boolean>();
    for (const row of [
      [0, 0.8, 0.9],
      [1.1, 0.2, 0.1],
      [0, 0, 0.1],
      [null, -1, 0.3],
      [-1, 0, -1],
      [-1, -1, -1],
      [-1, -1, -1],
    ]) {
      streams.forEach((stream, i) => stream.push(row[i]));
      const reached = gain(row);
      const dismissed = dismiss(row);
      expect(reached).toBe(streams.every((values) => gainEvidence(values, 1) >= 2));
      const evidence = streams.map((values) => dismissalEvidence(values, 0.036, 0.25));
      expect(dismissed).toBe(evidence.reduce((sum, x) => sum + x, 0) / streams.length >= 2);
      decisions.add(reached);
      dismissals.add(dismissed);
    }
    expect(decisions.size).toBe(2);
    expect(dismissals.size).toBe(2);
    expect(() => gain([null, 0, -1.1])).toThrow('worst possible loss');
  });

  it('rejects a change in the number of books before updating any evidence', () => {
    for (const rule of [gainRule(1, 0.05), dismissalRule(0.036, 0.25, 0.05)]) {
      expect(rule([0, 0])).toBe(false);
      expect(() => rule([0])).toThrow('number of streams');
      expect(() => rule([0, 0, 0])).toThrow('number of streams');
    }
  });

  it('agrees exactly with uncached binomial tails at each endpoint', () => {
    /** Apply the original 60 bisections, recomputing the coefficients on every step. */
    function quantile(tail: (p: number) => number) {
      let low = 0,
        high = 1;
      for (let i = 0; i < 60; i++) {
        const p = (low + high) / 2;
        if (tail(p) > (1 - 0.95) / 2) low = p;
        else high = p;
      }
      return (low + high) / 2;
    }
    for (const [k, n] of [
      [0, 10],
      [17, 351],
      [502, 502],
      [8193, 8200],
    ]) {
      expect(exactInterval(k, n)).toEqual({
        low: k ? 1 - quantile((q) => 1 - binomialCdf(k - 1, n, 1 - q)) : 0,
        high: k < n ? quantile((p) => binomialCdf(k, n, p)) : 1,
      });
    }
  });
});
