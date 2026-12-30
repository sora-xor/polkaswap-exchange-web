/**
 * Build one strand from two cubic curves. The reflected handle (S) keeps their
 * tangent continuous. Only the middle bend moves, leaving the receipt positions
 * and both endpoint tangents unchanged throughout the motion.
 */
function strandPath(thread: number, progress: number, flipped: boolean): string {
  const phase = (flipped ? -1 : 1) * 4 * Math.PI * progress + thread * 1.16;
  // Smoothly lose energy as the observation ages, reaching rest with zero velocity.
  const energy = 1 - progress ** 3 * (4 - 3 * progress);
  const drift = Math.cos(phase) * energy;
  const direction = flipped ? -1 : 1;
  const x = 50 + direction * (-1 - 3 * thread + 8 * drift);
  const y = 50 + direction * (-20 - 15 * thread + 9.5 * Math.sin(phase) * energy);
  const slope = 3 - 0.6 * thread - 9 * drift;
  // Mirror the control points directly. Rotating non-scaling SVG strokes can displace their gradients in WebKit.
  const start = flipped ? `20 ${(70 + 2 * thread).toFixed(2)}` : `14 ${(43 - 18 * thread).toFixed(2)}`;
  const end = flipped ? `86 ${(57 + 18 * thread).toFixed(2)}` : `80 ${(30 - 2 * thread).toFixed(2)}`;
  return `M0 50 C${start} ${(x - 17).toFixed(2)} ${(y - slope).toFixed(2)} ${x.toFixed(2)} ${y.toFixed(2)} S${end} 100 50`;
}

/** Each new ribbon settles over one and a half measured gaps, bounded for bursts and stalls. */
export function ribbonDuration(elapsedMs: number): number {
  return Number.isFinite(elapsedMs) && elapsedMs > 0 ? Math.min(12_000, Math.max(2_400, elapsedMs * 1.5)) : 0;
}

/** Move farther for wider gaps without making short bursts flash or long intervals crawl. */
export function handoffDuration(elapsedMs: number): number {
  return Number.isFinite(elapsedMs) && elapsedMs > 0 ? Math.min(2_400, Math.max(720, elapsedMs * 0.35)) : 0;
}

/** Sample a single, non-repeating fold. The browser interpolates the paths without a JavaScript frame loop. */
export function ribbonStrands(compact: boolean, flipped: boolean, animate: boolean) {
  const count = compact ? 5 : 23;
  return Array.from({ length: count }, (_, index) => {
    const thread = -Math.cos((Math.PI * index) / (count - 1));
    const path = strandPath(thread, 1, flipped);
    const frames = animate
      ? Array.from({ length: 65 }, (_, step) => strandPath(thread, step / 64, flipped)).join(';')
      : undefined;
    return { path, frames };
  });
}
