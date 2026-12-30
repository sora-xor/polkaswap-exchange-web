/** Share imported study modules within one test file. Each command runs its own ledgers. */
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach } from 'vitest';
import { startReplayProcess } from '@tests/setup/replay-process';
import type { StudyResults } from './smart-grant-replay-worker';
import type { SweepCohort } from '../../../../../scripts/bots/smart-depth-sweep';

/** Reuse each healthy worker's reviewed cohort across cases and preserve command order. */
export function useGrantReplays<K extends keyof StudyResults>(kind: K, width: 1 | 5, cohorts?: readonly SweepCohort[]) {
  const file = join(__dirname, 'smart-grant-replay-worker.ts');
  const workers: ReturnType<typeof startReplayProcess<string[], StudyResults[K]>>[] = [];
  const stop = async () => {
    await Promise.all(workers.splice(0).map((worker) => worker.stop()));
  };
  /** Prepare the pool for suite setup or for a new case after cleanup discarded the previous pool. */
  const start = async () => {
    try {
      for (let i = 0; i < Math.min(width, availableParallelism()); i++) {
        const cohort = cohorts?.[i];
        const init = kind === 'depth' && cohort ? { kind, cohort } : kind;
        workers.push(startReplayProcess<string[], StudyResults[K]>(file, init));
      }
      await Promise.all(workers.map((worker) => worker.ready));
    } catch (error) {
      await stop();
      throw error;
    }
  };
  beforeAll(start);
  beforeEach(async () => {
    // Never replace workers inside a test. A failed command must keep rejecting for that case.
    if (!workers.length) await start();
  });
  afterAll(stop);
  afterEach(async () => {
    // A timeout may interrupt the caller before it can clean up the in-flight commands.
    if (workers.some((worker) => worker.busy())) await stop();
  });

  return async (commands: string[][]) => {
    if (!workers.length) throw new Error('Grant replay workers are unavailable');
    const results: StudyResults[K][] = [];
    let next = 0;
    await Promise.all(
      workers.map(async (worker) => {
        while (next < commands.length) {
          const index = next++;
          results[index] = await worker.run(commands[index]);
        }
      })
    );
    return results;
  };
}
