import { describe, expect, it } from 'vitest';

import alertsSource from '@/components/App/Alerts/Alerts.vue?raw';
import createAlertSource from '@/components/App/Alerts/CreateAlert.vue?raw';

describe('App alerts source', () => {
  it('keeps the price input flex layout out of staking info rows', () => {
    expect(createAlertSource).toContain('class="setup-price-alert__info"');
    expect(createAlertSource).toMatch(/\.setup-price-alert__info\s*\{[^}]*display:\s*flex;/);
    expect(createAlertSource).not.toMatch(/^\.info\s*\{/m);
  });

  it('uses app-owned async shell imports instead of the global component registry', () => {
    expect(alertsSource).toContain("from '@/app/shell/components'");
    expect(alertsSource).toContain('<alerts-select-token');
    expect(alertsSource).not.toContain("import { lazyComponent } from '@/router';");
    expect(alertsSource).not.toContain('Components.AlertList');
    expect(alertsSource).not.toContain('Components.CreateAlert');
    expect(alertsSource).not.toContain('Components.SelectToken');
  });
});
