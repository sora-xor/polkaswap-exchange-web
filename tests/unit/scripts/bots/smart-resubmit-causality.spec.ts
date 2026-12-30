// @vitest-environment node
/** Exercise the isolated development engine with each remainder retry cut off at its signing book. */
import { MODES } from '../../../../scripts/bots/smart-resubmit-validation';
import { testRetryCausality } from './fixtures/parallel-retry-replays';

testRetryCausality(
  'resubmit',
  MODES,
  'keeps the %s remaining lot and retry decision unchanged when subsequent books and hidden settlement change'
);
