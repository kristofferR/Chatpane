import { accountId, isMessengerContentPath } from "./threads";

const FACEBOOK_HOST_RE = /(^|\.)facebook\.com$/i;
const MESSENGER_HOST_RE = /(^|\.)messenger\.com$/i;
const MESSENGER_MEDIA_PATH_RE = /^\/messenger_media(?:\/|$)/;
const AUTH_PATH_RE =
  /^\/(?:login(?:\.php)?|checkpoint|two_step_verification|two_factor|auth_platform|authentication|recover|confirmemail|device-based|reg|r\.php)(?:\/|$)/i;

export type RouteChangeKind = "push" | "replace" | "popstate";

function isMessengerSurfacePath(pathname: string): boolean {
  return isMessengerContentPath(pathname) || MESSENGER_MEDIA_PATH_RE.test(pathname);
}

/**
 * Whether a URL + cookie pair represents an authenticated Messenger surface
 * rather than a login, checkpoint, 2FA, recovery, or logged-out page.
 */
export function isAuthenticatedMessengerRoute(
  hostname: string,
  pathname: string,
  cookie: string,
): boolean {
  if (FACEBOOK_HOST_RE.test(hostname)) {
    return accountId(cookie) !== null && isMessengerSurfacePath(pathname);
  }
  if (MESSENGER_HOST_RE.test(hostname)) {
    return (
      accountId(cookie) !== null &&
      (pathname === "/" || isMessengerSurfacePath(pathname)) &&
      !AUTH_PATH_RE.test(pathname)
    );
  }
  // Local test harnesses (file://, 127.0.0.1) still stay off explicit auth paths.
  return !AUTH_PATH_RE.test(pathname);
}

function hasLoginForm(): boolean {
  return (
    typeof document !== "undefined" &&
    !!document.querySelector('input[name="email"]') &&
    !!document.querySelector('input[name="pass"]')
  );
}

/** Whether the current document is on an authenticated Messenger surface. */
export function isMessengerSurfaceReady(): boolean {
  if (typeof location === "undefined" || typeof document === "undefined") return false;
  return (
    isAuthenticatedMessengerRoute(location.hostname, location.pathname, document.cookie) &&
    !hasLoginForm()
  );
}

const routeListeners = new Set<(kind: RouteChangeKind) => void>();
let historyPatched = false;

function notifyRouteChange(kind: RouteChangeKind) {
  for (const listener of [...routeListeners]) listener(kind);
}

function ensureHistoryPatched() {
  if (historyPatched || typeof history === "undefined" || typeof window === "undefined") return;
  historyPatched = true;
  const pushState = history.pushState.bind(history);
  history.pushState = (...args: Parameters<History["pushState"]>) => {
    pushState(...args);
    notifyRouteChange("push");
  };
  const replaceState = history.replaceState.bind(history);
  history.replaceState = (...args: Parameters<History["replaceState"]>) => {
    replaceState(...args);
    notifyRouteChange("replace");
  };
  window.addEventListener("popstate", () => notifyRouteChange("popstate"));
}

/** Subscribe to SPA history transitions (`pushState`, `replaceState`, `popstate`). */
export function onRouteChange(listener: (kind: RouteChangeKind) => void): () => void {
  ensureHistoryPatched();
  routeListeners.add(listener);
  return () => {
    routeListeners.delete(listener);
  };
}

const readyWaiters: Array<() => void> = [];
let listeningForReady = false;
let unsubReadyRoute: (() => void) | null = null;
let formGoneObserver: MutationObserver | null = null;

function stopWaitingForReady() {
  listeningForReady = false;
  unsubReadyRoute?.();
  unsubReadyRoute = null;
  formGoneObserver?.disconnect();
  formGoneObserver = null;
  if (typeof document !== "undefined") {
    document.removeEventListener("DOMContentLoaded", checkMessengerReady);
    document.removeEventListener("visibilitychange", checkMessengerReady);
  }
  if (typeof window !== "undefined") {
    window.removeEventListener("load", checkMessengerReady);
    window.removeEventListener("pageshow", checkMessengerReady);
    window.removeEventListener("focus", checkMessengerReady);
    window.removeEventListener("chatpane:settings", checkMessengerReady);
  }
}

function checkMessengerReady() {
  if (!readyWaiters.length) {
    stopWaitingForReady();
    return;
  }
  if (!isAuthenticatedMessengerRoute(location.hostname, location.pathname, document.cookie)) {
    formGoneObserver?.disconnect();
    formGoneObserver = null;
    return;
  }
  if (hasLoginForm()) {
    if (!formGoneObserver && typeof MutationObserver !== "undefined") {
      formGoneObserver = new MutationObserver(checkMessengerReady);
      formGoneObserver.observe(document.documentElement, { childList: true, subtree: true });
    }
    return;
  }
  stopWaitingForReady();
  const callbacks = readyWaiters.splice(0);
  for (const run of callbacks) run();
}

/**
 * Run `start` immediately when already on an authenticated Messenger surface;
 * otherwise defer without installing document-wide observers on login/checkpoint
 * pages and fire in registration order as soon as Messenger becomes available.
 */
export function whenMessengerReady(start: () => void): void {
  if (isMessengerSurfaceReady()) {
    start();
    return;
  }
  readyWaiters.push(start);
  if (listeningForReady) return;
  listeningForReady = true;
  unsubReadyRoute = onRouteChange(checkMessengerReady);
  if (typeof document !== "undefined") {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", checkMessengerReady);
    }
    document.addEventListener("visibilitychange", checkMessengerReady);
  }
  if (typeof window !== "undefined") {
    window.addEventListener("load", checkMessengerReady);
    window.addEventListener("pageshow", checkMessengerReady);
    window.addEventListener("focus", checkMessengerReady);
    window.addEventListener("chatpane:settings", checkMessengerReady);
  }
  if (isAuthenticatedMessengerRoute(location.hostname, location.pathname, document.cookie)) {
    checkMessengerReady();
  }
}
