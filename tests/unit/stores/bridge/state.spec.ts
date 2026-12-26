import { Subject, Subscription } from 'rxjs';
import { describe, expect, expectTypeOf, it, vi } from 'vitest';
import { isReactive, markRaw, reactive } from 'vue';

import type { FiatPriceObject } from '@/lib/soraneo-wallet/src/services/indexer/types';
import { FPNumber } from '@/lib/substrate/math';

import { buildInitialBridgeState, normalizeBridgeHistoryPage } from '@/stores/bridge/state';

describe('bridge store state helpers', () => {
  it('normalizes bridge history pages to positive integers', () => {
    expect(normalizeBridgeHistoryPage()).toBe(1);
    expect(normalizeBridgeHistoryPage(0)).toBe(1);
    expect(normalizeBridgeHistoryPage(-5)).toBe(1);
    expect(normalizeBridgeHistoryPage(Number.NaN)).toBe(1);
    expect(normalizeBridgeHistoryPage(3.9)).toBe(3);
  });

  it('builds a fresh bridge state object for each store instance', () => {
    const first = buildInitialBridgeState();
    const second = buildInitialBridgeState();

    expect(first).not.toBe(second);
    expect(first.connector).not.toBe(second.connector);
    expect(first.form).toEqual({
      isSoraToEvm: true,
      assetAddress: '',
      amountSend: '',
      amountReceived: '',
      focusedField: null,
    });
    expect(first.history.page).toBe(1);
    expect(first.flags.isSignTxDialogVisible).toBe(false);
  });

  it('keeps the Substrate bridge connector out of Vue reactivity', () => {
    const state = reactive(buildInitialBridgeState());

    expectTypeOf(state.connector).toEqualTypeOf<ReturnType<typeof buildInitialBridgeState>['connector']>();
    expect(isReactive(state.connector)).toBe(false);
  });

  it('preserves fixed-point values and RxJS instance methods in a reactive store', () => {
    const dispose = vi.fn();
    const state = reactive({
      amount: FPNumber.fromNatural('1.000000000000000001', 18),
      subscription: new Subscription(dispose),
      alerts: markRaw(new Subject<FiatPriceObject>()),
    });

    expectTypeOf(state.amount).toEqualTypeOf<FPNumber>();
    expectTypeOf(state.subscription).toEqualTypeOf<Subscription>();
    expectTypeOf(state.alerts).toMatchTypeOf<Subject<FiatPriceObject>>();
    expect(state.amount.toCodecString()).toBe('1000000000000000001');
    expect(isReactive(state.alerts)).toBe(false);
    state.subscription.unsubscribe();
    expect(dispose).toHaveBeenCalledOnce();
  });

  it('does not make late-attached connector internals reactive', () => {
    const state = reactive(buildInitialBridgeState());
    const apiLike = {
      isReady: Promise.resolve(),
      query: {
        system: {
          account: () => undefined,
        },
      },
    };

    state.connector.standalone = {
      api: apiLike,
      subNetworkConnection: {
        connection: {
          api: apiLike,
        },
      },
    } as never;

    expect(isReactive(state.connector.standalone)).toBe(false);
    expect(isReactive(state.connector.standalone?.api)).toBe(false);
    expect(isReactive(state.connector.standalone?.subNetworkConnection?.connection?.api)).toBe(false);
  });
});
