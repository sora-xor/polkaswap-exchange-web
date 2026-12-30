/** One SORA v2 block is expected every six seconds. Block numbers are unsigned 32-bit values. */
const BLOCK_MS = 6000;
const MAX_BLOCK = 0xffff_ffff;

/**
 * Resolve a calendar day once, at quote time. Preserve local time across daylight saving changes
 * and carry this block through confirmation instead of moving the start on each new block.
 */
export function vestingStartBlock(day: number, block: number, now = new Date()): number | null {
  if (!Number.isSafeInteger(day) || !Number.isSafeInteger(block) || block <= 0) return null;
  const start = new Date(day);
  const time = start.setHours(now.getHours(), now.getMinutes(), now.getSeconds(), now.getMilliseconds());
  const difference = time - now.getTime();
  const result = block + Math.floor(difference / BLOCK_MS);
  return difference >= 0 && result <= MAX_BLOCK ? result : null;
}
