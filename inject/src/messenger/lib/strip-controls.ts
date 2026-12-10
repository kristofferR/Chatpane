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
 * The last pixel from `inside` towards `outside` that still hits the control,
 * when `inside` does. Pixels are whole CSS pixels, tested at their centres.
 */
function visibleEdge(inside: number, outside: number, hits: (pixel: number) => boolean): number {
  if (hits(outside)) return outside;
  let shown = inside;
  let hidden = outside;
  while (Math.abs(hidden - shown) > 1) {
    const middle = Math.trunc((shown + hidden) / 2);
    if (hits(middle)) shown = middle;
    else hidden = middle;
  }
  return shown;
}

/**
 * macOS: the page's controls inside the strip, in CSS pixels. Only what shows
 * there counts: `topmost` says which element a point hits, so a link scrolled
 * out of sight under a header, or a button under a dialog, keeps the strip.
 * A control partly clipped (by a scrolling list's edge, a `clip-path`, a
 * cover) reports only the part that hits, measured along its centre lines.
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
    if (
      r.width <= 0 ||
      r.height <= 0 ||
      r.top >= inset ||
      r.bottom <= 0 ||
      r.right <= 0 ||
      r.left >= width
    ) {
      continue;
    }
    const left = Math.max(0, Math.floor(r.left));
    const right = Math.min(width, Math.ceil(r.right));
    const top = Math.max(0, Math.floor(r.top));
    const bottom = Math.min(inset, Math.ceil(r.bottom));
    if (right <= left || bottom <= top) continue;
    const hits = (x: number, y: number) => {
      const hit = topmost(x, y);
      return hit !== null && element.contains(hit);
    };
    const column = Math.trunc((left + right - 1) / 2);
    const row = Math.trunc((top + bottom - 1) / 2);
    const x = column + 0.5;
    const y = row + 0.5;
    if (!hits(x, y)) continue;
    const first = visibleEdge(column, left, (c) => hits(c + 0.5, y));
    const last = visibleEdge(column, right - 1, (c) => hits(c + 0.5, y));
    const firstRow = visibleEdge(row, top, (r) => hits(x, r + 0.5));
    const lastRow = visibleEdge(row, bottom - 1, (r) => hits(x, r + 0.5));
    rects.push([first, firstRow, last + 1 - first, lastRow + 1 - firstRow]);
    if (rects.length >= MAX_CONTROLS) break;
  }
  return rects;
}
