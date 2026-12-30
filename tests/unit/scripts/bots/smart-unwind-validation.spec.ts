// @vitest-environment node
/** The TypeScript runner verifies all overlays in a private directory. */
import { it } from 'vitest';
import { runUnwindFixture } from './fixtures/smart-unwind-run';
it('keeps duplicate policies in the 37-policy family and rejects any changed v22 control', () => {
  runUnwindFixture('validation');
}, 60000);
