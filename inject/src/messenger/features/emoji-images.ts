import {
  expandedImageClip,
  FACEBOOK_EMOJI_PATH,
  hasImageArea,
  type ImageRect,
  intersectImageClips,
  intersectsImageClip,
  isFacebookEmojiImage,
  shouldUseAsyncImageDecoding,
} from "../lib/emoji-images";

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

  const promote = (image: HTMLImageElement) => {
    image.loading = "eager";
    const entry = previousLoading.get(image);
    if (entry) entry.applied = "eager";
    const source = image.currentSrc || image.getAttribute("src") || image.src;
    if (source) sourceDescriptor.set?.call(image, source);
    pending.delete(image);
  };

  const applyAsyncDecoding = (image: HTMLImageElement) => {
    if (!image.hasAttribute("decoding")) {
      image.decoding = "async";
    }
  };

  // Intersection/loading primitives can retain observed images. Chatpane uses
  // an explicit set instead, dropping detached picker trees immediately and
  // connecting DOM/scroll watchers only while deferred images remain pending.
  const observer = new MutationObserver((records) => {
    if (pending.size === 0) {
      syncWatchers();
      return;
    }
    for (const record of records) {
      for (const removed of record.removedNodes) {
        if (removed instanceof HTMLImageElement) {
          pending.delete(removed);
        } else if (removed instanceof Element) {
          for (const image of removed.querySelectorAll<HTMLImageElement>(
            `img[src*="${FACEBOOK_EMOJI_PATH}"]`,
          )) {
            pending.delete(image);
          }
        }
      }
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
    const entry = previousLoading.get(image);
    if (entry) {
      entry.applied = "lazy";
    } else {
      previousLoading.set(image, { original: image.getAttribute("loading"), applied: "lazy" });
    }
    image.loading = "lazy";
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

  try {
    Object.defineProperty(HTMLImageElement.prototype, "src", {
      configurable: sourceDescriptor.configurable,
      enumerable: sourceDescriptor.enumerable,
      get: sourceDescriptor.get,
      set(this: HTMLImageElement, value: string) {
        if (shouldUseAsyncImageDecoding(value)) applyAsyncDecoding(this);
        if (isFacebookEmojiImage(value)) defer(this);
        else restoreNonEmoji(this);
        return sourceDescriptor.set?.call(this, value);
      },
    });

    HTMLImageElement.prototype.setAttribute = function (name: string, value: string) {
      const isSrc = name.toLowerCase() === "src";
      const emoji = isSrc && isFacebookEmojiImage(value);
      if (isSrc && shouldUseAsyncImageDecoding(value)) applyAsyncDecoding(this);
      if (emoji) defer(this);
      else if (isSrc) restoreNonEmoji(this);
      const result = nativeSetAttribute.call(this, name, value);
      if (emoji) scheduleScan();
      return result;
    };
  } catch (_) {
    return;
  }
}
