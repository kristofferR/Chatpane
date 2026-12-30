import { beforeAll, describe, expect, test } from "bun:test";
import { runInNewContext } from "node:vm";
import { build } from "esbuild";
import {
  prunePreloadedThreads,
  READ_AHEAD,
  readAheadStartupDelay,
  readAheadWait,
  selectReadAheadThreads,
  shouldPreloadThread,
  type ThreadTypeUtil,
} from "./read-ahead";

const types: ThreadTypeUtil = {
  isMessengerOrE2EEInbox: (folder) => folder === "inbox",
  isOpenOrArmadilloFnFThread: (thread) => (thread as { fnf?: boolean }).fnf !== false,
  isArmadilloSecure: (type) => type === "secure",
};
const toId = (value: unknown) => {
  if (value == null) return null;
  if (Array.isArray(value)) return String(value[1]);
  return String(value);
};
const row = (threadKey: number, extra: Record<string, unknown> = {}) => ({
  threadKey,
  folderName: "inbox",
  threadType: "secure",
  authorityLevel: 80,
  lastActivityTimestampMs: threadKey * 1_000,
  ...extra,
});

describe("selectReadAheadThreads", () => {
  test("keeps confirmed encrypted inbox chats, newest first, with activity timestamps", () => {
    const picked = selectReadAheadThreads(
      [
        row(1, { lastActivityTimestampMs: [0, 5_000] }),
        row(2, { threadType: "plain" }),
        row(3, { folderName: "archived" }),
        row(4, { isDisappearingMode: true }),
        row(5, { authorityLevel: 20 }),
        row(6, { fnf: false }),
        row(7, { lastActivityTimestampMs: undefined }),
      ],
      types,
      toId,
      null,
    );
    expect(picked.map((thread) => thread.id)).toEqual(["1", "7"]);
    expect(picked[0]).toEqual({
      id: "1",
      threadKey: 1,
      authorityLevel: 80,
      lastActivityTimestampMs: 5_000,
    });
    expect(picked[1]?.lastActivityTimestampMs).toBeNull();
  });

  test("skips the open chat, duplicates and malformed rows, and stops at the limit", () => {
    const picked = selectReadAheadThreads(
      [null, row(1), row(2), row(2), row(3), row(4)],
      types,
      toId,
      "1",
      2,
    );
    expect(picked.map((thread) => thread.id)).toEqual(["2", "3"]);
  });
});

describe("read-ahead deduplication and startup backoff", () => {
  test("skips threads already preloaded at the same lastActivityTimestampMs", () => {
    const preloadedAt = new Map<string, number>([["1", 10_000]]);
    expect(shouldPreloadThread(preloadedAt, { id: "1", lastActivityTimestampMs: 10_000 })).toBe(
      false,
    );
    expect(shouldPreloadThread(preloadedAt, { id: "1", lastActivityTimestampMs: 12_000 })).toBe(
      true,
    );
    expect(shouldPreloadThread(preloadedAt, { id: "2", lastActivityTimestampMs: 10_000 })).toBe(
      true,
    );
    expect(shouldPreloadThread(preloadedAt, { id: "1", lastActivityTimestampMs: null })).toBe(true);
  });

  test("prunes preloaded timestamps outside the active top thread set", () => {
    const preloadedAt = new Map<string, number>([
      ["1", 1_000],
      ["2", 2_000],
      ["9", 9_000],
    ]);
    prunePreloadedThreads(preloadedAt, new Set(["1", "2"]));
    expect([...preloadedAt.entries()]).toEqual([
      ["1", 1_000],
      ["2", 2_000],
    ]);
  });

  test("backs off startup polling and stops after bounded attempts", () => {
    expect(readAheadStartupDelay(0)).toBe(1_000);
    expect(readAheadStartupDelay(1)).toBe(2_000);
    expect(readAheadStartupDelay(2)).toBe(4_000);
    expect(readAheadStartupDelay(5)).toBe(30_000);
    expect(readAheadStartupDelay(READ_AHEAD.startupMaxAttempts - 1)).toBe(30_000);
    expect(readAheadStartupDelay(READ_AHEAD.startupMaxAttempts)).toBeNull();
    expect(readAheadStartupDelay(-1)).toBeNull();
  });
});

describe("readAheadWait", () => {
  test("runs at once the first time, then keeps the minimum gap", () => {
    expect(readAheadWait(null, 1_000)).toBe(0);
    expect(readAheadWait(1_000, 6_000)).toBe(READ_AHEAD.minGapMs - 5_000);
    expect(readAheadWait(1_000, 1_000 + READ_AHEAD.minGapMs + 1)).toBe(0);
  });
});

describe("initReadAhead runtime behavior", () => {
  let bundleSource = "";

  beforeAll(async () => {
    const bundle = await build({
      stdin: {
        contents: `
          import { initReadAhead } from "../features/read-ahead";
          import { reportRateLimit, clearRateLimitOnRecovery } from "../features/rate-limit";
          globalThis.initReadAhead = initReadAhead;
          globalThis.limit = () => reportRateLimit("http-429", 1000);
          globalThis.recover = clearRateLimitOnRecovery;
        `,
        resolveDir: import.meta.dir,
      },
      bundle: true,
      write: false,
    });
    bundleSource = bundle.outputFiles[0]!.text;
  });

  function createRuntime(
    options: {
      pathname?: string;
      hidden?: boolean;
      hasRows?: boolean;
      deferFirstAsync?: boolean;
      deferPreload?: boolean;
      deferModules?: boolean;
      cookieStore?: boolean;
      loaderMissing?: boolean;
    } = {},
  ) {
    let now = 100_000;
    let nextTimer = 0;
    let hidden = options.hidden ?? false;
    let hasRows = options.hasRows ?? true;
    let loaderMissing = options.loaderMissing ?? false;
    let pathname = options.pathname ?? "/messages/t/999";
    const timeouts = new Map<number, { due: number; fn: () => void }>();
    let intervalCount = 0;
    const preloads: Array<{ threadKey: unknown; count: number }> = [];
    const diagCalls: Array<{ topic: string; detail: string }> = [];
    let threadSubscriber: (() => void) | null = null;
    let unsubscribed = 0;
    let subscriptions = 0;
    const pendingModules: Array<() => void> = [];
    const required: string[] = [];
    const cookieStore = options.cookieStore ? new EventTarget() : undefined;
    let finishPreload: (() => void) | undefined;
    const pendingLookups: Array<(value: unknown) => void> = [];
    const threadRows: Array<Record<string, unknown>> = [
      row(1, { lastActivityTimestampMs: 1_000 }),
      row(2, { lastActivityTimestampMs: 2_000 }),
    ];

    const windowEvents = new EventTarget();
    const documentEvents = new EventTarget();
    const setTimer = (fn: () => void, delay = 0) => {
      const id = ++nextTimer;
      timeouts.set(id, { due: now + Math.max(0, delay), fn });
      return id;
    };
    const clearTimer = (id: number) => {
      timeouts.delete(id);
    };

    const database = () => ({
      LSDatabaseSingleton: Promise.resolve({
        tables: {
          threads: { index: (name: string) => ({ index: name }) },
          mi_act_mapping_table: { table: "mi_act_mapping_table" },
        },
      }),
    });
    const modules: Record<string, unknown> = {
      Bootloader: {
        loadModules: (_names: string[], callback: () => void) => {
          if (options.deferModules) pendingModules.push(callback);
          else callback();
        },
      },
      ReQL: {
        fromTableDescending: (source: unknown) => ({
          source,
          take: (limit: number) => ({ source, limit }),
        }),
        fromTableAscending: (source: unknown) => ({
          source,
          getKeyRange: (key: unknown) => ({ source, key }),
          subscribe: (listener: () => void) => {
            subscriptions++;
            threadSubscriber = listener;
            return () => {
              unsubscribed++;
              threadSubscriber = null;
            };
          },
        }),
        toArrayAsync: async () => threadRows.map((entry) => ({ ...entry })),
        firstAsync: () =>
          options.deferFirstAsync
            ? new Promise((resolve) => {
                pendingLookups.push(resolve);
              })
            : Promise.resolve({ mapped: true }),
      },
      LSDatabaseSingleton: database(),
      LSMessagingThreadTypeUtil: types,
      I64: { to_string: toId },
      MAWPreloadSecureMessages: {
        preloadSecureMessages: async (_db: unknown, threadKey: unknown, count: number) => {
          preloads.push({ threadKey, count });
          if (options.deferPreload)
            await new Promise<void>((resolve) => {
              finishPreload = resolve;
            });
        },
      },
    };

    const win: Record<string, unknown> = {
      opener: null,
      cookieStore,
      addEventListener: windowEvents.addEventListener.bind(windowEvents),
      dispatchEvent: windowEvents.dispatchEvent.bind(windowEvents),
      setTimeout: setTimer,
      clearTimeout: clearTimer,
      setInterval: () => {
        intervalCount += 1;
        return ++nextTimer;
      },
      clearInterval: () => {},
      require: (name: string) => {
        required.push(name);
        return loaderMissing ? undefined : modules[name];
      },
      __TAURI_INTERNALS__: {
        invoke: (_cmd: string, args?: { payload?: { topic?: string; detail?: string } }) => {
          if (args?.payload?.topic) {
            diagCalls.push({ topic: args.payload.topic, detail: args.payload.detail ?? "" });
          }
          return Promise.resolve();
        },
      },
    };
    const doc = {
      get hidden() {
        return hidden;
      },
      cookie: "c_user=123",
      addEventListener: documentEvents.addEventListener.bind(documentEvents),
      dispatchEvent: documentEvents.dispatchEvent.bind(documentEvents),
      querySelectorAll: () =>
        hasRows
          ? [
              {
                getAttribute: () => "/messages/t/1",
                getBoundingClientRect: () => ({ width: 200, height: 50 }),
              },
            ]
          : [],
    };

    const historyObj = {
      pushState(_state: unknown, _title: string, url?: string | URL | null) {
        if (typeof url === "string") pathname = url;
      },
      replaceState(_state: unknown, _title: string, url?: string | URL | null) {
        if (typeof url === "string") pathname = url;
      },
    };

    const context: Record<string, unknown> = {
      window: win,
      document: doc,
      history: historyObj,
      location: {
        get pathname() {
          return pathname;
        },
        get href() {
          return `https://www.facebook.com${pathname}`;
        },
      },
      navigator: { onLine: true },
      localStorage: {
        getItem: () => null,
        setItem: () => {},
        removeItem: () => {},
      },
      Date: class extends Date {
        static override now() {
          return now;
        }
      },
      performance: { now: () => now },
      setTimeout: setTimer,
      clearTimeout: clearTimer,
      Event,
      CustomEvent,
      AbortController,
      Promise,
    };
    context.globalThis = context;
    runInNewContext(bundleSource, context);
    (context.initReadAhead as () => void)();

    const flush = async () => {
      for (let i = 0; i < 20; i += 1) await Promise.resolve();
    };
    const advance = async (ms: number) => {
      const target = now + ms;
      await flush();
      while (true) {
        let nextId: number | null = null;
        let nextDue = Number.POSITIVE_INFINITY;
        for (const [id, task] of timeouts) {
          if (task.due <= target && task.due < nextDue) {
            nextDue = task.due;
            nextId = id;
          }
        }
        if (nextId === null) break;
        const task = timeouts.get(nextId)!;
        timeouts.delete(nextId);
        now = task.due;
        task.fn();
        await flush();
      }
      now = target;
      await flush();
    };

    return {
      preloads,
      diagCalls,
      threadRows,
      required,
      pendingModules,
      limit: context.limit as () => void,
      recover: context.recover as () => boolean,
      restoreLoader() {
        loaderMissing = false;
      },
      switchAccount(id = "456") {
        doc.cookie = id ? `c_user=${id}` : "";
      },
      replaceDatabase() {
        modules.LSDatabaseSingleton = database();
      },
      setPageUser(user: { ACCOUNT_ID?: string; USER_ID?: string }) {
        modules.CurrentUserInitialData = user;
      },
      cookieChange(name: string, deleted = false) {
        cookieStore?.dispatchEvent(
          Object.assign(new Event("change"), {
            changed: deleted ? [] : [{ name }],
            deleted: deleted ? [{ name }] : [],
          }),
        );
      },
      get subscriptions() {
        return subscriptions;
      },
      get unsubscribed() {
        return unsubscribed;
      },
      finishPreload() {
        finishPreload?.();
      },
      leave() {
        windowEvents.dispatchEvent(new Event("pagehide"));
      },
      restore() {
        windowEvents.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
      },
      get intervalCount() {
        return intervalCount;
      },
      get pendingTimeouts() {
        return timeouts.size;
      },
      setHidden(value: boolean) {
        hidden = value;
        documentEvents.dispatchEvent(new Event("visibilitychange"));
      },
      setHasRows(value: boolean) {
        hasRows = value;
      },
      setPathname(value: string) {
        pathname = value;
      },
      pushState(nextPath: string) {
        historyObj.pushState(null, "", nextPath);
      },
      replaceState(nextPath: string) {
        historyObj.replaceState(null, "", nextPath);
      },
      popstate(nextPath: string) {
        pathname = nextPath;
        windowEvents.dispatchEvent(new Event("popstate"));
      },
      async resolveNextLookup(value: unknown = { mapped: true }) {
        const next = pendingLookups.shift();
        next?.(value);
        await flush();
      },
      get pendingLookupCount() {
        return pendingLookups.length;
      },
      focus() {
        windowEvents.dispatchEvent(new Event("focus"));
      },
      blur() {
        windowEvents.dispatchEvent(new Event("blur"));
      },
      emitThreadChange() {
        threadSubscriber?.();
      },
      advance,
    };
  }

  test("hydrates only the four newest eligible chats, 15 messages each", async () => {
    const rt = createRuntime();
    // ReQL's fromTableDescending(lastActivityTimestampMs) returns newest first.
    rt.threadRows.splice(0, rt.threadRows.length, row(6), row(5), row(4), row(3), row(2), row(1));
    await rt.advance(10_000);
    expect(rt.preloads).toEqual([6, 5, 4, 3].map((threadKey) => ({ threadKey, count: 15 })));
  });

  test("a new account waits for a fresh database, then gets fresh timestamps and cooldown", async () => {
    const rt = createRuntime();
    await rt.advance(9_000);
    rt.switchAccount();
    rt.focus();
    expect(rt.unsubscribed).toBe(1);
    await rt.advance(10_000);
    expect(rt.subscriptions).toBe(1);
    expect(rt.preloads).toHaveLength(2);
    rt.replaceDatabase();
    await rt.advance(8_000 + READ_AHEAD.chatGapMs);
    expect(rt.subscriptions).toBe(2);
    expect(rt.preloads.map((p) => p.threadKey)).toEqual([1, 2, 1, 2]);
    rt.threadRows[0]!.lastActivityTimestampMs = 9_000;
    rt.emitThreadChange();
    await rt.advance(21_000);
    expect(rt.preloads).toHaveLength(5);
  });

  test("an account switch before the first database read waits for a fresh document", async () => {
    const rt = createRuntime({ hidden: true });
    rt.switchAccount("456");
    rt.setHidden(false);
    await rt.advance(60_000);
    expect(rt.subscriptions).toBe(0);
    expect(rt.preloads).toHaveLength(0);
    expect(rt.pendingTimeouts).toBe(0);

    // Even if page identity changes in place, the old document's singleton owner
    // remains unverified until a fresh document loads.
    rt.setPageUser({ ACCOUNT_ID: "456", USER_ID: "456" });
    rt.focus();
    await rt.advance(10_000);
    expect(rt.subscriptions).toBe(0);
    expect(rt.preloads).toHaveLength(0);
    expect(rt.pendingTimeouts).toBe(0);

    // Same-document route entry into Messenger also refuses to activate.
    rt.pushState("/login");
    rt.pushState("/messages/t/999");
    await rt.advance(10_000);
    expect(rt.subscriptions).toBe(0);
    expect(rt.preloads).toHaveLength(0);
    expect(rt.pendingTimeouts).toBe(0);

    // Returning to an already-known account after an unobserved intermediate
    // account switch also refuses to subscribe until a fresh document loads.
    const returning = createRuntime();
    await returning.advance(9_000);
    expect(returning.subscriptions).toBe(1);
    returning.setHidden(true);
    returning.switchAccount("456");
    returning.setHidden(false);
    returning.switchAccount("123");
    returning.pushState("/login");
    returning.pushState("/messages/t/999");
    await returning.advance(10_000);
    expect(returning.subscriptions).toBe(1);
    expect(returning.pendingTimeouts).toBe(0);
  });

  test("rejects stale page identity when subscribing and after a pending lookup", async () => {
    const rt = createRuntime();
    rt.setPageUser({ ACCOUNT_ID: "456", USER_ID: "123" });
    await rt.advance(9_000);
    expect(rt.subscriptions).toBe(0);
    expect(rt.preloads).toHaveLength(0);
    rt.setPageUser({ ACCOUNT_ID: "0", USER_ID: "123" });
    await rt.advance(10_000);
    expect(rt.subscriptions).toBe(1);
    expect(rt.preloads).toHaveLength(2);

    const pending = createRuntime({ deferFirstAsync: true });
    await pending.advance(8_000);
    pending.setPageUser({ USER_ID: "456" });
    await pending.resolveNextLookup();
    expect(pending.preloads).toHaveLength(0);
  });

  test("a hidden thread callback releases the old account even without Cookie Store", async () => {
    const rt = createRuntime();
    await rt.advance(1);
    rt.setHidden(true);
    rt.switchAccount();
    rt.emitThreadChange();
    expect(rt.unsubscribed).toBe(1);
    expect(rt.pendingTimeouts).toBe(0);
  });

  test("Cookie Store observes account changes and deletions while hidden and after page restore", async () => {
    const rt = createRuntime({ cookieStore: true });
    await rt.advance(1);
    rt.setHidden(true);
    rt.switchAccount();
    rt.cookieChange("unrelated");
    expect(rt.unsubscribed).toBe(0);
    rt.cookieChange("c_user");
    expect(rt.unsubscribed).toBe(1);
    expect(rt.pendingTimeouts).toBe(0);
    rt.leave();
    rt.replaceDatabase();
    rt.restore();
    rt.setHidden(false);
    await rt.advance(2_000);
    expect(rt.subscriptions).toBe(2);
    rt.switchAccount("");
    rt.cookieChange("c_user", true);
    expect(rt.unsubscribed).toBe(2);
    expect(rt.pendingTimeouts).toBe(0);
  });

  test("pagehide cancels startup and round Bootloader waits and ignores late callbacks", async () => {
    const rt = createRuntime({ deferModules: true });
    await rt.advance(8_000);
    expect(rt.pendingModules).toHaveLength(2);
    rt.leave();
    expect(rt.pendingTimeouts).toBe(0);
    rt.required.length = 0;
    for (const callback of rt.pendingModules) callback();
    await rt.advance(20_000);
    expect(rt.required).toEqual([]);
    expect(rt.pendingTimeouts).toBe(0);
    expect(rt.diagCalls).toEqual([]);
  });

  test("leaving cancels an in-flight preload timeout and discards late callbacks", async () => {
    const rt = createRuntime({ deferPreload: true });
    await rt.advance(8_000);
    expect(rt.preloads).toHaveLength(1);
    rt.leave();
    expect(rt.unsubscribed).toBe(1);
    expect(rt.pendingTimeouts).toBe(0);
    rt.finishPreload();
    rt.focus();
    await rt.advance(60_000);
    expect(rt.preloads).toHaveLength(1);
    expect(rt.pendingTimeouts).toBe(0);
  });

  test("deduplicates unchanged threads, skips hidden rounds, and removes interval/blur churn", async () => {
    const rt = createRuntime();
    expect(rt.intervalCount).toBe(0);

    // Initial startup preload runs once for both threads with bounded message count.
    await rt.advance(9_000);
    expect(rt.preloads).toEqual([
      { threadKey: 1, count: READ_AHEAD.messages },
      { threadKey: 2, count: READ_AHEAD.messages },
    ]);
    expect(rt.diagCalls).toEqual([]);

    // Blurring does not trigger another round.
    rt.blur();
    await rt.advance(60_000);
    expect(rt.preloads).toHaveLength(2);

    // Focusing or thread writes without timestamp changes do not re-preload.
    rt.focus();
    await rt.advance(30_000);
    rt.emitThreadChange();
    await rt.advance(30_000);
    expect(rt.preloads).toHaveLength(2);

    // Hidden thread writes do not schedule or preload until visible again.
    rt.threadRows[0]!.lastActivityTimestampMs = 5_000;
    rt.setHidden(true);
    rt.emitThreadChange();
    expect(rt.pendingTimeouts).toBe(0);
    await rt.advance(60_000);
    expect(rt.preloads).toHaveLength(2);

    // Becoming visible preloads only the updated thread (thread 1), not unchanged thread 2.
    rt.setHidden(false);
    await rt.advance(5_000);
    expect(rt.preloads).toEqual([
      { threadKey: 1, count: READ_AHEAD.messages },
      { threadKey: 2, count: READ_AHEAD.messages },
      { threadKey: 1, count: READ_AHEAD.messages },
    ]);
  });

  test("does not poll on login pages and stops startup backoff when chat rows never mount", async () => {
    const login = createRuntime({ pathname: "/login", hasRows: false });
    expect(login.intervalCount).toBe(0);
    expect(login.pendingTimeouts).toBe(0);

    const empty = createRuntime({ pathname: "/messages/", hasRows: false });
    expect(empty.intervalCount).toBe(0);
    expect(empty.pendingTimeouts).toBe(1);
    await empty.advance(600_000);
    expect(empty.pendingTimeouts).toBe(0);

    // Same-Messenger-route pushState/replaceState after backoff exhaustion does not restart polling.
    empty.pushState("/messages/t/42");
    empty.replaceState("/messages/t/43");
    expect(empty.pendingTimeouts).toBe(0);

    // Leaving Messenger and re-entering rearms the bounded startup check.
    empty.pushState("/login");
    empty.pushState("/messages/");
    expect(empty.pendingTimeouts).toBe(1);
  });

  test("rechecks visibility and open thread immediately after a deferred mapping lookup", async () => {
    // Hiding while firstAsync is pending aborts before calling preloadSecureMessages.
    const hiddenRace = createRuntime({ deferFirstAsync: true });
    await hiddenRace.advance(8_500);
    expect(hiddenRace.pendingLookupCount).toBe(1);
    hiddenRace.setHidden(true);
    await hiddenRace.resolveNextLookup({ mapped: true });
    expect(hiddenRace.preloads).toEqual([]);

    // Opening that thread while firstAsync is pending aborts before calling preloadSecureMessages.
    const openRace = createRuntime({ deferFirstAsync: true });
    await openRace.advance(8_500);
    expect(openRace.pendingLookupCount).toBe(1);
    openRace.setPathname("/messages/t/1");
    await openRace.resolveNextLookup({ mapped: true });
    expect(openRace.preloads).toEqual([]);
    await openRace.resolveNextLookup();
    expect(openRace.preloads).toEqual([{ threadKey: 2, count: READ_AHEAD.messages }]);

    const switched = createRuntime({ deferFirstAsync: true });
    await switched.advance(8_500);
    switched.switchAccount();
    await switched.resolveNextLookup();
    expect(switched.preloads).toEqual([]);
    expect(switched.pendingLookupCount).toBe(0);
  });

  test("coalesces changes during a long round and honors the gap between starts", async () => {
    const rt = createRuntime({ deferFirstAsync: true });
    await rt.advance(8_000);
    rt.threadRows[0]!.lastActivityTimestampMs = 5_000;
    rt.emitThreadChange();
    await rt.advance(READ_AHEAD.minGapMs + 1);
    expect(rt.pendingLookupCount).toBe(1);
    await rt.resolveNextLookup();
    await rt.advance(READ_AHEAD.chatGapMs);
    await rt.resolveNextLookup();
    await rt.advance(5_000);
    expect(rt.pendingLookupCount).toBe(1);
    await rt.resolveNextLookup();
    expect(rt.preloads.map((p) => p.threadKey)).toEqual([1, 2, 1]);
    expect(rt.pendingTimeouts).toBe(0);
  });

  test("catches up after rate-limit recovery and Messenger re-entry without further writes", async () => {
    const rt = createRuntime();
    await rt.advance(30_000);
    rt.limit();
    rt.threadRows[0]!.lastActivityTimestampMs = 5_000;
    rt.emitThreadChange();
    await rt.advance(10_000);
    expect(rt.preloads).toHaveLength(2);
    expect(rt.recover()).toBe(true);
    await rt.advance(5_000);
    expect(rt.preloads.map((p) => p.threadKey)).toEqual([1, 2, 1]);
    rt.pushState("/login");
    rt.threadRows[1]!.lastActivityTimestampMs = 6_000;
    rt.emitThreadChange();
    await rt.advance(30_000);
    expect(rt.preloads).toHaveLength(3);
    rt.replaceState("/messages/");
    await rt.advance(5_000);
    expect(rt.preloads.map((p) => p.threadKey)).toEqual([1, 2, 1, 2]);
  });

  test("retries a missing loader with bounded backoff and subscribes once available", async () => {
    const rt = createRuntime({ loaderMissing: true });
    await rt.advance(10_000);
    rt.restoreLoader();
    await rt.advance(60_000);
    expect(rt.preloads).toHaveLength(2);
    rt.threadRows[1]!.lastActivityTimestampMs = 6_000;
    rt.emitThreadChange();
    await rt.advance(30_000);
    expect(rt.preloads.map((p) => p.threadKey)).toEqual([1, 2, 2]);
    const missing = createRuntime({ loaderMissing: true });
    await missing.advance(600_000);
    expect(missing.pendingTimeouts).toBe(0);
  });

  test("starts read-ahead after same-document navigation onto a Messenger route", async () => {
    const spa = createRuntime({ pathname: "/login", hasRows: false });
    expect(spa.pendingTimeouts).toBe(0);

    spa.setHasRows(true);
    spa.pushState("/messages/t/999");
    await spa.advance(9_000);
    expect(spa.preloads).toEqual([
      { threadKey: 1, count: READ_AHEAD.messages },
      { threadKey: 2, count: READ_AHEAD.messages },
    ]);

    const viaPopstate = createRuntime({ pathname: "/login", hasRows: false });
    expect(viaPopstate.pendingTimeouts).toBe(0);
    viaPopstate.setHasRows(true);
    viaPopstate.popstate("/messages/t/999");
    await viaPopstate.advance(9_000);
    expect(viaPopstate.preloads).toHaveLength(2);
  });
});
