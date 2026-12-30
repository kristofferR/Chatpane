import {
  expandedImageClip,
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

function visibleClipFor(
  image: HTMLImageElement,
  viewport: ImageRect,
  rectCache: Map<Element, ImageRect>,
  scrollAncestorCache: Map<Element, Element | null>,
): ImageRect {
  const dialog = image.closest('[role="dialog"]');
  if (!dialog) return viewport;

  const cachedRect = (el: Element) => {
    let rect = rectCache.get(el);
    if (!rect) {
      rect = rectOf(el);
      rectCache.set(el, rect);
    }
    return rect;
  };

  let clip = intersectImageClips(viewport, expandedImageClip(cachedRect(dialog), PREFETCH_MARGIN));
  const parent = image.parentElement;
  if (parent && parent !== dialog) {
    let scrollAncestor = scrollAncestorCache.get(parent);
    if (scrollAncestor === undefined) {
      scrollAncestor = null;
      let ancestor: Element | null = parent;
      while (ancestor && ancestor !== dialog) {
        if (ancestor.scrollHeight > ancestor.clientHeight + 2) {
          scrollAncestor = ancestor;
          break;
        }
        ancestor = ancestor.parentElement;
      }
      scrollAncestorCache.set(parent, scrollAncestor);
    }
    if (scrollAncestor) {
      clip = intersectImageClips(
        clip,
        expandedImageClip(cachedRect(scrollAncestor), PREFETCH_MARGIN),
      );
    }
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
  let scrolled: Element | null = null;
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
    const pane = scrolled;
    scrolled = null;
    const viewport = expandedImageClip(
      { top: 0, right: innerWidth, bottom: innerHeight, left: 0 },
      PREFETCH_MARGIN,
    );
    const rectCache = new Map<Element, ImageRect>();
    const scrollAncestorCache = new Map<Element, Element | null>();
    const visible: HTMLImageElement[] = [];
    for (const image of pending) {
      if (!image.isConnected) {
        pending.delete(image);
        continue;
      }
      if (pane && !pane.contains(image)) continue;
      const rect = rectOf(image);
      if (!hasImageArea(rect) || !intersectsImageClip(rect, viewport)) continue;
      if (
        intersectsImageClip(rect, visibleClipFor(image, viewport, rectCache, scrollAncestorCache))
      ) {
        visible.push(image);
      }
    }
    // Assigning sources can dirty layout. Finish measuring the batch first.
    for (const image of visible) promote(image);
    syncWatchers();
  };

  const scheduleScan = (event?: Event) => {
    if (pending.size === 0) return;
    // Scrolling a chat doesn't move images in a separate picker. New images,
    // resizes and multiple scrolling panes still require the whole batch.
    const pane = event?.type === "scroll" && event.target instanceof Element ? event.target : null;
    if (pane) {
      let hasPendingInPane = false;
      for (const image of pending) {
        if (pane.contains(image)) {
          hasPendingInPane = true;
          break;
        }
      }
      if (!hasPendingInPane) return;
    }
    if (scanTimer !== undefined) {
      if (pane !== scrolled) scrolled = null;
      return;
    }
    scrolled = pane;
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
      scrolled = null;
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

  const prepareSource = (image: HTMLImageElement, value: unknown) => {
    // DOM string conversion can throw. Do it once, before changing the old image.
    const source = `${value}`;
    if (!image.hasAttribute("decoding") && shouldUseAsyncImageDecoding(source)) {
      image.decoding = "async";
    }
    if (isFacebookEmojiImage(source)) defer(image);
    else restoreNonEmoji(image);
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
