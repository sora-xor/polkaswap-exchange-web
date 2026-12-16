import type { Component } from 'vue';

/**
 * The app's legacy-icon-font.css hides inline SVGs behind font glyphs.
 * Keep the recommended wallet badge, which explicitly shows the SVG instead.
 */
export const ICON_COMPONENTS = import.meta.glob<Component>('../../icons/icomoon/star-16.svg', {
  eager: true,
  import: 'default',
});
