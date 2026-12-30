import { PollingAccounts } from '../../wallet/pollingAccounts';

import type { WcProvider } from '../provider/base';
import type { InjectedAccount } from '@polkadot/extension-inject/types';

/** Expose WalletConnect session addresses through the injected account API. */
export default class WcAccounts extends PollingAccounts {
  constructor(private readonly wcProvider: Pick<WcProvider, 'getAccounts'>) {
    super();
  }

  /** WalletConnect has the session locally, so the snapshot is ready immediately. */
  protected async refresh(): Promise<InjectedAccount[]> {
    this.publish(this.wcProvider.getAccounts().map((address) => ({ address })));
    return this.accountsList;
  }
}
