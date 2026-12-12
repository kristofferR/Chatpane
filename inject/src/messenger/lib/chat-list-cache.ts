/* --------------------- Shared chat-list snapshot cache ------------------ */
// One observer-backed snapshot of Messenger's visible chat list, shared by the
// unread badge, notification scanner, and recent-threads menu.
//
// - Observes the active chat-list grid for row additions, removals, text, and
//   status-attribute changes, invalidating only the mutated row's cached scrape
//   in a WeakMap so untouched rows are never re-measured across consumers.
// - Observes the direct-child ancestor chain from the grid's parent up to the
//   document root (without `subtree: true`) so a React grid or navigation-pane
//   replacement re-attaches immediately without firing on chat-pane churn.
// - Keeps `html[data-chatpane-grid]` in step with `[role="navigation"] [role="grid"]`
//   from that same lifecycle signal (messenger.css scrollbar rule).
import { type ScrapedConversationRow, scrapeConversationRow } from "./conversation-row";
import { EMOJI_SOURCE_RE } from "./emoji";
import { hasMutedRowIcon } from "./mute";
import { isMessengerContentPath, threadIdFromHref } from "./threads";

const NAV_GRID_SEL = '[role="navigation"] [role="grid"]';
const FALLBACK_GRID_SEL = '[role="grid"], [role="navigation"]';
const THREAD_LINK_SEL = 'a[href*="/t/"]';
const ROW_OR_LINK_SEL = '[role="row"], a[href*="/t/"]';
const GRID_ATTR = "data-chatpane-grid";
export const CHAT_LIST_TOP_TOLERANCE = 8;
const GRID_ATTRIBUTE_FILTER = [
  "class",
  "style",
  "src",
  "alt",
  "aria-label",
  "href",
  "hidden",
  "aria-hidden",
  "role",
  // Messenger can reuse an existing SVG for a changed mute status.
  "viewBox",
  "d",
  "points",
  "cx",
  "cy",
  "width",
  "height",
];
const LIFECYCLE_ATTRIBUTE_FILTER = ["role", "hidden", "aria-hidden"];
const PANE_ATTRIBUTE_FILTER = [...LIFECYCLE_ATTRIBUTE_FILTER, "class", "style"];

interface CachedRowData {
  scraped?: ScrapedConversationRow;
  icons?: string[];
  hasMutedIcon?: boolean;
}

export interface ChatListRowEntry {
  readonly id: string;
  readonly href: string;
  readonly link: HTMLAnchorElement;
  readonly row: Element;
  /** Lazily scrapes and caches spans (text candidates, display name, unread) until the row mutates. */
  scrape(): ScrapedConversationRow;
  /** Lazily reads and caches non-emoji avatar URLs until the row mutates. */
  icons(): string[];
  /** Lazily checks and caches `hasMutedRowIcon(row)` until the row mutates. */
  hasMutedIcon(): boolean;
}

export interface ChatListSnapshot {
  /** Visible conversation rows in list order (deduplicated by thread id). */
  readonly rows: readonly ChatListRowEntry[];
  /** The virtualized list's scroll container, only when scrolled past the top. */
  scrolledContainer(): Element | null;
  /** True when `[role="navigation"] [role="grid"]` is currently mounted and observed. */
  readonly navGridAttached: boolean;
  /** True when any chat-list container is currently mounted and observed. */
  readonly gridAttached: boolean;
  /** Monotonically increasing revision bumped on every structural, lifecycle, or row mutation. */
  readonly version: number;
}

export interface ChatListChange {
  readonly records: MutationRecord[];
  readonly changedKeys: Set<string>;
  readonly mutatedRows: Set<string>;
  readonly gridReplaced: boolean;
  readonly gridAttached: boolean;
  readonly navGridAttached: boolean;
}

export interface ChatListCacheOptions {
  /** Root document or container element (defaults to `document`). */
  root?: Document | Element;
  /** Element receiving `data-chatpane-grid` (defaults to `document.documentElement`). */
  documentElement?: Element | null;
  /** Whether the current route is a Messenger chats page (gates waiting when no grid is mounted). */
  isContentPath?: () => boolean;
  /** Window target for resize / settings invalidation (`null` disables global listeners). */
  windowTarget?: EventTarget | null;
}

type ChangeListener = (change: ChatListChange) => void;

function findRowContainer(node: Node): Element | null {
  const el = node instanceof Element ? node : node.parentElement;
  if (!el) return null;
  return el.closest('[role="row"]') ?? el.closest(THREAD_LINK_SEL);
}

function nodeAffectsRowList(node: Node): boolean {
  if (!(node instanceof Element)) return false;
  return node.matches(ROW_OR_LINK_SEL) || node.querySelector(ROW_OR_LINK_SEL) !== null;
}

function inspectChangedLinks(node: Node, changedKeys: Set<string>): boolean {
  const el = node instanceof Element ? node : node.parentElement;
  if (!el) return false;
  const closest = el.closest<HTMLAnchorElement>(THREAD_LINK_SEL);
  if (closest) {
    const key = threadIdFromHref(closest.getAttribute("href"));
    if (key) changedKeys.add(key);
  }
  const descendants = el.querySelectorAll<HTMLAnchorElement>(THREAD_LINK_SEL);
  for (const link of descendants) {
    const key = threadIdFromHref(link.getAttribute("href"));
    if (key) changedKeys.add(key);
  }
  return descendants.length > 0;
}

function inspectMutatedRow(node: Node, mutatedRows: Set<string>): void {
  const el = node instanceof Element ? node : node.parentElement;
  if (!el) return;
  const link = el.closest<HTMLAnchorElement>(THREAD_LINK_SEL);
  if (link) {
    const key = threadIdFromHref(link.getAttribute("href"));
    if (key) mutatedRows.add(key);
    return;
  }
  // A row wrapper can own the changed node without the anchor being an
  // ancestor. Never expand a grid target into all of its visible rows.
  const row = el.closest('[role="row"]');
  if (!row) return;
  const links = row.querySelectorAll<HTMLAnchorElement>(THREAD_LINK_SEL);
  if (links.length !== 1) return;
  const key = threadIdFromHref(links[0]!.getAttribute("href"));
  if (key) mutatedRows.add(key);
}

export class ChatListCache {
  private readonly root: Document | Element;
  private readonly docEl: Element | null;
  private readonly isContentPath: () => boolean;
  private readonly windowTarget: EventTarget | null;
  private readonly listeners = new Set<ChangeListener>();

  private observedGrid: Element | null = null;
  private navGridAttached = false;
  private rowData = new WeakMap<Element, CachedRowData>();
  private cachedRows: ChatListRowEntry[] | null = null;
  private cachedRowElements = new Set<Element>();
  private rowsDirty = true;
  private version = 0;
  private disposed = false;

  private readonly gridObserver: MutationObserver;
  private readonly ancestorObserver: MutationObserver;
  private readonly observedChain = new Set<Node>();
  private waitObserver: MutationObserver | null = null;
  private waitRoot: Node | null = null;

  private pendingNotify: {
    records: MutationRecord[];
    changedKeys: Set<string>;
    mutatedRows: Set<string>;
    gridReplaced: boolean;
  } | null = null;
  private notifyQueued = false;

  private readonly onInvalidateEvent = () => {
    this.invalidateAll();
    if (!this.navGridAttached) this.reconcileGrid(true);
    this.enqueueChange([], new Set(), new Set(), false, false);
  };

  constructor(options: ChatListCacheOptions = {}) {
    this.root = options.root ?? document;
    this.docEl =
      options.documentElement !== undefined
        ? options.documentElement
        : this.root instanceof Document
          ? this.root.documentElement
          : null;
    this.isContentPath =
      options.isContentPath ??
      (() => typeof location !== "undefined" && isMessengerContentPath(location.pathname));
    this.windowTarget =
      options.windowTarget !== undefined
        ? options.windowTarget
        : typeof window !== "undefined"
          ? window
          : null;

    this.gridObserver = new MutationObserver((records) => this.handleGridRecords(records, true));
    this.ancestorObserver = new MutationObserver((records) =>
      this.handleAncestorRecords(records, true),
    );

    if (this.windowTarget) {
      this.windowTarget.addEventListener("resize", this.onInvalidateEvent, { passive: true });
      this.windowTarget.addEventListener("chatpane:settings", this.onInvalidateEvent);
    }

    this.reconcileGrid(false);
  }

  /** Subscribe to row mutations and grid attach/detach/replacement lifecycle events. */
  subscribe(listener: ChangeListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** Re-check grid attachment (e.g. after SPA route changes or visibility restoration). */
  reconcile(notify = true): boolean {
    if (this.disposed) return false;
    this.flushPendingMutations();
    return this.reconcileGrid(notify);
  }

  /** Clear cached row scrapes and force visible row re-enumeration on next snapshot. */
  invalidateAll(): void {
    this.rowData = new WeakMap();
    this.cachedRows = null;
    this.cachedRowElements.clear();
    this.rowsDirty = true;
    this.version++;
  }

  /** Return the current shared snapshot, draining any synchronous pending mutations first. */
  snapshot(): ChatListSnapshot {
    this.flushPendingMutations();
    if (!this.observedGrid?.isConnected) {
      this.reconcileGrid(true);
    }
    const rows = this.getRows();
    const stopEl = this.root instanceof Document ? this.root.body : this.root;
    return {
      rows,
      scrolledContainer: () => {
        const first = rows[0]?.link;
        if (!first) return null;
        for (let el = first.parentElement; el && el !== stopEl; el = el.parentElement) {
          if (el.scrollHeight <= el.clientHeight + 16) continue;
          return el.scrollTop > CHAT_LIST_TOP_TOLERANCE ? el : null;
        }
        return null;
      },
      navGridAttached: this.navGridAttached,
      gridAttached: Boolean(this.observedGrid?.isConnected),
      version: this.version,
    };
  }

  /** Disconnect all observers and listeners. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.gridObserver.disconnect();
    this.ancestorObserver.disconnect();
    this.observedChain.clear();
    this.stopWaiting();
    if (this.windowTarget) {
      this.windowTarget.removeEventListener("resize", this.onInvalidateEvent);
      this.windowTarget.removeEventListener("chatpane:settings", this.onInvalidateEvent);
    }
    this.listeners.clear();
    this.observedGrid = null;
    this.cachedRows = null;
    this.cachedRowElements.clear();
    this.rowData = new WeakMap();
  }

  private findNavGrid(): Element | null {
    return this.root.querySelector(NAV_GRID_SEL);
  }

  private findObservedGrid(): { grid: Element | null; isNavGrid: boolean } {
    const navGrid = this.findNavGrid();
    if (navGrid) return { grid: navGrid, isNavGrid: true };
    const candidates = this.root.querySelectorAll(FALLBACK_GRID_SEL);
    if (candidates.length > 1) {
      // A navigation landmark can precede the chat list, particularly while
      // React is changing the grid's role in place.
      for (const grid of candidates) {
        for (const link of grid.querySelectorAll(THREAD_LINK_SEL)) {
          if (!threadIdFromHref(link.getAttribute("href"))) continue;
          const rect = link.getBoundingClientRect();
          if (rect.width && rect.height) return { grid, isNavGrid: false };
        }
      }
    }
    return { grid: candidates[0] ?? null, isNavGrid: false };
  }

  private syncGridAttr(present: boolean): void {
    if (this.docEl && this.docEl.hasAttribute(GRID_ATTR) !== present) {
      this.docEl.toggleAttribute(GRID_ATTR, present);
    }
  }

  private stopWaiting(): void {
    this.waitObserver?.disconnect();
    this.waitObserver = null;
    this.waitRoot = null;
  }

  private ensureWaiting(): void {
    if (this.disposed || (this.observedGrid?.isConnected && this.navGridAttached)) {
      this.stopWaiting();
      return;
    }
    if (!this.isContentPath()) {
      this.stopWaiting();
      return;
    }
    const target =
      this.root instanceof Document ? (this.root.body ?? this.root.documentElement) : this.root;
    if (!target) return;
    if (this.waitObserver && this.waitRoot === target) return;
    this.stopWaiting();
    this.waitRoot = target;
    this.waitObserver = new MutationObserver(() => {
      this.reconcileGrid(true);
    });
    this.waitObserver.observe(target, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["role"],
    });
  }

  private observeAncestors(grid: Element): void {
    this.ancestorObserver.disconnect();
    this.observedChain.clear();
    this.observedChain.add(grid);
    this.ancestorObserver.observe(grid, {
      attributes: true,
      attributeFilter: LIFECYCLE_ATTRIBUTE_FILTER,
    });
    const stop = this.root instanceof Document ? this.root.documentElement : this.root;
    for (let el = grid.parentElement; el; el = el.parentElement) {
      this.observedChain.add(el);
      this.ancestorObserver.observe(el, {
        childList: true,
        attributes: true,
        // A pane wrapper can hide/show all rows without touching the grid.
        // Ignore unrelated style churn on the document and body.
        attributeFilter:
          el === stop || el === el.ownerDocument.body
            ? LIFECYCLE_ATTRIBUTE_FILTER
            : PANE_ATTRIBUTE_FILTER,
      });
      if (el === stop) break;
    }
  }

  private reconcileGrid(notify: boolean): boolean {
    if (this.disposed) return false;
    const { grid, isNavGrid } = this.findObservedGrid();
    const connected = Boolean(grid?.isConnected);
    const nextGrid = connected ? grid : null;
    const nextNavGrid = connected && isNavGrid;

    this.syncGridAttr(nextNavGrid);

    if (nextGrid === this.observedGrid && nextNavGrid === this.navGridAttached) {
      if (!nextNavGrid) this.ensureWaiting();
      else this.stopWaiting();
      return nextGrid !== null;
    }

    const previousGrid = this.observedGrid;
    this.gridObserver.disconnect();
    this.ancestorObserver.disconnect();
    this.observedChain.clear();
    this.observedGrid = nextGrid;
    this.navGridAttached = nextNavGrid;
    this.rowData = new WeakMap();
    this.cachedRows = null;
    this.cachedRowElements.clear();
    this.rowsDirty = true;
    this.version++;

    if (nextGrid) {
      if (nextNavGrid) this.stopWaiting();
      else this.ensureWaiting();
      this.gridObserver.observe(nextGrid, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
        attributeFilter: GRID_ATTRIBUTE_FILTER,
      });
      this.observeAncestors(nextGrid);
    } else {
      this.ensureWaiting();
    }

    if (notify && (previousGrid !== null || nextGrid !== null)) {
      this.enqueueChange([], new Set(), new Set(), true, false);
    }
    return nextGrid !== null;
  }

  private flushPendingMutations(): void {
    if (this.disposed) return;
    const ancestorRecords = this.ancestorObserver.takeRecords();
    if (ancestorRecords.length > 0) {
      this.handleAncestorRecords(ancestorRecords, false);
    }
    const gridRecords = this.gridObserver.takeRecords();
    if (gridRecords.length > 0) {
      this.handleGridRecords(gridRecords, false);
    }
  }

  private handleAncestorRecords(records: MutationRecord[], deliverNow: boolean): void {
    if (this.disposed || records.length === 0) return;
    const before = this.observedGrid;
    const beforeNav = this.navGridAttached;
    this.reconcileGrid(false);
    const replaced = this.observedGrid !== before || this.navGridAttached !== beforeNav;
    if (replaced) {
      this.enqueueChange(records, new Set(), new Set(), true, deliverNow);
    } else if (this.observedGrid?.isConnected) {
      // A moved grid or wrapper can keep its identity but change both the
      // layout and the ancestor chain that will report its next replacement.
      const moved = records.some((record) =>
        [...record.removedNodes].some((node) => this.observedChain.has(node)),
      );
      if (moved) this.observeAncestors(this.observedGrid);
      if (moved || records.some((record) => record.type === "attributes")) {
        this.invalidateAll();
        this.enqueueChange(records, new Set(), new Set(), false, deliverNow);
      }
    }
  }

  private handleGridRecords(records: MutationRecord[], deliverNow: boolean): void {
    if (this.disposed || records.length === 0) return;
    if (!this.observedGrid?.isConnected) {
      this.reconcileGrid(false);
      this.enqueueChange(records, new Set(), new Set(), true, deliverNow);
      return;
    }
    // Re-check grid lifecycle if we attached to a fallback `[role="navigation"]`
    // before `[role="grid"]` mounted inside it, or if a `role` attribute flipped.
    const roleChanged = records.some(
      (record) => record.type === "attributes" && record.attributeName === "role",
    );
    if (roleChanged || (!this.navGridAttached && this.findNavGrid())) {
      const before = this.observedGrid;
      const beforeNav = this.navGridAttached;
      this.reconcileGrid(false);
      if (this.observedGrid !== before || this.navGridAttached !== beforeNav) {
        this.enqueueChange(records, new Set(), new Set(), true, deliverNow);
        return;
      }
    }

    const changedKeys = new Set<string>();
    const mutatedRows = new Set<string>();
    let structuralChange = false;
    let invalidateEverything = false;

    for (let index = 0; index < records.length; index++) {
      const record = records[index]!;
      const wrapsThreadLink = inspectChangedLinks(record.target, changedKeys);
      inspectMutatedRow(record.target, mutatedRows);
      const targetRow = findRowContainer(record.target);
      if (targetRow) {
        this.rowData.delete(targetRow);
        if (!this.cachedRowElements.has(targetRow)) {
          structuralChange = true;
        }
      } else if (record.type === "attributes") {
        invalidateEverything = true;
        structuralChange = true;
      } else if (record.type === "childList") {
        structuralChange = true;
      }
      if (
        record.type === "attributes" &&
        (record.attributeName === "href" ||
          record.attributeName === "hidden" ||
          (wrapsThreadLink &&
            (record.attributeName === "class" ||
              record.attributeName === "style" ||
              record.attributeName === "aria-hidden")) ||
          record.target === targetRow ||
          (record.target instanceof Element && record.target.matches(THREAD_LINK_SEL)))
      ) {
        structuralChange = true;
      }
      for (let nodeIndex = 0; nodeIndex < record.addedNodes.length; nodeIndex++) {
        const added = record.addedNodes[nodeIndex]!;
        inspectChangedLinks(added, changedKeys);
        inspectMutatedRow(added, mutatedRows);
        const addedRow = findRowContainer(added);
        if (addedRow) this.rowData.delete(addedRow);
        if (nodeAffectsRowList(added)) structuralChange = true;
      }
      for (let nodeIndex = 0; nodeIndex < record.removedNodes.length; nodeIndex++) {
        const removed = record.removedNodes[nodeIndex]!;
        if (!(removed instanceof Element)) continue;
        // A virtualized wrapper can return with the same row elements but
        // different contents that changed outside our observer.
        if (removed.matches(ROW_OR_LINK_SEL)) {
          this.rowData.delete(removed);
          structuralChange = true;
        }
        for (const row of removed.querySelectorAll(ROW_OR_LINK_SEL)) {
          this.rowData.delete(row);
          structuralChange = true;
        }
      }
    }

    if (invalidateEverything) {
      this.rowData = new WeakMap();
    }
    if (structuralChange) {
      this.cachedRows = null;
      this.rowsDirty = true;
    }
    this.version++;
    this.enqueueChange(records, changedKeys, mutatedRows, false, deliverNow);
  }

  private enqueueChange(
    records: MutationRecord[],
    changedKeys: Set<string>,
    mutatedRows: Set<string>,
    gridReplaced: boolean,
    deliverNow: boolean,
  ): void {
    if (this.listeners.size === 0) return;
    if (!this.pendingNotify) {
      this.pendingNotify = {
        records: [...records],
        changedKeys: new Set(changedKeys),
        mutatedRows: new Set(mutatedRows),
        gridReplaced,
      };
    } else {
      for (const record of records) this.pendingNotify.records.push(record);
      for (const key of changedKeys) this.pendingNotify.changedKeys.add(key);
      for (const key of mutatedRows) this.pendingNotify.mutatedRows.add(key);
      if (gridReplaced) this.pendingNotify.gridReplaced = true;
    }
    if (deliverNow && !this.notifyQueued) {
      this.deliverPending();
      return;
    }
    if (!this.notifyQueued) {
      this.notifyQueued = true;
      queueMicrotask(() => {
        this.notifyQueued = false;
        this.deliverPending();
      });
    }
  }

  private deliverPending(): void {
    if (this.disposed || !this.pendingNotify) return;
    const pending = this.pendingNotify;
    this.pendingNotify = null;
    const change: ChatListChange = {
      records: pending.records,
      changedKeys: pending.changedKeys,
      mutatedRows: pending.mutatedRows,
      gridReplaced: pending.gridReplaced,
      gridAttached: Boolean(this.observedGrid?.isConnected),
      navGridAttached: this.navGridAttached,
    };
    for (const listener of this.listeners) {
      try {
        listener(change);
      } catch (_) {}
    }
  }

  private getRows(): ChatListRowEntry[] {
    if (!this.rowsDirty && this.cachedRows !== null) {
      return this.cachedRows;
    }
    this.rowsDirty = false;
    const grid = this.observedGrid;
    if (!grid?.isConnected) {
      this.cachedRows = [];
      this.cachedRowElements.clear();
      return this.cachedRows;
    }
    const seen = new Set<string>();
    const entries: ChatListRowEntry[] = [];
    const nextRowElements = new Set<Element>();
    const links = grid.querySelectorAll<HTMLAnchorElement>(THREAD_LINK_SEL);
    for (let index = 0; index < links.length; index++) {
      const link = links[index]!;
      const href = link.getAttribute("href");
      if (!href) continue;
      const id = threadIdFromHref(href);
      if (!id || seen.has(id)) continue;
      const rect = link.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      seen.add(id);
      const row = link.closest('[role="row"]') || link;
      nextRowElements.add(row);
      const dataFor = (): CachedRowData => {
        let entry = this.rowData.get(row);
        if (!entry) {
          entry = {};
          this.rowData.set(row, entry);
        }
        return entry;
      };
      entries.push({
        id,
        href,
        link,
        row,
        scrape: () => {
          const entry = dataFor();
          return (entry.scraped ??= scrapeConversationRow(row));
        },
        icons: () => {
          const entry = dataFor();
          if (entry.icons === undefined) {
            const urls: string[] = [];
            for (const image of row.querySelectorAll<HTMLImageElement>("img[src]")) {
              const source = image.currentSrc || image.src;
              if (source && !EMOJI_SOURCE_RE.test(source)) urls.push(source);
            }
            entry.icons = urls;
          }
          return entry.icons;
        },
        hasMutedIcon: () => {
          const entry = dataFor();
          return (entry.hasMutedIcon ??= hasMutedRowIcon(row));
        },
      });
    }
    this.cachedRows = entries;
    this.cachedRowElements = nextRowElements;
    return entries;
  }
}

let shared: ChatListCache | null = null;
let sharedRouteHooked = false;

function hookSharedLifecycle(): void {
  if (sharedRouteHooked || typeof window === "undefined") return;
  sharedRouteHooked = true;
  const reconcile = () => {
    shared?.reconcile(true);
  };
  if (typeof history !== "undefined") {
    for (const method of ["pushState", "replaceState"] as const) {
      const original = history[method];
      history[method] = function (this: History, ...args: Parameters<History["pushState"]>) {
        const result = original.apply(this, args);
        reconcile();
        return result;
      };
    }
  }
  window.addEventListener("popstate", reconcile);
  if (typeof document !== "undefined" && document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", reconcile, { once: true });
  }
}

/** Process-wide shared chat-list cache used by unread badge, notifications, and recent threads. */
export function sharedChatListCache(): ChatListCache {
  if (!shared) {
    shared = new ChatListCache();
    hookSharedLifecycle();
  }
  return shared;
}
