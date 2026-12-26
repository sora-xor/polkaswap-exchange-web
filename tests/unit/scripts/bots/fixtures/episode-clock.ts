import { useReplayClock } from './replay-clock';

/**
 * Metadata requests batch on a zero-delay timer. Keep that task on Node's event loop
 * while the replay clock owns positive deadlines, even during a slow worker launch.
 */
export function useEpisodeClock() {
  const dispatch = globalThis.setTimeout;
  const cancel = globalThis.clearTimeout;
  const restore = useReplayClock();
  const scheduleDeadline = globalThis.setTimeout;
  const cancelDeadline = globalThis.clearTimeout;
  const tasks = new WeakSet<object>();
  globalThis.setTimeout = new Proxy(scheduleDeadline, {
    apply(target, receiver, args) {
      if (args[1] !== 0) return Reflect.apply(target, receiver, args);
      const task = Reflect.apply(dispatch, receiver, args);
      tasks.add(task);
      return task;
    },
  });
  globalThis.clearTimeout = new Proxy(cancelDeadline, {
    apply(target, receiver, args) {
      return Reflect.apply(tasks.has(args[0]) ? cancel : target, receiver, args);
    },
  });
  return () => {
    globalThis.setTimeout = scheduleDeadline;
    globalThis.clearTimeout = cancelDeadline;
    restore();
  };
}
