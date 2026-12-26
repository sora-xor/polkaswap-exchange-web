/// <reference types="vite/client" />

interface ImportMetaEnv extends Readonly<Record<string, string>> {
  readonly VITE_APP_VERSION?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

/** Bootstrap flags shared by the static app and its WebKit checks. */
interface Window {
  __PS_BUILD_VARIANT__?: string;
  __PS_IPFS_CHECK__?: boolean;
  __PS_FORCE_ONLINE__?: boolean;
}

/** The vendored virtual scroller exports these three Vue plugin components. */
declare module 'vue-virtual-scroller' {
  import type { Component } from 'vue';
  export const DynamicScroller: Component;
  export const DynamicScrollerItem: Component;
  export const RecycleScroller: Component;
}

/** Vite's SVG loader turns the UI library icons into components. */
declare module '@soramitsu-ui/icons/*.svg' {
  import type { Component } from 'vue';
  const icon: Component;
  export default icon;
}
