/* -------------------- Composer Enter-key handling -------------------- */
// Chatpane runs at document start, before Messenger registers its handlers.
// Stopping propagation here keeps a composing Enter from reaching Messenger's
// send handler while preserving the browser default that commits the IME text.
import { isVoiceClipCancelIcon, replyParts, shouldKeepEnterInComposer } from "../lib/composer-keys";
import { MEDIA_VIEWER_ATTR } from "../lib/media-viewer";
import { firstShown, isShown } from "./conversation-actions";
import { isMediaZoomActive } from "./media-viewer";

const isMac = /mac/i.test(navigator.platform) || /mac/i.test(navigator.userAgent);
const composerSelector =
  '[contenteditable="true"][role="textbox"], [contenteditable="true"][data-lexical-editor="true"], textarea';

export function isComposerTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  const editor = target.closest(composerSelector);
  return !!editor?.closest('[role="main"]');
}

const overlaySelector = '[role="dialog"], [role="menu"], [role="listbox"]';
const textboxSelector = '[role="main"] [role="textbox"][contenteditable="true"]';

// The edit box shares a region with the log. Only a normal message box
// has its own region with a reply bar directly above it.
function composerRegion(box: HTMLElement) {
  const region = box.closest('[role="region"]');
  return region &&
    box.closest('[role="main"]')?.contains(region) &&
    !region.querySelector('[role="log"]')
    ? region
    : null;
}

// Messenger can return focus to a picker button a frame or two after it
// closes. Yield immediately to the user's next click, key or focus change.
function keepComposerFocus(box: HTMLElement, from: Element, picker = false) {
  const guard = new AbortController();
  const stop = () => guard.abort();
  const options = { capture: true, signal: guard.signal };
  window.addEventListener("pointerdown", stop, options);
  window.addEventListener("keydown", stop, options);
  const timer = setTimeout(stop, picker ? 400 : 100);
  guard.signal.addEventListener("abort", () => clearTimeout(timer));

  const restore = () => {
    if (guard.signal.aborted) return;
    if (!box.isConnected || !isShown(box)) return stop();
    if (
      picker &&
      ((from.getAttribute("aria-expanded") === "true" && from.isConnected) ||
        firstShown(overlaySelector))
    ) {
      requestAnimationFrame(restore);
      return;
    }
    const active = document.activeElement;
    if (
      active &&
      !box.contains(active) &&
      active !== document.body &&
      active !== document.documentElement &&
      !from.contains(active) &&
      isShown(active) &&
      !active.matches(
        '[role="main"] :is([role="log"], [role="grid"], [role="row"], [role="gridcell"], [data-scope="messages_table"])',
      )
    ) {
      return stop();
    }
    if (!box.contains(active)) box.focus({ preventScroll: true });
    if (picker) {
      window.addEventListener(
        "focusin",
        (event) => {
          if (event.target === from && !firstShown(overlaySelector) && box.isConnected) {
            box.focus({ preventScroll: true });
          }
          stop();
        },
        options,
      );
    } else stop();
  };
  requestAnimationFrame(restore);
}

/** The visible X of a voice clip being recorded or replayed, if any. */
function voiceClipCancelButton(): HTMLElement | undefined {
  return [...document.querySelectorAll<HTMLElement>('[role="main"] [role="button"]')].find(
    (button) =>
      isVoiceClipCancelIcon(button.querySelector("svg path")?.getAttribute("d")) && isShown(button),
  );
}

function replyCancelButton(bar: Element | null): HTMLElement | undefined {
  const reply = replyParts(bar);
  if (!bar || !reply || !isShown(bar)) return;
  return [...bar.querySelectorAll<HTMLElement>('[role="button"]')]
    .reverse()
    .find((button) => !reply.text.contains(button) && isShown(button));
}

function onComposerEscape(event: KeyboardEvent, opener?: Element) {
  if (
    event.defaultPrevented ||
    event.repeat ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey ||
    isMediaZoomActive() ||
    document.fullscreenElement ||
    firstShown(`[${MEDIA_VIEWER_ATTR}]`)
  )
    return;

  // The first Escape belongs to Messenger's picker, never the reply below.
  const box =
    document.activeElement?.closest<HTMLElement>(textboxSelector) ?? firstShown(textboxSelector);
  const region = box && composerRegion(box);
  let picker: Element | null =
    region && firstShown('[role="button"][aria-expanded="true"]', region);
  // A portalled picker can keep focus on its trigger or move it into the popup.
  const popup = document.activeElement?.closest(overlaySelector) ?? firstShown(overlaySelector);
  if (region && popup && !picker) {
    if (popup.id)
      picker = firstShown(`[role="button"][aria-controls~="${CSS.escape(popup.id)}"]`, region);
    if (!picker && opener && region.contains(opener)) picker = opener;
  }
  if (picker && box) {
    keepComposerFocus(box, picker, true);
    return;
  }
  const target = event.target;
  const inChat =
    target === document.body ||
    target === document.documentElement ||
    (target instanceof Element && !!target.closest('[role="main"]'));
  if (!inChat || popup) return;

  if (
    box &&
    region &&
    box.contains(document.activeElement) &&
    target instanceof Element &&
    box.contains(target)
  ) {
    if (box.getAttribute("aria-expanded") === "true" || box.hasAttribute("aria-activedescendant"))
      return;
    const bar = region.previousElementSibling;
    const close = replyCancelButton(bar);
    if (close && bar) {
      event.preventDefault();
      event.stopImmediatePropagation();
      close.click();
      keepComposerFocus(box, bar);
      return;
    }
  }
  const cancel = voiceClipCancelButton();
  if (!cancel) return;
  event.preventDefault();
  event.stopPropagation();
  cancel.click();
}

export function initComposerKeys() {
  let compositionActive = false;

  document.addEventListener(
    "compositionstart",
    (event) => {
      if (isComposerTarget(event.target)) compositionActive = true;
    },
    true,
  );
  document.addEventListener(
    "compositionend",
    () => {
      compositionActive = false;
    },
    true,
  );
  document.addEventListener(
    "keydown",
    (event) => {
      if (!isComposerTarget(event.target)) return;
      if (
        !shouldKeepEnterInComposer({
          key: event.key,
          isComposing: event.isComposing,
          compositionActive,
          keyCode: event.keyCode,
          requireAccelerator: window.__CHATPANE_SETTINGS__?.send_with_accelerator === true,
          acceleratorPressed: isMac ? event.metaKey : event.ctrlKey,
          shiftKey: event.shiftKey,
        })
      )
        return;

      // Do not call preventDefault: the IME still needs to commit its current
      // candidate, and opt-in plain Enter still needs to insert a line break.
      event.stopImmediatePropagation();
    },
    true,
  );
  let opener: WeakRef<Element> | undefined;
  document.addEventListener(
    "click",
    (event) => {
      if (!(event.target instanceof Element) || event.target.closest(overlaySelector)) return;
      const trigger = event.target.closest('[role="button"][aria-haspopup]');
      opener = trigger ? new WeakRef(trigger) : undefined;
    },
    true,
  );
  // Messenger's own window listener moves focus out of the composer on Escape.
  window.addEventListener(
    "keydown",
    (event) => {
      if (event.key !== "Escape" || compositionActive || event.isComposing || event.keyCode === 229)
        return;
      onComposerEscape(event, opener?.deref());
      opener = undefined;
    },
    true,
  );
}
