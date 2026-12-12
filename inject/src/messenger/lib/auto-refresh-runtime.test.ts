import { expect, test } from "bun:test";
import { runInNewContext } from "node:vm";
import { build } from "esbuild";

test("native heartbeats keep hidden-worker verification fresh without page interval ticks", async () => {
  const bundle = await build({
    stdin: {
      contents: `import { initAutoRefresh } from "../features/auto-refresh";
        globalThis.init = initAutoRefresh;`,
      resolveDir: import.meta.dir,
    },
    bundle: true,
    write: false,
  });
  let now = 0;
  let deliverState = true;
  let requests = 0;
  let intervalRegistrations = 0;
  let intervalTick: (() => void) | undefined;
  let cookieReads = 0;
  let account = "123";
  let nextTimer = 0;
  const timers = new Map<number, { due: number; run: () => void }>();
  const reports: string[] = [];
  const pingIds: (number | undefined)[] = [];
  const listeners = new Set<(connected: boolean) => void>();
  const schedule = (run: () => void, delay: number) => {
    const id = ++nextTimer;
    timers.set(id, { due: now + delay, run });
    return id;
  };
  const cancel = (id: number) => timers.delete(id);
  const modules: Record<string, unknown> = {
    WACommsConnectionState: {
      WACommsConnectionState: {
        isConnected: () => true,
        onSet: (listener: (connected: boolean) => void) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
      },
    },
    MAWWaitForBackendSetup: {
      isBackendSetupSettled: () => true,
      isBackendSetupSuccessful: () => true,
      getCurrentWorkerID: () => "worker-1",
    },
    MAWBridgeSendAndReceive: {
      sendAndReceive: async () => {
        requests++;
        if (deliverState) for (const listener of listeners) listener(true);
      },
    },
  };
  const window = Object.assign(new EventTarget(), {
    WebSocket: class extends EventTarget {},
    __CHATPANE_HEARTBEAT_ID__: 42,
    __chatpaneHeartbeat: undefined as Window["__chatpaneHeartbeat"],
    __TAURI_INTERNALS__: {
      invoke: async (
        _cmd: string,
        args?: { event?: string; payload?: { realtime?: string; ping_id?: number } },
      ) => {
        if (args?.event === "chatpane:webview-heartbeat") {
          reports.push(args.payload!.realtime!);
          pingIds.push(args.payload!.ping_id);
        }
      },
    },
    require: (name: string) => modules[name],
    setTimeout: schedule,
    clearTimeout: cancel,
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => {},
  });
  const context: { init?: () => void } = {};
  runInNewContext(bundle.outputFiles[0]!.text, {
    window,
    document: Object.defineProperty(
      Object.assign(new EventTarget(), {
        hidden: true,
        readyState: "complete",
        hasFocus: () => false,
        getElementById: () => null,
        querySelectorAll: () => [],
        getElementsByTagName: () => [],
      }),
      "cookie",
      {
        get() {
          cookieReads++;
          return `c_user=${account}`;
        },
      },
    ),
    navigator: { onLine: true, platform: "Linux", userAgent: "" },
    localStorage: { getItem: () => null, setItem: () => {} },
    location: { pathname: "/messages/", href: "https://www.facebook.com/messages/" },
    performance: { timeOrigin: 0, now: () => now },
    Date: { now: () => now },
    HTMLImageElement: class {},
    URL,
    setTimeout: schedule,
    clearTimeout: cancel,
    setInterval: (tick: () => void) => {
      intervalTick = tick;
      return ++intervalRegistrations;
    },
    globalThis: context,
  });
  context.init!();
  const flush = async () => {
    for (let i = 0; i < 24; i++) await Promise.resolve();
  };
  const heartbeat = async (id = 42) => {
    window.__chatpaneHeartbeat!(id, 73);
    await flush();
  };
  const advance = async (ms: number) => {
    now += ms;
    for (const [id, timer] of [...timers]) {
      if (timer.due <= now) {
        timers.delete(id);
        timer.run();
      }
    }
    await flush();
  };
  await heartbeat(41);
  expect(requests).toBe(0);
  expect(pingIds).toEqual([undefined]);
  await heartbeat();
  expect(pingIds).toEqual([undefined, 73]);
  expect(requests).toBe(1);
  // Only native pings run: a full minute of health must survive hidden-page
  // interval suspension without accepting a cached connected boolean.
  for (let i = 0; i < 13; i++) {
    await advance(5_000);
    await heartbeat();
    expect(reports.at(-1)).toBe("ok");
  }
  expect(intervalRegistrations).toBe(1);
  const baseline = cookieReads;
  for (let i = 0; i < 8; i++) {
    await advance(5_000);
    intervalTick!();
    await flush();
    await heartbeat();
    expect(reports.at(-1)).toBe("ok");
  }
  expect(cookieReads).toBe(baseline);

  deliverState = false;
  await advance(5_000);
  await heartbeat();
  await advance(15_000);
  await heartbeat();
  expect(reports.at(-1)).toBe("pending");

  // Returning to "ok" resets native escalation. Confirm the account first, even
  // without a navigation, cookieStore event, or worker change.
  deliverState = true;
  await advance(8_000);
  await heartbeat();
  const pendingReads = cookieReads;
  account = "456";
  await heartbeat();
  expect(cookieReads).toBeGreaterThan(pendingReads);
  expect(reports.at(-1)).toBe("pending");
});
