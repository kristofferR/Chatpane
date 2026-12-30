/* ---------------------------- System emoji --------------------------- */
// Facebook usually renders emoji as CDN sprites with the Unicode glyph in
// alt/aria-label. When enabled, hide those sprites and insert a native text
// glyph next to each one so the OS emoji font is used instead.

import { connectedRoots } from "../lib/dom-roots";
import {
  EMOJI_SOURCE_RE,
  emojiGlyph,
  isReactionMenuShape,
  SYSTEM_EMOJI_GLYPH_ATTR,
} from "../lib/emoji";
import { whenMessengerReady } from "../lib/messenger-surface";
import { SCROLL_INDICATOR_ID } from "./scrollbars";

const SOURCE_ATTR = "data-chatpane-emoji-sprite";
const GLYPH_ATTR = SYSTEM_EMOJI_GLYPH_ATTR;
const REACTION_ATTR = "data-chatpane-reaction-emoji";
// A subtree scan must also clear old glyphs after a sprite loses its label.
const CANDIDATE_SEL = `img[alt], [aria-label], [${SOURCE_ATTR}], [${GLYPH_ATTR}]`;
const MENU = '[role="menu"]';
const MENU_OR_DIALOG = '[role="menu"], [role="dialog"]';
/** Queued elements kept while no frame drains them, before one full rescan. */
const QUEUE_CAP = 50;
const INTERACTIVE_SEL =
  'button, a[href], input, textarea, select, [role="button"], [role="link"], [contenteditable="true"]';

export function initSystemEmoji() {
  whenMessengerReady(startSystemEmoji);
}

function startSystemEmoji() {
  const html = document.documentElement;
  let observer: MutationObserver | null = null;
  let pending = false;

  const on = () => window.__CHATPANE_SETTINGS__?.system_emoji === true;

  function sourceGlyph(el: Element) {
    if (el.matches?.("img[alt]")) {
      const img = el as HTMLImageElement;
      const src = img.currentSrc || img.src || img.getAttribute("src") || "";
      if (!EMOJI_SOURCE_RE.test(src)) return "";
      return emojiGlyph(img.getAttribute("alt"));
    }
    if (el.matches?.(INTERACTIVE_SEL)) return "";
    const label = emojiGlyph(el.getAttribute("aria-label"));
    if (!label) return "";
    const bg = getComputedStyle(el).backgroundImage || "";
    return EMOJI_SOURCE_RE.test(bg) ? label : "";
  }

  function clearGlyph(el: Element) {
    el.__chatpaneSystemEmojiGlyph?.remove?.();
    el.removeAttribute(SOURCE_ATTR);
    el.removeAttribute("data-chatpane-emoji-glyph");
    delete el.__chatpaneSystemEmojiGlyph;
  }

  function removeOrphanGlyph(glyph: Element) {
    const source = glyph.previousElementSibling;
    if (!source?.hasAttribute(SOURCE_ATTR) || source.__chatpaneSystemEmojiGlyph !== glyph) {
      glyph.remove();
    }
  }

  function ensureGlyph(el: Element) {
    // Cloning copies the markup but not the source's reference to its glyph.
    if (el.hasAttribute(GLYPH_ATTR)) return removeOrphanGlyph(el);
    const glyph = sourceGlyph(el);
    if (!glyph || !el.parentNode) {
      if (el?.hasAttribute?.(SOURCE_ATTR)) clearGlyph(el);
      return;
    }
    el.setAttribute(SOURCE_ATTR, "");
    el.setAttribute("data-chatpane-emoji-glyph", glyph);
    let span = el.__chatpaneSystemEmojiGlyph;
    if (!span?.isConnected) {
      span = document.createElement("span");
      span.setAttribute(GLYPH_ATTR, "");
      span.setAttribute("role", "img");
      el.__chatpaneSystemEmojiGlyph = span;
      el.after(span);
    }
    if (span.previousSibling !== el) el.after(span);
    if (span.textContent !== glyph) span.textContent = glyph;
    if (span.getAttribute("aria-label") !== glyph) span.setAttribute("aria-label", glyph);
  }

  function scan(root: Element) {
    if (!on() || !root || root.nodeType !== 1) return;
    ensureGlyph(root);
    root.querySelectorAll?.(CANDIDATE_SEL).forEach(ensureGlyph);
  }

  /** An element and its own children: where a changed child list or attribute shows. */
  function scanShallow(target: Element) {
    if (!on() || !target.isConnected) return;
    ensureGlyph(target);
    for (const child of [...target.children]) if (child.matches(CANDIDATE_SEL)) ensureGlyph(child);
  }

  function markReactionGlyphs() {
    const reactions = new Set<Element>();
    for (const menu of document.querySelectorAll(MENU)) {
      const children = [...menu.children].map((child) => ({
        glyphs: child.querySelectorAll(`[${GLYPH_ATTR}]`).length,
        role: child.getAttribute("role"),
      }));
      if (!isReactionMenuShape(children)) continue;
      menu.querySelectorAll(`[${GLYPH_ATTR}]`).forEach((glyph) => reactions.add(glyph));
    }
    document.querySelectorAll(`[${REACTION_ATTR}]`).forEach((glyph) => {
      if (!reactions.has(glyph)) glyph.removeAttribute(REACTION_ATTR);
    });
    reactions.forEach((glyph) => glyph.setAttribute(REACTION_ATTR, ""));
  }

  const touchesMenu = (root: Element) =>
    root.closest(MENU_OR_DIALOG) !== null || root.querySelector(MENU) !== null;

  // Subtrees to scan whole (added nodes), elements to scan with their
  // children only (changed child lists and attributes). A sprite's glyph is
  // its sibling, so scanning the changed parent catches any orphan too.
  const queuedRoots = new Set<Element>();
  const queuedTargets = new Set<Element>();
  let menusChanged = false;

  function drain() {
    pending = false;
    const roots = connectedRoots(queuedRoots);
    const targets = [...queuedTargets].filter(
      (target) => !roots.some((root) => root.contains(target)),
    );
    queuedRoots.clear();
    queuedTargets.clear();
    let menus = menusChanged;
    for (const root of roots) {
      scan(root);
      if (!menus && touchesMenu(root)) menus = true;
    }
    for (const target of targets) {
      scanShallow(target);
      if (!menus && target.isConnected && target.closest(MENU_OR_DIALOG)) menus = true;
    }
    if (menus) markReactionGlyphs();
    menusChanged = false;
    // What this pass changed (glyphs placed, moved or removed) is no change
    // of Facebook's to rescan.
    observer?.takeRecords();
  }

  function flush() {
    if (pending) return;
    pending = true;
    requestAnimationFrame(drain);
  }

  // While the window is hidden, rAF never fires to drain the queues but
  // mutations keep arriving: past a cap, collapse to one full-document
  // rescan instead of retaining every mutated (often since-detached) node.
  function collapseIfFull() {
    if (queuedRoots.size + queuedTargets.size <= QUEUE_CAP) return;
    queuedRoots.clear();
    queuedTargets.clear();
    queuedRoots.add(document.documentElement);
    menusChanged = true;
  }

  function schedule(root: Element = document.documentElement) {
    if (!on()) return;
    queuedRoots.add(root);
    if (root === document.documentElement) menusChanged = true;
    collapseIfFull();
    flush();
  }

  const isGlyph = (node: Node) => node instanceof Element && node.hasAttribute(GLYPH_ATTR);

  function start() {
    if (observer) return;
    observer = new MutationObserver((muts) => {
      if (!on()) return;
      for (const m of muts) {
        const target = m.target as Element;
        if (m.type === "attributes") {
          if (isGlyph(target) || target.id === SCROLL_INDICATOR_ID) continue;
          // Virtualized scroll wrappers mutate `style` every frame; only
          // elements with `aria-label` (background-image sprites) or an
          // existing sprite mark can be affected by a style change.
          if (
            m.attributeName === "style" &&
            !target.hasAttribute("aria-label") &&
            !target.hasAttribute(SOURCE_ATTR)
          ) {
            continue;
          }
          if (m.attributeName === "role") menusChanged = true;
          queuedTargets.add(target);
          continue;
        }
        // Even a text insertion between a sprite and its glyph needs repair.
        let changed = !!m.nextSibling && isGlyph(m.nextSibling);
        for (const n of m.removedNodes) {
          if (n.nodeType !== 1 || isGlyph(n)) continue;
          changed = true;
          if (n instanceof Element && (n.matches(MENU) || n.querySelector(MENU)))
            menusChanged = true;
        }
        for (const n of m.addedNodes) {
          if (n.nodeType !== 1) continue;
          changed = true;
          queuedRoots.add(n as Element);
        }
        // A glyph removed by someone else is put back by its source's scan.
        if (changed || [...m.removedNodes].some(isGlyph)) queuedTargets.add(target);
      }
      collapseIfFull();
      if (queuedRoots.size || queuedTargets.size || menusChanged) flush();
    });
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["alt", "aria-label", "src", "style", "role"],
    });
  }

  function stop() {
    observer?.disconnect();
    observer = null;
    pending = false;
    queuedRoots.clear();
    queuedTargets.clear();
    menusChanged = false;
    document.querySelectorAll(`[${GLYPH_ATTR}]`).forEach((el) => el.remove());
    document.querySelectorAll(`[${SOURCE_ATTR}]`).forEach((el) => {
      clearGlyph(el);
    });
  }

  const apply = () => {
    html.toggleAttribute("data-chatpane-system-emoji", on());
    if (on()) {
      start();
      schedule();
    } else {
      stop();
    }
  };

  apply();
  window.addEventListener("chatpane:settings", apply);
  if (document.readyState === "loading")
    document.addEventListener("DOMContentLoaded", () => on() && schedule(), { once: true });
}
