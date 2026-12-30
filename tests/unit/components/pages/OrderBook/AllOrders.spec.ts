import { flushPromises, mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { nextTick } from 'vue';

import { book, order, wallet, table, tableStubs } from '@stubs/orderTable';
import AllOrders from '@/features/misc/components/order-book/Tables/AllOrders.vue';
import { Filter, OrderStatus, type OrderData } from '@/types/orderBook';

const fetchOrders = vi.fn<typeof import('@/indexer/queries/orderBook/orders').fetchOrderBookAccountOrders>();
vi.mock('@/indexer/queries/orderBook/orders', () => ({
  fetchOrderBookAccountOrders: (...args: Parameters<typeof fetchOrders>) => fetchOrders(...args),
}));

describe('AllOrders.vue', () => {
  beforeEach(() => {
    fetchOrders.mockReset();
  });

  it('fetches once per market and filters the same history for executed trades', async () => {
    fetchOrders.mockResolvedValue([order(1), order(2, { status: OrderStatus.Filled })]);
    const wrapper = mount(AllOrders, { global: { stubs: tableStubs } });
    await flushPromises();
    expect(fetchOrders).toHaveBeenCalledWith('alice', book.currentOrderBook.orderBookId);
    const grid = wrapper.getComponent(table);
    expect(grid.props('data')).toHaveLength(2);
    await wrapper.setProps({ filter: Filter.executed });
    expect(grid.props('data')).toMatchObject([{ id: 2, status: 'orderBook.orderStatus.filled' }]);
    expect(fetchOrders).toHaveBeenCalledOnce();
  });

  it('clears the previous account immediately and ignores stale responses and failures', async () => {
    const earlier = Promise.withResolvers<OrderData[]>();
    fetchOrders
      .mockResolvedValueOnce([order(1)])
      .mockReturnValueOnce(earlier.promise)
      .mockResolvedValueOnce([order(3)])
      .mockRejectedValueOnce(new Error('offline'));
    const wrapper = mount(AllOrders, { global: { stubs: tableStubs } });
    const grid = wrapper.getComponent(table);
    await flushPromises();
    expect(grid.props('data')).toMatchObject([{ id: 1 }]);
    wallet.address = 'bob';
    await nextTick();
    expect(grid.props('data')).toEqual([]);
    book.currentOrderBook = { ...book.currentOrderBook, orderBookId: { dexId: 1, base: 'other', quote: 'quote' } };
    await flushPromises();
    expect(fetchOrders).toHaveBeenLastCalledWith('bob', book.currentOrderBook.orderBookId);
    earlier.resolve([order(2)]);
    await flushPromises();
    expect(grid.props('data')).toMatchObject([{ id: 3 }]);
    wallet.soraNetwork = 'test';
    await flushPromises();
    expect(grid.props('data')).toEqual([]);
    expect(wrapper.text()).toContain('orderBook.orderTable.noOrders');
    wallet.address = '';
    await flushPromises();
    expect(fetchOrders).toHaveBeenCalledTimes(4);
  });
});
