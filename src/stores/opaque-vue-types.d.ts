import type { Subject, Subscription } from 'rxjs';

import type { FiatPriceObject } from '@/lib/soraneo-wallet/src/services/indexer/types';
import type { FPNumber } from '@/lib/substrate/math';
import type { SubNetworksConnector } from '@/utils/bridge/sub/classes/adapter';

declare module '@vue/reactivity' {
  /**
   * Store values with private members retain their class prototypes. The bridge
   * connector and alert subject are marked raw. FPNumber and RxJS subscriptions
   * have no Vue refs to unwrap, even when Vue proxies the instance.
   */
  interface RefUnwrapBailTypes {
    polkaswapStoreInstances: FPNumber | Subscription | Subject<FiatPriceObject> | SubNetworksConnector;
  }
}
