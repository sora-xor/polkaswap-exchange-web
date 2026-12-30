// @vitest-environment node
/** Every unwind mode receives an independent isolated engine. */
import { it } from 'vitest';
import { MODES } from '../../../../scripts/bots/smart-unwind-validation';
import { runUnwindFixture } from './fixtures/smart-unwind-run';
it.each(MODES)(
  'keeps %s decisions independent of future books and undisclosed receipts',
  (mode) => {
    runUnwindFixture('causality', mode);
  },
  240000
);
