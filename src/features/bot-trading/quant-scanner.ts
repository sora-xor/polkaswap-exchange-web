/** The opening animation is decorative. No point here represents a trade or a prediction. */
import type { Rgb } from '@/features/bot-trading/components/quant/studio/studio-colors';

type ScannerPalette = { ink: Rgb; accent: Rgb; violet: Rgb; surface: Rgb };
type Paint = (x: number, y: number, radius: number, color: Rgb, alpha: number, kind?: 'bead' | 'orb' | 'trail') => void;

/** Build the curved shell in object space once. Keep the visor cut out of the shell. */
function shell() {
  const points: Array<{ x: number; y: number; z: number; rim: boolean; light: number }> = [];
  for (let row = -20; row <= 20; row++) {
    for (let col = -26; col <= 26; col++) {
      const x = col / 23;
      const y = row / 23;
      const edge = Math.hypot(Math.max(0, Math.abs(x) - 0.52), Math.max(0, Math.abs(y) - 0.26));
      if (edge > 0.58) continue;
      const visor = Math.hypot(Math.max(0, Math.abs(x) - 0.43), Math.max(0, Math.abs(y - 0.05) - 0.05));
      const z = Math.sqrt(0.6 ** 2 - edge ** 2) - 0.24;
      const rim = visor >= 0.42;
      const light = 0.68 + z * 0.55 + 0.13 * x + 0.18 * y;
      points.push({ x, y, z, rim, light: Math.min(1, light) });
    }
  }
  return points;
}
const head = shell();

/**
 * Project a blinking dot-matrix bot with two twisting ribbons. On the first frame
 * of the actual study, gather the points at the feeder as the pins come into view.
 * Both the WebGL sprite batch and Canvas fallback use this projection.
 */
export function drawScanner(
  width: number,
  height: number,
  seconds: number,
  transition: number,
  { ink, accent, violet, surface }: ScannerPalette,
  paint: Paint
): void {
  const leave = transition * transition * (3 - 2 * transition);
  const opacity = 1 - leave;
  if (!opacity) return;
  const scale = Math.min(height * 0.274, width * 0.233) * opacity;
  const cx = width / 2;
  const cy = (height * 0.536 + Math.sin(seconds * 2.4) * scale * 0.057) * opacity;
  const yaw = 0.32 * Math.sin(seconds * 1.55 + 0.55);
  const pitch = 0.1 * Math.sin(seconds * 1.4);
  const sin = Math.sin(yaw);
  const cos = Math.cos(yaw);
  const tilt = Math.sin(pitch);
  const lift = Math.cos(pitch);
  const blink = Math.min(1, Math.abs(((seconds + 0.4) % 3.1) - 1.55) * 8);
  const reach = width / 2 - scale * 1.33;
  const steps = Math.ceil(reach / 4);
  for (const side of [-1, 1]) {
    const color = side < 0 ? accent : violet;
    for (let i = 0; i < steps; i++) {
      const t = i / steps;
      const phase = seconds * 2.2 + t * 6.5 + side;
      const wave = Math.sin(phase) * 0.33;
      const taper = Math.sin(t * Math.PI) ** 0.55;
      const x = cx + side * (1.33 * scale + t * reach * opacity);
      for (let j = -8; j <= 8; j++) {
        const angle = phase * 0.58 + j * 0.1;
        const y = cy + scale * (wave + (j / 10) * Math.sin(angle)) * taper;
        const depth = 0.5 + Math.cos(angle) * 0.5;
        paint(x, y, 0.62 + depth * 0.78, color, opacity * taper * (0.23 + 0.57 * depth));
      }
    }
  }

  // Rotate around the centre of the head, including the antenna and side buttons.
  const project = (
    x: number,
    y: number,
    z: number,
    radius: number,
    color: Rgb,
    alpha: number,
    kind?: 'orb' | 'trail'
  ) => {
    const depth = cos * z - sin * x;
    const perspective = scale / (1 - (lift * depth + tilt * y) * 0.13);
    paint(
      cx + (cos * x + sin * z) * perspective,
      cy + (lift * y - tilt * depth) * perspective,
      radius * perspective,
      color,
      opacity * alpha,
      kind
    );
  };
  for (const side of [-1, 1]) {
    for (let i = -3; i <= 3; i++) project(side * 1.115, i * 0.067, -0.15, 0.103, violet, 0.82);
  }
  for (let i = 0; i < 7; i++) project(0, -0.81 - i * 0.054, 0, 0.025, ink, 0.76);
  project(0, -1.18, 0, 0.29, accent, 0.42, 'trail');
  project(0, -1.18, 0, 0.106, accent, 1, 'orb');
  const scan = ((seconds * 0.65) % 1) * 2.45 - 1.2;
  for (const { x, y, z, rim, light } of head) {
    const sweep = Math.max(0, 1 - Math.abs(y - scan) * 7);
    project(x, y, z, rim ? 0.019 + sweep * 0.006 : 0.028, rim ? accent : ink, rim ? light : 0.93);
  }
  for (const side of [-1, 1]) {
    const x = side * 0.342 + 0.056 * Math.sin(2 * seconds);
    project(x, 0.04, 0.4, 0.305, accent, 0.55, 'trail');
    for (let i = -3; i <= 3; i++) {
      project(x, 0.04 + i * 0.05 * blink, 0.4, 0.083, surface, 1);
    }
  }
}
