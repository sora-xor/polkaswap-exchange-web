// @vitest-environment node
/** Exercise the isolated development engine with each retry observation cut off at its signing book. */
import { MODES } from '../../../../scripts/bots/smart-replacement-validation';
import { testRetryCausality } from './fixtures/parallel-retry-replays';

testRetryCausality(
  'replacement',
  MODES,
  'keeps the %s replacement risk and order decisions unchanged when subsequent books and hidden settlement change'
);
