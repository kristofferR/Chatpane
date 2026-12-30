import {
  isMediaViewer,
  MEDIA_VIEWER_ATTR,
  mediaViewerCandidates,
  ownsViewerElement,
  SURFACE,
} from "../lib/media-viewer";
import { isMessengerSurfaceReady, whenMessengerReady } from "../lib/messenger-surface";
import { viewerControlOffset } from "../lib/viewer-controls";
import { reportMediaViewer, windowControlsInset } from "./title-bar";

const DIALOG = '[role="dialog"]';
const BANNER = 'div[role="banner"]';
const CONTROL = 'a[href], button, [role="button"]';
const BANNER_ATTR = "data-chatpane-media-controls";
const ACTIONS_ATTR = "data-chatpane-media-actions";
const OFFSET = "--chatpane-media-controls-offset";
/** On <html> while a photo or video viewer is open. */
const MEDIA_ATTR = "data-chatpane-media";

const toggleRootAttr = (name: string, present: boolean) => {
  if (document.documentElement.hasAttribute(name) !== present) {
    document.documentElement.toggleAttribute(name, present);
  }
};

const sameElements = (a: ReadonlySet<Element>, b: ReadonlySet<Element>) => {
  if (a.size !== b.size) return false;
  for (const el of a) if (!b.has(el)) return false;
  return true;
};

const visibleControls = (root: HTMLElement) =>
  [...root.querySelectorAll<HTMLElement>(CONTROL)]
    .map((control) => control.getBoundingClientRect())
    .filter(
      (rect) =>
        rect.width >= 16 &&
        rect.height >= 16 &&
        rect.bottom > 0 &&
        // Controls sit near the top; Chatpane's strip (and the offset clearing
        // it) can move them further down, so the band grows with it.
        rect.top < 96 + windowControlsInset() &&
        rect.right > 0 &&
        rect.left < window.innerWidth,
    );

const applyOffset = (element: HTMLElement, controlTops: number[], attr: string) => {
  const currentOffset = Number.parseFloat(element.style.getPropertyValue(OFFSET)) || 0;
  const offset = viewerControlOffset(controlTops, currentOffset, windowControlsInset());
  if (!offset) return false;
  if (!element.hasAttribute(attr)) element.setAttribute(attr, "");
  const value = `${offset}px`;
  if (element.style.getPropertyValue(OFFSET) !== value) {
    element.style.setProperty(OFFSET, value);
  }
  return true;
};

const actionGroupFor = (download: HTMLElement, viewer: HTMLElement) => {
  let candidate: HTMLElement = download;
  for (
    let parent = download.parentElement;
    parent && parent !== viewer;
    parent = parent.parentElement
  ) {
    const rect = parent.getBoundingClientRect();
    const controls = visibleControls(parent);
    if (controls.length >= 2 && rect.width <= 240 && rect.height <= 96) return parent;
    if (rect.width <= 240 && rect.height <= 96) candidate = parent;
  }
  return candidate;
};

export function initViewerControls() {
  if (!isMessengerSurfaceReady()) reportMediaViewer(false);
  whenMessengerReady(startViewerControls);
}

function startViewerControls() {
  let frame = 0;
  let viewers = new Set<HTMLElement>();
  let markedControls = new Set<HTMLElement>();
  let candidates = new Set<HTMLElement>();
  let surface: Element | null = null;
  let observedSubtrees = new Set<Element>();
  let observedAncestors = new Set<Element>();

  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(refresh);
  };

  const resizeObserver = new ResizeObserver(schedule);
  // Observe class/style only on tracked candidates, surface, marked controls,
  // and their ancestors up to document.body — never globally on documentElement.
  const styleObserver = new MutationObserver(schedule);

  const syncStyleObserver = () => {
    const nextSubtrees = new Set<Element>();
    const nextAncestors = new Set<Element>();
    for (const candidate of candidates) {
      if (candidate.isConnected) nextSubtrees.add(candidate);
    }
    const addAncestors = (start: Element | null, includeSelf: boolean) => {
      let node = includeSelf ? start : (start?.parentElement ?? null);
      while (node && node !== document.documentElement) {
        if (!nextSubtrees.has(node)) nextAncestors.add(node);
        if (node === document.body) break;
        node = node.parentElement;
      }
    };
    if (surface?.isConnected) addAncestors(surface, true);
    for (const candidate of nextSubtrees) addAncestors(candidate, false);
    for (const control of markedControls) {
      if (!control.isConnected) continue;
      let insideCandidate = false;
      for (const candidate of nextSubtrees) {
        if (candidate.contains(control)) {
          insideCandidate = true;
          break;
        }
      }
      if (!insideCandidate) addAncestors(control, true);
    }
    // While a viewer is open, a banner's controls can move with its classes.
    if (viewers.size) {
      // The title bar writes the zoom-adjusted inset on <html> itself.
      nextAncestors.add(document.documentElement);
      for (const banner of document.querySelectorAll(BANNER)) {
        nextSubtrees.add(banner);
        nextAncestors.delete(banner);
        addAncestors(banner, false);
      }
    }
    if (
      sameElements(nextSubtrees, observedSubtrees) &&
      sameElements(nextAncestors, observedAncestors)
    )
      return;
    styleObserver.disconnect();
    for (const el of nextSubtrees) {
      styleObserver.observe(el, {
        attributes: true,
        subtree: true,
        attributeFilter: ["class", "style"],
      });
    }
    for (const el of nextAncestors) {
      styleObserver.observe(el, {
        attributes: true,
        attributeFilter: ["class", "style"],
      });
    }
    observedSubtrees = nextSubtrees;
    observedAncestors = nextAncestors;
  };

  const syncRootFlags = () => {
    const hasMedia = viewers.size > 0;
    reportMediaViewer(hasMedia);
    // For themes and messenger.css: expose viewer state directly on <html> so
    // stylesheets never need root-level :has() descendant scans.
    toggleRootAttr(MEDIA_ATTR, hasMedia);
  };

  const pruneDetached = () => {
    let changed = false;
    if (surface && !surface.isConnected) {
      surface = null;
      changed = true;
    }
    for (const candidate of candidates) {
      if (!candidate.isConnected) {
        resizeObserver.unobserve(candidate);
        candidates.delete(candidate);
        changed = true;
      }
    }
    for (const viewer of viewers) {
      if (!viewer.isConnected) {
        viewer.removeAttribute(MEDIA_VIEWER_ATTR);
        viewers.delete(viewer);
        changed = true;
      }
    }
    for (const control of markedControls) {
      if (!control.isConnected) {
        control.removeAttribute(BANNER_ATTR);
        control.removeAttribute(ACTIONS_ATTR);
        control.style.removeProperty(OFFSET);
        markedControls.delete(control);
        changed = true;
      }
    }
    if (changed) {
      syncRootFlags();
      syncStyleObserver();
    }
  };

  const refresh = () => {
    frame = 0;
    surface = document.querySelector(SURFACE);
    const nextCandidates = mediaViewerCandidates(surface);
    for (const candidate of candidates) {
      if (!nextCandidates.has(candidate)) resizeObserver.unobserve(candidate);
    }
    for (const candidate of nextCandidates) {
      if (!candidates.has(candidate)) resizeObserver.observe(candidate);
    }
    candidates = nextCandidates;
    const nextViewers = new Set<HTMLElement>();
    for (const candidate of candidates) {
      if (isMediaViewer(candidate, surface)) nextViewers.add(candidate);
    }
    for (const viewer of viewers) {
      if (!nextViewers.has(viewer)) viewer.removeAttribute(MEDIA_VIEWER_ATTR);
    }
    for (const viewer of nextViewers) {
      if (!viewer.hasAttribute(MEDIA_VIEWER_ATTR)) viewer.setAttribute(MEDIA_VIEWER_ATTR, "");
    }
    viewers = nextViewers;
    syncRootFlags();
    const previouslyMarked = markedControls;
    markedControls = new Set();

    if (viewers.size) {
      for (const banner of document.querySelectorAll<HTMLElement>(BANNER)) {
        if (
          applyOffset(
            banner,
            visibleControls(banner).map((rect) => rect.top),
            BANNER_ATTR,
          )
        ) {
          markedControls.add(banner);
        }
      }

      // Facebook renders Download and Share (and, in an encrypted chat, Close)
      // in a compact action group inside the viewer rather than in the banner.
      // Find that group structurally from the locale-independent `download`
      // attribute and move it as one unit, preserving spacing and hover
      // transforms on its controls.
      for (const viewer of viewers) {
        for (const download of viewer.querySelectorAll<HTMLElement>("a[download]")) {
          if (!ownsViewerElement(viewer, download)) continue;
          const group = actionGroupFor(download, viewer);
          if (
            applyOffset(
              group,
              visibleControls(group).map((rect) => rect.top),
              ACTIONS_ATTR,
            )
          ) {
            markedControls.add(group);
          }
        }
      }
    }

    for (const element of previouslyMarked) {
      if (markedControls.has(element)) continue;
      element.removeAttribute(BANNER_ATTR);
      element.removeAttribute(ACTIONS_ATTR);
      element.style.removeProperty(OFFSET);
      // A previous translation can push controls outside the measurement
      // band. Check their natural position once after clearing it.
      if (viewers.size && element.isConnected) schedule();
    }

    syncStyleObserver();
    // Discard style mutations produced by our own offset updates above.
    styleObserver.takeRecords();
  };

  // A surface, inside a dialog, banner or viewer layer, or around something
  // tracked. The surface counts as tracked: hiding it, or adding a layer beside
  // it, is how a viewer that is no dialog arrives and leaves.
  const affectsControls = (element: Element) => {
    if (element.matches(SURFACE) || element.closest(`${DIALOG}, ${BANNER}`)) return true;
    for (const candidate of candidates) {
      if (candidate.contains(element) || element.contains(candidate)) return true;
    }
    for (const control of markedControls) {
      if (element.contains(control)) return true;
    }
    return !!surface && element.contains(surface);
  };

  const hasRelevantNode = (nodes: NodeList) => {
    for (const node of nodes) {
      if (
        node instanceof Element &&
        (affectsControls(node) || node.querySelector(`${DIALOG}, ${BANNER}, ${SURFACE}`))
      )
        return true;
    }
    return false;
  };

  // Chat updates inside the surface cannot change a viewer's controls unless a
  // nested dialog/banner is inserted or gains that role. Inspect changed
  // subtrees for new dialogs or a new surface, and retain tracked nodes to
  // catch removal or role loss.
  const DIALOG_OR_BANNER = `${DIALOG}, ${BANNER}`;
  const SCROLL_LIST_SEL = '[role="log"], [role="grid"]';
  const hasDialogOrBanner = (nodes: NodeList) => {
    for (const node of nodes) {
      if (
        node instanceof Element &&
        (node.matches(DIALOG_OR_BANNER) || node.querySelector(DIALOG_OR_BANNER))
      )
        return true;
    }
    return false;
  };
  new MutationObserver((records) => {
    const idle = viewers.size === 0 && candidates.size === 0 && !!surface?.isConnected;
    for (const record of records) {
      const target = record.target;
      if (idle && target instanceof Element && target.closest(SCROLL_LIST_SEL)) {
        if (
          record.type === "attributes" &&
          (record.attributeName === "role" || target.closest(DIALOG_OR_BANNER)) &&
          affectsControls(target)
        ) {
          schedule();
          return;
        }
        if (record.type === "childList" && hasDialogOrBanner(record.addedNodes)) {
          schedule();
          return;
        }
        continue;
      }
      if (target instanceof Element && affectsControls(target)) {
        schedule();
        return;
      }
      if (
        record.type === "childList" &&
        (hasRelevantNode(record.addedNodes) || hasRelevantNode(record.removedNodes))
      ) {
        schedule();
        return;
      }
    }
  }).observe(document.documentElement, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: [
      "hidden",
      "aria-hidden",
      "inert",
      "role",
      "aria-modal",
      "download",
      "controls",
    ],
  });
  const mediaLoaded = (event: Event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    if (viewers.size === 0 && candidates.size === 0 && !target.closest(`${DIALOG}, ${BANNER}`)) {
      return;
    }
    if (affectsControls(target)) schedule();
  };
  document.addEventListener("load", mediaLoaded, true);
  document.addEventListener("loadedmetadata", mediaLoaded, true);
  window.addEventListener("resize", schedule, { passive: true });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) pruneDetached();
    else schedule();
  });
  schedule();
}
