import installWalletRuntime from './runtime';
import { install as installSoramitsuUI } from './soramitsuUI';

import type { App } from 'vue';

const hasSoramitsuUiPlugin = (app: App): boolean => {
  return (
    Boolean(app.component('SButton')) &&
    Boolean(app.component('SDesignSystemProvider')) &&
    Boolean(app.directive('loading')) &&
    Boolean(app.directive('button'))
  );
};

/** Standalone wallet hosts may need the full UI plugin in addition to the shared runtime. */
export default function installWalletPlugins(app: App): void {
  installWalletRuntime(app);
  if (!hasSoramitsuUiPlugin(app)) {
    installSoramitsuUI(app);
  }
}
