import { describe, expect, it } from 'vitest';

import { getAppDisplayVersion } from '@/consts/app';

describe('getAppDisplayVersion', () => {
  it.each(['1.46.0', '1.46.0-rc4', '1.47.0-beta.2'])('preserves the public version %s', (version) => {
    expect(getAppDisplayVersion(version)).toBe(version);
  });

  it('removes only the dated deployment label from a release candidate', () => {
    expect(getAppDisplayVersion('1.47.0-rc1-bridge-fix-20261214')).toBe('1.47.0-rc1');
  });
});
