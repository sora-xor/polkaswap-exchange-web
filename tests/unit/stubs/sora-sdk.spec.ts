import { expect, it } from 'vitest';

import { AccountStorage, Storage } from '@tests/stubs/sora-sdk';

it('shares SDK storage by namespace and keeps account data separate', () => {
  const first = new Storage<number>('settings');
  const second = new Storage('settings');
  const account = new AccountStorage('settings');
  first.set(1, { active: true });
  expect(second.get('1')).toBe('{"active":true}');
  expect(second.all()).toEqual([['settings:1', '{"active":true}']]);
  expect(account.get('1')).toBe('');
  second.remove('1');
  expect(first.all()).toEqual([]);

  account.set('1', 'saved');
  first.set(2, false);
  second.clear();
  expect(first.get(2)).toBe('');
  expect(account.all()).toEqual([['account:settings:1', 'saved']]);
  account.clear();
});
