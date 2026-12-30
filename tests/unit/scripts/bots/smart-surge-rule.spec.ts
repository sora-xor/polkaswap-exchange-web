// @vitest-environment node
/** Economic and time boundaries on artificial reserve paths. */
import { expect, it } from 'vitest';
import { probeBid } from '../../../../scripts/bots/smart-bid-rule';
import { bidRisk } from '../../../../scripts/bots/smart-latency-rule';
import { recheckEntry } from '../../../../scripts/bots/smart-recheck-rule';
import type { RecoveryTerms } from '../../../../scripts/bots/smart-recovery-model';
import { surgeOpening } from '../../../../scripts/bots/smart-surge-rule';

const HOUR = 3_600_000;
const at = 1000 * HOUR;
const terms: RecoveryTerms = {
  x: 100000n,
  t: 100000n,
  opening: true,
  maximum: 3000n,
  ceiling: 1500n,
  lotCap: 2000n,
  available: 2000n,
  limitBps: 400n,
  gain: 0n,
  remainingMs: 336 * HOUR,
  costs: { buyFee: 100n, sellFee: 100n, buyRate: 0n, sellRate: 0n, slip: 5n * 10n ** 17n },
};
const flat = Array<bigint>(503).fill(terms.t);

const waves = flat.map((v, i) => (i >= 496 ? v : v * 2n));
const clock = bidRisk(at);
const proposal = probeBid(
  {
    at,
    close: at,
    q: 1000n,
    held: 985n,
    cap: 1500n,
    target: 990n,
    floor: 980n,
    ordinary: true,
    costs: terms.costs,
    delayBps: 0n,
    limitBps: 500n,
  },
  flat,
  flat,
  clock
)!;
const watch = recheckEntry('recheck', undefined, proposal, waves, flat, terms, clock).opening;
const signed = { ...watch, admitted: true, timing: { ...watch.timing, action: 'confirmed' as const } };

const decline = { ...watch, admitted: false, estimateMs: HOUR };
// A repeated rise in the bid followed by a smaller rise. Old absolute books
// also support repayment of both fees even after removing the largest close.
const favorable = flat.map((v, i) => (i === 502 ? v : i === 501 ? 101000n : [220000n, 200000n, 199000n][i % 3]));
// Every comparable sudden improvement reverses in the next book.
const reversal = flat.map((v, i) => (i === 501 ? 101000n : i % 2 ? 110000n : v));
it('separates additions from vetoes and keeps the exact signature terms', () => {
  for (const mode of ['surge', 'surgeEntry', 'surgeRisk'] as const) {
    const open = surgeOpening(mode, decline, favorable, flat, terms);
    expect(open).toMatchObject({
      input: watch.input,
      minimum: watch.minimum,
      fee: watch.fee,
      admitted: mode !== 'surgeRisk',
      surge: { add: mode !== 'surgeRisk', veto: false, rapid: true, full: { strong: true }, half: { strong: true } },
    });
    expect(surgeOpening(mode, { ...signed, estimateMs: HOUR }, reversal, flat, terms)).toMatchObject({
      admitted: mode === 'surgeEntry',
      surge: { add: false, veto: mode !== 'surgeEntry', rapid: true, fillBps: 0 },
    });
  }
});
it('abstains on a novel jump, unchanged book, established fast clock or short exposure to reversals', () => {
  const novel = flat.with(501, 130000n);
  for (const offer of [decline, signed]) {
    expect(surgeOpening('surge', offer, novel, flat, terms)).toMatchObject({
      admitted: offer.admitted,
      surge: { examples: 0, rapid: true, fillBps: null, stressBps: null, full: null, half: null },
    });
    expect(surgeOpening('surge', { ...offer, estimateMs: HOUR }, flat, flat, terms).admitted).toBe(offer.admitted);
    expect(
      surgeOpening(
        'surge',
        { ...offer, estimateMs: HOUR, timing: { ...offer.timing, fast: true } },
        offer.admitted ? reversal : favorable,
        flat,
        terms
      ).admitted
    ).toBe(offer.admitted);
  }
  expect(surgeOpening('surge', { ...signed, estimateMs: HOUR / 4 }, reversal, flat, terms).admitted).toBe(true);
});
it('keeps the final day, budget and signed size checks intact', () => {
  expect(surgeOpening('surge', watch, flat, flat, { ...terms, remainingMs: 24 * HOUR })).toBe(watch);
  expect(() => surgeOpening('surge', { ...watch, limit: '999' }, flat, flat, terms)).toThrow();
  expect(() => surgeOpening('surge', { ...watch, fee: '50' }, flat, flat, terms)).toThrow();
  expect(() => surgeOpening('surge', watch, flat, flat, { ...terms, available: 199n })).toThrow();
});
