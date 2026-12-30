import type { InjectedAccount, InjectedAccounts, Unsubcall } from '@polkadot/extension-inject/types';

type Subscriber = (accounts: InjectedAccount[]) => unknown;

const POLL_INTERVAL_MS = 60_000;

/** Share one polling loop per wallet, with a separate subscription for each call. */
export abstract class PollingAccounts<T extends InjectedAccount = InjectedAccount> implements InjectedAccounts {
  private readonly callbacks = new Map<symbol, Subscriber>();
  private timer?: ReturnType<typeof setInterval>;
  private generation = 0;
  protected accountsList: T[] = [];

  /** Asynchronous providers must recheck the poll after awaiting their account data. */
  protected abstract refresh(isCurrent: () => boolean): Promise<T[]>;

  /** Store and announce the latest snapshot to all active subscribers. */
  protected publish(accounts: T[]): void {
    this.accountsList = accounts;
    for (const callback of this.callbacks.values()) callback(this.accountsList);
  }

  /** Explicit reads remain valid even when there are no subscribers. */
  public get(): Promise<T[]> {
    return this.refresh(() => true);
  }

  /** Poll only while subscribed. Failed polls can retry on the next tick. */
  public subscribe(callback: Subscriber): Unsubcall {
    const id = Symbol();
    this.callbacks.set(id, callback);

    if (this.timer === undefined) {
      const generation = this.generation;
      const isCurrent = () => generation === this.generation;
      this.timer = setInterval(() => {
        if (isCurrent()) void this.refresh(isCurrent).catch(() => undefined);
      }, POLL_INTERVAL_MS);
    }

    return () => {
      if (this.callbacks.delete(id) && !this.callbacks.size) this.unsubscribe();
    };
  }

  /** Invalidate queued callbacks and in-flight reads from the old loop. */
  public unsubscribe(): void {
    this.callbacks.clear();
    this.generation += 1;
    if (this.timer !== undefined) clearInterval(this.timer);
    this.timer = undefined;
  }
}
