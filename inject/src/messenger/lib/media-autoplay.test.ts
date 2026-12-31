import { beforeAll, describe, expect, test } from "bun:test";
import { runInNewContext } from "node:vm";
import { build } from "esbuild";
import {
  isOffscreenPausableVideo,
  isRestorableVideoSource,
  isVideoRectVisible,
  MEDIA_ACTIVATION_GRACE_MS,
  shouldSuppressMediaPlay,
  VIDEO_EVICT_AFTER_MS,
} from "./media-autoplay";

describe("shouldSuppressMediaPlay", () => {
  test("never interferes while the preference is disabled", () => {
    expect(shouldSuppressMediaPlay(false, Number.NEGATIVE_INFINITY, 10)).toBe(false);
  });

  test("suppresses playback with no trusted activation", () => {
    expect(shouldSuppressMediaPlay(true, Number.NEGATIVE_INFINITY, 10)).toBe(true);
  });

  test("allows playback during the manual-activation grace window", () => {
    expect(shouldSuppressMediaPlay(true, 1_000, 1_000)).toBe(false);
    expect(shouldSuppressMediaPlay(true, 1_000, 1_000 + MEDIA_ACTIVATION_GRACE_MS)).toBe(false);
  });

  test("suppresses playback after the grace window expires", () => {
    expect(shouldSuppressMediaPlay(true, 1_000, 1_001 + MEDIA_ACTIVATION_GRACE_MS)).toBe(true);
  });

  test("fails closed for invalid or backwards clocks", () => {
    expect(shouldSuppressMediaPlay(true, 2_000, 1_000)).toBe(true);
    expect(shouldSuppressMediaPlay(true, 0, Number.NaN)).toBe(true);
    expect(shouldSuppressMediaPlay(true, 0, 1, -1)).toBe(true);
  });
});

describe("isOffscreenPausableVideo", () => {
  test("matches only muted looping videos without a MediaStream srcObject", () => {
    expect(isOffscreenPausableVideo({ muted: true, loop: true, srcObject: null })).toBe(true);
    expect(isOffscreenPausableVideo({ muted: true, loop: true, srcObject: undefined })).toBe(true);
    // WebRTC / call stream videos must never be paused.
    expect(isOffscreenPausableVideo({ muted: true, loop: true, srcObject: { id: "call" } })).toBe(
      false,
    );
    // Unmuted or non-looping videos must never be paused.
    expect(isOffscreenPausableVideo({ muted: false, loop: true, srcObject: null })).toBe(false);
    expect(isOffscreenPausableVideo({ muted: true, loop: false, srcObject: null })).toBe(false);
  });
});

describe("isVideoRectVisible", () => {
  test("detects positive-area rects overlapping the viewport", () => {
    expect(
      isVideoRectVisible(
        { top: 10, right: 200, bottom: 160, left: 20, width: 180, height: 150 },
        800,
        600,
      ),
    ).toBe(true);
    expect(
      isVideoRectVisible(
        { top: 700, right: 200, bottom: 850, left: 20, width: 180, height: 150 },
        800,
        600,
      ),
    ).toBe(false);
    expect(
      isVideoRectVisible(
        { top: 10, right: 10, bottom: 10, left: 10, width: 0, height: 0 },
        800,
        600,
      ),
    ).toBe(false);
  });
});

describe("isRestorableVideoSource", () => {
  test("allows only http/https network URLs, never blob: or data:", () => {
    expect(isRestorableVideoSource("https://video.xx.fbcdn.net/v/gif.mp4")).toBe(true);
    expect(isRestorableVideoSource("http://example.com/clip.mp4")).toBe(true);
    expect(isRestorableVideoSource("blob:https://www.facebook.com/123")).toBe(false);
    expect(isRestorableVideoSource("data:video/mp4;base64,AAA")).toBe(false);
    expect(isRestorableVideoSource("")).toBe(false);
    expect(isRestorableVideoSource(null)).toBe(false);
  });
});

describe("initMediaAutoplay offscreen resume with Stop Media Autoplay", () => {
  let bundleSource = "";

  beforeAll(async () => {
    const bundle = await build({
      stdin: {
        contents: `
          import { initMediaAutoplay } from "../features/media-autoplay";
          globalThis.initMediaAutoplay = initMediaAutoplay;
        `,
        resolveDir: import.meta.dir,
      },
      bundle: true,
      write: false,
    });
    bundleSource = bundle.outputFiles[0]!.text;
  });

  test("resumes user-started muted looping video via unpatched play() while Stop Media Autoplay is enabled, and restores evicted sources on off->on toggle", () => {
    let now = 1_000;
    let hidden = false;
    let nativePlayCalls = 0;
    let nextTimer = 0;
    const timeouts = new Map<number, { due: number; fn: () => void }>();
    const ioCallbacks: IntersectionObserverCallback[] = [];
    const moCallbacks: MutationCallback[] = [];
    const winListeners = new Map<string, Array<(event: Event) => void>>();
    const docEvents = new EventTarget();
    const videos: FakeVideo[] = [];
    const dispatchWin = (type: string, event: Event) => {
      for (const listener of winListeners.get(type) ?? []) listener(event);
    };
    const setTimer = (fn: () => void, delay = 0) => {
      const id = ++nextTimer;
      timeouts.set(id, { due: now + Math.max(0, delay), fn });
      return id;
    };
    const clearTimer = (id: number) => {
      timeouts.delete(id);
    };
    const advance = (ms: number) => {
      now += ms;
      for (const [id, task] of [...timeouts.entries()]) {
        if (task.due <= now) {
          timeouts.delete(id);
          task.fn();
        }
      }
    };

    class FakeMediaElement {
      paused = true;
      autoplay = false;
      preload = "auto";
      currentTime = 0;
      duration = 4;
      attrs = new Map<string, string>();
      removeAttribute(name: string) {
        this.attrs.delete(name);
      }
      getAttribute(name: string): string | null {
        return this.attrs.get(name) ?? null;
      }
      hasAttribute(name: string) {
        return this.attrs.has(name);
      }
      setAttribute(name: string, value: string) {
        this.attrs.set(name, value);
      }
      get src() {
        return this.attrs.get("src") ?? "";
      }
      get currentSrc() {
        return this.src;
      }
      load() {}
      addEventListener() {}
      pause() {
        this.paused = true;
      }
      play() {
        nativePlayCalls += 1;
        this.paused = false;
        return Promise.resolve();
      }
    }
    class FakeVideo extends FakeMediaElement {
      muted = true;
      loop = true;
      srcObject: unknown = null;
      isConnected = true;
      hasSourceChild = false;
      nodeType = 1;
      matches(sel: string) {
        return sel === "video";
      }
      querySelector(sel: string) {
        return sel === "source" && this.hasSourceChild ? {} : null;
      }
      closest(_sel: string) {
        return null;
      }
      querySelectorAll() {
        return [];
      }
      getBoundingClientRect() {
        return { top: 10, right: 130, bottom: 130, left: 10, width: 120, height: 120 };
      }
    }
    class FakeMutationObserver {
      constructor(cb: MutationCallback) {
        moCallbacks.push(cb);
      }
      observe() {}
      disconnect() {}
    }
    class FakeIntersectionObserver {
      constructor(cb: IntersectionObserverCallback) {
        ioCallbacks.push(cb);
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    }

    const win: Record<string, unknown> = {
      __CHATPANE_SETTINGS__: { stop_media_autoplay: true },
      innerWidth: 1000,
      innerHeight: 800,
      setTimeout: setTimer,
      clearTimeout: clearTimer,
      addEventListener(type: string, listener: (event: Event) => void) {
        const list = winListeners.get(type) ?? [];
        list.push(listener);
        winListeners.set(type, list);
      },
    };
    const doc = {
      get hidden() {
        return hidden;
      },
      addEventListener: docEvents.addEventListener.bind(docEvents),
      dispatchEvent: docEvents.dispatchEvent.bind(docEvents),
      querySelectorAll: () => videos,
    };

    const context: Record<string, unknown> = {
      window: win,
      document: doc,
      performance: { now: () => now },
      Node: { ELEMENT_NODE: 1 },
      HTMLMediaElement: FakeMediaElement,
      HTMLVideoElement: FakeVideo,
      MutationObserver: FakeMutationObserver,
      IntersectionObserver: FakeIntersectionObserver,
      Event,
    };
    context.globalThis = context;
    runInNewContext(bundleSource, context);
    (context.initMediaAutoplay as () => void)();

    // User clicks and starts a muted looping video while Stop Media Autoplay is ON.
    const manual = new FakeVideo();
    manual.setAttribute("src", "https://video.xx.fbcdn.net/v/sticker.mp4");
    videos.push(manual);
    dispatchWin("pointerdown", { isTrusted: true } as Event);
    void manual.play();
    expect(nativePlayCalls).toBe(1);
    expect(manual.paused).toBe(false);

    // Grace window expires; automatic plays are now suppressed.
    now += MEDIA_ACTIVATION_GRACE_MS + 5_000;
    const autoAttempt = new FakeVideo();
    void autoAttempt.play();
    expect(nativePlayCalls).toBe(1);
    expect(autoAttempt.paused).toBe(true);

    // Scrolling the user-started video offscreen pauses it; scrolling back resumes via unpatched play().
    ioCallbacks[0]?.(
      [{ target: manual, isIntersecting: false } as unknown as IntersectionObserverEntry],
      {} as IntersectionObserver,
    );
    expect(manual.paused).toBe(true);

    ioCallbacks[0]?.(
      [{ target: manual, isIntersecting: true } as unknown as IntersectionObserverEntry],
      {} as IntersectionObserver,
    );
    expect(nativePlayCalls).toBe(2);
    expect(manual.paused).toBe(false);

    // Hiding the window pauses it; becoming visible resumes via unpatched play().
    hidden = true;
    docEvents.dispatchEvent(new Event("visibilitychange"));
    expect(manual.paused).toBe(true);
    hidden = false;
    docEvents.dispatchEvent(new Event("visibilitychange"));
    expect(nativePlayCalls).toBe(3);
    expect(manual.paused).toBe(false);

    // Evicting an offscreen video then toggling Stop Media Autoplay off -> on
    // restores its src immediately while keeping it paused.
    win.__CHATPANE_SETTINGS__ = { stop_media_autoplay: false };
    dispatchWin("chatpane:settings", new Event("chatpane:settings"));
    ioCallbacks[0]?.(
      [{ target: manual, isIntersecting: false } as unknown as IntersectionObserverEntry],
      {} as IntersectionObserver,
    );
    ioCallbacks[1]?.(
      [{ target: manual, isIntersecting: false } as unknown as IntersectionObserverEntry],
      {} as IntersectionObserver,
    );
    advance(VIDEO_EVICT_AFTER_MS + 1);
    expect(manual.hasAttribute("src")).toBe(false);

    // Hiding and showing the window must keep far-offscreen videos evicted.
    hidden = true;
    docEvents.dispatchEvent(new Event("visibilitychange"));
    hidden = false;
    docEvents.dispatchEvent(new Event("visibilitychange"));
    expect(manual.hasAttribute("src")).toBe(false);
    expect(manual.getAttribute("preload")).toBe("none");

    win.__CHATPANE_SETTINGS__ = { stop_media_autoplay: true };
    dispatchWin("chatpane:settings", new Event("chatpane:settings"));
    expect(manual.getAttribute("src")).toBe("https://video.xx.fbcdn.net/v/sticker.mp4");
    expect(manual.paused).toBe(true);

    ioCallbacks[0]?.(
      [{ target: manual, isIntersecting: true } as unknown as IntersectionObserverEntry],
      {} as IntersectionObserver,
    );
    expect(nativePlayCalls).toBe(3);
    expect(manual.paused).toBe(true);

    // An evicted video that is temporarily detached when Stop Media Autoplay is
    // enabled keeps its source in a WeakMap and restores it paused on reconnect.
    win.__CHATPANE_SETTINGS__ = { stop_media_autoplay: false };
    dispatchWin("chatpane:settings", new Event("chatpane:settings"));
    const detached = new FakeVideo();
    detached.autoplay = true;
    detached.setAttribute("autoplay", "");
    detached.setAttribute("src", "https://video.xx.fbcdn.net/v/detached.mp4");
    videos.push(detached);
    void detached.play();
    ioCallbacks[0]?.(
      [{ target: detached, isIntersecting: false } as unknown as IntersectionObserverEntry],
      {} as IntersectionObserver,
    );
    ioCallbacks[1]?.(
      [{ target: detached, isIntersecting: false } as unknown as IntersectionObserverEntry],
      {} as IntersectionObserver,
    );
    advance(VIDEO_EVICT_AFTER_MS + 1);
    expect(detached.hasAttribute("src")).toBe(false);

    detached.isConnected = false;
    win.__CHATPANE_SETTINGS__ = { stop_media_autoplay: true };
    dispatchWin("chatpane:settings", new Event("chatpane:settings"));
    expect(detached.hasAttribute("src")).toBe(false);

    detached.isConnected = true;
    moCallbacks[moCallbacks.length - 1]?.(
      [{ addedNodes: [detached] } as unknown as MutationRecord],
      {} as MutationObserver,
    );
    expect(detached.getAttribute("src")).toBe("https://video.xx.fbcdn.net/v/detached.mp4");
    expect(detached.autoplay).toBe(false);
    expect(detached.hasAttribute("autoplay")).toBe(false);
    expect(detached.paused).toBe(true);

    // Toggling Stop Media Autoplay back OFF while an evicted video is detached
    // still restores its source on reconnect, and skips restoring if repurposed
    // with a <source> child.
    win.__CHATPANE_SETTINGS__ = { stop_media_autoplay: false };
    dispatchWin("chatpane:settings", new Event("chatpane:settings"));
    const detachedOff = new FakeVideo();
    detachedOff.setAttribute("src", "https://video.xx.fbcdn.net/v/detached-off.mp4");
    const repurposed = new FakeVideo();
    repurposed.setAttribute("preload", "auto");
    repurposed.setAttribute("src", "https://video.xx.fbcdn.net/v/repurposed.mp4");
    const customPreload = new FakeVideo();
    customPreload.setAttribute("preload", "auto");
    customPreload.setAttribute("src", "https://video.xx.fbcdn.net/v/custom-preload.mp4");
    videos.push(detachedOff, repurposed, customPreload);
    void detachedOff.play();
    void repurposed.play();
    void customPreload.play();
    for (const v of [detachedOff, repurposed, customPreload]) {
      ioCallbacks[0]?.(
        [{ target: v, isIntersecting: false } as unknown as IntersectionObserverEntry],
        {} as IntersectionObserver,
      );
      ioCallbacks[1]?.(
        [{ target: v, isIntersecting: false } as unknown as IntersectionObserverEntry],
        {} as IntersectionObserver,
      );
    }
    advance(VIDEO_EVICT_AFTER_MS + 1);
    expect(detachedOff.hasAttribute("src")).toBe(false);
    expect(repurposed.hasAttribute("src")).toBe(false);
    expect(repurposed.getAttribute("preload")).toBe("none");

    detachedOff.isConnected = false;
    repurposed.isConnected = false;
    customPreload.isConnected = false;
    win.__CHATPANE_SETTINGS__ = { stop_media_autoplay: true };
    dispatchWin("chatpane:settings", new Event("chatpane:settings"));
    win.__CHATPANE_SETTINGS__ = { stop_media_autoplay: false };
    dispatchWin("chatpane:settings", new Event("chatpane:settings"));

    detachedOff.isConnected = true;
    repurposed.isConnected = true;
    repurposed.hasSourceChild = true;
    customPreload.isConnected = true;
    customPreload.hasSourceChild = true;
    customPreload.setAttribute("preload", "metadata");
    moCallbacks[moCallbacks.length - 1]?.(
      [{ addedNodes: [detachedOff, repurposed, customPreload] } as unknown as MutationRecord],
      {} as MutationObserver,
    );
    expect(detachedOff.getAttribute("src")).toBe("https://video.xx.fbcdn.net/v/detached-off.mp4");
    expect(repurposed.hasAttribute("src")).toBe(false);
    expect(repurposed.getAttribute("preload")).toBe("auto");
    expect(customPreload.getAttribute("preload")).toBe("metadata");
  });
});
