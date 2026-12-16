import { install as installMaska } from './maska';
import { install as installVirtualScroller } from './virtualScroller';
import './days-js-duration';

import type { App } from 'vue';

/** Install shared wallet behavior without loading the standalone wallet's full UI library. */
export default function installWalletRuntime(app: App): void {
  installMaska(app);
  installVirtualScroller(app);
}
