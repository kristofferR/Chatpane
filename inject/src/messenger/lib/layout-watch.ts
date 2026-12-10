/* ------------------- Messenger layout change signal ------------------- */
// Features that follow Messenger's panes (the title strip, the pane edges, the
// chat gradient) used to re-query the page every second. They subscribe here
// instead: one shared watcher calls them, coalesced, when the layout may have
// changed. That is a route change (once right away and once after the new
// chat has had time to render), a window resize, the window shown again, the
// chat pane (`[role="main"]`) mounting, resizing or leaving, or a sibling of it
// (the chat list) being replaced. Only while the pane is missing on a visible
// chats page does it watch the whole document, and then with a slow fallback.
import { isMessengerContentPath } from "./threads";

const SETTLE_MS = 120;
const ROUTE_RENDER_MS = 1_000;
const MOUNT_SETTLE_MS = 250;
const UNMOUNTED_FALLBACK_MS = 10_000;

const listeners = new Set<() => void>();
let main: Element | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
let mountObserver: MutationObserver | null = null;
let siblingObserver: MutationObserver | null = null;
let resizeObserver: ResizeObserver | null = null;
let fallback: ReturnType<typeof setInterval> | undefined;
let started = false;

function schedule(delay = SETTLE_MS) {
  if (timer !== undefined) return;
  timer = setTimeout(run, delay);
}

function run() {
  timer = undefined;
  track();
  for (const listener of listeners) {
    try {
      listener();
    } catch (_) {}
  }
}

/** Follow the current chat pane, and watch for one only while it is missing. */
function track() {
  const next = document.querySelector('[role="main"]');
  if (next !== main) {
    if (main) resizeObserver?.unobserve(main);
    siblingObserver?.disconnect();
    main = next;
    if (main) {
      resizeObserver ??= new ResizeObserver(() => schedule());
      resizeObserver.observe(main);
      if (main.parentElement) {
        siblingObserver ??= new MutationObserver(() => schedule());
        siblingObserver.observe(main.parentElement, { childList: true });
      }
    }
  }
  const waiting =
    !main?.isConnected && !document.hidden && isMessengerContentPath(location.pathname);
  if (waiting && !mountObserver) {
    mountObserver = new MutationObserver(() => schedule(MOUNT_SETTLE_MS));
    mountObserver.observe(document.body ?? document.documentElement, {
      childList: true,
      subtree: true,
    });
    fallback = setInterval(() => schedule(), UNMOUNTED_FALLBACK_MS);
  } else if (!waiting && mountObserver) {
    mountObserver.disconnect();
    mountObserver = null;
    clearInterval(fallback);
    fallback = undefined;
  }
}

function start() {
  started = true;
  for (const method of ["pushState", "replaceState"] as const) {
    const original = history[method];
    history[method] = function (this: History, ...args: Parameters<History["pushState"]>) {
      const result = original.apply(this, args);
      onRoute();
      return result;
    };
  }
  window.addEventListener("popstate", onRoute);
  window.addEventListener("resize", () => schedule(), { passive: true });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) schedule(50);
    else track();
  });
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => schedule(), { once: true });
  }
  schedule();
}

function onRoute() {
  schedule();
  setTimeout(() => schedule(), ROUTE_RENDER_MS);
}

/**
 * Call `listener` whenever Messenger's layout may have changed (see above).
 * Calls are coalesced and come after a short settle delay.
 */
export function onLayoutChange(listener: () => void) {
  listeners.add(listener);
  if (!started) start();
}

/** Ask every subscriber to look again soon, e.g. after Chatpane's own change. */
export function requestLayoutCheck(delay = SETTLE_MS) {
  schedule(delay);
}
