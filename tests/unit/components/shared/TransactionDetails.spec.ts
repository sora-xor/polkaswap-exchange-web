import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import { h } from 'vue';

import buttonDirective from '@/directives/button';
import SModal from '@/lib/soramitsu-ui/components/Modal/SModal.vue';

vi.mock('@/composables/useTranslation', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
  }),
}));

const PopoverStub = {
  name: 'SPopoverPanelStub',
  props: ['show', 'disabled', 'placement', 'popperClass', 'trigger', 'visibleArrow'],
  emits: ['update:show'],
  template: '<div class="popover-stub"><slot name="reference" /><div class="popover-content"><slot /></div></div>',
};

const IconStub = {
  name: 'SIconStub',
  props: ['name', 'size'],
  template: '<i class="s-icon-stub" :data-name="name" :data-size="size"></i>',
};

import TransactionDetails from '@/components/shared/TransactionDetails.vue';

describe('TransactionDetails', () => {
  const mountComponent = (
    props?: Record<string, unknown>,
    slots?: Record<string, string>,
    attrs?: Record<string, string>
  ) =>
    mount(TransactionDetails, {
      props,
      slots,
      attrs,
      global: {
        stubs: {
          's-popover-panel': PopoverStub,
          's-icon': IconStub,
        },
        directives: {
          button: {
            created: () => undefined,
          },
        },
      },
    });

  it('renders passthrough content when infoOnly', () => {
    const wrapper = mountComponent(undefined, { default: '<div class="content-slot">Details</div>' });

    expect(wrapper.find('.content-slot').exists()).toBe(true);
    expect(wrapper.find('.popover-stub').exists()).toBe(false);
  });

  it('forwards attrs to infoOnly root container', () => {
    const wrapper = mountComponent(
      { infoOnly: true },
      { default: '<div class="content-slot">Details</div>' },
      { class: 'swap-details', 'data-test-id': 'details-wrapper' }
    );

    expect(wrapper.classes()).toContain('swap-details');
    expect(wrapper.attributes('data-test-id')).toBe('details-wrapper');
  });

  it('shows popover trigger with default icon and toggles icon when visible', async () => {
    const wrapper = mountComponent({ infoOnly: false }, { default: '<p class="details">Content</p>' });

    expect(wrapper.find('.transaction-details').exists()).toBe(true);
    expect(wrapper.find('.s-icon-stub').attributes('data-name')).toBe('arrows-chevron-bottom-24');

    const visibleRef = (wrapper.vm as unknown as { $: { exposed: { visible: { value: boolean } } } }).$.exposed.visible;
    visibleRef.value = true;
    await wrapper.vm.$nextTick();

    expect(wrapper.find('.s-icon-stub').attributes('data-name')).toBe('arrows-chevron-top-24');
  });

  it('toggles inline details in document flow without creating a popover', async () => {
    const wrapper = mountComponent(
      { infoOnly: false, inline: true },
      {
        reference: '<span class="reference-slot">Network Fee</span>',
        default: '<p class="details">Content</p>',
      },
      { class: 'swap-details' }
    );

    const trigger = wrapper.find('.transaction-details');
    const chevron = trigger.get('.s-icon-stub');

    expect(wrapper.find('.popover-stub').exists()).toBe(false);
    expect(chevron.attributes('data-name')).toBe('arrows-chevron-bottom-24');
    expect(wrapper.find('.transaction-details-inline').classes()).toContain('swap-details');
    expect(trigger.attributes('aria-expanded')).toBe('false');
    expect(wrapper.find('.transaction-details-inline-content').exists()).toBe(false);

    await trigger.trigger('click');

    expect(trigger.attributes('aria-expanded')).toBe('true');
    expect(wrapper.find('.transaction-details-inline-content .details').text()).toBe('Content');
    expect(trigger.classes()).toContain('visible');
    expect(trigger.get('.s-icon-stub').element).toBe(chevron.element);
    expect(chevron.attributes('data-name')).toBe('arrows-chevron-bottom-24');

    await trigger.trigger('click');

    expect(trigger.attributes('aria-expanded')).toBe('false');
    expect(trigger.classes()).not.toContain('visible');
    expect(wrapper.find('.transaction-details-inline-content').exists()).toBe(false);
  });

  /** Exercise the real modal context and keyboard behavior without teleporting outside the test. */
  const mountDialog = (infoOnly: boolean) =>
    mount(SModal, {
      props: { show: true, teleportTo: null, focusTrap: false },
      slots: {
        default: () => h(TransactionDetails, { infoOnly }, () => h('p', 'Network Fee')),
      },
      global: { directives: { button: buttonDirective } },
    });

  it('reveals the card and its toggle together inside a scrollable dialog', async () => {
    const wrapper = mountDialog(false);
    const details = wrapper.get<HTMLElement>('[role="dialog"] .transaction-details-inline');
    const trigger = details.get('[role="button"]');
    const scrollIntoView = vi.fn();
    details.element.scrollIntoView = scrollIntoView;
    expect(trigger.attributes('aria-expanded')).toBe('false');
    expect(details.find('p').exists()).toBe(false);

    await trigger.trigger('click');
    expect(trigger.attributes('aria-expanded')).toBe('true');
    expect(details.get('.transaction-details-inline-content').text()).toBe('Network Fee');
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });

    await trigger.trigger('keydown', { key: 'Enter' });
    expect(trigger.attributes('aria-expanded')).toBe('false');
    expect(details.find('p').exists()).toBe(false);
    expect(scrollIntoView).toHaveBeenCalledOnce();
    wrapper.unmount();
  });

  it('keeps confirmation details visible without a toggle inside a dialog', () => {
    const wrapper = mountDialog(true);
    expect(wrapper.get('[role="dialog"] p').text()).toBe('Network Fee');
    expect(wrapper.find('.transaction-details').exists()).toBe(false);
    wrapper.unmount();
  });

  it('reverses the same panel without scrolling or unmounting for an interrupted transition', async () => {
    const wrapper = mountDialog(false);
    const details = wrapper.get<HTMLElement>('.transaction-details-inline');
    const panel = details.get<HTMLElement>('.transaction-details-inline-panel');
    const trigger = details.get('[role="button"]');
    const scroll = vi.fn();
    details.element.scrollIntoView = scroll;
    const opening = Promise.withResolvers<void>();
    const closing = Promise.withResolvers<void>();
    const reopening = Promise.withResolvers<void>();
    panel.element.getAnimations = vi
      .fn()
      .mockReturnValueOnce([{ finished: opening.promise }])
      .mockReturnValueOnce([{ finished: closing.promise }])
      .mockReturnValueOnce([{ finished: reopening.promise }])
      .mockReturnValue([]);

    await trigger.trigger('click');
    const content = details.get('p').element;
    expect(panel.classes()).toContain('moving');
    expect(panel.attributes('inert')).toBeUndefined();
    expect(scroll).not.toHaveBeenCalled();

    await trigger.trigger('click');
    expect(panel.attributes('inert')).toBeDefined();
    expect(details.get('p').element).toBe(content);
    await trigger.trigger('click');
    opening.reject();
    closing.reject();
    await flushPromises();
    expect(panel.classes()).toContain('moving');
    expect(details.get('p').element).toBe(content);
    expect(scroll).not.toHaveBeenCalled();

    reopening.resolve();
    await flushPromises();
    expect(panel.classes()).not.toContain('moving');
    expect(panel.attributes('inert')).toBeUndefined();
    expect(scroll).toHaveBeenCalledOnce();
    expect(scroll).toHaveBeenCalledWith({ block: 'nearest' });
    await trigger.trigger('click');
    expect(details.find('p').exists()).toBe(false);
  });

  it('finishes closing on a change to reduced motion even if the row transition is cancelled', async () => {
    const wrapper = mountComponent({ infoOnly: false, inline: true }, { default: '<p>Fees</p>' });
    const panel = wrapper.get<HTMLElement>('.transaction-details-inline-panel');
    const trigger = wrapper.get('.transaction-details');
    await trigger.trigger('click');
    const closing = Promise.withResolvers<void>();
    panel.element.getAnimations = vi.fn().mockReturnValue([{ finished: closing.promise }]);

    await wrapper.setProps({ disabled: true });
    expect(trigger.attributes('aria-expanded')).toBe('false');
    expect(panel.attributes('inert')).toBeDefined();
    expect(panel.get('p').text()).toBe('Fees');
    closing.reject(new DOMException('Transition cancelled', 'AbortError'));
    await flushPromises();
    expect(panel.classes()).not.toContain('moving');
    expect(panel.find('p').exists()).toBe(false);
  });

  it('keeps external class on wrapper when rendered through popover branch', () => {
    const wrapper = mountComponent({ infoOnly: false }, undefined, {
      class: 'swap-details',
      'data-test-id': 'details-wrapper',
    });

    const wrapperHost = wrapper.find('.swap-details');
    expect(wrapperHost.exists()).toBe(true);
    expect(wrapperHost.attributes('data-test-id')).toBe('details-wrapper');
    expect(wrapper.find('.transaction-details').exists()).toBe(true);
  });

  it('disables trigger when disabled prop passed', () => {
    const wrapper = mountComponent({ infoOnly: false, disabled: true });

    expect(wrapper.find('.transaction-details').classes()).toContain('disabled');
    expect(wrapper.findComponent({ name: 'SPopoverPanelStub' }).props('disabled')).not.toBe(true);
    const visibleRef = (wrapper.vm as unknown as { $: { exposed: { visible: { value: boolean } } } }).$.exposed.visible;
    expect(visibleRef.value).toBe(false);
  });
});
