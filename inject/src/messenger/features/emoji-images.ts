import {
  expandedImageClip,
  hasImageArea,
  type ImageRect,
  intersectImageClips,
  intersectsImageClip,
  isFacebookEmojiImage,
  shouldUseAsyncImageDecoding,
} from "../lib/emoji-images";
import { pageRequire } from "../lib/facebook-loader";
import { fiberOf } from "../lib/react-fiber";

const PREFETCH_MARGIN = 80;
const SCAN_DELAY_MS = 50;
const SCROLL_LISTENER_OPTIONS: AddEventListenerOptions = { capture: true, passive: true };
const RESIZE_LISTENER_OPTIONS: AddEventListenerOptions = { passive: true };

function rectOf(element: Element): ImageRect {
  const rect = element.getBoundingClientRect();
  return { top: rect.top, right: rect.right, bottom: rect.bottom, left: rect.left };
}

function visibleClipFor(image: HTMLImageElement): ImageRect {
  let clip: ImageRect = {
    top: -PREFETCH_MARGIN,
    right: innerWidth + PREFETCH_MARGIN,
    bottom: innerHeight + PREFETCH_MARGIN,
    left: -PREFETCH_MARGIN,
  };
  const dialog = image.closest('[role="dialog"]');
  if (!dialog) return clip;

  clip = intersectImageClips(clip, expandedImageClip(rectOf(dialog), PREFETCH_MARGIN));
  let ancestor = image.parentElement;
  while (ancestor && ancestor !== dialog) {
    if (ancestor.scrollHeight > ancestor.clientHeight + 2) {
      clip = intersectImageClips(clip, expandedImageClip(rectOf(ancestor), PREFETCH_MARGIN));
      break;
    }
    ancestor = ancestor.parentElement;
  }
  return clip;
}

/**
 * Facebook eagerly assigns `src` to every emoji in the picker (hundreds of
 * images). Defer those exact URLs, then promote only images near the viewport
 * or the picker's scrollport. Scrolling schedules a throttled follow-up scan.
 */
export function initEmojiImageLoading() {
  const sourceDescriptor = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "src");
  const nativeSetAttribute = HTMLImageElement.prototype.setAttribute;
  if (!sourceDescriptor?.set) return;

  const pending = new Set<HTMLImageElement>();
  const previousLoading = new WeakMap<
    HTMLImageElement,
    { original: string | null; applied: "lazy" | "eager" }
  >();
  let scanTimer: number | undefined;
  let watching = false;

  const applyLoading = (image: HTMLImageElement, applied: "lazy" | "eager") => {
    const entry = previousLoading.get(image);
    const current = image.getAttribute("loading");
    if (!entry || entry.applied !== current) {
      previousLoading.set(image, { original: current, applied });
    } else {
      entry.applied = applied;
    }
    image.loading = applied;
  };

  const promote = (image: HTMLImageElement) => {
    const source = image.getAttribute("src");
    if (!isFacebookEmojiImage(source)) return restoreNonEmoji(image);
    applyLoading(image, "eager");
    sourceDescriptor.set?.call(image, source);
    pending.delete(image);
  };

  // Intersection/loading primitives can retain observed images. Chatpane uses
  // an explicit set instead, dropping detached picker trees immediately and
  // connecting DOM/scroll watchers only while deferred images remain pending.
  const observer = new MutationObserver((records) => {
    if (!records.some((record) => record.removedNodes.length > 0)) return;
    for (const image of pending) {
      if (!image.isConnected) pending.delete(image);
    }
    syncWatchers();
  });

  const scan = () => {
    scanTimer = undefined;
    for (const image of pending) {
      if (!image.isConnected) {
        pending.delete(image);
        continue;
      }
      const imageRect = rectOf(image);
      if (hasImageArea(imageRect) && intersectsImageClip(imageRect, visibleClipFor(image))) {
        promote(image);
      }
    }
    syncWatchers();
  };

  const scheduleScan = () => {
    if (pending.size === 0 || scanTimer !== undefined) return;
    scanTimer = window.setTimeout(scan, SCAN_DELAY_MS);
  };

  const startWatching = () => {
    if (watching) return;
    watching = true;
    document.addEventListener("scroll", scheduleScan, SCROLL_LISTENER_OPTIONS);
    window.addEventListener("resize", scheduleScan, RESIZE_LISTENER_OPTIONS);
    observer.observe(document.documentElement ?? document, { childList: true, subtree: true });
  };

  const stopWatching = () => {
    if (!watching) return;
    watching = false;
    document.removeEventListener("scroll", scheduleScan, SCROLL_LISTENER_OPTIONS);
    window.removeEventListener("resize", scheduleScan);
    observer.disconnect();
    if (scanTimer !== undefined) {
      window.clearTimeout(scanTimer);
      scanTimer = undefined;
    }
  };

  const syncWatchers = () => {
    if (pending.size > 0) startWatching();
    else stopWatching();
  };

  const defer = (image: HTMLImageElement) => {
    applyLoading(image, "lazy");
    pending.add(image);
    syncWatchers();
    scheduleScan();
  };

  const restoreNonEmoji = (image: HTMLImageElement) => {
    const wasPending = pending.delete(image);
    const entry = previousLoading.get(image);
    if (entry) {
      previousLoading.delete(image);
      if (image.getAttribute("loading") === entry.applied) {
        if (entry.original === null) image.removeAttribute("loading");
        else nativeSetAttribute.call(image, "loading", entry.original);
      }
    }
    if (wasPending) syncWatchers();
  };

  // React sets src while detached, then repeats it during commit. Give that
  // commit one microtask to position the log before deciding what to load.
  const candidates = new Set<HTMLImageElement>();
  const classifyPhotos = () => {
    let margin: number | undefined;
    const eager: HTMLImageElement[] = [];
    for (const image of candidates) {
      if (
        image.closest('[role="main"] [role="log"]') &&
        image.isConnected &&
        !image.closest('[role="dialog"]')
      ) {
        margin ??= Math.max(1200, innerHeight * 1.5);
        const rect = image.getBoundingClientRect();
        if (rect.bottom < -margin && Math.min(rect.width, rect.height) >= 80) continue;
      }
      eager.push(image);
    }
    candidates.clear();
    for (const image of eager) restoreNonEmoji(image);
  };

  const prepareSource = (image: HTMLImageElement, value: unknown) => {
    // DOM string conversion can throw. Do it once, before changing the old image.
    const source = `${value}`;
    if (!image.hasAttribute("decoding") && shouldUseAsyncImageDecoding(source)) {
      image.decoding = "async";
    }
    if (isFacebookEmojiImage(source)) {
      candidates.delete(image);
      defer(image);
    } else if (!candidates.has(image) || image.getAttribute("src") !== source) {
      candidates.delete(image);
      restoreNonEmoji(image);
      if (
        !image.isConnected &&
        /^https?:\/\//i.test(source) &&
        !image.hasAttribute("loading") &&
        !image.hasAttribute("fetchpriority") &&
        !image.hasAttribute("srcset") &&
        fiberOf(image, pageRequire())
      ) {
        applyLoading(image, "lazy");
        if (!candidates.size) queueMicrotask(classifyPhotos);
        candidates.add(image);
      }
    }
    return source;
  };

  try {
    Object.defineProperty(HTMLImageElement.prototype, "src", {
      configurable: sourceDescriptor.configurable,
      enumerable: sourceDescriptor.enumerable,
      get: sourceDescriptor.get,
      set(this: HTMLImageElement, value: string) {
        return sourceDescriptor.set?.call(this, prepareSource(this, value));
      },
    });

    HTMLImageElement.prototype.setAttribute = function (name: string, value: string) {
      const next = name.toLowerCase() === "src" ? prepareSource(this, value) : value;
      return nativeSetAttribute.call(this, name, next);
    };
  } catch (_) {
    return;
  }
}
