// @vitest-environment node
/** Exercise the real grant worker's queue and error handling without a synthetic worker or a network. */
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { startReplayProcess } from '@tests/setup/replay-process';
import { useGrantReplays } from './fixtures/smart-grant-replays';

describe('grant replay queue', () => {
  const replay = useGrantReplays('depth', 1);

  it('returns an empty batch without posting a command and propagates the first invalid command', async () => {
    await expect(replay([])).resolves.toEqual([]);
    await expect(replay([['14'], ['99', '10']])).rejects.toThrow('Expected both integer endpoints');
    await expect(replay([['99', '10']])).rejects.toThrow('Expected both integer endpoints');
  });

  it('reports an independent depth error after the previous case discarded its failed worker', async () => {
    await expect(replay([['10', '101']])).rejects.toThrow('Expected depths in 10–100');
  });
});

it('rejects overlapping commands and refuses to reuse a failed replay process', async () => {
  const worker = startReplayProcess<string[], string>(
    join(__dirname, 'fixtures/smart-grant-replay-worker.ts'),
    'depth'
  );
  try {
    await worker.ready;
    const first = worker.run(['14']);
    expect(worker.busy()).toBe(true);
    expect(() => worker.run(['14', '14'])).toThrow('Replay worker is busy');
    await expect(first).rejects.toThrow('Expected both integer endpoints');
    expect(() => worker.run(['14', '14'])).toThrow('Expected both integer endpoints');
  } finally {
    await worker.stop();
  }
});
