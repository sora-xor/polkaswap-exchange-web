import { afterEach, beforeEach, vi } from 'vitest';

/** Give Studio charts predictable jsdom geometry and keep frame timing under test control. */
export function stubStudioCanvas(width?: number, height?: number) {
  beforeEach(() => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    vi.stubGlobal(
      'requestAnimationFrame',
      vi.fn(() => 1)
    );
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    if (width !== undefined) vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(width);
    if (height !== undefined) vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(height);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });
}

/** Dispatch pointer coordinates without relying on the browser's PointerEvent constructor. */
export function pointer(target: Element, type: string, clientX: number, clientY: number): void {
  target.dispatchEvent(new MouseEvent(type, { clientX, clientY, bubbles: true }));
}
