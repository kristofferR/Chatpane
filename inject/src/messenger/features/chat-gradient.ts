/* ------------------- Gradient chats without the flash ------------------- */
// In a chat with a gradient theme, Messenger paints the gradient on the box
// behind the messages and leaves your bubbles uncolored, so it shows through
// them. On macOS a fast scroll outruns WebKit's painting, and rows not yet
// painted showed the gradient: the chat flashed purple and blue. Your bubbles
// paint the gradient themselves instead (lib/chat-gradient.ts). The bubble
// class is read from Facebook's stylesheets, not written here: until it is
// found, or if Facebook stops coloring bubbles that way, the box keeps its
// gradient, so the flash comes back rather than bare bubbles. Adapted from
// fMess (github.com/toanbku/fmess, MIT; notice in lib/typing-block.ts).
import {
  chatGradientCss,
  collectBubbleClasses,
  collectOverflowHiddenClasses,
  GRADIENT_HEIGHT_VAR,
  GRADIENT_VAR,
} from "../lib/chat-gradient";
import { onLayoutChange } from "../lib/layout-watch";

// Layout changes (a chat opening) start a short burst of fast checks while
// Facebook adds the bubble rule to its sheets as bubbles render. Once bubble
// rules are applied and settled (or while the window is hidden), stop polling
// completely until layout or visibility changes again. While visible and no
// bubble rule has been discovered yet, keep a slow fallback so late stylesheet
// loads are still picked up.
const GRADIENT_CHAT_MS = 1_000;
const DISCOVERY_FALLBACK_MS = 10_000;
const SETTLED_TICKS = 5;
/** On <html> once bubbles paint the gradient: translucent themes clear the
 * message rows only then (messenger.css). */
const READY_ATTR = "data-chatpane-bubble-gradients";

function findScrollport(gradientHost: Element): { el: Element; resolved: boolean } | null {
  const log = gradientHost.querySelector('[role="log"]');
  if (!log) return null;
  const row = log.querySelector('[data-scope="messages_table"]');
  for (let el = row?.parentElement ?? null; el && el !== gradientHost; el = el.parentElement) {
    const oy = getComputedStyle(el).overflowY;
    if (oy === "auto" || oy === "scroll") return { el, resolved: true };
  }
  const logOy = getComputedStyle(log).overflowY;
  return { el: log, resolved: logOy === "auto" || logOy === "scroll" };
}

export function initChatGradient() {
  const style = document.createElement("style");
  style.id = "chatpane-chat-gradient";
  const classes = new Set<string>();
  const overflowHidden = { x: new Set<string>(), y: new Set<string>() };
  // Facebook adds rules to its sheets as it goes: a sheet is read again only
  // once it has more.
  const rulesRead = new WeakMap<CSSStyleSheet, number>();
  const supportsViewTimeline =
    typeof CSS !== "undefined" &&
    typeof CSS.supports === "function" &&
    CSS.supports("animation-timeline", "view()");

  const readSheets = () => {
    for (const sheet of document.styleSheets) {
      let rules: CSSRuleList;
      try {
        rules = sheet.cssRules;
      } catch (_) {
        continue; // cross-origin sheet
      }
      if (rulesRead.get(sheet) === rules.length) continue;
      rulesRead.set(sheet, rules.length);
      collectBubbleClasses(rules, classes);
      collectOverflowHiddenClasses(rules, overflowHidden);
    }
  };

  let appliedBubbles = 0;
  let appliedOverflowX = 0;
  let appliedOverflowY = 0;
  let quietTicks = 0;
  let host: Element | null = null;
  let observedScroller: Element | null = null;
  let scrollerResolved = false;
  let appliedHeight = 0;

  const updateScrollportHeight = () => {
    if (!observedScroller?.isConnected) return;
    const height = observedScroller.clientHeight;
    if (height > 0 && height !== appliedHeight) {
      appliedHeight = height;
      document.documentElement.style.setProperty(GRADIENT_HEIGHT_VAR, `${height}px`);
    }
  };

  const scrollportObserver =
    supportsViewTimeline && typeof ResizeObserver === "function"
      ? new ResizeObserver(updateScrollportHeight)
      : null;

  const syncScrollport = () => {
    if (!supportsViewTimeline || !host) return;
    if (observedScroller?.isConnected && scrollerResolved && host.contains(observedScroller)) {
      return;
    }
    const found = findScrollport(host);
    if (!found) return;
    if (observedScroller !== found.el) {
      scrollportObserver?.disconnect();
      observedScroller = found.el;
      scrollportObserver?.observe(found.el);
    }
    scrollerResolved = found.resolved;
    updateScrollportHeight();
  };

  const gradientChatOpen = () => {
    if (!host?.isConnected || !host.getAttribute("style")?.includes(GRADIENT_VAR)) {
      host = document.querySelector(`[role="main"] [style*="${GRADIENT_VAR}"]`);
    }
    return host !== null;
  };
  const check = () => {
    if (document.hidden) return;
    if (!gradientChatOpen()) {
      quietTicks += 1;
      return;
    }
    syncScrollport();
    readSheets();
    if (
      !classes.size ||
      (classes.size === appliedBubbles &&
        overflowHidden.x.size === appliedOverflowX &&
        overflowHidden.y.size === appliedOverflowY)
    ) {
      quietTicks += 1;
      return;
    }
    appliedBubbles = classes.size;
    appliedOverflowX = overflowHidden.x.size;
    appliedOverflowY = overflowHidden.y.size;
    quietTicks = 0;
    style.textContent = chatGradientCss([...classes], [...overflowHidden.x], [...overflowHidden.y]);
    if (!style.isConnected) document.documentElement.append(style);
    document.documentElement.setAttribute(READY_ATTR, "");
  };
  let timer: number | undefined;
  const stopTimer = () => {
    if (timer === undefined) return;
    window.clearTimeout(timer);
    timer = undefined;
  };
  const needsScrollport = () =>
    supportsViewTimeline &&
    host !== null &&
    (!observedScroller?.isConnected || !scrollerResolved || !host.contains(observedScroller));
  const scheduleNext = () => {
    if (document.hidden) return;
    if (quietTicks < SETTLED_TICKS) {
      timer = window.setTimeout(tick, GRADIENT_CHAT_MS);
    } else if (appliedBubbles === 0 || needsScrollport()) {
      timer = window.setTimeout(tick, DISCOVERY_FALLBACK_MS);
    }
  };
  const tick = () => {
    timer = undefined;
    check();
    scheduleNext();
  };
  const restartBurst = () => {
    stopTimer();
    if (document.hidden) return;
    quietTicks = 0;
    check();
    scheduleNext();
  };
  if (!document.hidden) {
    timer = window.setTimeout(tick, GRADIENT_CHAT_MS);
  }
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      stopTimer();
      return;
    }
    if (appliedBubbles === 0 || needsScrollport() || quietTicks < SETTLED_TICKS) {
      restartBurst();
    }
  });
  onLayoutChange(() => {
    // Resume the fast cadence immediately when a gradient chat opens.
    // Facebook may add the bubble rule after this check.
    host = null;
    restartBurst();
  });
}
