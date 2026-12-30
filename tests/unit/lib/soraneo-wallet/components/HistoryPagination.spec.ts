import { mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';

import { PaginationButton } from '@/consts';
import HistoryPagination from '@/lib/soraneo-wallet/src/components/HistoryPagination.vue';

vi.mock('@/composables/useTranslation', () => ({
  useTranslation: () => ({
    t: (key: string, args?: { first: string; second: number }) => (args ? `${args.first} of ${args.second}` : key),
  }),
}));

/** Mount real controls with only their UI framework primitives stubbed. */
function mountPager(total: number, lastPage: number) {
  return mount(HistoryPagination, {
    props: { total, lastPage },
    global: {
      stubs: {
        SPagination: { template: '<nav><slot /></nav>' },
        SButton: { template: '<button><slot /></button>' },
        SIcon: true,
      },
    },
  });
}

describe('history pagination', () => {
  it('keeps labels and actions in order and disables navigation at the edges and while loading', async () => {
    const wrapper = mountPager(25, 3);
    const controls = wrapper.findAll('button');
    const disabled = () => controls.map((button) => button.attributes('disabled') !== undefined);
    expect(disabled()).toEqual([true, true, false, false]);
    await wrapper.setProps({ currentPage: 2 });
    expect(controls.map((button) => button.attributes('aria-label'))).toEqual([
      'firstText',
      'prevText',
      'nextText',
      'lastText',
    ]);
    for (const button of controls) await button.trigger('click');
    expect(wrapper.emitted('pagination-click')).toEqual([
      [PaginationButton.First],
      [PaginationButton.Prev],
      [PaginationButton.Next],
      [PaginationButton.Last],
    ]);
    await wrapper.setProps({ currentPage: 3 });
    expect(disabled()).toEqual([false, false, true, true]);
    await wrapper.setProps({ loading: true });
    expect(disabled()).toEqual([true, true, true, true]);
  });

  it('shows zero for an empty result and the actual item range for a partial page', async () => {
    const wrapper = mountPager(0, 0);
    expect(wrapper.get('.el-pagination__total').text()).toBe('0 of 0');
    expect(wrapper.findAll('button').every((button) => button.attributes('disabled') !== undefined)).toBe(true);
    await wrapper.setProps({ total: 13, currentPage: 2, lastPage: 2 });
    expect(wrapper.get('.el-pagination__total').text()).toBe('11-13 of 13');
  });
});
