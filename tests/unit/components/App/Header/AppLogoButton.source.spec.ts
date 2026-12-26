import { describe, expect, it } from 'vitest';

import appLogoButtonSource from '@/components/App/Header/AppLogoButton.vue?raw';

describe('AppLogoButton source styles', () => {
  it('turns the compact and full flower on hover or keyboard focus only when motion is enabled', () => {
    const motion = appLogoButtonSource.split('@media (prefers-reduced-motion: no-preference)')[1];
    expect(motion).toContain('&.responsive::before,');
    expect(motion).toContain(':deep(.polkaswap-logo__flower)');
    expect(motion).toContain('transform: rotate(var(--flower-turn, 0deg))');
    expect(motion).toMatch(/:focus-visible[\s\S]*?--flower-turn: 90deg/);
    expect(motion).toMatch(/@media \(hover: hover\)[\s\S]*?:hover[\s\S]*?--flower-turn: 90deg/);
  });

  it('keeps the header logo neutral instead of inheriting link button chrome', () => {
    expect(appLogoButtonSource).toContain('.app-logo.el-button');
    expect(appLogoButtonSource).toContain('border-radius: 0 !important;');
    expect(appLogoButtonSource).toContain('color: var(--s-color-base-content-primary) !important;');
    expect(appLogoButtonSource).toContain('display: block !important;');
    expect(appLogoButtonSource).toContain('font-size: 14px !important;');
    expect(appLogoButtonSource).toContain('font-weight: 500 !important;');
    expect(appLogoButtonSource).toContain('line-height: 14px !important;');
  });
});
