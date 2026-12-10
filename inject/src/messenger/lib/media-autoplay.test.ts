import { beforeAll, describe, expect, test } from "bun:test";
import { runInNewContext } from "node:vm";
import { build } from "esbuild";
import {
  isOffscreenPausableVideo,
  isVideoRectVisible,
  MEDIA_ACTIVATION_GRACE_MS,
  shouldSuppressMediaPlay,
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

  test("resumes user-started muted looping video via unpatched play() while Stop Media Autoplay is enabled, and clears autoPaused on off->on toggle", () => {
    let now = 1_000;
    let hidden = false;
    let nativePlayCalls = 0;
    const ioState: { callback: IntersectionObserverCallback | null } = { callback: null };
    const winListeners = new Map<string, Array<(event: Event) => void>>();
    const docEvents = new EventTarget();
    const videos: FakeVideo[] = [];
    const dispatchWin = (type: string, event: Event) => {
      for (const listener of winListeners.get(type) ?? []) listener(event);
    };

    class FakeMediaElement {
      paused = true;
      autoplay = false;
      removeAttribute(_name: string) {}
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
      nodeType = 1;
      matches(sel: string) {
        return sel === "video";
      }
      querySelectorAll() {
        return [];
      }
      getBoundingClientRect() {
        return { top: 10, right: 130, bottom: 130, left: 10, width: 120, height: 120 };
      }
    }
    class FakeMutationObserver {
      observe() {}
      disconnect() {}
    }
    class FakeIntersectionObserver {
      constructor(cb: IntersectionObserverCallback) {
        ioState.callback = cb;
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    }

    const win: Record<string, unknown> = {
      __CHATPANE_SETTINGS__: { stop_media_autoplay: true },
      innerWidth: 1000,
      innerHeight: 800,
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
    ioState.callback?.(
      [{ target: manual, isIntersecting: false } as unknown as IntersectionObserverEntry],
      {} as IntersectionObserver,
    );
    expect(manual.paused).toBe(true);

    ioState.callback?.(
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

    // Toggling Stop Media Autoplay off -> on clears any prior offscreen autoPaused state.
    win.__CHATPANE_SETTINGS__ = { stop_media_autoplay: false };
    dispatchWin("chatpane:settings", new Event("chatpane:settings"));
    ioState.callback?.(
      [{ target: manual, isIntersecting: false } as unknown as IntersectionObserverEntry],
      {} as IntersectionObserver,
    );
    expect(manual.paused).toBe(true);

    win.__CHATPANE_SETTINGS__ = { stop_media_autoplay: true };
    dispatchWin("chatpane:settings", new Event("chatpane:settings"));
    ioState.callback?.(
      [{ target: manual, isIntersecting: true } as unknown as IntersectionObserverEntry],
      {} as IntersectionObserver,
    );
    expect(nativePlayCalls).toBe(3);
    expect(manual.paused).toBe(true);
  });
});
