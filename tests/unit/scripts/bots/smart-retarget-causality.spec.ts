// @vitest-environment node
/** Exercise the isolated development engine with each retry observation cut off at its signing book. */
import { MODES } from '../../../../scripts/bots/smart-retarget-validation';
import { testRetryCausality } from './fixtures/parallel-retry-replays';

testRetryCausality(
  'retarget',
  MODES,
  'keeps the %s target and price forecasts unchanged when subsequent books and hidden settlement change'
);
