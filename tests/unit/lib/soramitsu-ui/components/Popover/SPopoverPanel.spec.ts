import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import { h } from 'vue';

import SPopoverPanel from '@/lib/soramitsu-ui/components/Popover/SPopoverPanel';

describe('modal popover placement', () => {
  it.each(['dialog', 'body', 'explicit', 'inline'])('keeps the %s overlay in its intended layer', async (mode) => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    host.innerHTML = '<aside></aside><div class="s-modal__modal" role="dialog"><div class="row"></div></div>';
    const dialog = host.querySelector<HTMLElement>('[role="dialog"]')!;
    const target = host.querySelector('aside')!;
    const row = host.querySelector<HTMLElement>('.row')!;
    if (mode === 'body') host.appendChild(row);
    const wrapper = mount(SPopoverPanel, {
      attachTo: row,
      props: mode === 'inline' ? { teleportTo: null } : mode === 'explicit' ? { teleportTo: target } : {},
      slots: {
        reference: () => h('button', 'Options'),
        default: () => h('button', { class: 'edit-alert' }, 'Edit'),
      },
    });
    try {
      await wrapper.get('button').trigger('click');
      const panel = document.querySelector('.edit-alert')?.parentElement;
      if (mode === 'inline') expect(row.contains(panel ?? null)).toBe(true);
      else expect(panel?.parentElement).toBe(mode === 'explicit' ? target : mode === 'body' ? document.body : dialog);
    } finally {
      wrapper.unmount();
      host.remove();
    }
    expect(document.querySelector('.edit-alert')).toBeNull();
  });
});
