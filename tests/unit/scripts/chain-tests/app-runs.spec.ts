import { describe, expect, it } from 'vitest';

import { repositoryPath } from '../../../../scripts/chain-tests/app/build';
import { parseEndpoints } from '../../../../scripts/chain-tests/app/runs';

describe('chain test runner', () => {
  it('reads the endpoints out of the chain script output', () => {
    const text = 'instance 3 is ready after 9 s\ninstance=3\nvalidator_ws=ws://127.0.0.1:20244\nlogs=/a b/c.log\n';
    expect(parseEndpoints(text)).toEqual({ instance: '3', validator_ws: 'ws://127.0.0.1:20244', logs: '/a b/c.log' });
  });

  it('names repository files and nothing else', () => {
    expect(repositoryPath('/repo/src/a.ts?raw', '/repo')).toBe('src/a.ts');
    expect(repositoryPath('/other/a.ts', '/repo')).toBeNull();
    expect(repositoryPath('/repo', '/repo')).toBeNull();
  });
});
