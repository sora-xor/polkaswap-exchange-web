/** Offline size-only treatment. Admission and unsigned watches always belong to Screen. */
import assert from 'node:assert/strict';
import type { QualifiedMode } from './smart-qualified-validation';
import { sizeOpening } from './smart-sizing-rule';
import type { SizingMode } from './smart-sizing-validation';
import { screenOpening } from './smart-unwind-rule';

const sizing = {
  qualifiedDepth: 'depthCap',
  qualifiedReliability: 'reliable',
  qualified: 'sized',
} as const satisfies Record<QualifiedMode, SizingMode>;
type Inputs = Parameters<typeof sizeOpening> extends [SizingMode, ...infer Rest] ? Rest : never;

/** Only reprice an independently admitted order, using the original watch, clock and quote limits.
 * Every unsigned choice returns before the sizing rule can modify a watch or release a veto.
 */
export function qualifiedOpening(mode: QualifiedMode, ...inputs: Inputs) {
  assert(Object.hasOwn(sizing, mode), 'Unknown qualified mode');
  const [choice, , xs, ts, terms] = inputs;
  const original = screenOpening(choice.opening, xs, ts, terms);
  if (!original.admitted) return { opening: original, watch: choice.watch };
  const selected = sizeOpening(sizing[mode], ...inputs);
  const { opening, watch } = selected;
  assert(opening.admitted && !watch && opening.at === original.at && opening.fee === original.fee);
  if (opening.input !== original.input) {
    assert('sizing' in opening && BigInt(opening.input) < BigInt(original.input));
    assert('unwind' in opening && ['advance', 'retain'].includes(opening.unwind.decision));
    assert.partialDeepStrictEqual(opening.sizing, {
      originalAdmitted: true,
      original: original.input,
      originalMinimum: original.minimum,
      reason: 'resize',
      proposed: opening.input,
    });
  } else assert.equal(opening.minimum, original.minimum);
  return selected;
}
