/* ------------------------- Resizable panes ---------------------------- */
// Drag the edge between the chat list and the chat, or between the chat and
// its details, as in the old desktop app; double-click an edge for Facebook's
// width again. Widths persist natively (Facebook clears unknown localStorage
// on Mac page loads): a drag reports both widths with a chatpane:pane-widths
// event, Rust stores them in settings and pushes them back through
// __CHATPANE_SETTINGS__ on every load. Adapted from fMess
// (https://github.com/toanbku/fmess, MIT, src-tauri/src/inject/08-panes.js).

import { invoke } from "../bridge";
import { onLayoutChange } from "../lib/layout-watch";
import {
  DETAILS_RESERVE_VAR,
  dragBounds,
  dragWidth,
  edgeSide,
  MIN_DETAILS_WIDTH,
  type Pane,
  type PaneWidths,
  paneCap,
  paneWidthCss,
  sanitizePaneWidths,
} from "../lib/pane-resize";
import { isMessengerContentPath } from "../lib/threads";

const PANE_ATTR = "data-chatpane-pane";
const CHAT_ROW_ATTR = "data-chatpane-chat-row";
const RESIZING_ATTR = "data-chatpane-resizing";
const EDGE_CLASS = "chatpane-pane-edge";
// A narrow window shows the list or the chat, not both, and marks the hidden
// pane aria-hidden: a list shown alone fills the window, a hidden list stays
// out of layout, and neither has an edge to drag.
const ALONE = `:is([aria-hidden="true"], [role="main"][aria-hidden="true"] ~ [role="navigation"], :has(~ [role="main"][aria-hidden="true"]))`;
// Below ~975 px Messenger shows details as a full-width overlay and hides the
// chat column (:first-child) with aria-hidden="true". Only pin or resize
// details while the chat sits beside it.
const SIDE_BY_SIDE_DETAILS = `[${CHAT_ROW_ATTR}] > :first-child:not([aria-hidden="true"]) + :nth-child(2)`;
const OVERLAY_DETAILS = `[${CHAT_ROW_ATTR}] > :first-child[aria-hidden="true"] + :nth-child(2)`;
const SELECTORS: Record<Pane, string> = {
  // By its place beside the chat, so the width holds from the first paint,
  // for the skeleton Messenger shows while loading too.
  list: `:is([role="main"] ~ [role="navigation"], [role="navigation"]:has(~ [role="main"])):not(${ALONE})`,
  details: SIDE_BY_SIDE_DETAILS,
};

const EDGE_CSS = `
  :where([${PANE_ATTR}="list"], ${SIDE_BY_SIDE_DETAILS}) { position: relative; }
  .${EDGE_CLASS} { position: absolute; top: 0; bottom: 0; width: 9px; z-index: 5; cursor: col-resize; touch-action: none; }
  [${PANE_ATTR}="list"]${ALONE} > .${EDGE_CLASS},
  ${OVERLAY_DETAILS} > .${EDGE_CLASS} { display: none; }
  /* The list's edge sits half over the chat (the list's scroll bar is at its
     own edge); the details' edge sits inside them (the chat's scroll bar is
     at theirs). */
  .${EDGE_CLASS}[data-pane="list"][data-side="right"] { right: -6px; }
  .${EDGE_CLASS}[data-pane="list"][data-side="left"] { left: -6px; }
  .${EDGE_CLASS}[data-pane="details"][data-side="left"] { left: 0; }
  .${EDGE_CLASS}[data-pane="details"][data-side="right"] { right: 0; }
  .${EDGE_CLASS}::after {
    content: ""; position: absolute; top: 0; bottom: 0; left: 3px; width: 2px;
    background: var(--primary-button-background, #0866ff);
    opacity: 0; transition: opacity 0.15s;
  }
  .${EDGE_CLASS}[data-pane="details"][data-side="left"]::after { left: 0; }
  .${EDGE_CLASS}[data-pane="details"][data-side="right"]::after { left: auto; right: 0; }
  .${EDGE_CLASS}:hover::after { opacity: 0.6; transition-delay: 0.15s; }
  .${EDGE_CLASS}.dragging::after { opacity: 0.6; transition-delay: 0s; }
  html[${RESIZING_ATTR}], html[${RESIZING_ATTR}] * { cursor: col-resize !important; -webkit-user-select: none !important; user-select: none !important; }
`;

function storedWidths(): PaneWidths {
  return sanitizePaneWidths(window.__CHATPANE_SETTINGS__?.pane_widths);
}

/** Keep the page-side settings snapshot and its reload cache in step with a drag. */
function rememberLocally(widths: PaneWidths) {
  try {
    const settings = window.__CHATPANE_SETTINGS__;
    if (settings && typeof settings === "object") settings.pane_widths = { ...widths };
    const cached = JSON.parse(
      localStorage.getItem("__chatpane_settings") || "null",
    ) as ChatpaneSettings | null;
    if (cached && typeof cached === "object" && !Array.isArray(cached)) {
      cached.pane_widths = { ...widths };
      localStorage.setItem("__chatpane_settings", JSON.stringify(cached));
    }
  } catch (_) {}
}

/**
 * The flex row whose first child holds the messages and whose second is the
 * details pane (Facebook gives that a minimum width). Facebook adds and drops
 * the details in this row; the row itself stays while the chat is open.
 */
function findChatRow(log: Element, main: Element): HTMLElement | null {
  for (let el: Element | null = log; el && el !== main; el = el.parentElement) {
    const row: Element | null = el.parentElement;
    if (!row || row.children.length < 2 || row.firstElementChild !== el) continue;
    const details = el.nextElementSibling;
    if (!details) continue;
    const style = getComputedStyle(row);
    if (
      style.display === "flex" &&
      style.flexDirection.startsWith("row") &&
      Number.parseFloat(getComputedStyle(details).minWidth) >= 200
    ) {
      return row as HTMLElement;
    }
  }
  return null;
}

const SIZE_PROPS = ["flex", "width", "max-width"] as const;

export function initPaneResize() {
  let widths = storedWidths();
  const widthStyle = document.createElement("style");
  widthStyle.setAttribute("data-chatpane-pane-widths", "");
  const edgeStyle = document.createElement("style");
  edgeStyle.textContent = EDGE_CSS;
  const showWidths = () => {
    widthStyle.textContent = paneWidthCss(widths, SELECTORS);
  };
  showWidths();
  const attachStyles = () => {
    const root = document.documentElement;
    if (!root) return false;
    if (!edgeStyle.isConnected) root.append(edgeStyle);
    if (!widthStyle.isConnected) root.append(widthStyle);
    return true;
  };
  attachStyles();

  const save = () => {
    showWidths();
    rememberLocally(widths);
    invoke("plugin:event|emit", {
      event: "chatpane:pane-widths",
      payload: { list: widths.list, details: widths.details },
    })?.catch?.(() => {});
  };

  const followSettings = () => {
    const next = storedWidths();
    if (next.list === widths.list && next.details === widths.details) return;
    widths = next;
    showWidths();
  };
  window.addEventListener("chatpane:settings", followSettings);
  window.addEventListener("chatpane:pane-widths", followSettings);

  const chatRow = () => document.querySelector<HTMLElement>(`[${CHAT_ROW_ATTR}]`);
  const sideBySideDetails = (row: HTMLElement | null, log: Element | null): Element | null => {
    if (!row || !log || !row.contains(log) || row.children.length < 2) return null;
    if (row.firstElementChild?.getAttribute("aria-hidden") === "true") return null;
    return row.children[1] ?? null;
  };
  let detailsReserved = false;
  const setDetailsReserve = (open: boolean) => {
    if (open === detailsReserved) return;
    const root = document.documentElement;
    if (!root) return;
    detailsReserved = open;
    if (open) root.style.setProperty(DETAILS_RESERVE_VAR, `${MIN_DETAILS_WIDTH}px`);
    else root.style.removeProperty(DETAILS_RESERVE_VAR);
  };
  const chatBox = () => {
    const main = document.querySelector('[role="main"]');
    const row = chatRow();
    const log = main?.querySelector('[role="log"]') ?? null;
    if (!row || !log || !row.contains(log) || (main && !main.contains(row))) return main;
    const first = row.firstElementChild;
    if (first && first.getAttribute("aria-hidden") !== "true") return first;
    return row.children[1] ?? main;
  };

  const startDrag = (event: PointerEvent, edge: HTMLElement) => {
    if (event.button !== 0) return;
    const pane = edge.dataset.pane as Pane;
    const el = edge.parentElement;
    const main = document.querySelector('[role="main"]');
    setDetailsReserve(
      sideBySideDetails(chatRow(), main?.querySelector('[role="log"]') ?? null) !== null,
    );
    const chat = chatBox();
    if (!el || !chat || chat === el) return;
    event.preventDefault();
    event.stopPropagation();
    try {
      edge.setPointerCapture(event.pointerId);
    } catch (_) {}
    const startX = event.clientX;
    const startWidth = el.getBoundingClientRect().width;
    const side = edgeSide(el.getBoundingClientRect(), chat.getBoundingClientRect());
    const { min, max } = dragBounds(
      pane,
      startWidth,
      chat.getBoundingClientRect().width,
      Number.parseFloat(getComputedStyle(el).minWidth),
    );
    let width = Math.round(startWidth);
    let frame = 0;
    // Messenger's own inline sizing, put back once the drag ends.
    const inline = SIZE_PROPS.map(
      (prop) =>
        [prop, el.style.getPropertyValue(prop), el.style.getPropertyPriority(prop)] as const,
    );
    document.documentElement.setAttribute(RESIZING_ATTR, "");
    edge.classList.add("dragging");
    // Only the dragged pane's own style changes per frame; rewriting a style
    // sheet would restyle the whole page each frame.
    const move = (moveEvent: PointerEvent) => {
      width = dragWidth({ startWidth, startX, x: moveEvent.clientX, side, min, max });
      frame ||= requestAnimationFrame(() => {
        frame = 0;
        el.style.setProperty("flex", `0 0 ${width}px`, "important");
        el.style.setProperty("width", `${width}px`, "important");
        el.style.setProperty("max-width", paneCap(pane), "important");
      });
    };
    const end = (endEvent: PointerEvent) => {
      if (endEvent.pointerId !== event.pointerId) return;
      document.removeEventListener("pointerup", end, true);
      document.removeEventListener("pointercancel", end, true);
      edge.removeEventListener("pointermove", move);
      edge.removeEventListener("lostpointercapture", end);
      cancelAnimationFrame(frame);
      document.documentElement.removeAttribute(RESIZING_ATTR);
      edge.classList.remove("dragging");
      if (width !== Math.round(startWidth)) {
        widths = { ...widths, [pane]: width };
        save();
      }
      for (const [prop, value, priority] of inline) {
        if (value) el.style.setProperty(prop, value, priority);
        else el.style.removeProperty(prop);
      }
    };
    edge.addEventListener("pointermove", move);
    edge.addEventListener("lostpointercapture", end);
    document.addEventListener("pointerup", end, true);
    document.addEventListener("pointercancel", end, true);
  };

  const makeEdge = (pane: Pane) => {
    const edge = document.createElement("div");
    edge.className = EDGE_CLASS;
    edge.dataset.pane = pane;
    edge.setAttribute("aria-hidden", "true");
    edge.addEventListener("pointerdown", (event) => startDrag(event, edge));
    edge.addEventListener("dblclick", (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (widths[pane] === null) return;
      widths = { ...widths, [pane]: null };
      save();
    });
    return edge;
  };
  const edges: Record<Pane, HTMLElement> = { list: makeEdge("list"), details: makeEdge("details") };

  const placeEdge = (pane: Pane, host: Element | null, chat: Element | null) => {
    const edge = edges[pane];
    if (!host || !chat) {
      edge.remove();
      return;
    }
    if (edge.parentElement !== host) host.append(edge);
    const side = edgeSide(host.getBoundingClientRect(), chat.getBoundingClientRect());
    if (edge.dataset.side !== side) edge.dataset.side = side;
  };

  // Finding the chat row reads computed styles, so it is looked for once per
  // chat (per message log), and again when that log resizes without a row:
  // the details pane opening beside it is what makes the row findable.
  let searchedLog: Element | null = null;
  let sidesStale = true;
  let observedMain: Element | null = null;
  let observedLog: Element | null = null;
  let observedLogAncestors: Element | null = null;
  let mainWatchMode: "none" | "await-log" | "ancestors" = "none";
  let syncTimer: ReturnType<typeof setTimeout> | undefined;
  const syncSoon = (delay = 50) => {
    if (syncTimer !== undefined) return;
    syncTimer = setTimeout(() => {
      syncTimer = undefined;
      sync();
    }, delay);
  };
  const logObserver = new ResizeObserver(() => {
    if (observedLog && !chatRow()?.contains(observedLog)) searchedLog = null;
    sidesStale = true;
    syncSoon();
  });
  // While `[role="log"]` has not mounted inside an already-sized `[role="main"]`,
  // watch `[role="main"]` for its insertion. Once attached, switch to direct
  // childList observation on the log's ancestor chain inside `[role="main"]`
  // (no `subtree: true`) so message churn inside the log never wakes this
  // observer while log replacement or details-pane toggling still triggers sync.
  const mainLogObserver = new MutationObserver((records) => {
    if (mainWatchMode === "await-log") {
      for (let index = 0; index < records.length; index++) {
        const record = records[index]!;
        if (record.type === "attributes") {
          if (record.target instanceof Element && record.target.matches('[role="log"]')) {
            sidesStale = true;
            syncSoon();
            return;
          }
          continue;
        }
        const added = record.addedNodes;
        for (let nodeIndex = 0; nodeIndex < added.length; nodeIndex++) {
          const node = added[nodeIndex];
          if (
            node instanceof Element &&
            (node.matches('[role="log"]') || node.querySelector('[role="log"]') !== null)
          ) {
            sidesStale = true;
            syncSoon();
            return;
          }
        }
      }
      return;
    }
    // An ancestor's child list changed (details added/removed or log moved) or
    // its aria-hidden flipped (details switching between side-by-side and overlay).
    for (let index = 0; index < records.length; index++) {
      if (records[index]!.type === "childList") {
        observedLogAncestors = null;
        break;
      }
    }
    if (observedLog && !chatRow()?.contains(observedLog)) searchedLog = null;
    sidesStale = true;
    syncSoon();
  });
  const watchMainForLog = (main: Element | null, log: Element | null) => {
    const nextMode: typeof mainWatchMode = !main ? "none" : log ? "ancestors" : "await-log";
    if (
      main === observedMain &&
      log === observedLogAncestors &&
      nextMode === mainWatchMode &&
      (!main || main.isConnected) &&
      (!log || log.isConnected)
    ) {
      return;
    }
    mainLogObserver.disconnect();
    observedMain = main;
    observedLogAncestors = log;
    mainWatchMode = nextMode;
    if (!main) return;
    if (nextMode === "await-log") {
      mainLogObserver.observe(main, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["role"],
      });
      return;
    }
    if (log) {
      mainLogObserver.observe(log, { attributes: true, attributeFilter: ["role"] });
      for (let el = log.parentElement; el; el = el.parentElement) {
        mainLogObserver.observe(el, {
          childList: true,
          attributes: true,
          attributeFilter: ["aria-hidden"],
        });
        if (el === main) break;
      }
    }
  };
  const observeLog = (main: Element | null, log: Element | null) => {
    const connectedLog = log?.isConnected ? log : null;
    if (connectedLog !== observedLog) {
      if (observedLog) logObserver.unobserve(observedLog);
      observedLog = connectedLog;
      if (connectedLog) logObserver.observe(connectedLog);
    }
    watchMainForLog(main?.isConnected ? main : null, connectedLog);
  };
  const sync = () => {
    // Don't pin a chat's log once Messenger has dropped it.
    if (searchedLog && !searchedLog.isConnected) searchedLog = null;
    if (document.hidden || !attachStyles()) return;
    if (!isMessengerContentPath(location.pathname)) {
      setDetailsReserve(false);
      edges.list.remove();
      edges.details.remove();
      observeLog(null, null);
      return;
    }
    const main = document.querySelector('[role="main"]');
    const list =
      main?.parentElement?.querySelector<HTMLElement>(':scope > [role="navigation"]') ?? null;
    if (list && list.getAttribute(PANE_ATTR) !== "list") {
      for (const old of document.querySelectorAll(`[${PANE_ATTR}="list"]`)) {
        old.removeAttribute(PANE_ATTR);
      }
      list.setAttribute(PANE_ATTR, "list");
      sidesStale = true;
    }
    const log = main?.querySelector('[role="log"]') ?? null;
    observeLog(main, log);
    let row = chatRow();
    if (main && log && !row?.contains(log) && log !== searchedLog) {
      searchedLog = log;
      const found = findChatRow(log, main);
      if (found && found !== row) {
        row?.removeAttribute(CHAT_ROW_ATTR);
        found.setAttribute(CHAT_ROW_ATTR, "");
        row = found;
        sidesStale = true;
      }
    }
    const details = sideBySideDetails(row, log);
    setDetailsReserve(details !== null);
    const listMoved = list !== null && edges.list.parentElement !== list;
    const detailsMoved = details !== null && edges.details.parentElement !== details;
    if (
      !sidesStale &&
      !listMoved &&
      !detailsMoved &&
      (details !== null) === edges.details.isConnected
    ) {
      return;
    }
    sidesStale = false;
    placeEdge("list", list, main);
    placeEdge("details", details, row?.firstElementChild ?? null);
  };

  // Route changes, the chat pane mounting or resizing, and the window resizing
  // (lib/layout-watch.ts); the message log's own size covers the details pane.
  onLayoutChange(() => {
    sidesStale = true;
    sync();
  });
  window.addEventListener(
    "resize",
    () => {
      searchedLog = null;
      sidesStale = true;
    },
    { passive: true },
  );
}
