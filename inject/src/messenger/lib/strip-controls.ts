/** The most controls the page reports; native code takes no more. */
const MAX_CONTROLS = 64;

type Rect = [x: number, y: number, width: number, height: number];

interface Control<T> {
  getBoundingClientRect(): {
    left: number;
    right: number;
    top: number;
    bottom: number;
    width: number;
    height: number;
  };
  contains(other: T | null): boolean;
}

/**
 * macOS: the page's controls inside the strip, in CSS pixels. Only what shows
 * there counts: `topmost` says which element a point hits, so a link scrolled
 * out of sight under a header, or a button under a dialog, keeps the strip.
 */
export function stripControlRects<T extends Control<T>>(
  elements: Iterable<T>,
  inset: number,
  width: number,
  topmost: (x: number, y: number) => T | null,
): Rect[] {
  const rects: Rect[] = [];
  for (const element of elements) {
    const r = element.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0 || r.top >= inset || r.bottom <= 0) continue;
    const left = Math.max(0, Math.floor(r.left));
    const right = Math.min(width, Math.ceil(r.right));
    const top = Math.max(0, Math.floor(r.top));
    const bottom = Math.min(inset, Math.ceil(r.bottom));
    if (right <= left || bottom <= top) continue;
    const hit = topmost((left + right) / 2, (top + bottom) / 2);
    if (!hit || !element.contains(hit)) continue;
    rects.push([left, top, right - left, bottom - top]);
    if (rects.length >= MAX_CONTROLS) break;
  }
  return rects;
}
