// @vitest-environment node
/** Exercise the isolated development engine with each initial partial sale cut off at its signing book. */
import { MODES } from '../../../../scripts/bots/smart-remainder-validation';
import { testRetryCausality } from './fixtures/parallel-retry-replays';

testRetryCausality(
  'remainder',
  MODES,
  'keeps the %s partial exit size and forecast unchanged when subsequent books and hidden settlement change'
);
