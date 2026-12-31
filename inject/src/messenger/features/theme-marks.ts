/* ----------------------------- Theme marks ------------------------------ */
// Layout themes style Messenger's parts through Chatpane's marks
// (lib/theme-marks.ts): data-chatpane-ui on the message box, the chat's header
// and the list's, and data-chatpane-list on the chat list. Finding them costs
// a little on every pass, so they only run while the theme mentions them:
// themes.rs then sets html[data-chatpane-theme-hooks]. Default and the palette
// themes cost nothing.
//
// A pass runs once a second while the theme mentions them and the window is
// shown, and after clicks (a picker opening, a chat switching). Typing turns like into send, so the message box is marked again
// on input. A mark that no longer fits is taken off in the same pass.
import { onLayoutChange } from "../lib/layout-watch";
import { whenMessengerReady } from "../lib/messenger-surface";
import { afterScroll, isScrolling } from "../lib/scroll-activity";
import {
  applyMarks,
  composerMarks,
  editMarks,
  headerMarks,
  listHeaderMarks,
  type Marks,
  reactionMarks,
  UI_ATTR,
} from "../lib/theme-marks";

const HOOKS_ATTR = "data-chatpane-theme-hooks";
const LIST_ATTR = "data-chatpane-list";
const FRAME_ATTR = "data-chatpane-frame";
const WALLPAPER_ATTR = "data-chatpane-wallpaper";
const PASS_MS = 1_000;
const IDLE_PASS_MS = 5_000;
const SETTLED_PASSES = 3;
/** On document when the marked chat list changes, for list-row-marks. */
export const LIST_CHANGED_EVENT = "chatpane:theme-list-changed";

export function initThemeMarks() {
  whenMessengerReady(startThemeMarks);
}

function startThemeMarks() {
  const root = document.documentElement;
  const hooked = () => root.hasAttribute(HOOKS_ATTR);

  let markedList: Element | null = null;
  // Mark the shared parent too. A rail styled with :has(> [data-chatpane-list])
  // otherwise makes every new message wrapper a potential rail.
  const markList = (list: Element | null) => {
    const frame = list?.parentElement;
    for (const el of document.querySelectorAll(`[${LIST_ATTR}], [${FRAME_ATTR}]`)) {
      if (el !== list) el.removeAttribute(LIST_ATTR);
      if (el !== frame) el.removeAttribute(FRAME_ATTR);
    }
    list?.toggleAttribute(LIST_ATTR, true);
    frame?.toggleAttribute(FRAME_ATTR, true);
    if (list === markedList) return;
    markedList = list;
    document.dispatchEvent(new Event(LIST_CHANGED_EVENT));
  };

  // A :has(log) wallpaper selector makes WebKit reconsider the background
  // as messages scroll in. Keep a separate attribute here: putting the UI
  // attribute above the log also makes Blink check header rules on every row.
  let wallpapers: HTMLElement[] = [];
  const markWallpapers = (log: Element | null) => {
    const next: HTMLElement[] = [];
    const zone = log?.parentElement?.closest("[data-mw-file-dropzone]");
    if (zone && log) {
      for (let el = log.parentElement; el && el !== zone; el = el.parentElement) {
        if (el.style.backgroundImage) next.push(el);
      }
    }
    for (const el of wallpapers) if (!next.includes(el)) el.removeAttribute(WALLPAPER_ATTR);
    for (const el of next) el.toggleAttribute(WALLPAPER_ATTR, true);
    wallpapers = next;
  };

  let clickShortTimer = 0;
  let clickLongTimer = 0;
  let typed = 0;
  const cancelPending = () => {
    if (clickShortTimer) {
      clearTimeout(clickShortTimer);
      clickShortTimer = 0;
    }
    if (clickLongTimer) {
      clearTimeout(clickLongTimer);
      clickLongTimer = 0;
    }
    if (typed) {
      cancelAnimationFrame(typed);
      typed = 0;
    }
  };

  const clear = () => {
    cancelPending();
    for (const element of document.querySelectorAll(`[${UI_ATTR}]`))
      element.removeAttribute(UI_ATTR);
    markList(null);
    markWallpapers(null);
  };

  const pass = () => {
    if (document.hidden || !hooked()) return;
    const marks: Marks = new Map();
    const main = document.querySelector('[role="main"]');
    const log = main?.querySelector('[role="log"]') ?? null;
    markWallpapers(log);
    const list = main?.parentElement?.querySelector(':scope > [role="navigation"]') ?? null;
    markList(list);
    if (list) listHeaderMarks(list, marks);

    // The message box has its own region (a new chat has no messages yet).
    // While a message is edited, the nearest region holds the whole chat
    // instead, and the edit is marked.
    const textbox = main?.querySelector('[role="textbox"][contenteditable="true"]');
    const region = textbox?.closest('[role="region"]');
    const composer = region && !(log && region.contains(log)) ? region : null;
    if (composer) composerMarks(composer, marks);
    else if (textbox && log) editMarks(textbox, log, marks);

    // The details beside the messages (pane-resize marks their row).
    const details = document.querySelector("[data-chatpane-chat-row]")?.children[1];
    if (details && log && !details.contains(log)) marks.set(details, "details");

    if (main && log) {
      const info = [...main.querySelectorAll('[role="button"][aria-expanded]')].find(
        (button) =>
          !log.contains(button) && !composer?.contains(button) && !details?.contains(button),
      );
      if (info) headerMarks(info, log, marks);
    }
    reactionMarks(document, marks);
    applyMarks(marks, document.querySelectorAll(`[${UI_ATTR}]`));
  };

  // No timer at all unless a theme uses the marks and the window is shown.
  // Skip periodic passes while actively scrolling so layout themes don't run
  // querySelectorAll sweeps mid-scroll; flush once scrolling settles. Back off
  // from 1 s to 5 s once steady; layout changes, clicks, input and visibility
  // switches restart the fast cadence immediately.
  let quietPasses = 0;
  let timer = 0;
  const stopTimer = () => {
    if (!timer) return;
    clearTimeout(timer);
    timer = 0;
  };
  const scheduleNext = () => {
    stopTimer();
    if (!hooked() || document.hidden) return;
    const delay = quietPasses >= SETTLED_PASSES ? IDLE_PASS_MS : PASS_MS;
    timer = window.setTimeout(periodicPass, delay);
  };
  const restartFast = () => {
    quietPasses = 0;
    scheduleNext();
  };
  const periodicPass = () => {
    timer = 0;
    if (!hooked() || document.hidden) return;
    if (isScrolling()) {
      afterScroll(() => {
        if (!hooked() || document.hidden) return;
        pass();
        scheduleNext();
      });
      return;
    }
    pass();
    quietPasses += 1;
    scheduleNext();
  };
  scheduleNext();
  onLayoutChange(() => {
    if (hooked() && !document.hidden) {
      pass();
      restartFast();
    }
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      stopTimer();
      cancelPending();
      if (markedList && !markedList.isConnected) markList(null);
      wallpapers = wallpapers.filter((el) => {
        if (el.isConnected) return true;
        el.removeAttribute(WALLPAPER_ATTR);
        return false;
      });
      return;
    }
    if (hooked()) {
      pass();
      restartFast();
    }
  });
  document.addEventListener(
    "click",
    () => {
      if (!hooked() || document.hidden) return;
      if (clickShortTimer) clearTimeout(clickShortTimer);
      if (clickLongTimer) clearTimeout(clickLongTimer);
      restartFast();
      clickShortTimer = window.setTimeout(() => {
        clickShortTimer = 0;
        pass();
      }, 60);
      clickLongTimer = window.setTimeout(() => {
        clickLongTimer = 0;
        pass();
      }, 400);
    },
    { capture: true, passive: true },
  );

  document.addEventListener(
    "input",
    (event) => {
      if (typed || !hooked() || document.hidden || !(event.target instanceof Element)) return;
      const composer = event.target.closest(`[${UI_ATTR}="composer"]`);
      if (!composer) return;
      typed = requestAnimationFrame(() => {
        typed = 0;
        if (!hooked() || document.hidden || !composer.isConnected) return;
        const marks: Marks = new Map();
        composerMarks(composer, marks);
        applyMarks(marks, composer.querySelectorAll(`[${UI_ATTR}]`));
      });
    },
    { capture: true, passive: true },
  );

  // The theme changes without a reload: mark at once, or take every mark off.
  new MutationObserver(() => {
    if (hooked()) {
      pass();
      restartFast();
    } else {
      stopTimer();
      clear();
    }
  }).observe(root, {
    attributes: true,
    attributeFilter: [HOOKS_ATTR],
  });
}
