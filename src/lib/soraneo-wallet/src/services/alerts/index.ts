import { Subject } from 'rxjs';

import { resolveGlobalPinia } from '@/plugins/pinia';
import { useWalletStore } from '@/stores/wallet';
import { getAlertPrice, getAlertThreshold } from '@/stores/wallet/alerts';

import { getBase64Icon } from '../../util/image';

import type { Alert } from '../../types/common';
import type { FiatPriceObject } from '../indexer/types';
import type { WhitelistArrayItem } from '@/lib/substrate/sdk/assets/types';

const resolveWalletStore = () => {
  try {
    return useWalletStore(resolveGlobalPinia());
  } catch {
    return null;
  }
};

/**
 * Coordinates token price alerts by tracking the configured thresholds and
 * dispatching browser notifications when conditions are met.
 */
export class AlertsApiService {
  private readonly pending = new WeakMap<Alert, boolean>();
  public alerts = [] as Array<Alert>;
  public baseRoute = 'https://polkaswap.io/#/';

  private get store() {
    return resolveWalletStore();
  }

  /**
   * Reports whether the browser accepted a notification, including after permission changes.
   */
  public async pushNotification(asset: WhitelistArrayItem, message: string): Promise<boolean> {
    try {
      if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return false;
      const notification = new Notification(asset.symbol, {
        body: message,
        icon: await getBase64Icon(asset.icon),
      });

      notification.onclick = (event) => {
        event.preventDefault();
        const win = window.open(`${this.baseRoute}wallet`, '_blank', 'noopener,noreferrer');
        if (win) win.opener = null;
      };
      return true;
    } catch {
      return false;
    }
  }

  /** Resolve the current row after icon loading. Edits and deletions replace the original object. */
  private async notifyAlert(alert: Alert, asset: WhitelistArrayItem, message: string): Promise<void> {
    this.pending.set(alert, true);
    try {
      if (!(await this.pushNotification(asset, message))) return;
      const position = this.store?.alerts.indexOf(alert) ?? -1;
      if (position < 0) return;
      if (alert.once) this.removeAlert(position);
      else if (this.pending.get(alert)) this.setAlertAsNotified(position, true);
    } finally {
      this.pending.delete(alert);
    }
  }

  /** Keep the latest known crossing while the browser is preparing the notification. */
  private checkAlerts(prices: FiatPriceObject): void {
    const wallet = this.store;
    if (!wallet?.alerts.length) return;

    this.alerts = wallet.alerts;
    for (let position = this.alerts.length - 1; position >= 0; position--) {
      const alert = this.alerts[position];
      if (typeof alert?.token !== 'string' || (alert.type !== 'drop' && alert.type !== 'raise')) continue;
      const address = wallet.whitelistIdsBySymbol?.[alert.token.toUpperCase()];
      const current = getAlertPrice(prices, address);
      if (!current || !address) continue;

      const target = getAlertThreshold(alert.price);
      if (!target) continue;
      const matches = alert.type === 'drop' ? current.lte(target) : current.gte(target);
      if (this.pending.has(alert)) {
        this.pending.set(alert, matches);
        continue;
      }

      if (alert.wasNotified) {
        if (!matches) this.setAlertAsNotified(position, false);
        continue;
      }

      const asset = wallet.whitelist?.[address];
      if (!matches || !asset) continue;
      const message = alert.type === 'drop' ? `Token price dropped to $${target}` : `Token price raised to $${target}`;
      void this.notifyAlert(alert, asset as WhitelistArrayItem, message);
    }
  }

  /** Removes a one-time alert from the wallet. */
  public removeAlert(position: number): void {
    this.store?.removePriceAlert(position);
  }

  /** Flags the alert as already notified so the UI can reflect the state. */
  public setAlertAsNotified(position: number, value: boolean): void {
    this.store?.setPriceAlertAsNotified({ position, value });
  }

  /**
   * Returns an RxJS subject that accepts fiat price payloads and takes care of
   * checking alert conditions.
   */
  createPriceAlertSubscription(): Subject<FiatPriceObject> {
    const alertSubject = new Subject<FiatPriceObject>();

    alertSubject.subscribe({
      next: (prices) => this.checkAlerts(prices),
    });

    return alertSubject;
  }
}

export default new AlertsApiService();
