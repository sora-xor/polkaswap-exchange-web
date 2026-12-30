import { describe, expect, it } from 'vitest';

import gridSource from '@/components/shared/Widget/Grid.vue?raw';

describe('WidgetsGrid source', () => {
  it('animates the same scale property it transitions without taking over grid positions', () => {
    expect(gridSource).toContain('.list-enter-from');
    expect(gridSource).not.toContain('.list-enter,');
    expect(gridSource).toMatch(/prefers-reduced-motion: no-preference[\s\S]*\.list-leave-to\s*{[^}]*scale: 0\.98;/);
    expect(gridSource).not.toContain('transform: scale(');
    expect(gridSource).toMatch(/\.list-leave-active\s*{[^}]*pointer-events: none;/);
    expect(gridSource).toContain('transition-property: opacity, scale;');
    expect(gridSource).not.toContain('transition-property: opacity, transform, height;');
  });
});
