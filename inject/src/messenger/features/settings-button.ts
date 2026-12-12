/* ----------------------- In-page Settings button ---------------------- */
// Messenger's chat-list header already has an overflow control and a compose
// button. Add a Chatpane-owned gear immediately before the overflow control so
// Settings stays reachable even when the native menu bar is hidden.
import { t } from "../../i18n";
import { whenMessengerReady } from "../lib/messenger-surface";
import { isMessengerHeaderOverflowControl } from "../lib/settings-button";
import { registerAddedNodeSweep } from "./download-anchors";

const SLOT_ATTR = "data-chatpane-settings-slot";
const BUTTON_ATTR = "data-chatpane-settings-button";

function isOverflowButton(button: Element): boolean {
  return (
    button.matches('button, [role="button"]') &&
    isMessengerHeaderOverflowControl(button.querySelector("svg path")?.getAttribute("d") || "")
  );
}

function findOverflowButton(): HTMLElement | null {
  const buttons = document.querySelectorAll<HTMLElement>(
    `[role="button"]:not([${BUTTON_ATTR}]), button:not([${BUTTON_ATTR}])`,
  );
  let iconFallback: HTMLElement | null = null;
  let iconFallbackTop = Number.POSITIVE_INFINITY;
  for (const button of buttons) {
    if (!isOverflowButton(button)) continue;
    const rect = button.getBoundingClientRect();
    if (rect.width < 28 || rect.height < 28) continue;
    if (!iconFallback || rect.top < iconFallbackTop) {
      iconFallback = button;
      iconFallbackTop = rect.top;
    }
  }
  return iconFallback;
}

function placementFor(button: HTMLElement): { row: HTMLElement; before: HTMLElement } | null {
  let wrapper = button.parentElement;
  for (let depth = 0; wrapper && depth < 4; depth += 1) {
    const row = wrapper.parentElement;
    if (!row) return null;
    if (row.children.length > 1) return { row, before: wrapper };
    wrapper = row;
  }
  return null;
}

function createGearIcon(): SVGSVGElement {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");

  const circle = document.createElementNS(ns, "circle");
  circle.setAttribute("cx", "12");
  circle.setAttribute("cy", "12");
  circle.setAttribute("r", "3");
  svg.appendChild(circle);

  const path = document.createElementNS(ns, "path");
  path.setAttribute(
    "d",
    "M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1.08-1.5 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.6 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.6h.08a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9v.08a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09A1.65 1.65 0 0 0 19.4 15z",
  );
  svg.appendChild(path);
  return svg;
}

function createSettingsSlot(): HTMLDivElement {
  const slot = document.createElement("div");
  slot.setAttribute(SLOT_ATTR, "");

  const button = document.createElement("button");
  button.type = "button";
  button.setAttribute(BUTTON_ATTR, "");
  button.setAttribute("aria-label", t("page.settings_button"));
  button.title = t("page.settings_button");
  button.appendChild(createGearIcon());
  button.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    window.__chatpaneToggleSettings?.();
  });
  slot.appendChild(button);
  return slot;
}

export function initSettingsButton() {
  whenMessengerReady(startSettingsButton);
}

function startSettingsButton() {
  let scheduled = false;
  let mounted: { slot: HTMLDivElement; overflow: HTMLElement; row: HTMLElement } | undefined;
  let watchingUnmounted = false;

  const schedule = () => {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(ensureButton);
  };

  // Once mounted, watch only the header row subtree and its direct ancestors
  // (non-subtree) for removal or hiding, avoiding per-chat-mutation callbacks
  // and layout reads.
  const mountedObserver = new MutationObserver((records) => {
    if (!mounted) return;
    const { slot, overflow, row } = mounted;
    if (!slot.isConnected || !overflow.isConnected || !row.isConnected) {
      schedule();
      return;
    }
    for (const record of records) {
      if (
        record.target === slot ||
        (record.target instanceof Element && slot.contains(record.target))
      )
        continue;
      if (row.contains(record.target) || record.type === "attributes") {
        schedule();
        return;
      }
    }
  });

  // Attribute-only fallback for recycled SVG paths/roles while unmounted;
  // disconnected immediately once mounted.
  const unmountedAttrObserver = new MutationObserver(schedule);

  const stopWatchingUnmounted = () => {
    if (!watchingUnmounted) return;
    watchingUnmounted = false;
    unmountedAttrObserver.disconnect();
  };

  const startWatchingUnmounted = () => {
    if (watchingUnmounted || !location.pathname.startsWith("/messages")) return;
    watchingUnmounted = true;
    unmountedAttrObserver.observe(document.documentElement, {
      subtree: true,
      attributes: true,
      attributeFilter: ["role", "d"],
    });
  };

  const watchMounted = (row: HTMLElement) => {
    stopWatchingUnmounted();
    mountedObserver.disconnect();
    mountedObserver.observe(row, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["role", "d", "hidden", "aria-hidden", "style", "class"],
    });
    for (
      let ancestor = row.parentElement;
      ancestor && ancestor !== document.documentElement;
      ancestor = ancestor.parentElement
    ) {
      mountedObserver.observe(ancestor, {
        childList: true,
        attributes: true,
        attributeFilter: ["hidden", "aria-hidden", "style", "class"],
      });
      if (ancestor === document.body) break;
    }
  };

  const ensureButton = () => {
    scheduled = false;
    if (!location.pathname.startsWith("/messages")) {
      mounted = undefined;
      mountedObserver.disconnect();
      stopWatchingUnmounted();
      return;
    }
    // Message updates do not move the header. Reuse its controls until React
    // replaces them or changes their placement instead of searching every button.
    if (
      mounted?.slot.isConnected &&
      mounted.overflow.isConnected &&
      isOverflowButton(mounted.overflow)
    ) {
      const placement = placementFor(mounted.overflow);
      const rect = mounted.overflow.getBoundingClientRect();
      if (
        placement &&
        rect.width >= 28 &&
        rect.height >= 28 &&
        mounted.slot.parentElement === placement.row &&
        mounted.slot.nextElementSibling === placement.before
      ) {
        if (watchingUnmounted || mounted.row !== placement.row) {
          mounted.row = placement.row;
          watchMounted(placement.row);
        }
        return;
      }
    }
    // A hidden header can be reused. Keep its scoped observer until React
    // removes the row or we have found another header to watch.
    if (mounted && !mounted.row.isConnected) {
      mounted = undefined;
      mountedObserver.disconnect();
    }
    const overflow = findOverflowButton();
    if (!overflow) {
      startWatchingUnmounted();
      return;
    }
    const placement = placementFor(overflow);
    if (!placement) {
      startWatchingUnmounted();
      return;
    }

    const slots = Array.from(document.querySelectorAll<HTMLDivElement>(`[${SLOT_ATTR}]`));
    const slot = slots.shift() || createSettingsSlot();
    for (const duplicate of slots) duplicate.remove();
    if (slot.parentElement !== placement.row || slot.nextElementSibling !== placement.before) {
      placement.row.insertBefore(slot, placement.before);
    }
    mounted = { slot, overflow, row: placement.row };
    watchMounted(placement.row);
  };

  const start = () => {
    schedule();
    registerAddedNodeSweep(() => {
      if (
        !watchingUnmounted &&
        mounted?.slot.isConnected &&
        mounted.overflow.isConnected &&
        mounted.row.isConnected
      )
        return;
      if (location.pathname.startsWith("/messages")) schedule();
    });
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) {
        if (
          mounted &&
          (!mounted.slot.isConnected || !mounted.overflow.isConnected || !mounted.row.isConnected)
        ) {
          mounted = undefined;
          mountedObserver.disconnect();
        }
      } else if (!mounted && location.pathname.startsWith("/messages")) {
        schedule();
      }
    });
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start, { once: true });
  } else {
    start();
  }
}
