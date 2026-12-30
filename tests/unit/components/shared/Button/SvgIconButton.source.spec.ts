import { describe, expect, it } from 'vitest';

import svgIconButtonSource from '@/components/shared/Button/SvgIconButton/SvgIconButton.vue?raw';

describe('SvgIconButton.vue source', () => {
  it('uses the shared retryable async loader for icon chunks', () => {
    expect(svgIconButtonSource).toContain("import { createAsyncComponent } from '@/shared/ui/async';");
    expect(svgIconButtonSource).toContain("createAsyncComponent(() => import('./Icons/Line.vue'))");
    expect(svgIconButtonSource).toContain("createAsyncComponent(() => import('./Icons/Candle.vue'))");
    expect(svgIconButtonSource).not.toContain('defineAsyncComponent');
  });
});
