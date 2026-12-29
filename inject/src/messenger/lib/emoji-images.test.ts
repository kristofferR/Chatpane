import { beforeAll, describe, expect, test } from "bun:test";
import { runInNewContext } from "node:vm";
import { build } from "esbuild";
import {
  expandedImageClip,
  hasImageArea,
  intersectImageClips,
  intersectsImageClip,
  isFacebookEmojiImage,
  shouldUseAsyncImageDecoding,
} from "./emoji-images";

describe("emoji image loading", () => {
  test("matches only Facebook's emoji image endpoint", () => {
    expect(
      isFacebookEmojiImage("https://static.xx.fbcdn.net/images/emoji.php/v9/example.png"),
    ).toBeTrue();
    expect(
      isFacebookEmojiImage("https://static.xx.fbcdn.net/images/stickers/example.png"),
    ).toBeFalse();
    expect(isFacebookEmojiImage("https://example.com/images/emoji.php/example.png")).toBeTrue();
    expect(isFacebookEmojiImage(undefined)).toBeFalse();
  });

  test("enables async decoding only for non-inline image sources", () => {
    expect(shouldUseAsyncImageDecoding("https://scontent.fbcdn.net/photo.jpg")).toBeTrue();
    expect(shouldUseAsyncImageDecoding("blob:https://www.facebook.com/abc")).toBeTrue();
    expect(shouldUseAsyncImageDecoding("/images/icon.png")).toBeTrue();
    expect(shouldUseAsyncImageDecoding("data:image/png;base64,AAAA")).toBeFalse();
    expect(shouldUseAsyncImageDecoding("  DATA:image/svg+xml,<svg/>")).toBeFalse();
    expect(shouldUseAsyncImageDecoding("da\tta\r\n:image/png;base64,AAAA")).toBeFalse();
    expect(shouldUseAsyncImageDecoding("")).toBeFalse();
    expect(shouldUseAsyncImageDecoding("   ")).toBeFalse();
    expect(shouldUseAsyncImageDecoding(null)).toBeFalse();
  });

  test("intersects viewport and scroll-container clips", () => {
    const viewport = { top: -80, right: 1080, bottom: 800, left: -80 };
    const scroller = { top: 500, right: 700, bottom: 780, left: 300 };
    expect(intersectImageClips(viewport, scroller)).toEqual(scroller);
    expect(
      intersectsImageClip({ top: 520, right: 360, bottom: 550, left: 330 }, scroller),
    ).toBeTrue();
    expect(
      intersectsImageClip({ top: 900, right: 360, bottom: 930, left: 330 }, scroller),
    ).toBeFalse();
  });

  test("rejects zero-area image rectangles", () => {
    expect(hasImageArea({ top: 0, right: 0, bottom: 0, left: 0 })).toBeFalse();
    expect(hasImageArea({ top: 20, right: 30, bottom: 20, left: 10 })).toBeFalse();
    expect(hasImageArea({ top: 20, right: 10, bottom: 40, left: 10 })).toBeFalse();
    expect(hasImageArea({ top: 20, right: 30, bottom: 40, left: 10 })).toBeTrue();
  });

  test("expands a clip by its prefetch margin", () => {
    expect(expandedImageClip({ top: 100, right: 300, bottom: 200, left: 50 }, 80)).toEqual({
      top: 20,
      right: 380,
      bottom: 280,
      left: -30,
    });
  });
});

describe("initEmojiImageLoading runtime watchers", () => {
  let bundleSource = "";

  beforeAll(async () => {
    const bundle = await build({
      stdin: {
        contents: `
          import { initEmojiImageLoading } from "../features/emoji-images";
          globalThis.initEmojiImageLoading = initEmojiImageLoading;
        `,
        resolveDir: import.meta.dir,
      },
      bundle: true,
      write: false,
    });
    bundleSource = bundle.outputFiles[0]!.text;
  });

  test("connects observer and passive scroll listener only while deferred emojis are pending, and sets async decoding", () => {
    let observerConnected = false;
    let observeCalls = 0;
    let disconnectCalls = 0;
    const observerState: { callback: MutationCallback | null } = { callback: null };
    const scrollListeners: Array<{ options: unknown }> = [];
    let scroll!: (event: { type: string; target: FakeElement }) => void;
    let scrollActive = 0;
    let resizeActive = 0;
    const timers = new Map<number, () => void>();
    let nextTimer = 0;

    class FakeElement {
      contains(_element: FakeElement) {
        return false;
      }
    }
    class FakeImage extends FakeElement {
      private _src = "";
      private readonly attrs = new Map<string, string>();
      isConnected = true;
      currentSrc = "";
      rect = { top: 2000, right: 20, bottom: 2020, left: 0 };
      measurements = 0;

      get src() {
        return this._src;
      }
      set src(value: string) {
        this._src = value;
        this.attrs.set("src", value);
      }
      get loading() {
        return this.attrs.get("loading") ?? "eager";
      }
      set loading(value: string) {
        this.attrs.set("loading", value);
      }
      get decoding() {
        return this.attrs.get("decoding") ?? "auto";
      }
      set decoding(value: string) {
        this.attrs.set("decoding", value);
      }
      hasAttribute(name: string) {
        return this.attrs.has(name);
      }
      getAttribute(name: string) {
        return this.attrs.get(name) ?? null;
      }
      setAttribute(name: string, value: string) {
        this.attrs.set(name, value);
        if (name.toLowerCase() === "src") this._src = value;
      }
      removeAttribute(name: string) {
        this.attrs.delete(name);
      }
      getBoundingClientRect() {
        this.measurements++;
        return this.rect;
      }
      closest() {
        return null;
      }
    }

    class FakeMutationObserver {
      constructor(cb: MutationCallback) {
        observerState.callback = cb;
      }
      observe() {
        observeCalls += 1;
        observerConnected = true;
      }
      disconnect() {
        disconnectCalls += 1;
        observerConnected = false;
      }
    }

    const doc = {
      documentElement: new FakeElement(),
      addEventListener(type: string, fn: typeof scroll, options: unknown) {
        if (type === "scroll") {
          scroll = fn;
          scrollActive += 1;
          scrollListeners.push({ options });
        }
      },
      removeEventListener(type: string) {
        if (type === "scroll") scrollActive -= 1;
      },
    };
    const win = {
      addEventListener(type: string) {
        if (type === "resize") resizeActive += 1;
      },
      removeEventListener(type: string) {
        if (type === "resize") resizeActive -= 1;
      },
      setTimeout(fn: () => void) {
        const id = ++nextTimer;
        timers.set(id, fn);
        return id;
      },
      clearTimeout(id: number) {
        timers.delete(id);
      },
    };

    const context: Record<string, unknown> = {
      window: win,
      document: doc,
      innerWidth: 1200,
      innerHeight: 800,
      Element: FakeElement,
      HTMLImageElement: FakeImage,
      MutationObserver: FakeMutationObserver,
    };
    context.globalThis = context;
    runInNewContext(bundleSource, context);
    (context.initEmojiImageLoading as () => void)();

    // Nothing pending on init -> zero observer, scroll, or resize registrations.
    expect(observerConnected).toBe(false);
    expect(observeCalls).toBe(0);
    expect(scrollActive).toBe(0);
    expect(resizeActive).toBe(0);

    // Non-emoji remote image gets async decoding without activating emoji watchers.
    const photo = new FakeImage();
    photo.src = "https://scontent.fbcdn.net/photo.jpg";
    expect(photo.decoding).toBe("async");
    expect(photo.hasAttribute("loading")).toBe(false);
    expect(observerConnected).toBe(false);
    expect(scrollActive).toBe(0);

    // Inline data URI does not get async decoding, and explicit decoding="sync" is respected.
    const inlineImg = new FakeImage();
    inlineImg.setAttribute("src", "data:image/png;base64,AAAA");
    expect(inlineImg.decoding).toBe("auto");

    const syncImg = new FakeImage();
    syncImg.decoding = "sync";
    syncImg.src = "https://scontent.fbcdn.net/avatar.jpg";
    expect(syncImg.decoding).toBe("sync");

    // Deferring an offscreen emoji image activates observer + passive capture scroll listener.
    const emoji = new FakeImage();
    emoji.src = "https://static.xx.fbcdn.net/images/emoji.php/v9/example.png";
    expect(emoji.loading).toBe("lazy");
    expect(emoji.decoding).toBe("async");
    expect(observerConnected).toBe(true);
    expect(observeCalls).toBe(1);
    expect(scrollActive).toBe(1);
    expect(resizeActive).toBe(1);
    expect(scrollListeners[0]?.options).toEqual({ capture: true, passive: true });

    const flush = () => {
      for (const [id, fn] of [...timers]) {
        timers.delete(id);
        fn();
      }
    };
    flush();
    expect(emoji.measurements).toBe(1);
    scroll({ type: "scroll", target: new FakeElement() });
    flush();
    expect(emoji.measurements).toBe(1);
    const picker = new FakeElement();
    picker.contains = (element) => element === emoji;
    scroll({ type: "scroll", target: picker });
    scroll({ type: "scroll", target: picker });
    flush();
    expect(emoji.measurements).toBe(2);

    // Native conversion rejects Symbols before the image or pending state changes.
    expect(() => Reflect.set(emoji, "src", Symbol())).toThrow();
    expect(() => Reflect.apply(emoji.setAttribute, emoji, ["src", Symbol()])).toThrow();
    expect(emoji.loading).toBe("lazy");
    expect(observerConnected).toBe(true);

    // A DOM move also delivers a removal record, but the image is still connected.
    observerState.callback?.(
      [{ removedNodes: [emoji] } as unknown as MutationRecord],
      {} as MutationObserver,
    );
    expect(observerConnected).toBe(true);
    emoji.isConnected = false;
    observerState.callback?.(
      [{ removedNodes: [emoji] } as unknown as MutationRecord],
      {} as MutationObserver,
    );
    expect(observerConnected).toBe(false);
    expect(disconnectCalls).toBe(1);
    expect(scrollActive).toBe(0);
    expect(resizeActive).toBe(0);
    expect(timers.size).toBe(0);

    // Promoting an onscreen emoji during scan also disconnects watchers once pending empties.
    const visibleEmoji = new FakeImage();
    visibleEmoji.rect = { top: 20, right: 40, bottom: 40, left: 20 };
    visibleEmoji.setAttribute("src", "https://static.xx.fbcdn.net/images/emoji.php/v9/smile.png");
    expect(observerConnected).toBe(true);
    flush();
    expect(visibleEmoji.loading).toBe("eager");
    expect(observerConnected).toBe(false);
    expect(scrollActive).toBe(0);
    expect(resizeActive).toBe(0);

    // Reassigning a pending emoji image to a non-emoji URL restores its prior loading attribute
    // (or removes loading when none was set beforehand) and stops watchers once pending empties.
    const recycledDefault = new FakeImage();
    recycledDefault.src = "https://static.xx.fbcdn.net/images/emoji.php/v9/wave.png";
    expect(recycledDefault.getAttribute("loading")).toBe("lazy");
    expect(observerConnected).toBe(true);
    recycledDefault.src = "https://scontent.fbcdn.net/avatar.jpg";
    expect(recycledDefault.hasAttribute("loading")).toBe(false);
    expect(observerConnected).toBe(false);

    const recycledEager = new FakeImage();
    recycledEager.setAttribute("loading", "eager");
    recycledEager.setAttribute("src", "https://static.xx.fbcdn.net/images/emoji.php/v9/heart.png");
    expect(recycledEager.getAttribute("loading")).toBe("lazy");
    expect(observerConnected).toBe(true);
    recycledEager.setAttribute("src", "https://scontent.fbcdn.net/photo-2.jpg");
    expect(recycledEager.getAttribute("loading")).toBe("eager");
    expect(observerConnected).toBe(false);

    // Reusing an emoji image AFTER promotion still restores its original loading attribute.
    expect(visibleEmoji.getAttribute("loading")).toBe("eager");
    visibleEmoji.src = "https://scontent.fbcdn.net/promoted-reused.jpg";
    expect(visibleEmoji.hasAttribute("loading")).toBe(false);

    // Reusing an emoji image AFTER detach (removed from pending) still restores its prior loading.
    const detachedEmoji = new FakeImage();
    detachedEmoji.setAttribute("loading", "eager");
    detachedEmoji.src = "https://static.xx.fbcdn.net/images/emoji.php/v9/fire.png";
    expect(detachedEmoji.getAttribute("loading")).toBe("lazy");
    for (const [id, fn] of [...timers]) {
      timers.delete(id);
      fn();
    }
    detachedEmoji.removeAttribute("src");
    detachedEmoji.isConnected = false;
    observerState.callback?.(
      [{ removedNodes: [new FakeElement()] } as unknown as MutationRecord],
      {} as MutationObserver,
    );
    expect(observerConnected).toBe(false);
    detachedEmoji.src = "https://scontent.fbcdn.net/detached-reused.jpg";
    expect(detachedEmoji.getAttribute("loading")).toBe("eager");

    // A page-authored loading attribute written after promotion is not clobbered on reuse.
    const pageOverridden = new FakeImage();
    pageOverridden.rect = { top: 20, right: 40, bottom: 40, left: 20 };
    pageOverridden.src = "https://static.xx.fbcdn.net/images/emoji.php/v9/star.png";
    for (const [id, fn] of [...timers]) {
      timers.delete(id);
      fn();
    }
    expect(pageOverridden.getAttribute("loading")).toBe("eager");
    pageOverridden.setAttribute("loading", "lazy");
    pageOverridden.src = "https://static.xx.fbcdn.net/images/emoji.php/v9/fire.png";
    pageOverridden.src = "https://static.xx.fbcdn.net/images/emoji.php/v9/star.png";
    pageOverridden.src = "https://scontent.fbcdn.net/page-lazy.jpg";
    expect(pageOverridden.getAttribute("loading")).toBe("lazy");
  });
});
