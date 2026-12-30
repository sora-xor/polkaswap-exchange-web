import { mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { TABLE_API_KEY, type TableApi } from '@/lib/soramitsu-ui/components/Table/api';
import type { TableColumnAlign, TableColumnType } from '@/lib/soramitsu-ui/components/Table/types';
import STableColumn from '@/lib/soramitsu-ui/components/Table/STableColumn';

const register = vi.fn<TableApi['register']>();
const global = { provide: { [TABLE_API_KEY]: { register } } };
const registeredColumn = () => register.mock.calls.at(-1)![0];

describe('STableColumn', () => {
  beforeEach(() => {
    register.mockClear();
  });

  it('registers a default column with width, sorting, classes, and slots', async () => {
    const formatter = vi.fn();
    const sortMethod = vi.fn();
    const selectable = vi.fn();

    mount(STableColumn, {
      global,
      props: {
        type: 'default',
        label: 'Amount',
        prop: 'amount.value',
        width: '120px',
        minWidth: '96',
        sortable: 'custom',
        sortMethod,
        sortBy: ['amount.value'],
        sortOrders: ['descending', 'ascending', null],
        formatter,
        showOverflowTooltip: true,
        align: 'right',
        headerAlign: 'center',
        className: 'amount-cell',
        labelClassName: 'amount-header',
        selectable,
        reserveSelection: true,
      },
      slots: {
        default: '<span class="cell-slot" />',
        header: '<span class="header-slot" />',
      },
    });
    await nextTick();

    expect(register).toHaveBeenCalledTimes(1);
    expect(registeredColumn()).toMatchObject({
      id: expect.any(String),
      type: 'default',
      label: 'Amount',
      prop: 'amount.value',
      width: 120,
      minWidth: 96,
      sortable: 'custom',
      sortMethod,
      sortBy: ['amount.value'],
      sortOrders: ['descending', 'ascending', null],
      formatter,
      showOverflowTooltip: true,
      align: 'right',
      headerAlign: 'center',
      className: 'amount-cell',
      labelClassName: 'amount-header',
      selectable,
      reserveSelection: true,
    });
    expect(typeof registeredColumn().cellSlot).toBe('function');
    expect(typeof registeredColumn().headerSlot).toBe('function');
  });

  it('updates the registered api object when props change', async () => {
    const wrapper = mount(STableColumn, {
      global,
      props: {
        label: 'Initial',
        prop: 'initial',
        width: '80',
        sortable: false,
      },
    });
    const api = registeredColumn();

    await wrapper.setProps({
      label: 'Updated',
      prop: 'updated',
      width: '140',
      sortable: true,
      align: 'center',
    });

    expect(api).toMatchObject({
      label: 'Updated',
      prop: 'updated',
      width: 140,
      sortable: true,
      align: 'center',
      headerAlign: 'center',
    });
  });

  it('uses fixed width presets for action columns and falls back invalid prop values', async () => {
    mount(STableColumn, {
      global,
      props: {
        type: 'selection',
        width: '300',
        minWidth: '300',
      },
    });
    await nextTick();
    expect(registeredColumn()).toMatchObject({ type: 'selection', width: 52, minWidth: 52 });

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    mount(STableColumn, {
      global,
      props: {
        type: 'details',
        align: 'not-valid' as TableColumnAlign,
        headerAlign: 'also-invalid' as TableColumnAlign,
        width: 'not-a-number',
        minWidth: 'not-a-number',
      },
    });
    await nextTick();
    expect(registeredColumn()).toMatchObject({
      type: 'details',
      width: 40,
      minWidth: 40,
      align: 'left',
      headerAlign: 'left',
    });
    expect(warn).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });

  it('falls back default column widths when numeric props are omitted or invalid', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    mount(STableColumn, {
      global,
      props: {
        type: 'not-valid' as TableColumnType,
        width: '',
        minWidth: '',
      },
    });
    await nextTick();

    expect(registeredColumn()).toMatchObject({
      type: 'default',
      width: null,
      minWidth: 80,
    });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('not-valid'));
    warn.mockRestore();
  });
});
