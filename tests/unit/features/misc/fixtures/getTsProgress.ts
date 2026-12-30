import { onTestFinished } from 'vitest';
import { effectScope } from 'vue';

/** Give each receipt observer its own Vue scope, including tests that dispose it mid-request. */
export function observe<T>(setup: () => T) {
  const scope = effectScope();
  const stop = () => scope.stop();
  onTestFinished(stop);
  return { view: scope.run(setup)!, stop };
}
