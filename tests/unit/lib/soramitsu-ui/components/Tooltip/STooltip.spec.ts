import { mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { nextTick } from 'vue';

import STooltip from '@/lib/soramitsu-ui/components/Tooltip/STooltip.vue';

async function showHoverTooltip(wrapper: ReturnType<typeof mount>): Promise<void> {
  await wrapper.get('[data-testid="tooltip-trigger"]').trigger('mouseenter');
  vi.runOnlyPendingTimers();
  await nextTick();
  await nextTick();
}

describe('STooltip', () => {
  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  it('can also open on focus, close on blur and stay hidden while its menu is open', async () => {
    vi.useFakeTimers();
    const wrapper = mount(STooltip, {
      attachTo: document.body,
      props: { content: 'Scan QR' },
      slots: { default: '<button>Scan QR</button>' },
      global: { stubs: { 's-popover-panel': false } },
    });

    const button = wrapper.get('button');
    await button.trigger('focusin');
    expect(document.querySelector('.s-tooltip-popper')).toBeNull();
    await button.trigger('focusout');

    await wrapper.setProps({ showOnFocus: true });
    await button.trigger('focusin');
    expect(document.querySelector('.s-tooltip-popper')?.textContent).toContain('Scan QR');
    await button.trigger('focusout');
    await vi.runOnlyPendingTimersAsync();
    expect(document.querySelector('.s-tooltip-popper')).toBeNull();

    await showHoverTooltip(wrapper);
    expect(document.querySelector('.s-tooltip-popper')).not.toBeNull();
    await wrapper.setProps({ disabled: true });
    await button.trigger('focusin');
    await showHoverTooltip(wrapper);
    expect(document.querySelector('.s-tooltip-popper')).toBeNull();
  });

  it('teleports hover content to the overlay layer with custom popper classes', async () => {
    vi.useFakeTimers();

    const wrapper = mount(STooltip, {
      attachTo: document.body,
      props: {
        content: 'Accounts are digital addresses',
        popperClass: 'stats-tooltip',
      },
      slots: {
        default: '<button class="tooltip-trigger">Info</button>',
      },
      global: {
        stubs: {
          SPopoverPanel: false,
          's-popover-panel': false,
        },
      },
    });

    expect(document.body.querySelector('.s-tooltip-popper')).toBeNull();

    await showHoverTooltip(wrapper);

    const popper = document.body.querySelector('.s-tooltip-popper.stats-tooltip');
    const tooltipBody = document.body.querySelector('[data-testid="tooltip-body"]');

    expect(popper).not.toBeNull();
    expect(tooltipBody?.textContent).toContain('Accounts are digital addresses');
    expect(wrapper.element.contains(tooltipBody)).toBe(false);
  });
});
