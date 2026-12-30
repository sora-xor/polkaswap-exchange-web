import { mount, flushPromises } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import { nextTick } from 'vue';

import { book, order, table, tableStubs, toggleRowSelection } from '@stubs/orderTable';
import OpenOrders from '@/features/misc/components/order-book/Tables/OpenOrders.vue';
import { OrderBookStatus } from '@/lib/substrate/liquidity-proxy';
import { FPNumber } from '@/lib/substrate/sdk';

/** Exercise the parent, paginated table and order store bindings together. */
function open(count: number) {
  book.userLimitOrders = Array.from({ length: count }, (_, i) => order(i));
  return mount(OpenOrders, { global: { stubs: tableStubs } });
}

describe('OpenOrders.vue', () => {
  it('subscribes to the newest ten orders and only renews on changes to visible IDs', async () => {
    const wrapper = open(12);
    await flushPromises();
    expect(book.subscribeOnLimitOrders).toHaveBeenCalledWith([11, 10, 9, 8, 7, 6, 5, 4, 3, 2]);
    const pager = wrapper.getComponent({ name: 'HistoryPagination' });
    pager.vm.$emit('pagination-click', 'next');
    await flushPromises();
    expect(book.subscribeOnLimitOrders).toHaveBeenLastCalledWith([1, 0]);
    book.userLimitOrders = book.userLimitOrders.map((item) => ({ ...item, amount: FPNumber.ONE }));
    await nextTick();
    expect(book.subscribeOnLimitOrders).toHaveBeenCalledTimes(2);
    book.userLimitOrders = [order(77), ...book.userLimitOrders.slice(1)];
    await flushPromises();
    expect(book.subscribeOnLimitOrders).toHaveBeenLastCalledWith([2, 1]);
    book.userLimitOrders = [];
    await nextTick();
    expect(book.resetPagedUserLimitOrdersSubscription).toHaveBeenCalledOnce();
  });

  it('preserves off-page selections across bulk changes and restores rows after fills', async () => {
    const wrapper = open(12);
    const grid = wrapper.getComponent(table);
    const pager = wrapper.getComponent({ name: 'HistoryPagination' });
    grid.vm.$emit('cell-click', grid.props('data')[0]);
    await nextTick();
    expect(book.ordersToBeCancelled).toEqual([order(11)]);
    pager.vm.$emit('pagination-click', 'next');
    await nextTick();
    grid.vm.$emit('selection-change', grid.props('data'));
    await nextTick();
    expect(book.ordersToBeCancelled.map(({ id }) => id)).toEqual([11, 1, 0]);
    grid.vm.$emit('cell-click', grid.props('data')[1]);
    await nextTick();
    expect(book.ordersToBeCancelled.map(({ id }) => id)).toEqual([11, 1]);
    grid.vm.$emit('selection-change', []);
    await nextTick();
    expect(book.ordersToBeCancelled).toEqual([order(11)]);
    pager.vm.$emit('pagination-click', 'prev');
    await nextTick();
    toggleRowSelection.mockClear();
    book.userLimitOrders = [...book.userLimitOrders.slice(0, 11), order(11, { amount: FPNumber.ONE })];
    await nextTick();
    expect(toggleRowSelection).toHaveBeenCalledWith(grid.props('data')[0], true);
    expect(book.ordersToBeCancelled[0].amount.toString()).toBe('1');
    book.userLimitOrders = [...book.userLimitOrders.slice(0, 11), order(12)];
    await nextTick();
    expect(book.ordersToBeCancelled).toEqual([]);
  });

  it('ignores changes in a stopped book and clears selection and feeds on unmount', async () => {
    const wrapper = open(2);
    const grid = wrapper.getComponent(table);
    book.ordersToBeCancelled = [order(0)];
    book.currentOrderBook = { ...book.currentOrderBook, status: OrderBookStatus.Stop };
    await nextTick();
    grid.vm.$emit('cell-click', grid.props('data')[1]);
    grid.vm.$emit('selection-change', []);
    expect(book.ordersToBeCancelled).toEqual([order(0)]);
    wrapper.unmount();
    expect(book.ordersToBeCancelled).toEqual([]);
    expect(book.resetPagedUserLimitOrdersSubscription).toHaveBeenCalledOnce();
  });
});
