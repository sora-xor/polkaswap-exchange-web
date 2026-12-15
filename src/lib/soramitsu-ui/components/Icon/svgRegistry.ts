import type { Component } from 'vue';

/** Standalone UI consumers render inline icons without the app's legacy glyph stylesheet. */
export const ICON_COMPONENTS = import.meta.glob<Component>('../../icons/icomoon/*.svg', {
  eager: true,
  import: 'default',
});
