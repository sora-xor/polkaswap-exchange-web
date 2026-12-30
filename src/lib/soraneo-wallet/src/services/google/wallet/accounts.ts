import { formatAccountAddress } from '../../../util';
import { PollingAccounts } from '../../wallet/pollingAccounts';
import { BackupAccountMapper } from '../backup/mapper';
import { GDriveStorage } from '../index';

import type { EncryptedBackupAccount } from '../backup/types';
import type { InjectedAccount } from '@polkadot/extension-inject/types';
import type { KeyringPair$Json } from '@polkadot/keyring/types';

interface IAccountMetadata extends InjectedAccount {
  id: string;
}

/** Converts an encrypted account into the file shape expected by Drive. */
const prepareAccountFile = (account: EncryptedBackupAccount) => {
  return {
    name: `${account.address}.json`,
    description: account.name,
    json: JSON.stringify(account),
  };
};

/**
 * Implements the polkadot-js `InjectedAccounts` interface backed by Google
 * Drive storage, syncing encrypted backups to cloud files.
 */
export default class Accounts extends PollingAccounts<IAccountMetadata> {
  private accountsRequestId = 0;

  /** Only the latest Drive request can publish, and stopped polls must never update the cache. */
  protected async refresh(isCurrent: () => boolean): Promise<IAccountMetadata[]> {
    const requestId = ++this.accountsRequestId;
    const files = await GDriveStorage.getAll();
    const accounts = files
      ? files.map(({ id, name = '', description = '' }) => ({
          address: formatAccountAddress(name.replace(/\.json$/, ''), false), // formatted account address (extension like)
          name: description, // account name
          id: id as string,
        }))
      : [];

    if (requestId === this.accountsRequestId && isCurrent()) this.publish(accounts);

    return accounts;
  }

  /** Looks up the cached account metadata by a formatted address. */
  private findAccountByAddress(address: string): Nullable<IAccountMetadata> {
    const defaultAddress = formatAccountAddress(address, false);

    return this.accountsList.find((acc) => acc.address === defaultAddress);
  }

  /** Retrieves the Drive file id for the given account address. */
  private async getAccountIdByAddress(address: string): Promise<string> {
    const accounts = await this.get();
    const defaultAddress = formatAccountAddress(address, false);
    const account = accounts.find((item) => item.address === defaultAddress);

    if (!account) throw new Error(`Account not found: ${address}`);

    return account.id;
  }

  /** Stores a new encrypted backup derived from the provided keyring JSON. */
  public async add(accountPairJson: KeyringPair$Json, password: string, passphrase?: string): Promise<void> {
    if (this.findAccountByAddress(accountPairJson.address)) return;

    const encryptedAccount = BackupAccountMapper.createFromPairJson(accountPairJson, password, passphrase);
    const fileData = prepareAccountFile(encryptedAccount);

    await GDriveStorage.create(fileData);
    await this.get();
  }

  /** Updates the human readable name for a stored backup. */
  public async changeName(address: string, name: string) {
    const id = await this.getAccountIdByAddress(address);
    const encryptedAccount = (await GDriveStorage.get(id)) as EncryptedBackupAccount;
    const updated = BackupAccountMapper.changeName(encryptedAccount, name);
    const fileData = prepareAccountFile(updated);

    await GDriveStorage.update(id, fileData);
    // if account name updated in storage, we don't need to do request, just update it locally
    this.accountsRequestId += 1;
    this.publish(
      this.accountsList.map((account) => ({
        ...account,
        name: account.id === id ? name : account.name,
      }))
    );
  }

  /** Removes the account backup from Drive and local cache. */
  public async delete(address: string): Promise<void> {
    const id = await this.getAccountIdByAddress(address);

    await GDriveStorage.delete(id);
    // if account deleted in storage, we don't need to do request, just remove it locally
    this.accountsRequestId += 1;
    this.publish(this.accountsList.filter((account) => account.id !== id));
  }

  /** Decrypts a backup only when its recovered key matches the account selected from Drive. */
  public async getAccount(address: string, password: string): Promise<Nullable<KeyringPair$Json>> {
    const id = await this.getAccountIdByAddress(address);
    const encryptedAccount = (await GDriveStorage.get(id)) as EncryptedBackupAccount;
    const json = BackupAccountMapper.getPairJson(encryptedAccount, password, address);

    return json;
  }
}
