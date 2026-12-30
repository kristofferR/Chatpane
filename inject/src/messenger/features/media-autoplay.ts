/* ------------------------ Media autoplay guard ----------------------- */
// Pause video/GIF media that starts without a recent physical user action when
// Stop Media Autoplay is enabled. Even when autoplay is allowed, pause muted
// looping videos (GIFs/stickers) while scrolled offscreen or while the window
// is hidden so video decoders and frame buffers do not stay active in the
// background, then resume only those we paused once visible again. One that
// stays paused for VIDEO_EVICT_AFTER_MS also releases its decoded frames and
// demuxer buffers until it nears the viewport or the window is shown again.
import { diag } from "../bridge";
import {
  isOffscreenPausableVideo,
  isRestorableVideoSource,
  isVideoRectVisible,
  shouldSuppressMediaPlay,
  VIDEO_EVICT_AFTER_MS,
  VIDEO_RESTORE_MARGIN,
} from "../lib/media-autoplay";

const VIDEO_SELECTOR = "video";

export function initMediaAutoplay() {
  const on = () => window.__CHATPANE_SETTINGS__?.stop_media_autoplay === true;
  let lastActivationAt = Number.NEGATIVE_INFINITY;
  let observer: MutationObserver | null = null;

  let autoPaused = new WeakSet<HTMLVideoElement>();
  const knownIntersection = new WeakMap<HTMLVideoElement, boolean>();
  const observedRefByVideo = new WeakMap<HTMLVideoElement, WeakRef<HTMLVideoElement>>();
  const observedRefs = new Set<WeakRef<HTMLVideoElement>>();
  // Buffer release for long-paused offscreen/hidden GIFs & sticker videos.
  // WeakMap + WeakRef tracking guarantees removed chat DOM can GC immediately
  // even when Stop Media Autoplay is off and no MutationObserver is active.
  type EvictedSource = { src: string; time: number; preload: string | null };
  const evictAt = new Map<HTMLVideoElement, number>();
  const evicted = new WeakMap<HTMLVideoElement, EvictedSource>();
  const evictedRefs = new Set<WeakRef<HTMLVideoElement>>();
  // Only videos removed from nearObserver while detached (e.g. during a
  // settings toggle) need reconnect restoration and an active MutationObserver.
  const awaitingReconnect = new WeakSet<HTMLVideoElement>();
  const reconnectRefs = new Set<WeakRef<HTMLVideoElement>>();
  const nearViewport = new WeakMap<HTMLVideoElement, boolean>();
  let nearObserver: IntersectionObserver | null = null;
  let evictTimer: number | undefined;
  let originalPlay: (() => Promise<void>) | null = null;
  let patchedPlay: (() => Promise<void>) | null = null;

  const noteActivation = (event: Event) => {
    if (event.isTrusted) lastActivationAt = performance.now();
  };
  window.addEventListener("pointerdown", noteActivation, true);
  window.addEventListener("keydown", noteActivation, true);

  const shouldSuppress = () => shouldSuppressMediaPlay(on(), lastActivationAt, performance.now());

  const ensureNearObserver = () => {
    if (nearObserver || typeof IntersectionObserver !== "function") return nearObserver;
    nearObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const video = entry.target as HTMLVideoElement;
          nearViewport.set(video, entry.isIntersecting);
          if (entry.isIntersecting && !document.hidden) restoreVideo(video);
        }
      },
      { rootMargin: VIDEO_RESTORE_MARGIN, threshold: 0 },
    );
    return nearObserver;
  };

  const scheduleEviction = () => {
    if (evictTimer !== undefined) {
      window.clearTimeout(evictTimer);
      evictTimer = undefined;
    }
    let next = Number.POSITIVE_INFINITY;
    for (const due of evictAt.values()) {
      if (due < next) next = due;
    }
    if (!Number.isFinite(next)) return;
    const delay = Math.max(0, Math.ceil(next - performance.now()));
    evictTimer = window.setTimeout(evictDue, delay);
  };

  const forgetVideo = (video: HTMLVideoElement) => {
    evictAt.delete(video);
    nearObserver?.unobserve(video);
    nearViewport.delete(video);
    if (evictAt.size === 0 && evictTimer !== undefined) {
      window.clearTimeout(evictTimer);
      evictTimer = undefined;
    }
  };

  const queueEviction = (video: HTMLVideoElement) => {
    if (evicted.has(video)) return;
    const src = video.getAttribute("src");
    if (
      !isRestorableVideoSource(src) ||
      video.currentSrc !== video.src ||
      video.querySelector("source") ||
      video.closest('[role="dialog"]')
    ) {
      return;
    }
    ensureNearObserver()?.observe(video);
    evictAt.set(video, performance.now() + VIDEO_EVICT_AFTER_MS);
    scheduleEviction();
  };

  const evictVideo = (video: HTMLVideoElement) => {
    const src = video.getAttribute("src");
    if (
      !isRestorableVideoSource(src) ||
      video.currentSrc !== video.src ||
      video.querySelector("source") ||
      video.closest('[role="dialog"]')
    ) {
      return false;
    }
    evicted.set(video, { src, time: video.currentTime, preload: video.getAttribute("preload") });
    evictedRefs.add(new WeakRef(video));
    video.setAttribute("preload", "none");
    video.removeAttribute("src");
    video.load();
    return true;
  };

  const pruneEvictedRefs = () => {
    for (const ref of evictedRefs) {
      const video = ref.deref();
      if (!video || !evicted.has(video)) evictedRefs.delete(ref);
    }
  };

  const pruneReconnectRefs = () => {
    for (const ref of reconnectRefs) {
      const video = ref.deref();
      if (!video || !awaitingReconnect.has(video) || !evicted.has(video)) {
        reconnectRefs.delete(ref);
      }
    }
    if (reconnectRefs.size === 0 && !on()) stop();
  };

  const watchReconnect = (video: HTMLVideoElement) => {
    if (!evicted.has(video)) return;
    awaitingReconnect.add(video);
    reconnectRefs.add(new WeakRef(video));
    nearObserver?.unobserve(video);
    start();
  };

  function evictDue() {
    evictTimer = undefined;
    const now = performance.now();
    for (const [video, due] of evictAt) {
      if (!video.isConnected || !autoPaused.has(video) || !video.paused) {
        forgetVideo(video);
        continue;
      }
      if (due > now) continue;
      evictAt.delete(video);
      const away = document.hidden || nearViewport.get(video) === false;
      if (!away || !isOffscreenPausableVideo(video) || !evictVideo(video)) forgetVideo(video);
    }
    pruneEvictedRefs();
    scheduleEviction();
  }

  function restoreVideo(video: HTMLVideoElement) {
    const stash = evicted.get(video);
    if (!stash) return;
    evicted.delete(video);
    awaitingReconnect.delete(video);
    nearObserver?.unobserve(video);
    // Undo eviction's preload="none" if the page has not changed it since,
    // even when Messenger replaced src, srcObject, or added a <source> child.
    if (video.getAttribute("preload") === "none") {
      if (stash.preload === null) video.removeAttribute("preload");
      else video.setAttribute("preload", stash.preload);
    }
    if (video.hasAttribute("src") || video.srcObject != null || video.querySelector("source"))
      return;
    if (stash.time > 0) {
      video.addEventListener(
        "loadedmetadata",
        () => {
          if (video.currentTime === 0 && Number.isFinite(video.duration)) {
            video.currentTime = Math.min(stash.time, video.duration);
          }
        },
        { once: true },
      );
    }
    video.setAttribute("src", stash.src);
  }

  const unobserveVideo = (video: HTMLVideoElement) => {
    intersectionObserver?.unobserve(video);
    const ref = observedRefByVideo.get(video);
    if (ref) {
      observedRefs.delete(ref);
      observedRefByVideo.delete(video);
    }
    knownIntersection.delete(video);
    autoPaused.delete(video);
    if (video.isConnected) restoreVideo(video);
    else watchReconnect(video);
    forgetVideo(video);
  };

  const pruneDisconnected = () => {
    for (const ref of observedRefs) {
      const video = ref.deref();
      if (!video) {
        observedRefs.delete(ref);
        continue;
      }
      if (!video.isConnected) {
        unobserveVideo(video);
      }
    }
    pruneEvictedRefs();
    pruneReconnectRefs();
  };

  const pauseForOffscreen = (video: HTMLVideoElement) => {
    if (!isOffscreenPausableVideo(video)) {
      unobserveVideo(video);
      return;
    }
    autoPaused.add(video);
    if (!video.paused) video.pause();
    queueEviction(video);
  };

  const resumeAutoPaused = (video: HTMLVideoElement) => {
    restoreVideo(video);
    forgetVideo(video);
    if (!autoPaused.has(video)) return;
    autoPaused.delete(video);
    if (document.hidden || !video.isConnected || !isOffscreenPausableVideo(video)) return;
    if (!video.paused) return;
    try {
      // Bypass the autoplay-suppression wrapper so user-started videos paused
      // offscreen/hidden still resume even while Stop Media Autoplay is on.
      const play = video.play === patchedPlay && originalPlay ? originalPlay : video.play;
      void Promise.resolve(play.call(video)).catch(() => {});
    } catch (_) {}
  };

  const intersectionObserver =
    typeof IntersectionObserver === "function"
      ? new IntersectionObserver(
          (entries) => {
            for (const entry of entries) {
              const target = entry.target;
              if (!(target instanceof HTMLVideoElement)) continue;
              if (!target.isConnected) {
                unobserveVideo(target);
                continue;
              }
              if (entry.isIntersecting) {
                knownIntersection.set(target, true);
                if (!document.hidden && autoPaused.has(target)) {
                  resumeAutoPaused(target);
                }
              } else {
                knownIntersection.set(target, false);
                if (!isOffscreenPausableVideo(target)) {
                  unobserveVideo(target);
                } else if (!target.paused) {
                  pauseForOffscreen(target);
                }
              }
            }
          },
          { threshold: 0 },
        )
      : null;

  const observeVideo = (video: HTMLVideoElement) => {
    if (!intersectionObserver || !video.isConnected || observedRefByVideo.has(video)) return;
    const ref = new WeakRef(video);
    observedRefByVideo.set(video, ref);
    observedRefs.add(ref);
    intersectionObserver.observe(video);
  };

  const restoreReconnected = (video: HTMLVideoElement) => {
    if (!video.isConnected || !awaitingReconnect.has(video)) return;
    if (on()) {
      video.autoplay = false;
      video.removeAttribute("autoplay");
    }
    restoreVideo(video);
  };

  const suppress = (video: HTMLVideoElement, force = false) => {
    restoreReconnected(video);
    if (!on() || (!force && !shouldSuppress())) return;
    autoPaused.delete(video);
    video.autoplay = false;
    video.removeAttribute("autoplay");
    if (video.isConnected) restoreVideo(video);
    else watchReconnect(video);
    forgetVideo(video);
    if (!video.paused) video.pause();
  };

  const scan = (root: Node, force = false) => {
    if (!on() && reconnectRefs.size === 0) return;
    if (root.nodeType === Node.ELEMENT_NODE) {
      const element = root as Element;
      if (element.matches(VIDEO_SELECTOR)) suppress(element as HTMLVideoElement, force);
      element
        .querySelectorAll<HTMLVideoElement>(VIDEO_SELECTOR)
        .forEach((video) => suppress(video, force));
    } else if (root === document) {
      document
        .querySelectorAll<HTMLVideoElement>(VIDEO_SELECTOR)
        .forEach((video) => suppress(video, force));
    }
  };

  try {
    originalPlay = HTMLMediaElement.prototype.play;
    const nativePlay = originalPlay;
    patchedPlay = function (this: HTMLMediaElement) {
      if (this instanceof HTMLVideoElement) {
        restoreVideo(this);
        if (shouldSuppress()) {
          autoPaused.delete(this);
          this.autoplay = false;
          this.removeAttribute("autoplay");
          this.pause();
          diag("media.autoplay", "automatic video or GIF playback suppressed");
          return Promise.resolve();
        }
        if (isOffscreenPausableVideo(this)) {
          pruneDisconnected();
          observeVideo(this);
          if (document.hidden || knownIntersection.get(this) === false) {
            pauseForOffscreen(this);
            return Promise.resolve();
          }
          autoPaused.delete(this);
        }
      }
      return nativePlay.call(this);
    };
    HTMLMediaElement.prototype.play = patchedPlay;
  } catch (_) {
    diag("media.autoplay.patch", "could not install media playback guard");
  }

  document.addEventListener(
    "play",
    (event) => {
      const target = event.target;
      if (
        !(target instanceof HTMLVideoElement) ||
        target.paused ||
        !isOffscreenPausableVideo(target)
      )
        return;
      pruneDisconnected();
      observeVideo(target);
      if (document.hidden || knownIntersection.get(target) === false) {
        pauseForOffscreen(target);
      } else {
        autoPaused.delete(target);
      }
    },
    true,
  );

  document.addEventListener("visibilitychange", () => {
    pruneDisconnected();
    const videos = document.querySelectorAll<HTMLVideoElement>(VIDEO_SELECTOR);
    if (document.hidden) {
      for (const video of videos) {
        if (!isOffscreenPausableVideo(video) || video.paused) continue;
        observeVideo(video);
        pauseForOffscreen(video);
      }
      return;
    }
    for (const ref of evictedRefs) {
      const video = ref.deref();
      if (!video || !evicted.has(video)) {
        evictedRefs.delete(ref);
        continue;
      }
      if (!video.isConnected) {
        watchReconnect(video);
        continue;
      }
      if (nearViewport.get(video) !== false) restoreVideo(video);
    }
    for (const video of videos) {
      restoreReconnected(video);
      if (!autoPaused.has(video)) continue;
      if (!isOffscreenPausableVideo(video)) {
        autoPaused.delete(video);
        unobserveVideo(video);
        continue;
      }
      const visible =
        knownIntersection.get(video) ??
        isVideoRectVisible(video.getBoundingClientRect(), window.innerWidth, window.innerHeight);
      if (visible) resumeAutoPaused(video);
    }
  });

  const start = () => {
    if (observer) return;
    observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        for (const node of mutation.addedNodes) scan(node);
      }
      pruneReconnectRefs();
    });
    observer.observe(document, { childList: true, subtree: true });
  };

  const stop = () => {
    observer?.disconnect();
    observer = null;
  };

  let enabled = false;
  const apply = () => {
    if (on()) {
      start();
      // Turning the setting on is explicit: drop any offscreen resume state
      // and pause media already playing even if the last in-page action
      // happened within the normal grace window. Other settings changes leave
      // playing media alone.
      if (!enabled) {
        autoPaused = new WeakSet<HTMLVideoElement>();
        for (const ref of evictedRefs) {
          const video = ref.deref();
          if (!video || !evicted.has(video)) {
            evictedRefs.delete(ref);
            continue;
          }
          if (video.isConnected) {
            video.autoplay = false;
            video.removeAttribute("autoplay");
            restoreVideo(video);
          } else {
            watchReconnect(video);
          }
        }
        for (const video of [...evictAt.keys()]) forgetVideo(video);
        scan(document, true);
      }
    } else {
      pruneReconnectRefs();
    }
    enabled = on();
  };

  apply();
  for (const video of document.querySelectorAll<HTMLVideoElement>(VIDEO_SELECTOR)) {
    if (isOffscreenPausableVideo(video) && !video.paused) {
      observeVideo(video);
      if (document.hidden) pauseForOffscreen(video);
    }
  }
  window.addEventListener("chatpane:settings", apply);
}
