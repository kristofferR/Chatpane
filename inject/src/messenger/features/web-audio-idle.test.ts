import { describe, expect, test } from "bun:test";
import type { WebAudioDiagnostic } from "../lib/web-audio-idle";
import { initWebAudioIdle } from "./web-audio-idle";

function createEventEmitter() {
  const listeners = new Map<string, Set<(...args: unknown[]) => void>>();
  return {
    listeners,
    addEventListener(type: string, fn: (...args: unknown[]) => void) {
      let set = listeners.get(type);
      if (!set) listeners.set(type, (set = new Set()));
      set.add(fn);
    },
    removeEventListener(type: string, fn: (...args: unknown[]) => void) {
      listeners.get(type)?.delete(fn);
    },
    emit(type: string, ...args: unknown[]) {
      for (const fn of [...(listeners.get(type) ?? [])]) fn(...args);
    },
    totalListeners() {
      let total = 0;
      for (const set of listeners.values()) total += set.size;
      return total;
    },
  };
}

describe("initWebAudioIdle lifecycle, listener disposal, and pruning", () => {
  test("starts the 60s stats timer lazily, disposes media/stream/track listeners on close, and prunes closed windows", async () => {
    const originalWindow = globalThis.window;
    const intervals = new Map<number, { fn: () => void; ms: number }>();
    let nextIntervalId = 1;
    const winEmitter = createEventEmitter();
    const frames: Window[] = [];

    class FakeAudioContext {
      state: AudioContextState = "running";
      private readonly emitter = createEventEmitter();
      addEventListener(type: string, fn: () => void) {
        this.emitter.addEventListener(type, fn);
      }
      removeEventListener(type: string, fn: () => void) {
        this.emitter.removeEventListener(type, fn);
      }
      listenerCount() {
        return this.emitter.totalListeners();
      }
      async resume() {
        this.state = "running";
      }
      async suspend() {
        this.state = "suspended";
      }
      async close() {
        this.state = "closed";
      }
      createMediaElementSource(_element: HTMLMediaElement) {
        return {} as MediaElementAudioSourceNode;
      }
      createMediaStreamSource(_stream: MediaStream) {
        return {} as MediaStreamAudioSourceNode;
      }
      createMediaStreamDestination() {
        return {} as MediaStreamAudioDestinationNode;
      }
      fireStateChange() {
        this.emitter.emit("statechange");
      }
    }

    const fakeWindow: Record<string, unknown> = {
      AudioContext: FakeAudioContext,
      frames,
      setInterval: (fn: () => void, ms: number) => {
        const id = nextIntervalId++;
        intervals.set(id, { fn, ms });
        return id;
      },
      clearInterval: (id: number) => {
        intervals.delete(id);
      },
      setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms),
      clearTimeout: (id: number) => clearTimeout(id),
      addEventListener: winEmitter.addEventListener,
      removeEventListener: winEmitter.removeEventListener,
    };
    fakeWindow.parent = fakeWindow;
    Object.defineProperty(globalThis, "window", { value: fakeWindow, configurable: true });

    try {
      const reports: WebAudioDiagnostic[] = [];
      initWebAudioIdle((diag) => reports.push(diag));

      // Audio-less frames must not start any background interval.
      expect(intervals.size).toBe(0);

      // Creating an AudioContext lazily starts the 60s stats interval.
      const Ctor = fakeWindow.AudioContext as unknown as new () => FakeAudioContext;
      const ctx1 = new Ctor();
      expect(intervals.size).toBe(1);
      expect([...intervals.values()][0]?.ms).toBe(60_000);

      // Wire a media element and a MediaStream with a live audio track.
      const mediaEmitter = createEventEmitter();
      const mediaEl = {
        paused: true,
        ended: false,
        addEventListener: mediaEmitter.addEventListener,
        removeEventListener: mediaEmitter.removeEventListener,
      } as unknown as HTMLMediaElement;
      ctx1.createMediaElementSource(mediaEl);
      expect(mediaEmitter.totalListeners()).toBe(5);

      const trackEmitter = createEventEmitter();
      let originalStopCalls = 0;
      const originalStop = () => {
        originalStopCalls += 1;
      };
      const track = {
        kind: "audio",
        readyState: "live",
        stop: originalStop,
        addEventListener: trackEmitter.addEventListener,
        removeEventListener: trackEmitter.removeEventListener,
      } as unknown as MediaStreamTrack;
      const streamEmitter = createEventEmitter();
      const stream = {
        getAudioTracks: () => [track],
        addEventListener: streamEmitter.addEventListener,
        removeEventListener: streamEmitter.removeEventListener,
      } as unknown as MediaStream;
      ctx1.createMediaStreamSource(stream);
      expect(streamEmitter.totalListeners()).toBe(2);
      expect(trackEmitter.totalListeners()).toBe(1);
      expect(track.stop).not.toBe(originalStop);

      // Simulate the engine collecting one discarded stream while another
      // source still uses its track. No reliance on a particular GC schedule.
      const discarded = {
        ...createEventEmitter(),
        getAudioTracks: () => [track],
      } as unknown as MediaStream;
      ctx1.createMediaStreamSource(discarded);
      expect(trackEmitter.totalListeners()).toBe(2);
      const deref = WeakRef.prototype.deref;
      try {
        WeakRef.prototype.deref = function (this: WeakRef<object>) {
          const target = deref.call(this);
          return target === discarded ? undefined : target;
        };
        intervals.values().next().value!.fn();
      } finally {
        WeakRef.prototype.deref = deref;
      }
      expect(trackEmitter.totalListeners()).toBe(1);
      expect(track.stop).not.toBe(originalStop);

      // Closing through proto.close() disposes every element, stream, track, and context listener.
      await ctx1.close();
      expect(intervals.size).toBe(0);
      expect(ctx1.listenerCount()).toBe(0);
      expect(mediaEmitter.totalListeners()).toBe(0);
      expect(streamEmitter.totalListeners()).toBe(0);
      expect(trackEmitter.totalListeners()).toBe(0);
      expect(track.stop).toBe(originalStop);
      track.stop();
      expect(originalStopCalls).toBe(1);

      // Transitioning to "closed" via statechange (without calling proto.close) also cleans up.
      const ctx2 = new Ctor();
      expect(intervals.size).toBe(1);
      const mediaEmitter2 = createEventEmitter();
      ctx2.createMediaElementSource({
        paused: true,
        ended: false,
        addEventListener: mediaEmitter2.addEventListener,
        removeEventListener: mediaEmitter2.removeEventListener,
      } as unknown as HTMLMediaElement);
      expect(mediaEmitter2.totalListeners()).toBe(5);
      ctx2.state = "closed";
      ctx2.fireStateChange();
      expect(intervals.size).toBe(0);
      expect(ctx2.listenerCount()).toBe(0);
      expect(mediaEmitter2.totalListeners()).toBe(0);

      // Prune closed/detached child Windows from childOrigins on subsequent requests/broadcasts.
      const postedA: unknown[] = [];
      const postedB: unknown[] = [];
      const childA = {
        closed: false,
        postMessage: (msg: unknown) => postedA.push(msg),
      } as unknown as Window;
      const childB = {
        closed: false,
        postMessage: (msg: unknown) => postedB.push(msg),
      } as unknown as Window;
      frames.push(childA, childB);

      winEmitter.emit("message", {
        source: childA,
        origin: "https://www.facebook.com",
        data: { type: "chatpane:web-audio-call-state-request:v1" },
      });
      expect(postedA).toHaveLength(1);

      (childA as unknown as { closed: boolean }).closed = true;
      winEmitter.emit("message", {
        source: childB,
        origin: "https://www.facebook.com",
        data: { type: "chatpane:web-audio-call-state-request:v1" },
      });
      expect(postedB).toHaveLength(1);

      fakeWindow.__chatpaneInCall = true;
      winEmitter.emit("chatpane:protection-change", {});
      expect(postedA).toHaveLength(1);
      expect(postedB).toHaveLength(2);
    } finally {
      Object.defineProperty(globalThis, "window", { value: originalWindow, configurable: true });
    }
  });

  test("contexts sharing a track keep one stop() wrapper and restore it after the last closes", async () => {
    const originalWindow = globalThis.window;
    class FakeAudioContext {
      state: AudioContextState = "running";
      addEventListener() {}
      removeEventListener() {}
      async resume() {
        this.state = "running";
      }
      async suspend() {
        this.state = "suspended";
      }
      async close() {
        this.state = "closed";
      }
      createMediaStreamSource(_stream: MediaStream) {
        return {} as MediaStreamAudioSourceNode;
      }
    }
    const fakeWindow: Record<string, unknown> = {
      AudioContext: FakeAudioContext,
      frames: [],
      setInterval: () => 1,
      clearInterval: () => {},
      setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms),
      clearTimeout: (id: number) => clearTimeout(id),
      addEventListener: () => {},
      removeEventListener: () => {},
    };
    fakeWindow.parent = fakeWindow;
    Object.defineProperty(globalThis, "window", { value: fakeWindow, configurable: true });

    try {
      initWebAudioIdle(() => {});
      const Ctor = fakeWindow.AudioContext as unknown as new () => FakeAudioContext;

      const trackEmitter = createEventEmitter();
      let originalStopCalls = 0;
      const track = {
        kind: "audio",
        readyState: "live",
        addEventListener: trackEmitter.addEventListener,
        removeEventListener: trackEmitter.removeEventListener,
      } as unknown as MediaStreamTrack;
      const originalStop = () => {
        originalStopCalls += 1;
      };
      Object.defineProperty(track, "stop", {
        value: originalStop,
        writable: true,
        configurable: true,
        enumerable: false,
      });
      const originalDescriptor = Object.getOwnPropertyDescriptor(track, "stop");
      const stream = () =>
        ({
          getAudioTracks: () => [track],
          addEventListener: () => {},
          removeEventListener: () => {},
        }) as unknown as MediaStream;

      const first = new Ctor();
      const second = new Ctor();
      first.createMediaStreamSource(stream());
      const wrapped = track.stop;
      second.createMediaStreamSource(stream());
      expect(track.stop).toBe(wrapped);
      expect(trackEmitter.totalListeners()).toBe(2);

      // The first context closing leaves the second one's watcher in place.
      await first.close();
      expect(track.stop).toBe(wrapped);
      expect(trackEmitter.totalListeners()).toBe(1);

      await second.close();
      expect(trackEmitter.totalListeners()).toBe(0);
      expect(Object.getOwnPropertyDescriptor(track, "stop")).toEqual(originalDescriptor);
      track.stop();
      expect(originalStopCalls).toBe(1);
    } finally {
      Object.defineProperty(globalThis, "window", { value: originalWindow, configurable: true });
    }
  });
});
