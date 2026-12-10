import { describe, expect, test } from "bun:test";
import { initThreadNav } from "./thread-nav";

describe("initThreadNav event-driven tracking and restore listener cleanup", () => {
  test("tracks thread views via History API and focus/visibility with zero setInterval and zero background timers", async () => {
    const originalWindow = globalThis.window;
    const originalDocument = globalThis.document;
    const originalHistory = globalThis.history;
    const originalLocation = globalThis.location;
    const originalSetInterval = globalThis.setInterval;
    const originalSetTimeout = globalThis.setTimeout;
    const originalClearTimeout = globalThis.clearTimeout;
    const originalSessionStorage = globalThis.sessionStorage;

    let intervalCalls = 0;
    const activeTimeouts = new Map<number, { fn: () => void; ms: number }>();
    let nextTimeoutId = 1;
    const winListeners = new Map<string, Set<(event: unknown) => void>>();
    const docListeners = new Map<string, Set<(event: unknown) => void>>();
    const emitted: unknown[] = [];

    let pathname = "/messages/";
    let focused = false;
    let hidden = true;
    const storage = new Map<string, string>();

    const fakeHistory = {
      pushState(_state: unknown, _unused: string, url?: string | URL | null) {
        if (url) pathname = String(url);
      },
      replaceState(_state: unknown, _unused: string, url?: string | URL | null) {
        if (url) pathname = String(url);
      },
    };
    const fakeLocation = {
      get pathname() {
        return pathname;
      },
      href: "",
    };
    const fakeDocument = {
      get hidden() {
        return hidden;
      },
      hasFocus: () => focused,
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener: (type: string, fn: (event: unknown) => void) => {
        let set = docListeners.get(type);
        if (!set) docListeners.set(type, (set = new Set()));
        set.add(fn);
      },
      removeEventListener: (type: string, fn: (event: unknown) => void) => {
        docListeners.get(type)?.delete(fn);
      },
    };
    const fakeWindow: Record<string, unknown> = {
      __CHATPANE_RESTORE_THREAD__: "42",
      __TAURI_INTERNALS__: {
        invoke: (cmd: string, args: unknown) => {
          if (cmd === "plugin:event|emit") emitted.push(args);
          return Promise.resolve();
        },
      },
      addEventListener: (type: string, fn: (event: unknown) => void) => {
        let set = winListeners.get(type);
        if (!set) winListeners.set(type, (set = new Set()));
        set.add(fn);
      },
      removeEventListener: (type: string, fn: (event: unknown) => void) => {
        winListeners.get(type)?.delete(fn);
      },
    };

    Object.defineProperty(globalThis, "window", { value: fakeWindow, configurable: true });
    Object.defineProperty(globalThis, "document", { value: fakeDocument, configurable: true });
    Object.defineProperty(globalThis, "history", { value: fakeHistory, configurable: true });
    Object.defineProperty(globalThis, "location", { value: fakeLocation, configurable: true });
    Object.defineProperty(globalThis, "sessionStorage", {
      value: {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => void storage.set(key, value),
      },
      configurable: true,
    });
    Object.defineProperty(globalThis, "setInterval", {
      value: () => {
        intervalCalls += 1;
        return 1;
      },
      configurable: true,
    });
    Object.defineProperty(globalThis, "setTimeout", {
      value: (fn: () => void, ms = 0) => {
        const id = nextTimeoutId++;
        activeTimeouts.set(id, { fn, ms });
        return id;
      },
      configurable: true,
    });
    Object.defineProperty(globalThis, "clearTimeout", {
      value: (id: number) => {
        activeTimeouts.delete(id);
      },
      configurable: true,
    });

    const fireWin = (type: string, event: unknown = {}) => {
      for (const fn of [...(winListeners.get(type) ?? [])]) fn(event);
    };
    const fireDoc = (type: string, event: unknown = {}) => {
      for (const fn of [...(docListeners.get(type) ?? [])]) fn(event);
    };

    try {
      initThreadNav();
      // Never registers a 1s polling setInterval.
      expect(intervalCalls).toBe(0);
      // Only the startup restore check (0ms) is queued; zero thread-viewed timers while hidden.
      expect(activeTimeouts.size).toBe(1);

      // Run the startup restore check -> registers pointerdown/keydown capture listeners.
      const [startupId, startupTask] = [...activeTimeouts.entries()][0]!;
      activeTimeouts.delete(startupId);
      startupTask.fn();
      expect(winListeners.get("pointerdown")?.size).toBe(1);
      expect(winListeners.get("keydown")?.size).toBe(1);

      // Trusted user input cancels restore and removes both capture listeners + retry timer.
      fireWin("pointerdown", { isTrusted: true });
      expect(winListeners.get("pointerdown")?.size ?? 0).toBe(0);
      expect(winListeners.get("keydown")?.size ?? 0).toBe(0);
      expect(activeTimeouts.size).toBe(0);

      // Navigating while blurred/hidden emits nothing and arms zero timers.
      fakeHistory.pushState(null, "", "/messages/t/111/");
      expect(emitted).toHaveLength(0);
      expect(activeTimeouts.size).toBe(0);

      // Focusing while visible on a thread emits immediately and arms one 5s recheck timeout.
      hidden = false;
      focused = true;
      fireWin("focus");
      expect(emitted).toEqual([
        { event: "chatpane:thread-viewed", payload: { thread_path: "/t/111/" } },
      ]);
      expect(activeTimeouts.size).toBe(1);

      // SPA pushState / replaceState / popstate report the new thread immediately.
      fakeHistory.pushState(null, "", "/messages/t/222/");
      expect(emitted.at(-1)).toEqual({
        event: "chatpane:thread-viewed",
        payload: { thread_path: "/t/222/" },
      });
      fakeHistory.replaceState(null, "", "/messages/t/333/");
      expect(emitted.at(-1)).toEqual({
        event: "chatpane:thread-viewed",
        payload: { thread_path: "/t/333/" },
      });
      pathname = "/messages/t/444/";
      fireWin("popstate");
      expect(emitted.at(-1)).toEqual({
        event: "chatpane:thread-viewed",
        payload: { thread_path: "/t/444/" },
      });

      // Blurring or hiding cancels the recheck timeout immediately (zero background wakeups).
      focused = false;
      fireWin("blur");
      expect(activeTimeouts.size).toBe(0);

      focused = true;
      fireWin("focus");
      expect(activeTimeouts.size).toBe(1);
      hidden = true;
      fireDoc("visibilitychange");
      expect(activeTimeouts.size).toBe(0);
    } finally {
      Object.defineProperty(globalThis, "window", { value: originalWindow, configurable: true });
      Object.defineProperty(globalThis, "document", {
        value: originalDocument,
        configurable: true,
      });
      Object.defineProperty(globalThis, "history", { value: originalHistory, configurable: true });
      Object.defineProperty(globalThis, "location", {
        value: originalLocation,
        configurable: true,
      });
      Object.defineProperty(globalThis, "sessionStorage", {
        value: originalSessionStorage,
        configurable: true,
      });
      Object.defineProperty(globalThis, "setInterval", {
        value: originalSetInterval,
        configurable: true,
      });
      Object.defineProperty(globalThis, "setTimeout", {
        value: originalSetTimeout,
        configurable: true,
      });
      Object.defineProperty(globalThis, "clearTimeout", {
        value: originalClearTimeout,
        configurable: true,
      });
    }
  });
});
