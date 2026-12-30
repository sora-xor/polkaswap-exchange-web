// @vitest-environment node
/** Synthetic reserves and receipts exercise sizing independently of the development outcomes. */
import { expect, it } from 'vitest';
import { probeBid } from '../../../../scripts/bots/smart-bid-rule';
import { bidRisk } from '../../../../scripts/bots/smart-latency-rule';
import { trailingBid } from '../../../../scripts/bots/smart-patience-rule';
import { recheckEntry, type Watch } from '../../../../scripts/bots/smart-recheck-rule';
import type { RecoveryTerms } from '../../../../scripts/bots/smart-recovery-model';
import { qualifiedOpening } from '../../../../scripts/bots/smart-qualified-rule';
import { MODES, type QualifiedMode } from '../../../../scripts/bots/smart-qualified-validation';
import { screenOpening } from '../../../../scripts/bots/smart-unwind-rule';
import { sizeOpening } from '../../../../scripts/bots/smart-sizing-rule';

const hour = 3600000,
  at = 1000 * hour;
const market: RecoveryTerms = {
  x: 100000n,
  t: 100000n,
  opening: true,
  maximum: 3000n,
  ceiling: 1500n,
  lotCap: 2000n,
  available: 2000n,
  limitBps: 400n,
  gain: 0n,
  remainingMs: 48 * hour,
  costs: { buyFee: 100n, sellFee: 100n, buyRate: 0n, sellRate: 0n, slip: 5n * 10n ** 17n },
};
const flat = Array<bigint>(503).fill(market.x);
const clock = bidRisk(at);
const history = flat.map((x, i) => ((i >= 450 && i <= 452) || (i >= 490 && i <= 492) ? x * 2n : x));
const quote = (q: bigint) => {
  const held = trailingBid(q, market.x, market.t, market.costs);
  return probeBid(
    {
      at,
      close: at,
      q,
      held,
      cap: market.ceiling,
      target: held + 10n,
      floor: held - 5n,
      ordinary: true,
      costs: market.costs,
      delayBps: 0n,
      limitBps: 500n,
    },
    history,
    flat,
    clock
  )!;
};
const signed = (q: bigint) => ({ ...quote(q), admitted: true });
const choice = (previous?: Watch, incumbent = false) =>
  recheckEntry('recheck', previous, (incumbent ? signed : quote)(market.ceiling), history, flat, market, clock);
const unexpected = () => {
  throw Error('No repricing before Screen admission');
};
const select = (
  mode: QualifiedMode,
  original: ReturnType<typeof choice>,
  previous?: Watch,
  price: Parameters<typeof sizeOpening>[10] = unexpected
) => qualifiedOpening(mode, original, previous, history, flat, market, clock, 2000n, 0n, false, price);

it.each(MODES)('keeps the original %s watch, failed confirmation and veto completely unsigned', (mode) => {
  const initial = choice();
  expect(initial.watch).toBeDefined();
  const watch = { ...initial.watch!, at: at - hour };
  const worse = { ...watch, minimum: String(BigInt(watch.minimum) * 2n) };
  const pass = choice();
  pass.opening.timing = { ...pass.opening.timing, action: 'pass' };
  pass.watch = undefined;
  for (const [original, previous] of [
    [initial, undefined],
    [choice(worse), worse],
    [choice(watch), watch],
    [pass, undefined],
  ] as const) {
    const screened = screenOpening(original.opening, history, flat, market);
    expect(screened.admitted).toBe(false);
    const selected = select(mode, original, previous);
    expect(selected.opening).toStrictEqual(screened);
    expect(selected.watch).toBe(original.watch);
  }
  expect(select(mode, choice(watch), watch).opening).toMatchObject({
    timing: { action: 'confirmed' },
    unwind: { decision: 'veto' },
  });
});
it('blocks the previous exception that substituted an easier watch and released its veto', () => {
  const old = (watch?: Watch) =>
    sizeOpening('sized', choice(watch), watch, history, flat, market, clock, 2000n, 0n, false, quote);
  const first = old();
  expect(first.opening).toMatchObject({ sizing: { reason: 'watch' } });
  expect(first.watch!.input).not.toBe(select('qualified', choice()).watch!.input);
  const previous = { ...first.watch!, at: at - hour };
  expect(old(previous).opening).toMatchObject({ admitted: true, sizing: { reason: 'release' } });
  expect(select('qualified', choice(previous), previous).opening.admitted).toBe(false);
});
it.each(MODES)('reprices just one %s lot on approval and preserves the hour, fee, floor and cap', (mode) => {
  const original = choice(undefined, true);
  const proposals: bigint[] = [];
  const selected = select(mode, original, undefined, (q) => {
    proposals.push(q);
    return signed(q);
  });
  expect(proposals).toHaveLength(1);
  expect(proposals[0] >= 1000n && proposals[0] < market.ceiling).toBe(true);
  expect(selected.watch).toBeUndefined();
  expect(selected.opening).toMatchObject({
    admitted: true,
    at,
    fee: '100',
    input: String(proposals[0]),
    sizing: { original: '1500', originalAdmitted: true, reason: 'resize' },
  });
});
it('preserves approved terms when the lower quote is unavailable or independently declined', () => {
  const original = choice(undefined, true);
  for (const price of [() => undefined, quote]) {
    const { opening, watch } = select('qualified', original, undefined, price);
    expect(opening).toMatchObject({ admitted: true, at, fee: '100', input: '1500', minimum: original.opening.minimum });
    expect(watch).toBeUndefined();
  }
  for (const invalid of [{ fee: '101' }, { at: at + hour }, { input: '1501' }, { minimum: '0' }]) {
    expect(() => select('qualified', original, undefined, (q) => ({ ...signed(q), ...invalid }))).toThrow();
  }
});
it('leaves fast approvals untouched and rejects an unknown rule', () => {
  const original = choice(undefined, true);
  original.opening.timing = { ...original.opening.timing, fast: true };
  expect(select('qualified', original).opening).toStrictEqual(screenOpening(original.opening, history, flat, market));
  expect(() => select('other' as QualifiedMode, original)).toThrow(/Unknown/);
});
