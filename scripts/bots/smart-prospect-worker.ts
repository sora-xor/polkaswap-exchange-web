/** One complete error-rate experiment from approved start means. The caller owns input reads and formatting. */
import assert from 'node:assert/strict';
import { errorStudies } from './smart-prospect-report';

assert(Reflect.has(globalThis, Symbol.for('smart-viability-guard')), 'Preload the guard');
assert(process.send, 'A prospect worker requires a parent');
const send = process.send.bind(process);
process.once(
  'message',
  ({
    study,
    reference,
    reps,
  }: {
    study: keyof ReturnType<typeof errorStudies>;
    reference: number[][];
    reps: number;
  }) => {
    const studies = errorStudies(reference, reps);
    assert(Object.hasOwn(studies, study), 'Unknown prospect study');
    send(studies[study]());
  }
);
