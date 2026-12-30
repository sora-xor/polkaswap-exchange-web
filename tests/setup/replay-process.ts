/** Small process pool primitive for CPU-intensive offline study fixtures. Use one request at a time per child. */
import { fork, type Serializable } from 'node:child_process';

type ReplayReply<T> = { ready: true } | { error: Error } | { result: T };

/** Give each worker its own main thread. A failed process must never supply a later test's reply. */
export function startReplayProcess<Input extends Serializable, Output>(file: string, init: Serializable) {
  const worker = fork(file, [], {
    execArgv: ['--import', 'tsx'],
    serialization: 'advanced',
  });
  const ready = Promise.withResolvers<void>();
  let pending: PromiseWithResolvers<Output> | undefined;
  let failure: Error | undefined;
  const fail = (error: Error) => {
    failure = error;
    ready.reject(error);
    pending?.reject(error);
  };
  worker.on('error', fail);
  const closed = new Promise<void>((resolve) => {
    worker.once('close', (code, signal) => {
      fail(new Error(`Replay worker exited (${signal ?? code})`));
      resolve();
    });
  });
  worker.on('message', (reply: ReplayReply<Output>) => {
    if ('ready' in reply) return ready.resolve();
    if ('error' in reply) return fail(reply.error);
    if (!pending) return fail(new Error('Unexpected replay reply'));
    pending.resolve(reply.result);
    pending = undefined;
  });
  worker.send(init, (error) => {
    if (error) fail(error);
  });
  return {
    ready: ready.promise,
    busy: () => Boolean(pending),
    stop() {
      worker.kill();
      return closed;
    },
    run(options: Input) {
      if (failure) throw failure;
      if (pending) throw new Error('Replay worker is busy');
      pending = Promise.withResolvers<Output>();
      worker.send(options, (error) => {
        if (error) fail(error);
      });
      return pending.promise;
    },
  };
}
