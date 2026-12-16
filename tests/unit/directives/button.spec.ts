import { mount } from '@vue/test-utils';
import { defineComponent } from 'vue';
import { describe, expect, it, vi } from 'vitest';

import buttonDirective from '@/directives/button';

const mountWithDirective = (template: string) =>
  mount(
    defineComponent({
      template,
      setup() {
        const handleClick = vi.fn();

        return {
          handleClick,
        };
      },
    }),
    {
      global: {
        directives: {
          button: buttonDirective,
        },
      },
    }
  );

describe('button directive', () => {
  it.each(['Enter', ' '])('adds button semantics and activates the focused element with %j', async (key) => {
    const wrapper = mountWithDirective('<div v-button class="target" @click="handleClick">Action</div>');
    const target = wrapper.get('.target');

    await target.trigger('keydown', { key });

    expect(target.attributes('role')).toBe('button');
    expect(target.attributes('tabindex')).toBe('0');
    expect(target.classes()).toContain('s-clickable');
    expect((wrapper.vm as { handleClick: ReturnType<typeof vi.fn> }).handleClick).toHaveBeenCalledTimes(1);
  });

  it.each(['Enter', ' '])('leaves %j on a nested button to its native handler', (key) => {
    const wrapper = mountWithDirective('<div v-button @click="handleClick"><button type="button">Pin</button></div>');
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });

    wrapper.get('button').element.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(false);
    expect((wrapper.vm as { handleClick: ReturnType<typeof vi.fn> }).handleClick).not.toHaveBeenCalled();
  });

  it('respects explicit tabindex control when disabled via binding', () => {
    const wrapper = mountWithDirective('<div v-button="false" class="target" tabindex="-1">Action</div>');
    const target = wrapper.get('.target');

    expect(target.attributes('tabindex')).toBe('-1');
  });
});
