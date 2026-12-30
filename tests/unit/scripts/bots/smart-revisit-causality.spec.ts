// @vitest-environment node
/** Exercise the isolated development engine with each retry observation cut off at its signing book. */
import { MODES } from '../../../../scripts/bots/smart-revisit-validation';
import { testRetryCausality } from './fixtures/parallel-retry-replays';

testRetryCausality(
  'revisit',
  MODES,
  'keeps the %s expiry forecast and decision unchanged when subsequent books and hidden settlement change'
);
