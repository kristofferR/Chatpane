/* ------------------------ Media autoplay guard ----------------------- */
// Pause video/GIF media that starts without a recent physical user action when
// Stop Media Autoplay is enabled. Even when autoplay is allowed, pause muted
// looping videos (GIFs/stickers) while scrolled offscreen or while the window
// is hidden so video decoders and frame buffers do not stay active in the
// background, then resume only those we paused once visible again.
import { diag } from "../bridge";
import {
  isOffscreenPausableVideo,
  isVideoRectVisible,
  shouldSuppressMediaPlay,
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
  let originalPlay: (() => Promise<void>) | null = null;
  let patchedPlay: (() => Promise<void>) | null = null;

  const noteActivation = (event: Event) => {
    if (event.isTrusted) lastActivationAt = performance.now();
  };
  window.addEventListener("pointerdown", noteActivation, true);
  window.addEventListener("keydown", noteActivation, true);

  const shouldSuppress = () => shouldSuppressMediaPlay(on(), lastActivationAt, performance.now());

  const unobserveVideo = (video: HTMLVideoElement) => {
    intersectionObserver?.unobserve(video);
    const ref = observedRefByVideo.get(video);
    if (ref) {
      observedRefs.delete(ref);
      observedRefByVideo.delete(video);
    }
    knownIntersection.delete(video);
    autoPaused.delete(video);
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
  };

  const pauseForOffscreen = (video: HTMLVideoElement) => {
    if (!isOffscreenPausableVideo(video)) {
      unobserveVideo(video);
      return;
    }
    autoPaused.add(video);
    if (!video.paused) video.pause();
  };

  const resumeAutoPaused = (video: HTMLVideoElement) => {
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

  const suppress = (video: HTMLVideoElement, force = false) => {
    if (!on() || (!force && !shouldSuppress())) return;
    autoPaused.delete(video);
    video.autoplay = false;
    video.removeAttribute("autoplay");
    if (!video.paused) video.pause();
  };

  const scan = (root: Node, force = false) => {
    if (!on()) return;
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
    for (const video of videos) {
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
        scan(document, true);
      }
    } else {
      stop();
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
