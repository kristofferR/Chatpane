/* ------------------- Focus the message box on return ------------------- */
// Switching back to Chatpane (Cmd/Alt+Tab, Dock, tray, global hotkey) with a
// conversation open, or opening a conversation from the chat list or search,
// puts the cursor in the message box, unless something else the user chose
// already has focus (Ref #359). A native action that reveals the window to
// open a conversation owns focus instead.

import {
  explicitActionRecent,
  type ReturnFocus,
  shouldFocusComposerOnReturn,
} from "../lib/composer-focus";
import { onRouteChange, whenMessengerReady } from "../lib/messenger-surface";
import { threadIdFromHref } from "../lib/threads";
import { focusComposer, isShown } from "./conversation-actions";

// Long enough for a native action evaluated right after the window shows to
// stamp itself, and for the engine to restore the previously focused element.
const SETTLE_MS = 250;
// How long a conversation opened from a link has to show its message box,
// and how long after that Messenger may still move focus to its heading.
const OPEN_WAIT_MS = 3_000;
const SETTLE_AFTER_OPEN_MS = 2_500;
// Native actions that arrive while the page loads are held and dispatched when
// it finishes. Until then, and briefly after, the page has no say over focus.
const AFTER_LOAD_MS = 1_000;
const COMPOSER_SELECTOR = '[role="main"] [contenteditable="true"][role="textbox"]';
const PENDING_COMPOSER_SELECTOR = '[role="main"] [role="textbox"], [role="main"] [contenteditable]';
const VISIBILITY_ATTRS = ["hidden", "aria-hidden", "style", "class", "inert"];
const READINESS_ATTRS = ["role", "contenteditable"];

function sameElements(a: ReadonlySet<Element>, b: ReadonlySet<Element>): boolean {
  if (a.size !== b.size) return false;
  for (const el of a) if (!b.has(el)) return false;
  return true;
}

function isChatListRow(link: HTMLAnchorElement): boolean {
  return (
    !!link.closest('[role="grid"], [role="navigation"]') &&
    !!threadIdFromHref(link.getAttribute("href")) &&
    isShown(link)
  );
}

function currentFocus(): ReturnFocus {
  const active = document.activeElement;
  if (!active || active === document.body || active === document.documentElement) {
    return "nothing";
  }
  const link = active.closest("a");
  return link && isChatListRow(link) ? "chat-list" : "elsewhere";
}

function hasShownDialog(): boolean {
  for (const dialog of document.querySelectorAll('[role="dialog"]')) {
    if (isShown(dialog)) return true;
  }
  return false;
}

function returnState(focus: ReturnFocus = currentFocus()) {
  return {
    enabled: window.__CHATPANE_SETTINGS__?.focus_composer_on_return !== false,
    threadOpen: !!threadIdFromHref(location.pathname),
    dialogOpen: hasShownDialog(),
    focus,
  };
}

export function initComposerFocus() {
  whenMessengerReady(startComposerFocus);
}

function startComposerFocus() {
  let loadedAt: number | null = document.readyState === "complete" ? 0 : null;
  let stopActiveWatch: (() => void) | null = null;
  window.addEventListener(
    "load",
    () => {
      loadedAt = performance.now();
    },
    { once: true },
  );
  const settled = () => loadedAt !== null && performance.now() - loadedAt >= AFTER_LOAD_MS;
  window.addEventListener("focus", (event) => {
    if (event.target !== window) return;
    const path = location.pathname;
    setTimeout(() => {
      // A conversation switch in flight: its pane is not the one to type in.
      if (!settled() || explicitActionRecent() || location.pathname !== path) return;
      if (shouldFocusComposerOnReturn(returnState())) focusComposer();
    }, SETTLE_MS);
  });

  // Opening a conversation by clicking it in the chat list or in search
  // results. Messenger leaves focus on the clicked link; once the new
  // conversation's message box is shown, move focus there unless the user
  // has since moved it somewhere of their own (search, a dialog).
  document.addEventListener(
    "click",
    (event) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey) return;
      const link = (event.target as Element | null)?.closest?.("a[href]");
      if (!link || link.closest('[role="main"]')) return;
      const target = threadIdFromHref(link.getAttribute("href"));
      if (!target) return;
      stopActiveWatch?.();

      const startedAt = performance.now();
      let readyAt: number | null = null;
      // Messenger can update the route before it replaces the pane, so the
      // conversation being left must not count as the one opened (the same
      // check as thread-nav's openThreadForAction).
      const log = () => document.querySelector('[role="main"] [role="log"]');
      const staleLog = threadIdFromHref(location.pathname) === target ? null : log();
      // The user moving focus themselves (a click, Tab, arrow keys) ends the
      // watch; typing does not, since that is what the focus is for.
      let cancelled = false;
      let frame = 0;
      let waitTimer = 0;
      let settleTimer = 0;
      let observedRoot: Element | null = null;
      let observer: MutationObserver | null = null;
      let attrObserver: MutationObserver | null = null;
      let observedAttrTargets = new Set<Element>();
      let resizeObserver: ResizeObserver | null = null;
      let observedResizeTargets = new Set<Element>();
      let unsubRoute: (() => void) | null = null;

      const cancel = (e: Event) => {
        if (e instanceof KeyboardEvent && !/^(Tab|Arrow|Escape|Page|Home|End)/.test(e.key)) return;
        stop();
      };
      const scheduleCheck = () => {
        if (cancelled || frame) return;
        frame = requestAnimationFrame(check);
      };
      const onRoute = () => {
        if (cancelled) return;
        if (readyAt !== null && threadIdFromHref(location.pathname) !== target) {
          stop();
          return;
        }
        scheduleCheck();
      };
      const onFocusIn = () => {
        if (cancelled) return;
        if (readyAt !== null && composerFocused()) return;
        scheduleCheck();
      };
      const onFocusOut = (e: FocusEvent) => {
        if (cancelled || readyAt === null) return;
        if (e.relatedTarget instanceof Element && e.relatedTarget.matches(COMPOSER_SELECTOR))
          return;
        scheduleCheck();
      };
      const disconnectPendingWatch = () => {
        observer?.disconnect();
        observer = null;
        observedRoot = null;
        attrObserver?.disconnect();
        attrObserver = null;
        observedAttrTargets = new Set();
        resizeObserver?.disconnect();
        resizeObserver = null;
        observedResizeTargets = new Set();
        if (waitTimer) {
          clearTimeout(waitTimer);
          waitTimer = 0;
        }
      };
      const stop = () => {
        if (cancelled) return;
        cancelled = true;
        removeEventListener("pointerdown", cancel, true);
        removeEventListener("keydown", cancel, true);
        document.removeEventListener("focusin", onFocusIn, true);
        document.removeEventListener("focusout", onFocusOut, true);
        unsubRoute?.();
        unsubRoute = null;
        disconnectPendingWatch();
        if (frame) {
          cancelAnimationFrame(frame);
          frame = 0;
        }
        if (settleTimer) {
          clearTimeout(settleTimer);
          settleTimer = 0;
        }
        if (stopActiveWatch === stop) stopActiveWatch = null;
      };
      stopActiveWatch = stop;

      const observePending = () => {
        // While waiting for the editor or its replacement, watch document.body for
        // childList + readiness attributes so replacing any wrapper ancestor
        // above <main> still triggers re-check without per-frame rAF polling.
        const nextRoot = document.body ?? document.documentElement;
        if (nextRoot && nextRoot !== observedRoot) {
          observer?.disconnect();
          observedRoot = nextRoot;
          observer = new MutationObserver(scheduleCheck);
          observer.observe(nextRoot, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: READINESS_ATTRS,
          });
        }
        const main = document.querySelector('[role="main"]');
        // Watch visibility attributes on any pending composer and its ancestors
        // up to document.body so a composer revealed late in the 3 s window via
        // hidden/aria-hidden/style/class/inert still focuses without rAF polling.
        const nextAttrTargets = new Set<Element>();
        const addAncestors = (start: Element | null) => {
          for (
            let node = start;
            node && node !== document.documentElement;
            node = node.parentElement
          ) {
            nextAttrTargets.add(node);
            if (node === document.body) break;
          }
        };
        addAncestors(main);
        addAncestors(log());
        const nextResizeTargets = new Set<Element>();
        for (const candidate of document.querySelectorAll(PENDING_COMPOSER_SELECTOR)) {
          addAncestors(candidate);
          nextResizeTargets.add(candidate);
        }
        if (!sameElements(nextAttrTargets, observedAttrTargets)) {
          attrObserver?.disconnect();
          if (nextAttrTargets.size) {
            attrObserver ??= new MutationObserver(scheduleCheck);
            for (const el of nextAttrTargets) {
              attrObserver.observe(el, {
                attributes: true,
                attributeFilter: VISIBILITY_ATTRS,
              });
            }
          }
          observedAttrTargets = nextAttrTargets;
        }
        if (typeof ResizeObserver !== "undefined") {
          for (const el of observedResizeTargets) {
            if (!nextResizeTargets.has(el)) resizeObserver?.unobserve(el);
          }
          if (nextResizeTargets.size) {
            resizeObserver ??= new ResizeObserver(scheduleCheck);
            for (const el of nextResizeTargets) {
              if (!observedResizeTargets.has(el)) resizeObserver.observe(el);
            }
          }
          observedResizeTargets = nextResizeTargets;
        }
      };

      const watchFocusedEditor = () => {
        disconnectPendingWatch();
        const editor = document.activeElement;
        if (!editor) return;
        // Watch just the ancestor chain for removal. A focusout alone can
        // arrive a frame before React mounts the next editor, or never fire.
        observer = new MutationObserver(() => {
          if (!editor.isConnected) scheduleCheck();
        });
        for (let parent = editor.parentElement; parent; parent = parent.parentElement) {
          observer.observe(parent, { childList: true });
        }
      };

      const check = () => {
        frame = 0;
        const now = performance.now();
        if (cancelled || explicitActionRecent()) return stop();
        if (readyAt === null) {
          if (now - startedAt > OPEN_WAIT_MS) return stop();
        } else if (now - readyAt >= SETTLE_AFTER_OPEN_MS) {
          return stop();
        }
        if (readyAt === null || !composerFocused()) observePending();
        const current = log();
        if (
          threadIdFromHref(location.pathname) !== target ||
          !current ||
          current === staleLog ||
          !focusComposerReady()
        ) {
          if (readyAt !== null && threadIdFromHref(location.pathname) !== target) return stop();
          return;
        }
        if (readyAt === null) {
          readyAt = now;
          settleTimer = window.setTimeout(stop, SETTLE_AFTER_OPEN_MS);
        }
        if (composerFocused()) {
          watchFocusedEditor();
          return;
        }
        // The clicked link still holding focus is the click itself, and
        // Messenger moves focus to a page heading as a conversation opens
        // (for screen readers); neither is a choice to keep focus there.
        // Headings are not focusable by clicking, so this never overrides
        // the user.
        const active = document.activeElement;
        const incidental = link.contains(active) || !!active?.matches(":is(h1, h2)");
        const focus = incidental ? "nothing" : currentFocus();
        const state = returnState(focus);
        if (shouldFocusComposerOnReturn(state)) {
          focusComposer();
          if (composerFocused()) watchFocusedEditor();
        } else if (focus === "elsewhere") {
          stop();
        }
      };

      addEventListener("pointerdown", cancel, true);
      addEventListener("keydown", cancel, true);
      document.addEventListener("focusin", onFocusIn, true);
      document.addEventListener("focusout", onFocusOut, true);
      unsubRoute = onRouteChange(onRoute);
      waitTimer = window.setTimeout(stop, OPEN_WAIT_MS);
      observePending();
      scheduleCheck();
    },
    true,
  );
}

function composerFocused() {
  return !!document.activeElement?.matches(COMPOSER_SELECTOR);
}

/** The open conversation's message box is on screen and focusable. */
function focusComposerReady() {
  for (const el of document.querySelectorAll(COMPOSER_SELECTOR)) {
    if (isShown(el) && !el.closest("[inert]")) return true;
  }
  return false;
}
