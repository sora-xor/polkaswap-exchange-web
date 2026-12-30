import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import { watch } from 'vue';

import { bridge, bridgeTransaction, moonpay, settings, web3 } from './moonpayFixture';
import MoonpayHistory from '@/features/deposit/components/moonpay/MoonpayHistory.vue';
import type { EthHistory } from '@/lib/substrate/sdk/bridgeProxy/eth/types';
import { MoonpayTransactionStatus, type MoonpayTransaction } from '@/utils/moonpay';

vi.mock('@/lib/soraneo-wallet/src/components/FormattedAmount.vue', () => ({
  default: {
    props: ['value', 'assetSymbol'],
    template: '<span class="formatted-amount">{{ value }} {{ assetSymbol }}</span>',
  },
}));

const { internalWallet, walletConnect, prepareMoonpayTxForBridgeTransfer } = bridge;

/** Return one completed order for the default external wallet. */
function order(id = 'tx-1') {
  return {
    id,
    createdAt: '2025-01-01T00:00:00.000Z',
    updatedAt: '2025-01-01T00:00:00.000Z',
    walletAddress: '0xabc',
    status: MoonpayTransactionStatus.Completed,
    baseCurrencyId: 'usd',
    baseCurrencyAmount: 10,
    currencyId: 'eth',
    quoteCurrencyAmount: 0.5,
    cryptoTransactionId: 'tx-hash',
    returnUrl: 'https://buy.moonpay.com/order',
  } satisfies MoonpayTransaction & { walletAddress: string; returnUrl: string };
}

/** Render the real history navigation inside a plain pagination container. */
function mountComponent() {
  return mount(MoonpayHistory, { global: { stubs: { 's-pagination': { template: '<div><slot /></div>' } } } });
}

/** Open details using the same row click as a buyer. */
async function openDetails(item = order()) {
  moonpay.transactions = [item];
  const wrapper = mountComponent();
  await flushPromises();
  await wrapper.get('.moonpay-history-item').trigger('click');
  return wrapper;
}

describe('MoonpayHistory.vue', () => {
  it('loads the new account after the store retires a pending previous request', async () => {
    const previous = Promise.withResolvers<undefined>();
    const requests: string[] = [];
    let fetching = false;
    moonpay.getTransactions
      .mockImplementationOnce(async () => {
        requests.push(internalWallet.soraAddress.value);
        fetching = true;
        // Pinia installs its synchronous invalidation watcher after the component's account watcher.
        watch(
          internalWallet.soraAddress,
          () => {
            fetching = false;
          },
          { flush: 'sync', once: true }
        );
        return previous.promise;
      })
      .mockImplementationOnce(async () => {
        if (!fetching) requests.push(internalWallet.soraAddress.value);
      });
    mountComponent();
    await flushPromises();
    expect(requests).toEqual(['cn-first']);
    internalWallet.soraAddress.value = 'cn-second';
    await flushPromises();
    previous.resolve(undefined);
    await flushPromises();
    expect(requests).toEqual(['cn-first', 'cn-second']);
  });

  it('requires a separate action after connecting the external wallet', async () => {
    walletConnect.evmAddress.value = '';
    const wrapper = await openDetails();
    const button = wrapper.get('.moonpay-details-button');
    expect(button.text()).toBe('connectWalletText');
    expect(button.attributes('disabled')).toBeUndefined();
    await button.trigger('click');
    expect(walletConnect.connectEvmWallet).toHaveBeenCalledOnce();
    expect(prepareMoonpayTxForBridgeTransfer).not.toHaveBeenCalled();
  });

  it.each(['account', 'network', 'provider key'])('retires details and reloads on a change of %s', async (field) => {
    const wrapper = await openDetails();
    if (field === 'account') internalWallet.soraAddress.value = 'cn-second';
    if (field === 'network') settings.soraNetwork = 'test';
    if (field === 'provider key') settings.moonpayApiKey = 'second';
    await flushPromises();
    expect(wrapper.find('.moonpay-details-button').exists()).toBe(false);
    expect(moonpay.getTransactions).toHaveBeenCalledTimes(2);
    expect(moonpay.getTransactions).toHaveBeenLastCalledWith(true);
    expect(prepareMoonpayTxForBridgeTransfer).not.toHaveBeenCalled();
  });

  it('withdraws the transfer action when a purchase fails', async () => {
    const wrapper = await openDetails();
    moonpay.transactions[0].status = MoonpayTransactionStatus.Failed;
    await wrapper.vm.$nextTick();
    expect(wrapper.find('.moonpay-details-button').exists()).toBe(false);
    expect(prepareMoonpayTxForBridgeTransfer).not.toHaveBeenCalled();
  });

  it('prevents duplicate clicks during transfer preparation', async () => {
    const wrapper = await openDetails();
    const wait = Promise.withResolvers<void>();
    prepareMoonpayTxForBridgeTransfer.mockReturnValueOnce(wait.promise);
    const button = wrapper.get('.moonpay-details-button');
    await button.trigger('click');
    await button.trigger('click');
    wait.resolve();
    expect(prepareMoonpayTxForBridgeTransfer).toHaveBeenCalledOnce();
  });

  it('initialises moonpay data on mount', async () => {
    mountComponent();
    await flushPromises();
    expect(bridge.withApi).toHaveBeenCalledOnce();
    expect(bridge.initMoonpayApi).toHaveBeenCalledOnce();
    expect(bridge.prepareEvmNetwork).toHaveBeenCalledOnce();
    expect(moonpay.getTransactions).toHaveBeenCalledOnce();
    expect(moonpay.getCurrencies).toHaveBeenCalledOnce();
  });

  it('formats completed transaction rows', async () => {
    moonpay.transactions = [order()];
    moonpay.currencies = [
      { id: 'usd', code: 'usd' },
      { id: 'eth', code: 'eth' },
    ];
    const wrapper = mountComponent();
    await flushPromises();
    expect(wrapper.findAll('.moonpay-history-item')).toHaveLength(1);
    expect(wrapper.get('.moonpay-history-item__wallet-address').text()).toBe('0xabc');
    expect(wrapper.get('.moonpay-history-item__date').text()).toBe(order().updatedAt);
    expect(wrapper.findAll('.formatted-amount').map((row) => row.text())).toEqual(['0.5 ETH', '10 USD']);
  });

  it('returns to the first page when requested or when history shrinks', async () => {
    moonpay.transactions = Array.from({ length: 6 }, (_, index) => order(String(index)));
    const wrapper = mountComponent();
    await flushPromises();
    const rows = () => wrapper.findAll('.moonpay-history-item').length;
    expect(rows()).toBe(5);
    await wrapper.get('[aria-label="lastText"]').trigger('click');
    expect(rows()).toBe(1);
    await wrapper.get('[aria-label="firstText"]').trigger('click');
    expect(rows()).toBe(5);
    await wrapper.get('[aria-label="nextText"]').trigger('click');
    expect(rows()).toBe(1);
    moonpay.transactions = moonpay.transactions.slice(0, 2);
    await wrapper.vm.$nextTick();
    expect(rows()).toBe(2);
  });

  it('guards against invalid transaction payloads', async () => {
    moonpay.transactions = { broken: true } as unknown as MoonpayTransaction[];
    const wrapper = mountComponent();
    await flushPromises();
    expect(wrapper.get('.moonpay-history-list.empty').text()).toBe('moonpay.history.empty');
  });

  it('navigates to details and starts bridge transfer for completed items', async () => {
    const item = order();
    const wrapper = await openDetails(item);
    const details = new URL(wrapper.get('.iframe-widget').attributes('data-src') ?? '');
    expect(details.origin).toBe('https://buy.moonpay.com');
    expect(details.searchParams.get('transactionId')).toBe(item.id);
    await wrapper.get('.moonpay-details-button').trigger('click');
    expect(prepareMoonpayTxForBridgeTransfer).toHaveBeenCalledWith(item);
  });

  it('rejects unrelated details URLs without displaying a third party page', async () => {
    const wrapper = await openDetails({ ...order(), returnUrl: 'https://unrelated.example/order' });
    expect(wrapper.get('.iframe-widget').attributes('data-src')).toBe('');
  });

  it('blocks the wrong wallet and requires an explicit network change', async () => {
    const wrapper = await openDetails();
    const button = wrapper.get('.moonpay-details-button');
    walletConnect.evmAddress.value = '0xother';
    await wrapper.vm.$nextTick();
    expect(button.attributes('disabled')).toBeDefined();
    expect(button.text()).toBe('changeAccountText');
    walletConnect.evmAddress.value = '0xABC';
    web3.isValidNetwork = false;
    await wrapper.vm.$nextTick();
    expect(button.text()).toBe('changeNetworkText');
    await button.trigger('click');
    expect(walletConnect.changeEvmNetworkProvided).toHaveBeenCalledOnce();
    expect(prepareMoonpayTxForBridgeTransfer).not.toHaveBeenCalled();
  });

  it('opens bridge history for already-bridged moonpay items', async () => {
    bridgeTransaction.value = { id: 'bridge-1' } as EthHistory;
    const wrapper = await openDetails(order('tx-2'));
    await wrapper.get('.moonpay-details-button').trigger('click');
    await flushPromises();
    expect(bridge.prepareEvmNetwork).toHaveBeenCalledTimes(2);
    expect(bridge.showHistory).toHaveBeenCalledWith('bridge-1');
  });
});
