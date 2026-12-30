import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import Accounts from '@/lib/soraneo-wallet/src/services/google/wallet/accounts';

import type { KeyringPair$Json } from '@polkadot/keyring/types';

const formatAccountAddress = vi.hoisted(() =>
  vi.fn((address: string, withPrefix = true) => `${address}|${withPrefix}`)
);
const mapper = vi.hoisted(() => ({ createFromPairJson: vi.fn(), changeName: vi.fn(), getPairJson: vi.fn() }));
const storage = vi.hoisted(() => ({
  create: vi.fn(),
  update: vi.fn(),
  delete: vi.fn(),
  getAll: vi.fn(),
  get: vi.fn(),
}));

vi.mock('@/lib/soraneo-wallet/src/util', () => ({ formatAccountAddress }));
vi.mock('@/lib/soraneo-wallet/src/services/google/backup/mapper', () => ({ BackupAccountMapper: mapper }));
vi.mock('@/lib/soraneo-wallet/src/services/google/index', () => ({ GDriveStorage: storage }));

const file = { id: '1', name: 'addr.json', description: 'Alice' };
const account = { id: file.id, address: 'addr|false', name: file.description };
const pair = { address: 'addr', meta: { name: 'Alice' } } as KeyringPair$Json;

describe('Google Drive wallet accounts', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.useFakeTimers();
    storage.getAll.mockResolvedValue([]);
    storage.create.mockResolvedValue(undefined);
    storage.update.mockResolvedValue(undefined);
    storage.delete.mockResolvedValue(undefined);
    storage.get.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('maps Drive file metadata into injected accounts', async () => {
    storage.getAll.mockResolvedValue([
      { id: '1', name: 'alice.json', description: 'Alice' },
      { id: '2', name: 'bob.json', description: 'Bob' },
    ]);

    const accounts = new Accounts();

    await expect(accounts.get()).resolves.toEqual([
      { id: '1', address: 'alice|false', name: 'Alice' },
      { id: '2', address: 'bob|false', name: 'Bob' },
    ]);
    expect(formatAccountAddress).toHaveBeenNthCalledWith(1, 'alice', false);
    expect(formatAccountAddress).toHaveBeenNthCalledWith(2, 'bob', false);
  });

  it('creates a new encrypted backup and refreshes the local cache', async () => {
    const encryptedAccount = {
      address: 'encoded-address',
      name: 'Alice',
      json: { substrateJson: '{"address":"addr"}', ethJson: null },
    };

    mapper.createFromPairJson.mockReturnValue(encryptedAccount);
    storage.getAll.mockResolvedValue([{ id: '1', name: 'encoded-address.json', description: 'Alice' }]);

    const accounts = new Accounts();

    await accounts.add(pair, 'password', 'mnemonic');

    expect(mapper.createFromPairJson).toHaveBeenCalledWith(pair, 'password', 'mnemonic');
    expect(storage.create).toHaveBeenCalledWith({
      name: 'encoded-address.json',
      description: 'Alice',
      json: JSON.stringify(encryptedAccount),
    });
    expect(storage.getAll).toHaveBeenCalledTimes(1);
  });

  it('does not add an account when the formatted address already exists locally', async () => {
    const accounts = new Accounts();
    storage.getAll.mockResolvedValueOnce([file]);
    await accounts.get();

    await accounts.add(pair, 'password');

    expect(mapper.createFromPairJson).not.toHaveBeenCalled();
    expect(storage.create).not.toHaveBeenCalled();
  });

  it('does not publish a new account after a rejected backup write and refreshes only after retry succeeds', async () => {
    const accounts = new Accounts();
    const callback = vi.fn();
    const stop = accounts.subscribe(callback);
    mapper.createFromPairJson.mockReturnValue({ address: 'addr', name: 'Wallet' });
    storage.create.mockRejectedValueOnce(new Error('upload failed')).mockResolvedValueOnce(undefined);
    await expect(accounts.add(pair, 'synthetic password')).rejects.toThrow('upload failed');
    expect(callback).not.toHaveBeenCalled();
    expect(storage.getAll).not.toHaveBeenCalled();
    expect(storage.delete).not.toHaveBeenCalled();
    storage.getAll.mockResolvedValueOnce([{ id: 'new-file', name: 'addr.json', description: 'Wallet' }]);
    await accounts.add(pair, 'synthetic password');
    expect(callback).toHaveBeenCalledExactlyOnceWith([{ id: 'new-file', address: 'addr|false', name: 'Wallet' }]);
    expect(storage.create).toHaveBeenCalledTimes(2);
    stop();
  });

  it('updates the stored name and patches the local cache without a second fetch', async () => {
    const encryptedAccount = { address: 'addr', name: 'Alice' };
    const renamedAccount = { address: 'addr', name: 'Alice 2' };

    storage.getAll.mockResolvedValue([file]);
    storage.get.mockResolvedValue(encryptedAccount);
    mapper.changeName.mockReturnValue(renamedAccount);

    const accounts = new Accounts();
    const callback = vi.fn();
    accounts.subscribe(callback);

    await accounts.changeName('addr', 'Alice 2');

    expect(storage.getAll).toHaveBeenCalledTimes(1);
    expect(storage.get).toHaveBeenCalledWith('1');
    expect(mapper.changeName).toHaveBeenCalledWith(encryptedAccount, 'Alice 2');
    expect(storage.update).toHaveBeenCalledWith('1', {
      name: 'addr.json',
      description: 'Alice 2',
      json: JSON.stringify(renamedAccount),
    });
    expect(callback).toHaveBeenLastCalledWith([{ ...account, name: 'Alice 2' }]);
  });

  it('keeps a deleted account out of the cache when a poll starts during deletion', async () => {
    const poll = Promise.withResolvers<(typeof file)[]>();
    storage.getAll.mockResolvedValueOnce([file]).mockReturnValueOnce(poll.promise);
    storage.delete.mockImplementationOnce(() => vi.advanceTimersByTimeAsync(60_000));

    const accounts = new Accounts();
    const callback = vi.fn();
    accounts.subscribe(callback);

    await accounts.delete('addr');
    poll.resolve([file]);
    await vi.advanceTimersByTimeAsync(0);

    expect(storage.delete).toHaveBeenCalledWith('1');
    expect(storage.getAll).toHaveBeenCalledTimes(2);
    expect(callback).toHaveBeenCalledTimes(2);
    expect(callback).toHaveBeenLastCalledWith([]);
  });

  it('decrypts an account export through the mapper', async () => {
    const encryptedAccount = { address: 'addr', name: 'Alice' };

    storage.getAll.mockResolvedValue([file]);
    storage.get.mockResolvedValue(encryptedAccount);
    mapper.getPairJson.mockReturnValue(pair);

    const accounts = new Accounts();

    await expect(accounts.getAccount('addr', 'password')).resolves.toEqual(pair);
    expect(storage.get).toHaveBeenCalledWith('1');
    expect(mapper.getPairJson).toHaveBeenCalledWith(encryptedAccount, 'password', 'addr');
  });

  it('shares a single poll until the last subscriber leaves', async () => {
    storage.getAll.mockResolvedValue([file]);
    const accounts = new Accounts();
    const first = vi.fn();
    const second = vi.fn();
    const stopFirst = accounts.subscribe(first);
    const stopSecond = accounts.subscribe(second);

    expect(vi.getTimerCount()).toBe(1);
    expect(storage.getAll).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(first).toHaveBeenCalledExactlyOnceWith([account]);
    expect(second).toHaveBeenCalledExactlyOnceWith([account]);

    stopFirst();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(first).toHaveBeenCalledOnce();
    expect(second).toHaveBeenCalledTimes(2);

    stopSecond();
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(storage.getAll).toHaveBeenCalledTimes(2);
  });

  it('returns each requested snapshot but only publishes and caches the newest one', async () => {
    const older = Promise.withResolvers<(typeof file)[]>();
    storage.getAll.mockReturnValueOnce(older.promise).mockResolvedValueOnce([file]);
    const accounts = new Accounts();
    const callback = vi.fn();
    accounts.subscribe(callback);
    const previous = accounts.get();
    await expect(accounts.get()).resolves.toEqual([account]);
    older.resolve([]);
    await expect(previous).resolves.toEqual([]);
    expect(callback).toHaveBeenCalledExactlyOnceWith([account]);

    await accounts.add(pair, 'password');
    expect(storage.create).not.toHaveBeenCalled();
  });

  it('keeps an explicit read valid when the polling loop stops', async () => {
    storage.getAll.mockResolvedValueOnce([file]);
    const accounts = new Accounts();
    const callback = vi.fn();
    accounts.subscribe(callback);
    const pending = accounts.get();
    accounts.unsubscribe();
    await expect(pending).resolves.toEqual([account]);
    expect(callback).not.toHaveBeenCalled();
    await accounts.add(pair, 'password');
    expect(storage.create).not.toHaveBeenCalled();
  });

  it('discards an in-flight poll even if another subscriber arrives before it resolves', async () => {
    const poll = Promise.withResolvers<(typeof file)[]>();
    storage.getAll.mockResolvedValueOnce([file]).mockReturnValueOnce(poll.promise);
    const accounts = new Accounts();
    await accounts.get();
    const first = vi.fn();
    const second = vi.fn();
    const stop = accounts.subscribe(first);
    await vi.advanceTimersByTimeAsync(60_000);
    stop();
    accounts.subscribe(second);
    poll.resolve([]);
    await vi.advanceTimersByTimeAsync(0);
    expect(first).not.toHaveBeenCalled();
    expect(second).not.toHaveBeenCalled();
    await accounts.add(pair, 'password');
    expect(storage.create).not.toHaveBeenCalled();
  });
});
