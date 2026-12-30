// @vitest-environment node
/** Exercise a pending signature and a failed inclusion on both legs and at both depths. */
import { it } from 'vitest';
import { runUnwindFixture } from './fixtures/smart-unwind-run';
it('preserves paid proceeds and leaves unsigned DAI uncredited across both failed sale legs', () => {
  runUnwindFixture('settlement');
}, 120000);
