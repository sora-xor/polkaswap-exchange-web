/**
 * Storage declarations adapted from @open-web3/api-mobx 0.9.4-26 (Laminar Developers, Apache-2.0).
 * Only the type imports used by the generated SORA v2 interfaces are retained.
 * The upstream runtime and its Polkadot.js 5 client are not part of this package.
 */
import type { ObservableMap } from 'mobx';

export interface BaseStorageType {
  block: {
    hash: string | null;
  };
}

export interface StorageMap<Key, T> {
  (key: Key): T | null;
  entries: () => ObservableMap<string, T>;
}

export interface StorageDoubleMap<Key1, Key2, T> {
  (key1: Key1, key2: Key2): T | null;
  entries: (key1: Key1) => ObservableMap<string, T> | null;
  allEntries: () => ObservableMap<string, ObservableMap<string, T>>;
}
