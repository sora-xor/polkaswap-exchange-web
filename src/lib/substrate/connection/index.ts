import { initialMetadata } from './metadata';
import type { ApiPromise } from '@polkadot/api';
import type { WsProvider } from '@polkadot/rpc-provider';
import type { ApiInterfaceEvents, ApiOptions } from '@polkadot/api/types';
import type { ProviderInterfaceEmitCb } from '@polkadot/rpc-provider/types';

type ConnectionEventListener = [ApiInterfaceEvents, ProviderInterfaceEmitCb];

type ConnectionRuntime = {
  ApiPromise: typeof ApiPromise;
  WsProvider: typeof WsProvider;
  apiOptions: ApiOptions;
};

export interface ConnectionRunOptions {
  once?: boolean;
  timeout?: number;
  autoConnectMs?: number;
  eventListeners?: ConnectionEventListener[];
}

const disconnectApi = async (api: ApiPromise, eventListeners: ConnectionEventListener[]): Promise<void> => {
  if (!api) return;

  eventListeners.forEach(([eventName, eventHandler]) => api.off(eventName, eventHandler));

  try {
    // `disconnect()` is valid while the initial handshake is still pending.
    // Waiting for `isReadyOrError` here made a manual node switch wait for the
    // very connection it was trying to cancel, which could leave the UI inert.
    await api.disconnect();
  } catch (error) {
    console.error(error);
  }
};

class Connection {
  public api: ApiPromise | null = null;
  public endpoint = '';
  public loading = false;

  private runtime: ConnectionRuntime | (() => Promise<ConnectionRuntime>);
  private preload?: Promise<ConnectionRuntime>;
  private cancelRun?: VoidFunction;
  private pendingOperations = 0;

  private eventListeners: Array<[ApiInterfaceEvents, ProviderInterfaceEmitCb]> = [];

  /** Accept a lazy chain runtime or the constructors supplied by an existing adapter. */
  constructor(...args: [load: () => Promise<ConnectionRuntime>] | [typeof ApiPromise, typeof WsProvider, ApiOptions]) {
    this.runtime = args.length === 1 ? args[0] : { ApiPromise: args[0], WsProvider: args[1], apiOptions: args[2] };
  }

  /** Download the lazy RPC runtime during node selection without creating a provider. */
  public preloadRuntime(): void {
    if (typeof this.runtime !== 'function' || this.preload) return;
    const pending = Promise.resolve().then(this.runtime);
    this.preload = pending;
    void pending.catch(() => {
      if (this.preload === pending) this.preload = undefined;
    });
  }

  /** A cancelled attempt can finish after the next node has started opening. */
  private async withLoading(func: () => Promise<void>): Promise<void> {
    this.pendingOperations++;
    this.loading = true;
    try {
      return await func();
    } finally {
      this.loading = --this.pendingOperations > 0;
    }
  }

  /** Share one cancellation and timeout budget across the import and the provider handshake. */
  private async run(endpoint: string, options: ConnectionRunOptions = {}): Promise<void> {
    const closing = this.api ? this.stop() : undefined;
    this.cancelRun?.();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let cancel!: VoidFunction;
    const cancelled = new Promise<never>((_, reject) => {
      cancel = () => reject(new Error('Connection cancelled'));
      if (options.timeout) timer = setTimeout(() => reject(new Error('Connection Timeout')), options.timeout);
    });
    this.cancelRun = cancel;

    try {
      if (closing) {
        await Promise.race([closing, cancelled]);
        if (this.cancelRun !== cancel) throw new Error('Connection cancelled');
      }
      if (typeof this.runtime === 'function') {
        // Only this attempt consumes the preload. A cancelled or timed-out open can retry.
        const pending = this.preload ?? this.runtime();
        this.preload = undefined;
        const runtime = await Promise.race([pending, cancelled]);
        // Closing or switching nodes can coincide with the import resolving.
        if (this.cancelRun !== cancel) throw new Error('Connection cancelled');
        this.runtime = runtime;
      }
      await this.connect(endpoint, options, this.runtime, cancelled);
    } catch (error) {
      if (this.cancelRun === cancel) {
        this.cancelRun = undefined;
        await this.stop();
      }
      throw error;
    } finally {
      clearTimeout(timer);
      if (this.cancelRun === cancel) this.cancelRun = undefined;
    }
  }

  /** Create the provider synchronously once the runtime is available. */
  private async connect(
    endpoint: string,
    { once = false, autoConnectMs = 5000, eventListeners = [] }: ConnectionRunOptions,
    { ApiPromise, WsProvider, apiOptions }: ConnectionRuntime,
    cancelled: Promise<never>
  ): Promise<void> {
    const providerAutoConnectMs = once ? false : autoConnectMs;
    const apiConnectionPromise = once ? 'isReadyOrError' : 'isReady';

    // https://github.com/polkadot-js/api/issues/5798
    // Batched storage subscriptions receive only the keys that changed; rpc-core fills the
    // other keys from its storage cache, which inherits the provider TTL (30 s by default).
    // Once an idle key expires, the next change decodes it as empty (no LP tokens, zero
    // balance) and pools vanish until reload. `null` disables expiry; capacity still bounds it.
    // The repository's rpc-provider patch keeps failed calls out of that cache, so they are sent again.
    const provider = new WsProvider(endpoint, providerAutoConnectMs, {}, undefined, undefined, null);

    const options = { ...apiOptions, provider, noInitWarn: true };
    const releaseMetadata = initialMetadata(endpoint, provider, options);
    try {
      this.api = new ApiPromise(options);
      this.endpoint = endpoint;

      const apiInstance = this.api;
      let apiReadyPromise: Promise<unknown>;

      try {
        apiReadyPromise = apiInstance[apiConnectionPromise];
      } catch (error) {
        console.warn(`[Connection] Failed to access ${apiConnectionPromise} on ApiPromise`, error);
        apiReadyPromise = apiInstance.isReady;
      }

      if (!apiReadyPromise) throw new Error('Connection readiness unavailable');

      eventListeners.forEach(([eventName, eventHandler]) => {
        this.addEventListener(eventName, eventHandler);
      });

      if (!providerAutoConnectMs) {
        apiInstance.connect();
      }

      await Promise.race([apiReadyPromise, cancelled]);
    } finally {
      releaseMetadata();
    }
  }

  private async stop(): Promise<void> {
    // Imports and ApiPromise readiness can both outlive a manual node switch.
    this.cancelRun?.();
    this.cancelRun = undefined;
    const api = this.api;
    const eventListeners = this.eventListeners;

    if (api) {
      await disconnectApi(api, eventListeners);
    }

    // Do not let cleanup from an older failed request erase a newer API.
    if (this.api === api) {
      this.api = null;
      this.endpoint = '';
      this.eventListeners = [];
    }
  }

  public addEventListener(eventName: ApiInterfaceEvents, eventHandler: ProviderInterfaceEmitCb) {
    this.api?.on(eventName, eventHandler);
    this.eventListeners.push([eventName, eventHandler]);
  }

  public get opened(): boolean {
    return !!this.api;
  }

  /**
   * Open connection
   * @param endpoint address of node
   * @param options
   */
  public async open(endpoint?: string, options?: ConnectionRunOptions): Promise<void> {
    if (!(endpoint || this.endpoint)) throw new Error('You should set endpoint for connection');
    await this.withLoading(() => this.run(endpoint ?? this.endpoint, options));
  }

  /**
   * Close connection
   */
  public async close(): Promise<void> {
    await this.withLoading(() => this.stop());
  }
}

export { Connection };
