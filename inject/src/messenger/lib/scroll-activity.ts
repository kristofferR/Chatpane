/* --------------------- Shared passive scroll tracker -------------------- */
// Features that scrape rows or sweep the DOM (notifications, unread badge,
// recent threads, download/spellcheck sweeps, theme marks, Linux call hover)
// can stall scroll frames when virtualized rows mount and unmount mid-scroll.
// One passive capture scroll listener lets them defer non-urgent work until
// scrolling settles, with zero timers running while the page is idle.

const DEFAULT_SETTLE_MS = 180;

export interface ScrollActivity {
  /** True while a scroll event arrived within the settle window. */
  isScrolling(): boolean;
  /** Run `fn` now when idle, or once scrolling settles (deduplicated). */
  afterScroll(fn: () => void): void;
  /** Remove listener and pending settle timer (for tests). */
  dispose(): void;
}

export function createScrollActivity(
  target: EventTarget | null,
  settleMs = DEFAULT_SETTLE_MS,
): ScrollActivity {
  let active = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const queued = new Set<() => void>();

  const flush = () => {
    timer = undefined;
    active = false;
    if (!queued.size) return;
    const callbacks = [...queued];
    queued.clear();
    for (const fn of callbacks) {
      try {
        fn();
      } catch (_) {}
    }
  };

  const onScroll = () => {
    active = true;
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(flush, settleMs);
  };

  let attached = false;
  const ensureAttached = () => {
    if (attached || !target) return;
    attached = true;
    target.addEventListener("scroll", onScroll, { capture: true, passive: true });
  };

  return {
    isScrolling() {
      ensureAttached();
      return active;
    },
    afterScroll(fn: () => void) {
      ensureAttached();
      if (!active) {
        fn();
        return;
      }
      queued.add(fn);
    },
    dispose() {
      if (attached && target) {
        target.removeEventListener("scroll", onScroll, { capture: true });
        attached = false;
      }
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
      active = false;
      queued.clear();
    },
  };
}

let shared: ScrollActivity | null = null;

function sharedScrollActivity(): ScrollActivity {
  if (!shared) {
    shared = createScrollActivity(typeof document !== "undefined" ? document : null);
  }
  return shared;
}

/** True while any scrollable container in the document is actively scrolling. */
export function isScrolling(): boolean {
  return sharedScrollActivity().isScrolling();
}

/** Run `fn` immediately when idle, or coalesce and run once scrolling settles. */
export function afterScroll(fn: () => void): void {
  sharedScrollActivity().afterScroll(fn);
}
