import { describe, expect, it, vi } from 'vitest';

import { ReferralSystemModule } from '@/lib/substrate/sdk/referralSystem';
import type { Api } from '@/lib/substrate/sdk/api';

/** Model the unsigned balance codec and optional referrer returned by the referral pallet. */
function createReferralFixture(fee: string | undefined, bonded = '0') {
  const balance = { toString: () => bonded, toJSON: () => bonded };
  const referrerBalances = vi.fn(async () => balance);
  const referrers = vi.fn(async () => '');
  const setReferrer = vi.fn((address: string) => ({ address }));
  const submitExtrinsic = vi.fn(async () => undefined);
  const root = {
    account: { pair: { address: 'cn-invited' } },
    NetworkFee: { ReferralSetInvitedUser: fee },
    api: { query: { referrals: { referrerBalances, referrers } }, tx: { referrals: { setReferrer } } },
    submitExtrinsic,
  };
  const referrals = new ReferralSystemModule(root as unknown as Api<void>);
  return { referrals, root, referrers, referrerBalances, submitExtrinsic };
}

describe('ReferralSystemModule invitations', () => {
  it.each([undefined, '', 'NaN', '-1'])('blocks an unquoted or invalid fee (%s)', async (fee) => {
    const { referrals, submitExtrinsic } = createReferralFixture(fee);
    await expect(referrals.hasEnoughXorForFee('cn-referrer')).resolves.toBe(false);
    await expect(referrals.setInvitedUser('cn-referrer')).rejects.toThrow();
    expect(submitExtrinsic).not.toHaveBeenCalled();
  });

  it.each(['0', '123456789012345678901'])('accepts a balance equal to a quoted fee (%s)', async (fee) => {
    const { referrals, root, submitExtrinsic } = createReferralFixture(fee, fee);
    await referrals.setInvitedUser('cn-referrer');
    expect(submitExtrinsic).toHaveBeenCalledWith({ address: 'cn-referrer' }, root.account.pair, expect.anything());
  });

  it('rejects a balance one codec unit below the quoted fee', async () => {
    const { referrals, submitExtrinsic } = createReferralFixture('123456789012345678901', '123456789012345678900');
    await expect(referrals.setInvitedUser('cn-referrer')).rejects.toThrow();
    expect(submitExtrinsic).not.toHaveBeenCalled();
  });

  it('skips a duplicate assignment that could charge the invited account', async () => {
    const { referrals, referrers, submitExtrinsic } = createReferralFixture('0');
    referrers.mockResolvedValueOnce('cn-existing');
    await expect(referrals.setInvitedUser('cn-referrer')).rejects.toThrow();
    expect(referrers).toHaveBeenCalledWith('cn-invited');
    expect(submitExtrinsic).not.toHaveBeenCalled();
  });

  it.each(['account', 'chain', 'fee'])('aborts if the %s changes during the balance query', async (change) => {
    const { referrals, root, referrerBalances, submitExtrinsic } = createReferralFixture('3', '10');
    const pending = Promise.withResolvers<Awaited<ReturnType<typeof referrerBalances>>>();
    referrerBalances.mockReturnValueOnce(pending.promise);
    const invitation = referrals.setInvitedUser('cn-referrer');
    if (change === 'account') root.account = { pair: { address: 'cn-other' } };
    if (change === 'chain') root.api = { ...root.api };
    if (change === 'fee') root.NetworkFee.ReferralSetInvitedUser = '4';
    pending.resolve({ toString: () => '10', toJSON: () => '10' });
    await expect(invitation).rejects.toThrow();
    expect(submitExtrinsic).not.toHaveBeenCalled();
  });
});
