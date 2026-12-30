// @vitest-environment node
/** Check the isolated development engine at each eligible whole-lot or final-balance retry. */
import { MODES } from '../../../../scripts/bots/smart-lastchance-validation';
import { testRetryCausality } from './fixtures/parallel-retry-replays';

testRetryCausality('lastchance', MODES);
