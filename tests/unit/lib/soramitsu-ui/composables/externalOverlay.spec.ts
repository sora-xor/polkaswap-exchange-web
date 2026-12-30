import { afterEach, describe, expect, it } from 'vitest';

import { externalOverlayOpen, setExternalOverlayOpen } from '@/lib/soramitsu-ui/composables/externalOverlay';

describe('externalOverlay', () => {
  afterEach(() => {
    setExternalOverlayOpen('first', false);
    setExternalOverlayOpen('second', false);
  });

  it('stays open until every external window has closed', () => {
    expect(externalOverlayOpen.value).toBe(false);

    setExternalOverlayOpen('first', true);
    setExternalOverlayOpen('second', true);
    setExternalOverlayOpen('first', false);
    expect(externalOverlayOpen.value).toBe(true);

    setExternalOverlayOpen('second', false);
    expect(externalOverlayOpen.value).toBe(false);
  });

  it('accepts repeated reports of the same state', () => {
    setExternalOverlayOpen('first', true);
    setExternalOverlayOpen('first', true);
    setExternalOverlayOpen('first', false);

    expect(externalOverlayOpen.value).toBe(false);
  });
});
