/** Block arithmetic of a mortal transaction, as in `sp_runtime::generic::Era`. */

export interface MortalEra {
  /** Number of blocks, a power of two from 4 to 65,536. */
  period: number;
  phase: number;
  /** Block whose hash the signature covers. */
  birth: number;
  /** Last block that may contain the transaction. */
  lastBlock: number;
}

/** The era that a transaction signed at block `current` with a wished `period` gets. */
export function mortalEra(current: number, period: number): MortalEra {
  if (!Number.isSafeInteger(current) || current < 0) throw new Error(`Not a block number: ${current}`);
  if (!Number.isSafeInteger(period) || period < 1) throw new Error(`Not an era period: ${period}`);
  const length = Math.min(Math.max(2 ** Math.ceil(Math.log2(period)), 4), 65_536);
  // Long eras are stored with a coarser phase, so the birth block may lie before `current`.
  const step = Math.max(length / 4_096, 1);
  const phase = Math.floor((current % length) / step) * step;
  const birth = birthAt({ period: length, phase }, current);
  return { period: length, phase, birth, lastBlock: birth + length - 1 };
}

/** The first block from `from` on whose number has the given place in the period, for a test of one special phase. */
export function nextInPhase(from: number, phase: number, period: number): number {
  if (!Number.isSafeInteger(phase) || phase < 0 || phase >= period)
    throw new Error(`Not a phase of ${period}: ${phase}`);
  return from + ((((phase - from) % period) + period) % period);
}

/** Birth block that a node derives for the era when it checks the transaction for block `at`. */
export function birthAt({ period, phase }: Pick<MortalEra, 'period' | 'phase'>, at: number): number {
  return Math.floor((Math.max(at, phase) - phase) / period) * period + phase;
}

/**
 * What a node answers when it checks the transaction for block `at` (its best block + 1):
 * - `valid`: the birth block matches the signature;
 * - `ancient`: the era just started again and the new birth block has no hash yet;
 * - `other-birth`: the node takes a different birth block, so the signature does not match.
 */
export function eraCheck(era: MortalEra, at: number): 'valid' | 'ancient' | 'other-birth' {
  const birth = birthAt(era, at);
  if (birth === at) return 'ancient';
  return birth === era.birth ? 'valid' : 'other-birth';
}
