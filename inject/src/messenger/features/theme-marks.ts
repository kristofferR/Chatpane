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
import { whenMessengerReady } from "../lib/messenger-surface";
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
const PASS_MS = 1_000;
/** On document when the marked chat list changes, for list-row-marks. */
export const LIST_CHANGED_EVENT = "chatpane:theme-list-changed";

export function initThemeMarks() {
  whenMessengerReady(startThemeMarks);
}

function startThemeMarks() {
  const root = document.documentElement;
  const hooked = () => root.hasAttribute(HOOKS_ATTR);

  let markedList: Element | null = null;
  const listMarked = (list: Element | null) => {
    if (list === markedList) return;
    markedList = list;
    document.dispatchEvent(new Event(LIST_CHANGED_EVENT));
  };

  const clear = () => {
    for (const element of document.querySelectorAll(`[${UI_ATTR}]`))
      element.removeAttribute(UI_ATTR);
    for (const element of document.querySelectorAll(`[${LIST_ATTR}]`))
      element.removeAttribute(LIST_ATTR);
    listMarked(null);
  };

  const pass = () => {
    if (document.hidden || !hooked()) return;
    const marks: Marks = new Map();
    const main = document.querySelector('[role="main"]');
    const log = main?.querySelector('[role="log"]') ?? null;
    const list = main?.parentElement?.querySelector(':scope > [role="navigation"]') ?? null;
    for (const element of document.querySelectorAll(`[${LIST_ATTR}]`)) {
      if (element !== list) element.removeAttribute(LIST_ATTR);
    }
    if (list && !list.hasAttribute(LIST_ATTR)) list.setAttribute(LIST_ATTR, "");
    listMarked(list);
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
  let timer = 0;
  const syncTimer = () => {
    const run = hooked() && !document.hidden;
    if (run && !timer) timer = window.setInterval(pass, PASS_MS);
    else if (!run && timer) {
      clearInterval(timer);
      timer = 0;
    }
  };
  syncTimer();
  document.addEventListener("visibilitychange", () => {
    syncTimer();
    if (timer) pass();
  });
  document.addEventListener(
    "click",
    () => {
      if (!hooked()) return;
      setTimeout(pass, 60);
      setTimeout(pass, 400);
    },
    { capture: true, passive: true },
  );

  let typed = 0;
  document.addEventListener(
    "input",
    (event) => {
      if (typed || !hooked() || !(event.target instanceof Element)) return;
      const composer = event.target.closest(`[${UI_ATTR}="composer"]`);
      if (!composer) return;
      typed = requestAnimationFrame(() => {
        typed = 0;
        if (!hooked()) return;
        const marks: Marks = new Map();
        composerMarks(composer, marks);
        applyMarks(marks, composer.querySelectorAll(`[${UI_ATTR}]`));
      });
    },
    { capture: true, passive: true },
  );

  // The theme changes without a reload: mark at once, or take every mark off.
  new MutationObserver(() => {
    syncTimer();
    if (hooked()) pass();
    else clear();
  }).observe(root, {
    attributes: true,
    attributeFilter: [HOOKS_ATTR],
  });
}
