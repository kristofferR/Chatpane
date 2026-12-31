import { describe, expect, test } from "bun:test";
import { runInNewContext } from "node:vm";
import { buildSync } from "esbuild";
import { collectRelayStore, interceptRelayStore } from "./facebook-stores";

type Factory<T = unknown> = (...args: unknown[]) => T;
type Define = <T>(name: string, deps: string[], factory: Factory<T>) => Factory<T>;

function loader(preinstalled = false) {
  let define: Define;
  let assignments = 0;
  const page = {
    get __d() {
      return define;
    },
    set __d(value: Define) {
      assignments++;
      define = value;
    },
  };
  if (!preinstalled) interceptRelayStore(page);
  page.__d = (_name, _deps, factory) => factory;
  if (preinstalled) interceptRelayStore(page);
  return {
    page,
    get assignments() {
      return assignments;
    },
  };
}

class Store {
  constructor(
    readonly source: object,
    readonly options?: { gcReleaseBufferSize?: number },
  ) {}
  retain() {}
}

describe("RelayModernStore construction", () => {
  test("chains the existing loader and caps only explicit large buffers, including stub replay", () => {
    const runtime = loader();
    const { page } = runtime;
    expect(runtime.assignments).toBe(1);
    const factory: Factory = (_global, _require, _dynamic, _lazy, module, _exports) => {
      (module as { exports: unknown }).exports = Store;
    };
    expect(page.__d("Other", [], factory)).toBe(factory);
    const name = "relay-runtime/store/RelayModernStore";
    const stub = page.__d(name, [], factory);
    expect(stub.length).toBe(factory.length);
    page.__d = (_name, _deps, replay) => replay;
    expect(runtime.assignments).toBe(2);
    expect(page.__d(name, [], stub)).toBe(stub);
    const module = { exports: Store };
    stub({}, null, null, null, module, {});
    const Wrapped = module.exports;
    const source = {};
    const shared = Object.freeze({ gcReleaseBufferSize: 50, scheduler: () => {} });
    const store = new Wrapped(source, shared);
    expect(store).toBeInstanceOf(Store);
    expect(store.source).toBe(source);
    expect(store.options).toEqual({ ...shared, gcReleaseBufferSize: 10 });
    expect(shared.gcReleaseBufferSize).toBe(50);
    for (const size of [0, 1, 10, -1, 10.5, Infinity, NaN]) {
      const options = { gcReleaseBufferSize: size };
      expect(new Wrapped(source, options).options).toBe(options);
    }
    expect(new Wrapped(source).options).toBeUndefined();
  });

  test("supports seven-argument CommonJS factories on an already installed loader", () => {
    const { page } = loader(true);
    expect(page.__d.length).toBe(3);
    const module = { exports: Store };
    const factory = page.__d("RelayModernStore", [], (_a, _b, _c, _d, _e, m, _exports) => {
      (m as { exports: unknown }).exports = Store;
    });
    expect(factory.length).toBe(7);
    factory({}, null, null, null, null, module, {});
    expect(new module.exports({}, { gcReleaseBufferSize: 50 }).options?.gcReleaseBufferSize).toBe(
      10,
    );
  });

  test("wraps direct returns and lazy namespace exports once without eagerly reading them", () => {
    const { page } = loader();
    const direct = page.__d("RelayModernStore", [], () => Store)();
    expect(new direct({}, { gcReleaseBufferSize: 50 }).options?.gcReleaseBufferSize).toBe(10);
    expect(page.__d("RelayModernStore", [], () => direct)()).toBe(direct);
    expect(page.__d("RelayModernStore", [], () => ({ default: Store }))().default).toBe(direct);
    let reads = 0;
    const namespace = {
      current: Store,
      get default() {
        reads++;
        return this.current;
      },
    };
    const module = { exports: namespace };
    page.__d("RelayModernStore", [], () => {})({}, null, null, null, module, {});
    expect(reads).toBe(0);
    expect(namespace.default).toBe(direct);
    expect(namespace.default).toBe(direct);
    namespace.current = class AnotherStore extends Store {};
    expect(namespace.default).not.toBe(direct);
    expect(new namespace.default({}, { gcReleaseBufferSize: 50 })).toBeInstanceOf(
      namespace.current,
    );
  });

  test("keeps default exports, subclasses and unfamiliar options working", () => {
    const { page } = loader();
    const exports = { default: Store };
    page.__d("RelayModernStore", [], () => {
      exports.default = Store;
    })({}, null, null, null, null, { exports }, exports);
    class CustomStore extends exports.default {}
    const options = {
      get gcReleaseBufferSize(): number {
        throw new Error("unreadable");
      },
    };
    expect(new CustomStore({}, options).options).toBe(options);
    expect(new CustomStore({}, { gcReleaseBufferSize: 40 }).options?.gcReleaseBufferSize).toBe(10);
    const frozen = Object.freeze({ exports: Store });
    page.__d("RelayModernStore", [], () => {})({}, null, null, null, frozen, {}, () => {});
    expect(frozen.exports).toBe(Store);
  });
});

test("only delegates to Relay's own collector, preferring its hold-aware scheduler", () => {
  const calls: string[] = [];
  const store = {
    scheduleGC() {
      calls.push(this === store ? "schedule" : "wrong receiver");
    },
    gc() {
      calls.push("gc");
    },
    __gc() {
      calls.push("private");
    },
  };
  collectRelayStore((name) => {
    calls.push(name);
    return { default: { getStore: () => store } };
  });
  collectRelayStore(() => ({ getStore: () => ({ gc: store.gc }) }));
  collectRelayStore(() => ({ getStore: () => ({ __gc: store.__gc }) }));
  collectRelayStore(null);
  collectRelayStore(() => {
    throw new Error("missing");
  });
  collectRelayStore(() => ({
    getStore: () => ({
      gc: () => {
        throw new Error("changed");
      },
    }),
  }));
  expect(calls).toEqual(["CometRelayEnvironment", "schedule", "gc"]);
});

test("debounces thread changes, cools down, and cancels hidden work on return or page exit", () => {
  const bundle = buildSync({
    stdin: {
      contents:
        'import {initFacebookStores} from "../features/facebook-stores"; initFacebookStores();',
      resolveDir: import.meta.dir,
    },
    bundle: true,
    write: false,
  });
  const location = { pathname: "/login" };
  const document = Object.assign(new EventTarget(), { hidden: false, cookie: "c_user=1" });
  const history = {
    pushState(_: unknown, _title: string, path: string) {
      location.pathname = path;
    },
    replaceState() {},
  };
  let now = 0;
  let collections = 0;
  let id = 0;
  const timers = new Map<number, { callback: () => void; due: number }>();
  const window = Object.assign(new EventTarget(), {
    setTimeout(callback: () => void, delay: number) {
      timers.set(++id, { callback, due: now + delay });
      return id;
    },
    clearTimeout(key: number) {
      timers.delete(key);
    },
    require: () => ({ getStore: () => ({ gc: () => collections++ }) }),
  });
  let define: Define = (_name, _deps, factory) => factory;
  Object.defineProperty(window, "__d", {
    configurable: true,
    get: () => define,
    set: (next: Define) => {
      define = next;
    },
  });
  const visibility = (hidden: boolean) => {
    document.hidden = hidden;
    document.dispatchEvent(new Event("visibilitychange"));
  };
  runInNewContext(bundle.outputFiles[0]!.text, {
    location,
    document,
    history,
    window,
    performance: { now: () => now },
  });
  expect(timers.size).toBe(0);
  const registration = Reflect.get(window, "__d") as Define;
  const Wrapped = registration("RelayModernStore", [], () => Store)();
  expect(new Wrapped({}, { gcReleaseBufferSize: 50 }).options?.gcReleaseBufferSize).toBe(10);
  history.pushState(null, "", "/messages/t/2");
  now = 4_000;
  history.pushState(null, "", "/messages/t/3");
  now = 6_000;
  history.pushState(null, "", "/messages/t/3/");
  expect([...timers.values()].map((t) => t.due)).toEqual([14_000]);
  now = 14_000;
  timers.get(id)!.callback();
  timers.delete(id);
  expect(collections).toBe(1);
  visibility(true);
  expect(timers.get(id)?.due).toBe(74_000);
  visibility(false);
  expect(timers.size).toBe(0);
  now = 90_000;
  visibility(true);
  expect(timers.get(id)?.due).toBe(105_000);
  window.dispatchEvent(new Event("pagehide"));
  expect(timers.size).toBe(0);
});

// Opt in with `bun add --no-save --ignore-scripts relay-runtime@20.1.1`.
// Run in fresh processes with RELAY_BENCH=before and RELAY_BENCH=after:
// bun test inject/src/messenger/lib/facebook-stores.test.ts -t "JSC heap"
const mode = Bun.env.RELAY_BENCH;
if (mode === "before" || mode === "after") {
  test("JSC heap after 50 thread switches", async () => {
    const { heapStats } = await import("bun:jsc");
    const { READ_AHEAD } = await import("./read-ahead");
    const runtime = "relay-runtime";
    const { Store, RecordSource } = await import(runtime);
    const module = { exports: Store };
    if (mode === "after") {
      loader().page.__d(
        "relay-runtime/store/RelayModernStore",
        ["invariant"],
        (_a, _b, _c, _d, m, _exports, _invariant) => {
          (m as { exports: unknown }).exports = Store;
        },
      )({}, null, null, null, module, {}, () => {});
    }
    const source = new RecordSource();
    const store = new module.exports(source, {
      gcReleaseBufferSize: 50,
      gcScheduler: (run: () => void) => run(),
    });
    const node = {
      kind: "Operation",
      name: "Thread",
      selections: [{ kind: "LinkedField", name: "messages", plural: true, selections: [] }],
    };
    const message = (id: string) => ({
      __id: id,
      __typename: "Message",
      body: id.repeat(100).split("").join(""),
      reactions: Array.from({ length: 4 }, (_, actor) => ({ actor, timestamp: actor + 10000 })),
    });
    const streams = new Map<string, unknown>();
    streams.set("pending", message("pending"));
    let active: { dispose(): void } | undefined;
    for (let i = 0; i <= 50; i++) {
      const key = `thread-${i}`;
      const ids = Array.from({ length: 200 }, (_, j) => `${key}:${j}`);
      const messages = ids.map(message);
      streams.set(key, messages);
      for (const record of messages) source.set(record.__id, record);
      source.set(key, { __id: key, __typename: "Thread", messages: { __refs: ids } });
      const next = store.retain({
        request: { identifier: key, node: { operation: node } },
        root: { dataID: key, node, variables: {} },
      });
      streams.delete(key); // Provider drops consumed streams in both cases.
      active?.dispose();
      active = next;
    }
    const { chats, messages } = mode === "before" ? { chats: 6, messages: 20 } : READ_AHEAD;
    const hydrated = Array.from({ length: chats * messages }, (_, i) => message(`secure:${i}`));
    if (mode === "after") collectRelayStore(() => ({ getStore: () => store }));
    Bun.gc(true);
    const bytes = heapStats().heapSize;
    console.log({
      mode,
      bytes,
      records: source.size(),
      streams: streams.size,
      hydrated: hydrated.length,
    });
    expect(source.has("thread-50:199")).toBe(true);
    expect(source.has("thread-49:199")).toBe(true);
    expect(source.has("thread-0:0")).toBe(mode === "before");
    expect(streams.has("pending")).toBe(true);
    expect(hydrated.at(-1)?.body).toBeTruthy();
    active?.dispose();
  });
}
