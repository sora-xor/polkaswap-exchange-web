import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';

import { fiat, order, table, tableStubs } from '@stubs/orderTable';
import OrderTable from '@/features/misc/components/order-book/Tables/OrderTable.vue';
import { FPNumber } from '@/lib/substrate/sdk';
import { OrderStatus } from '@/types/orderBook';

describe('OrderTable.vue', () => {
  it('formats executed quantities separately from the original order and keeps small ticks', () => {
    const precise = order(2, {
      price: new FPNumber('1.00000001'),
      amount: new FPNumber('1.234000001'),
      status: OrderStatus.Aligned,
    });
    const wrapper = mount(OrderTable, { props: { orders: [order(1), precise] }, global: { stubs: tableStubs } });
    const rows = wrapper.getComponent(table).props('data');
    expect(rows[0]).toMatchObject({
      pair: 'BASE-QUOTE',
      total: '20',
      filled: '60%',
      amount: '6',
      originalAmount: '10',
    });
    expect(rows[1]).toMatchObject({
      price: '1.00000001',
      amount: '8.765999999',
      filled: '87.65%',
      status: 'orderBook.orderStatus.canceled',
    });
    expect(rows[1].order.amount.toString()).toBe('1.234000001');
    expect(fiat.mock.calls[1][0].toString()).toBe('10.0000001');
  });

  it('keeps fractional fills and quote totals for indivisible lots without rounding a partial fill up', () => {
    const orders = [
      order(1, { originalAmount: new FPNumber(3, 0), amount: new FPNumber(1, 0), price: new FPNumber('0.25') }),
      order(2, { originalAmount: new FPNumber(100000, 0), amount: new FPNumber(1, 0) }),
    ];
    const wrapper = mount(OrderTable, { props: { orders }, global: { stubs: tableStubs } });
    expect(wrapper.getComponent(table).props('data')).toMatchObject([
      { filled: '66.66%', total: '0.75' },
      { filled: '99.99%' },
    ]);
  });

  it('keeps unavailable prices separate from a verified zero and ignores history selection', () => {
    const missing = order(1, { orderBookId: { base: 'base', quote: 'missing', dexId: 0 } });
    const wrapper = mount(OrderTable, {
      props: { orders: [missing, order(2, { price: FPNumber.ZERO })] },
      global: { stubs: tableStubs },
    });
    const grid = wrapper.getComponent(table);
    const rows = grid.props('data');
    expect(rows[0]).toMatchObject({ pair: 'BASE-missing', total: undefined });
    expect(rows[1].total).toBe('0');
    grid.vm.$emit('cell-click', rows[0]);
    grid.vm.$emit('selection-change', rows);
    expect(wrapper.emitted('selection-change')).toBeUndefined();
    expect(wrapper.emitted('page-updated')).toBeUndefined();
  });

  it('formats only the visible page and clamps it when orders disappear', async () => {
    const orders = Array.from({ length: 12 }, (_, i) => order(i));
    const wrapper = mount(OrderTable, { props: { orders }, global: { stubs: tableStubs } });
    const pagination = wrapper.getComponent({ name: 'HistoryPagination' });
    expect(fiat).toHaveBeenCalledTimes(10);
    pagination.vm.$emit('pagination-click', 'next');
    await wrapper.vm.$nextTick();
    expect(pagination.props('currentPage')).toBe(2);
    expect(wrapper.getComponent(table).props('data')).toHaveLength(2);
    expect(fiat).toHaveBeenCalledTimes(12);
    await wrapper.setProps({ orders: orders.slice(0, 4) });
    expect(pagination.props('currentPage')).toBe(1);
    expect(wrapper.getComponent(table).props('data')).toHaveLength(4);
    await wrapper.setProps({ orders: [] });
    expect(wrapper.text()).toContain('orderBook.orderTable.noOrders');
  });
});
