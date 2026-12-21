// Canvases that match the screen pixel for pixel. A canvas even one pixel off
// its place on the screen is stretched to fit, which blurs everything on it.
const boxes = new WeakMap<Element, { width: number; height: number }>();
let watcher: ResizeObserver | undefined;
/** Learn the exact device pixels a canvas covers, where the browser can say. */
function watch(canvas: HTMLCanvasElement) {
  boxes.set(canvas, { width: 0, height: 0 });
  watcher ??= new ResizeObserver((entries) => {
    for (const e of entries) {
      const size = e.devicePixelContentBoxSize?.[0];
      if (size) boxes.set(e.target, { width: size.inlineSize, height: size.blockSize });
    }
  });
  try {
    watcher.observe(canvas, { box: 'device-pixel-content-box' });
  } catch {
    // Safari can't say; the rounded size is right there at any whole density.
  }
}
/**
 * Size a canvas that fills the window for this many device pixels to a CSS
 * pixel, or the screen's own density when that is less. Returns the density it has.
 */
export function fitWindow(canvas: HTMLCanvasElement, most = Infinity) {
  if (!boxes.has(canvas)) watch(canvas);
  const native = devicePixelRatio || 1,
    density = Math.min(native, most);
  let width = Math.round(innerWidth * density),
    height = Math.round(innerHeight * density);
  const box = boxes.get(canvas)!;
  // The measured box is from the last layout, so it is out of date while the window is resized.
  if (density === native && Math.abs(box.width - width) < 3 && Math.abs(box.height - height) < 3)
    ({ width, height } = box);
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  return density;
}
