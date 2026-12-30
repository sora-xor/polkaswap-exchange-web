import { mount } from '@vue/test-utils';
import { afterEach, expect, test, vi } from 'vitest';
import { h } from 'vue';

import SPopover from './SPopover';

afterEach(() => vi.restoreAllMocks());

test('skips rendering without a trigger and explains the missing slot', () => {
  const debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
  const wrapper = mount(SPopover);

  expect(wrapper.element.nodeType).toBe(Node.COMMENT_NODE);
  expect(debug).toHaveBeenCalledWith(expect.stringContaining('"trigger" slot is required'));
  wrapper.unmount();
});

test('keeps only the first trigger when the slot returns multiple nodes', () => {
  const debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
  const wrapper = mount(SPopover, {
    slots: { trigger: () => [h('button', 'First'), h('button', 'Second')] },
  });

  expect(wrapper.findAll('button').map((button) => button.text())).toEqual(['First']);
  expect(debug).toHaveBeenCalledWith(expect.stringContaining('"trigger" slot should render exactly 1 element'));
  wrapper.unmount();
});

test('keeps the trigger and only the first node of a multi-node popper slot', () => {
  const debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
  const wrapper = mount(SPopover, {
    slots: {
      trigger: () => h('button', 'Trigger'),
      popper: () => [h('span', 'First'), h('span', 'Second')],
    },
  });

  expect(wrapper.get('button').text()).toBe('Trigger');
  expect(wrapper.findAll('span').map((span) => span.text())).toEqual(['First']);
  expect(debug).toHaveBeenCalledWith(expect.stringContaining('"popper" slot should return a single element'));
  wrapper.unmount();
});
