import { mount } from '@vue/test-utils';
import { h, nextTick, ref } from 'vue';
import { describe, expect, it, vi } from 'vitest';

import STable from '@/lib/soramitsu-ui/components/Table/STable.vue';
import STableColumn from '@/lib/soramitsu-ui/components/Table/STableColumn';

vi.mock('@soramitsu-ui/ui/components/icons', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  IconArrowTop16: { template: '<svg />' },
  IconArrowsChevronDownRounded24: { template: '<svg />' },
  SCheckboxAtom: { template: '<button :aria-checked="$attrs.checked" />' },
}));

const rows = [
  { meta: { id: 0 }, name: 'B' },
  { meta: { id: 1 }, name: 'A' },
];
const nameColumn = () => h(STableColumn, { prop: 'name', label: 'Name', sortable: true });
const selectionColumn = () => h(STableColumn, { type: 'selection', reserveSelection: true });

describe('STable', () => {
  it('keeps the header and rows mounted before the first size reading when cards are disabled', async () => {
    const wrapper = mount(STable, {
      props: { data: rows, adaptBreakpoint: 0 },
      slots: { default: nameColumn },
    });
    await nextTick();

    expect(wrapper.get('th').text()).toBe('Name');
    expect(wrapper.findAll('tbody tr')).toHaveLength(rows.length);
    expect(wrapper.find('.s-table__cards-grid').exists()).toBe(false);

    await wrapper.setProps({ adaptBreakpoint: 640 });
    expect(wrapper.findAll('.s-table-card')).toHaveLength(rows.length);
    await wrapper.setProps({ adaptBreakpoint: 0 });
    expect(wrapper.get('th').text()).toBe('Name');
    wrapper.unmount();
  });

  it('highlights the initial nested key and reports the previous row through both event names', async () => {
    const wrapper = mount(STable, {
      props: { data: rows, rowKey: 'meta.id', currentRowKey: 0, highlightCurrentRow: true, adaptBreakpoint: -1 },
      slots: { default: nameColumn },
    });
    await nextTick();
    expect(wrapper.get('.s-table__tr_current').text()).toBe('B');

    await wrapper.findAll('td')[1].trigger('click');
    expect(wrapper.get('.s-table__tr_current').text()).toBe('A');
    expect(wrapper.emitted('change:current')).toEqual([[rows[1], rows[0]]]);
    expect(wrapper.emitted('current-change')).toEqual(wrapper.emitted('change:current'));
    expect(wrapper.emitted('click:row')?.[0][0]).toBe(rows[1]);
    expect(wrapper.emitted('click:cell')?.[0][2]).toBe(wrapper.findAll('td')[1].element);
    expect(wrapper.emitted('row-click')).toEqual(wrapper.emitted('click:row'));
    expect(wrapper.emitted('cell-click')).toEqual(wrapper.emitted('click:cell'));
  });

  it('reserves only matching selections on refresh and forgets removed keys', async () => {
    const wrapper = mount(STable, {
      props: { data: rows, rowKey: 'meta.id', adaptBreakpoint: -1 },
      slots: { default: () => [selectionColumn(), nameColumn()] },
    });
    await nextTick();
    await wrapper.get('thead button[data-testid="table-selection-checkbox"]').trigger('click');
    expect(wrapper.emitted('select-all')).toEqual([[rows]]);
    const replacement = { meta: { id: 1 }, name: 'Updated' };
    await wrapper.setProps({ data: [replacement] });
    await wrapper.setProps({ data: [replacement, rows[0]] });

    const checks = wrapper.findAll('tbody button');
    expect(checks.map((check) => check.attributes('aria-checked'))).toEqual(['true', 'false']);
    await checks[1].trigger('click');
    expect(wrapper.emitted('select')).toEqual([[[replacement, rows[0]], rows[0]]]);
    expect(wrapper.emitted('change:selection')).toEqual([[rows], [[replacement, rows[0]]]]);
    expect(wrapper.emitted('selection-change')).toEqual(wrapper.emitted('change:selection'));
  });

  it('uses the initial expansion keys and toggles the displayed row', async () => {
    const wrapper = mount(STable, {
      props: { data: ref(rows).value, rowKey: 'meta.id', expandRowKeys: [0], adaptBreakpoint: -1 },
      slots: { default: () => h(STableColumn, { type: 'expand' }, { default: ({ row }) => row.name }) },
    });
    await nextTick();
    expect(wrapper.get('.s-table__expanded-block').text()).toBe('B');
    await wrapper.get('tbody button').trigger('click');
    expect(wrapper.find('.s-table__expanded-block').exists()).toBe(false);
    expect(wrapper.emitted('change:expand')).toEqual([[rows[0], []]]);
    expect(wrapper.emitted('expand-change')).toEqual(wrapper.emitted('change:expand'));
  });

  it('keeps the chosen order through refreshes and unregisters the correct column', async () => {
    const showName = ref(true);
    const wrapper = mount(STable, {
      props: { data: rows, defaultSort: { prop: 'name', order: 'ascending' }, adaptBreakpoint: -1 },
      slots: { default: () => [showName.value && nameColumn(), h(STableColumn, { prop: 'meta.id', label: 'ID' })] },
    });
    await nextTick();
    expect(wrapper.get('tbody tr').text()).toBe('A1');
    await wrapper.get('th').trigger('click');
    expect(wrapper.emitted('sort-change')?.[0][0]).toMatchObject({ prop: 'name', order: 'descending' });
    expect(wrapper.emitted('sort-change')).toEqual(wrapper.emitted('change:sort'));
    await wrapper.setProps({ data: [...rows].reverse() });
    expect(wrapper.get('tbody tr').text()).toBe('B0');

    showName.value = false;
    await nextTick();
    expect(wrapper.get('thead').text()).toBe('ID');
    expect(wrapper.get('tbody tr').text()).toBe('1');
  });

  it('selects cards with a key function and drops the selection when the key definition changes', async () => {
    const wrapper = mount(STable, {
      props: { data: rows, rowKey: (row: (typeof rows)[number]) => row.name },
      slots: { default: () => [selectionColumn(), nameColumn()] },
    });
    await nextTick();
    await wrapper.get('.s-table-card').trigger('click');
    await wrapper.setProps({ data: [{ ...rows[0] }] });
    expect(wrapper.get('.s-table-card_selected').text()).toContain('B');
    await wrapper.setProps({ rowKey: 'name' });
    expect(wrapper.find('.s-table-card_selected').exists()).toBe(false);
  });

  it('keeps programmatic order selections across layouts without emitting user actions', async () => {
    const wrapper = mount(STable, {
      props: { data: ref(rows).value, rowKey: 'meta.id', adaptBreakpoint: -1, highlightCurrentRow: true },
      slots: { default: () => [selectionColumn(), nameColumn()] },
    });
    await nextTick();
    wrapper.vm.toggleRowSelection(rows[1], true);
    wrapper.vm.setCurrentRow(rows[1]);
    wrapper.vm.sort({ prop: 'name', order: 'ascending' });
    await nextTick();
    expect(wrapper.get('tbody tr').classes()).toContain('s-table__tr_current');
    expect(wrapper.get('tbody button').attributes('aria-checked')).toBe('true');

    await wrapper.setProps({ adaptBreakpoint: 640 });
    expect(wrapper.get('.s-table-card_selected').text()).toContain('A');
    wrapper.vm.clearSelection();
    wrapper.vm.setCurrentRow();
    wrapper.vm.clearSort();
    await wrapper.setProps({ adaptBreakpoint: -1 });
    expect(wrapper.get('tbody tr').text()).toBe('B');
    expect(wrapper.find('.s-table__tr_current').exists()).toBe(false);
    expect(wrapper.find('tbody [aria-checked="true"]').exists()).toBe(false);
    expect(wrapper.emitted('selection-change')).toBeUndefined();
    expect(wrapper.emitted('sort-change')).toBeUndefined();
  });
});
