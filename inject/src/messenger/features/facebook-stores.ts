import { pageRequire } from "../lib/facebook-loader";
import { collectRelayStore, interceptRelayStore } from "../lib/facebook-stores";
import { onRouteChange } from "../lib/messenger-surface";
import { accountId, isMessengerContentPath, threadIdFromHref } from "../lib/threads";

const NAVIGATION_DELAY_MS = 10_000;
const HIDDEN_DELAY_MS = 15_000;
const COOLDOWN_MS = 60_000;

export function initFacebookStores() {
  if (window.opener) return;
  try {
    interceptRelayStore(window);
  } catch {}

  let thread = threadIdFromHref(location.pathname);
  let timer = 0;
  let lastRun = -Infinity;
  const cancel = () => {
    window.clearTimeout(timer);
    timer = 0;
  };
  const schedule = () => {
    cancel();
    if (!isMessengerContentPath(location.pathname)) return;
    const delay = document.hidden ? HIDDEN_DELAY_MS : NAVIGATION_DELAY_MS;
    timer = window.setTimeout(
      () => {
        timer = 0;
        if (!isMessengerContentPath(location.pathname) || !accountId(document.cookie)) return;
        lastRun = performance.now();
        collectRelayStore(pageRequire());
      },
      Math.max(delay, lastRun + COOLDOWN_MS - performance.now()),
    );
  };

  onRouteChange(() => {
    const next = threadIdFromHref(location.pathname);
    if (next === thread) return;
    thread = next;
    schedule();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) schedule();
    else cancel();
  });
  window.addEventListener("pagehide", cancel);
}
