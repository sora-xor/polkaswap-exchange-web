import { describe, expect, it } from 'vitest';

import demeterSource from '@/features/explore/pages/ExploreDemeterPage.vue?raw';

describe('Explore data refresh wiring', () => {
  it('coalesces Demeter source changes while loading', () => {
    expect(demeterSource).toContain('createCoalescedAsyncTask(async () =>');
    expect(demeterSource).not.toContain('if (loading.value) return');
  });
});
