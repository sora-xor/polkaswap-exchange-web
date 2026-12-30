import { onBeforeUnmount, onMounted, ref } from 'vue';

/** Bind the stage and canvas refs in the chart template. Return true from draw to animate another frame. */
export function useStudioCanvas(chart: {
  draw: (time: number) => boolean;
  readColors: () => void;
  resize: (stage: HTMLElement) => void;
}) {
  const stage = ref<HTMLElement | null>(null);
  const canvas = ref<HTMLCanvasElement | null>(null);
  const reduced = ref(false);
  let frame: number | undefined;
  let motion: MediaQueryList | undefined;
  let observer: ResizeObserver | undefined;
  let theme: MutationObserver | undefined;

  /** Coalesce edits into one redraw, including a static frame while animation is suspended. */
  function schedule() {
    if (!stage.value || frame !== undefined || typeof requestAnimationFrame === 'undefined') return;
    frame = requestAnimationFrame((time) => {
      frame = undefined;
      if (chart.draw(time) && !reduced.value && document.visibilityState === 'visible') schedule();
    });
  }

  /** Project viewport pointer coordinates into the chart's CSS pixels. */
  function localPoint(event: PointerEvent) {
    const rect = stage.value?.getBoundingClientRect();
    return { x: event.clientX - (rect?.left ?? 0), y: event.clientY - (rect?.top ?? 0) };
  }

  /** Recompute chart geometry before requesting a frame. */
  function onResize() {
    if (stage.value) chart.resize(stage.value);
    schedule();
  }

  /** Refresh even a resting chart when the motion preference changes. */
  function onMotion(event: MediaQueryListEvent) {
    reduced.value = event.matches;
    schedule();
  }

  onMounted(() => {
    motion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    reduced.value = motion?.matches ?? false;
    motion?.addEventListener?.('change', onMotion);
    chart.readColors();
    onResize();
    if (typeof ResizeObserver !== 'undefined' && stage.value) {
      observer = new ResizeObserver(onResize);
      observer.observe(stage.value);
    }
    theme = new MutationObserver(() => {
      chart.readColors();
      schedule();
    });
    theme.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'design-system-theme'],
    });
    document.addEventListener('visibilitychange', schedule);
  });

  onBeforeUnmount(() => {
    if (frame !== undefined) cancelAnimationFrame(frame);
    observer?.disconnect();
    theme?.disconnect();
    motion?.removeEventListener?.('change', onMotion);
    document.removeEventListener('visibilitychange', schedule);
  });

  return { stage, canvas, reduced, schedule, localPoint };
}

/** Clear a 2D layer in CSS pixels. Callers can use resized to invalidate cached artwork. */
export function beginCanvasFrame(
  canvas: HTMLCanvasElement | null,
  width: number,
  height: number,
  ratio = Math.min(2, window.devicePixelRatio || 1)
) {
  const context = canvas?.getContext('2d');
  if (!canvas || !context) return null;
  const pixelWidth = Math.round(width * ratio);
  const pixelHeight = Math.round(height * ratio);
  const resized = canvas.width !== pixelWidth || canvas.height !== pixelHeight;
  if (resized) {
    canvas.width = pixelWidth;
    canvas.height = pixelHeight;
  }
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.clearRect(0, 0, width, height);
  return { context, resized };
}
