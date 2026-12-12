import { describe, expect, test } from "bun:test";
import {
  installMessengerSoundPlayback,
  interceptSoundModules,
  soundCacheKey,
} from "./messenger-sounds";

describe("messenger-sounds cache key normalization, LRU cap, and idle context close", () => {
  test("strips rotating Facebook CDN query tokens while keeping functional params", () => {
    const base = "https://static.xx.fbcdn.net/rsrc.php/v3/yA/r/ping.mp3";
    expect(
      soundCacheKey(`${base}?oe=65ABCDEF&oh=00_AfToken1&_nc_ohc=xyz&_nc_ht=scontent&ccb=1-7`),
    ).toBe(
      soundCacheKey(`${base}?oh=00_AfToken2&oe=66999999&_nc_sid=abc&efg=eyJ0IjoxfQ%3D%3D&ext=123`),
    );
    expect(soundCacheKey(`${base}?v=2&oe=111&oh=aaa`)).toBe(`${base}?v=2`);
    expect(soundCacheKey(`${base}?b=2&a=1&oe=111`)).toBe(soundCacheKey(`${base}?a=1&b=2&oh=zzz`));
  });

  test("preserves distinct sounds and non-HTTP URLs", () => {
    expect(soundCacheKey("https://static.xx.fbcdn.net/rsrc.php/ping.mp3?oh=1")).not.toBe(
      soundCacheKey("https://static.xx.fbcdn.net/rsrc.php/like.mp3?oh=1"),
    );
    expect(soundCacheKey("data:audio/wav;base64,UklGR")).toBe("data:audio/wav;base64,UklGR");
    expect(soundCacheKey("blob:https://www.facebook.com/abc-123")).toBe(
      "blob:https://www.facebook.com/abc-123",
    );
  });

  test("deduplicates rotated URLs, LRU-caps decoded buffers at 16, and closes idle AudioContext", async () => {
    const originalWindow = globalThis.window;
    const originalFetch = globalThis.fetch;
    const originalSetTimeout = globalThis.setTimeout;
    const originalClearTimeout = globalThis.clearTimeout;
    const originalMedia = globalThis.HTMLMediaElement;
    const originalAudio = globalThis.HTMLAudioElement;

    const timeouts = new Map<number, { fn: () => void; ms: number }>();
    let nextTimer = 1;
    let contextsCreated = 0;
    let contextsClosed = 0;
    let nativePlays = 0;
    let suspendContext: () => Promise<void>;
    let finishFetch: (() => void) | undefined;
    const fetchedUrls: string[] = [];

    class FakeAudioContext {
      state: AudioContextState = "suspended";
      destination = {};
      constructor() {
        contextsCreated += 1;
        suspendContext = this.suspend;
      }
      resume = async () => {
        this.state = "running";
      };
      suspend = async () => {
        if (this.state !== "closed") this.state = "suspended";
      };
      close = async () => {
        this.state = "closed";
        contextsClosed += 1;
      };
      decodeAudioData = async (_data: ArrayBuffer) => ({ duration: 0.1 }) as AudioBuffer;
      createGain = () => ({
        gain: { value: 1 },
        connect: () => ({}),
        disconnect: () => {},
      });
      createBufferSource = () => {
        const node = {
          buffer: null as AudioBuffer | null,
          onended: null as (() => void) | null,
          connect: (target: unknown) => target,
          disconnect: () => {},
          start: () => {
            queueMicrotask(() => node.onended?.());
          },
          stop: () => {},
        };
        return node;
      };
    }

    class FakeMediaElement extends EventTarget {
      src = "";
      currentSrc = "";
      loop = false;
      muted = false;
      volume = 1;
      srcObject = null;
      play() {
        nativePlays += 1;
        return Promise.resolve();
      }
      pause() {}
    }
    class FakeAudioElement extends FakeMediaElement {}

    Object.defineProperty(globalThis, "HTMLMediaElement", {
      value: FakeMediaElement,
      configurable: true,
    });
    Object.defineProperty(globalThis, "HTMLAudioElement", {
      value: FakeAudioElement,
      configurable: true,
    });
    Object.defineProperty(globalThis, "window", {
      value: { AudioContext: FakeAudioContext, __CHATPANE_SETTINGS__: {} },
      configurable: true,
    });
    Object.defineProperty(globalThis, "fetch", {
      value: async (url: string) => {
        fetchedUrls.push(url);
        if (url.endsWith("/slow.mp3")) {
          await new Promise<void>((resolve) => {
            finishFetch = resolve;
          });
        }
        if (url.endsWith("/failed.mp3")) throw new Error("fetch failed");
        return new Response(new Uint8Array([1, 2, 3]), { status: 200 });
      },
      configurable: true,
    });
    Object.defineProperty(globalThis, "setTimeout", {
      value: (fn: () => void, ms = 0) => {
        const id = nextTimer++;
        timeouts.set(id, { fn, ms });
        return id;
      },
      configurable: true,
    });
    Object.defineProperty(globalThis, "clearTimeout", {
      value: (id: number) => {
        timeouts.delete(id);
      },
      configurable: true,
    });

    try {
      installMessengerSoundPlayback();
      let playSound: ((el: FakeAudioElement) => Promise<void>) | undefined;
      const define = interceptSoundModules((_name, _deps, factory) => {
        const exports: Record<string, unknown> = {};
        (factory as (...args: unknown[]) => void)(
          {},
          () => {},
          () => {},
          () => {},
          {},
          {},
          exports,
        );
        playSound = exports.play as typeof playSound;
      });
      define("SoundPlayer", [], (...args: unknown[]) => {
        const exports = args[6] as Record<string, unknown>;
        exports.play = (el: FakeAudioElement) => el.play();
      });

      const playUrl = async (url: string) => {
        const el = new FakeAudioElement();
        el.src = url;
        el.currentSrc = url;
        await playSound!(el);
        await Promise.resolve();
      };

      // Rotating tokens for the same sound reuse one cached buffer (1 fetch).
      await playUrl("https://static.xx.fbcdn.net/rsrc.php/sound-0.mp3?oh=aaa&oe=111");
      await playUrl("https://static.xx.fbcdn.net/rsrc.php/sound-0.mp3?oh=bbb&oe=222");
      expect(fetchedUrls).toHaveLength(1);

      // Fill past the 16-entry LRU limit (sounds 1..16 -> sound-0 is evicted).
      for (let i = 1; i <= 16; i += 1) {
        await playUrl(`https://static.xx.fbcdn.net/rsrc.php/sound-${i}.mp3?oh=${i}`);
      }
      expect(fetchedUrls).toHaveLength(17);

      // Recent sound-16 is still cached (no new fetch); evicted sound-0 re-fetches.
      await playUrl("https://static.xx.fbcdn.net/rsrc.php/sound-16.mp3?oh=rotated");
      expect(fetchedUrls).toHaveLength(17);
      await playUrl("https://static.xx.fbcdn.net/rsrc.php/sound-0.mp3?oh=ccc");
      expect(fetchedUrls).toHaveLength(18);

      // Neither a failed fetch nor another source ending can retire a context
      // that is still needed by the first sound.
      const slow = playUrl("https://static.xx.fbcdn.net/slow.mp3");
      await playUrl("https://static.xx.fbcdn.net/failed.mp3");
      expect(nativePlays).toBe(1);
      expect([...timeouts.values()].some((t) => t.ms === 60_000)).toBe(false);
      await playUrl("https://static.xx.fbcdn.net/short.mp3");
      expect([...timeouts.values()].some((t) => t.ms === 60_000)).toBe(false);
      await suspendContext!(); // The separate idle gate suspended the context during the fetch.
      finishFetch!();
      await slow;
      expect(nativePlays).toBe(1);

      // After the idle grace timeout fires, the AudioContext closes cleanly.
      expect(contextsCreated).toBe(1);
      expect(contextsClosed).toBe(0);
      const idleTimers = [...timeouts.entries()].filter(([, t]) => t.ms === 60_000);
      expect(idleTimers).toHaveLength(1);
      const [idleId, idleTask] = idleTimers[0]!;
      timeouts.delete(idleId);
      idleTask.fn();
      expect(contextsClosed).toBe(1);

      // Next sound creates a fresh AudioContext transparently.
      await playUrl("https://static.xx.fbcdn.net/rsrc.php/sound-0.mp3?oh=ddd");
      expect(contextsCreated).toBe(2);
    } finally {
      Object.defineProperty(globalThis, "window", { value: originalWindow, configurable: true });
      Object.defineProperty(globalThis, "fetch", { value: originalFetch, configurable: true });
      Object.defineProperty(globalThis, "setTimeout", {
        value: originalSetTimeout,
        configurable: true,
      });
      Object.defineProperty(globalThis, "clearTimeout", {
        value: originalClearTimeout,
        configurable: true,
      });
      Object.defineProperty(globalThis, "HTMLMediaElement", {
        value: originalMedia,
        configurable: true,
      });
      Object.defineProperty(globalThis, "HTMLAudioElement", {
        value: originalAudio,
        configurable: true,
      });
    }
  });
});
