import { parse } from '@vue/compiler-sfc';
import { mount } from '@vue/test-utils';
import { compileString } from 'sass';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { settingsStoreMock } = vi.hoisted(() => ({
  settingsStoreMock: {
    adsArray: [] as Array<{ title: string; img: string; link: string }>,
  },
}));

vi.mock('@/stores/settings', () => ({
  useSettingsStore: () => settingsStoreMock,
}));

vi.mock('@/composables/useTranslation', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

import AppMarketing from '@/components/App/Header/AppMarketing.vue';
import appMarketingSource from '@/components/App/Header/AppMarketing.vue?raw';

const mountComponent = () =>
  mount(AppMarketing, {
    global: {
      stubs: {
        's-icon': {
          props: ['name', 'size'],
          template: '<i class="s-icon-stub" :data-name="name" :data-size="size"></i>',
        },
      },
      directives: {
        button: vi.fn(),
      },
    },
  });

describe('AppMarketing', () => {
  beforeEach(() => {
    settingsStoreMock.adsArray = [];
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('does not render when there are no marketing cards', () => {
    const wrapper = mountComponent();

    expect(wrapper.find('.marketing').exists()).toBe(false);
  });

  it('renders marketing card and resolves link target based on href type', async () => {
    settingsStoreMock.adsArray = [{ title: 'NOW IN TELEGRAM', img: '/x.png', link: '/#/swap/XOR/DAI' }];

    const wrapper = mountComponent();
    await wrapper.vm.$nextTick();

    const card = wrapper.find('.marketing-card');
    expect(card.exists()).toBe(true);
    expect(card.attributes('dir')).toBe('ltr');
    expect(card.attributes('target')).toBe('_self');
    expect(card.attributes('href')).toBe('#/swap/XOR/DAI');
    expect(wrapper.text()).toContain('NOW IN TELEGRAM');
    expect(wrapper.find('.marketing-prev').exists()).toBe(false);
    expect(wrapper.find('.marketing-next').exists()).toBe(false);
  });

  it('leaves announcements still until the user browses them and wraps both directions', async () => {
    settingsStoreMock.adsArray = [
      { title: 'A', img: '/a.png', link: 'https://example.com/a' },
      { title: 'B', img: '/b.png', link: '#/bridge' },
    ];
    const wrapper = mountComponent();
    const link = wrapper.get('.marketing-card').element;
    const initial = wrapper.get('.marketing-message');
    expect(initial.classes()).toEqual(['marketing-message']);
    await vi.advanceTimersByTimeAsync(180_000);
    expect(wrapper.find('.marketing-card').text()).toBe('A');
    await wrapper.find('.marketing-next').trigger('click');
    expect(wrapper.get('.marketing-message').element).not.toBe(initial.element);
    expect(wrapper.get('.marketing-message').classes()).toContain('next');
    expect(wrapper.find('.marketing-card').attributes('href')).toBe('#/bridge');
    expect(wrapper.find('.marketing-card').attributes('target')).toBe('_self');
    await wrapper.find('.marketing-next').trigger('click');
    expect(wrapper.find('.marketing-card').text()).toBe('A');
    await wrapper.find('.marketing-prev').trigger('click');
    expect(wrapper.get('.marketing-card').element).toBe(link);
    expect(wrapper.get('.marketing-message').classes()).toContain('previous');
    expect(wrapper.findAll('.marketing-message')).toHaveLength(1);
    expect(wrapper.find('.marketing-card').text()).toBe('B');
    expect(wrapper.find('.marketing-prev').attributes('aria-label')).toBeTruthy();
  });

  it('mirrors only the navigation chevrons in RTL and keeps their actions in announcement order', async () => {
    settingsStoreMock.adsArray = [
      { title: 'A', img: '/a.png', link: 'https://example.com/a' },
      { title: 'B', img: '/b.png', link: 'https://example.com/b' },
      { title: 'C', img: '/c.png', link: 'https://example.com/c' },
    ];

    const wrapper = mountComponent();
    const previous = wrapper.get('[aria-label="ux.announcements.previous"]');
    const next = wrapper.get('[aria-label="ux.announcements.next"]');
    const card = wrapper.get('.marketing-card');
    // Vitest omits component styles, so load the carousel SCSS for the direction change.
    const style = document.createElement('style');
    style.textContent = compileString(parse(appMarketingSource).descriptor.styles[0].content).css;
    const originalDir = document.documentElement.getAttribute('dir');
    document.head.append(style);
    document.body.append(wrapper.element);
    try {
      document.dir = 'ltr';
      expect(previous.get('i').attributes('data-name')).toBe('arrows-chevron-left-rounded-24');
      expect(next.get('i').attributes('data-name')).toBe('arrows-chevron-right-rounded-24');
      for (const control of [previous, next]) {
        expect(getComputedStyle(control.get('i').element).transform).not.toBe('scaleX(-1)');
      }

      document.dir = 'rtl';
      for (const control of [previous, next]) {
        expect(getComputedStyle(control.get('i').element).transform).toBe('scaleX(-1)');
      }
      expect(getComputedStyle(card.get('i').element).transform).not.toBe('scaleX(-1)');
      await previous.trigger('click');
      expect(card.text()).toBe('C');
      await next.trigger('click');
      expect(card.text()).toBe('A');
    } finally {
      if (originalDir === null) document.documentElement.removeAttribute('dir');
      else document.dir = originalDir;
      style.remove();
      wrapper.unmount();
    }
  });
});
