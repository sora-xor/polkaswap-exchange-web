/** Shared SORA v2 amount and AccountId32 validation for transfer previews and signing. */
import { u8aEq } from '@polkadot/util';
import { decodeAddress } from '@polkadot/util-crypto/address';

import { FPNumber, type NumberLike } from '@/lib/substrate/math';

const MAX_TRANSFER_UNITS = (1n << 128n) - 1n;

/** Return exact positive u128 units, or zero for invalid amounts or unrepresentable fractions. */
export function transferUnits(amount: NumberLike, decimals: number): bigint {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 18) return 0n;
  let normalized: NumberLike;
  if (typeof amount === 'number') {
    if (!Number.isFinite(amount) || amount <= 0 || amount > Number.MAX_SAFE_INTEGER) return 0n;
    normalized = amount;
  } else if (typeof amount === 'string') {
    const match = /^(\d{1,39})(?:\.(\d{0,18})0*)?$/.exec(amount);
    if (!match) return 0n;
    normalized = `${match[1]}.${match[2] || '0'}`;
  } else return 0n;
  const value = FPNumber.fromNatural(normalized, decimals);
  if (!value.value.eq(normalized)) return 0n;
  const units = BigInt(value.toCodecString());
  return units <= MAX_TRANSFER_UNITS ? units : 0n;
}

/** Check an SS58 or hex AccountId32. Supply the sender to exclude self-transfers across address prefixes. */
export function isTransferRecipient(recipient: string, sender?: string): boolean {
  if (typeof recipient !== 'string' || recipient.length > 66) return false;
  try {
    const destination = decodeAddress(recipient);
    if (destination.length !== 32) return false;
    if (sender === undefined) return true;
    const source = decodeAddress(sender);
    return source.length === 32 && !u8aEq(source, destination);
  } catch {
    return false;
  }
}
