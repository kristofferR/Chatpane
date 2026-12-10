import { beforeAll, expect, test } from "bun:test";
import { runInNewContext } from "node:vm";
import { build } from "esbuild";
import type {
  monitorRealtimeHealth,
  scheduledSendConnectionReady,
} from "../features/realtime-health";
import { nativeRealtimeStatus } from "./auto-refresh";
import {
  REALTIME_CONNECT_GRACE_MS,
  REALTIME_NEVER_CONNECTED_MS,
  RealtimeRecoveryTracker,
} from "./realtime-health";

let source: string;
beforeAll(async () => {
  const bundle = await build({
    stdin: {
      contents: `import { monitorRealtimeHealth, scheduledSendConnectionReady } from "../features/realtime-health";
        globalThis.monitor = monitorRealtimeHealth;
        globalThis.scheduledSendConnectionReady = scheduledSendConnectionReady;`,
      resolveDir: import.meta.dir,
    },
    bundle: true,
    write: false,
  });
  source = bundle.outputFiles[0]!.text;
});

test("successful worker probes cannot cancel recovery for a disconnected encrypted transport", async () => {
  let now = 100_000;
  let connected: unknown = true;
  let probes = 0;
  let moduleAvailable = true;
  let setupFailed = false;
  let setupReady = false;
  let setupInProgress = false;
  let setupModuleAvailable = true;
  let bridgeAvailable = true;
  const storage = new Map<string, string>();
  const createMonitor = (account = "123") => {
    const tracker = new RealtimeRecoveryTracker(now);
    class Socket extends EventTarget {}
    const listeners = new Set<(value: unknown) => void>();
    const connection = {
      isConnected: () => connected,
      onSet: (listener: (value: unknown) => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    };
    const window = {
      WebSocket: Socket,
      require(name: string) {
        if (name === "MAWWaitForBackendSetup") {
          if (!setupModuleAvailable) return undefined;
          return {
            isBackendSetupSettled: () => setupFailed || setupReady,
            isBackendSetupSuccessful: () => !setupFailed,
            isBackendSetupInProgress: () => setupInProgress,
            getCurrentWorkerID: () => "worker",
          };
        }
        if (name === "WACommsConnectionState") {
          if (!moduleAvailable) throw new Error("module unavailable");
          return { WACommsConnectionState: connection };
        }
        if (name === "MAWBridgeSendAndReceive") {
          if (!bridgeAvailable) return null;
          return {
            sendAndReceive: async (_namespace: string, route: string) => {
              probes += 1;
              if (route === "resendWorkerStateManagerValuesToMainThread") {
                for (const listener of listeners) listener(connected);
              }
              return true;
            },
          };
        }
        throw new Error("unexpected module");
      },
    };
    const context: { monitor?: typeof monitorRealtimeHealth } = {};
    runInNewContext(source, {
      window,
      document: { cookie: `c_user=${account}` },
      localStorage: {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => storage.set(key, value),
      },
      location: { href: "https://www.facebook.com/messages/" },
      URL,
      Date: { now: () => now },
      performance: { now: () => now },
      setTimeout,
      clearTimeout,
      globalThis: context,
    });
    const monitor = context.monitor!({
      onHealthy: (source) => tracker.healthy(source, now),
      onStale: (source) => tracker.stale(source),
      onUnknown: (source) => tracker.withdraw(source),
    });
    const socket = Reflect.construct(window.WebSocket, [
      "wss://edge-chat.facebook.com/chat",
    ]) as Socket;
    socket.dispatchEvent(new Event("open"));
    return {
      tracker,
      nativeStatus: () =>
        nativeRealtimeStatus(tracker.status(now), monitor.isRecoveryHealthy(), true, false),
      isVerifiedHealthy: monitor.isVerifiedHealthy,
      isRecoveryHealthy: monitor.isRecoveryHealthy,
      check: async () => {
        socket.dispatchEvent(new Event("message"));
        monitor.check();
        await new Promise<void>((resolve) => setImmediate(resolve));
      },
    };
  };
  // Socket-only deployments can restore recovery budgets without worker APIs.
  bridgeAvailable = moduleAvailable = setupModuleAvailable = false;
  const fallback = createMonitor("2000");
  await fallback.check();
  expect(fallback.isVerifiedHealthy()).toBe(false);
  expect(fallback.isRecoveryHealthy()).toBe(true);
  expect(fallback.nativeStatus()).toBe("ok");
  now += REALTIME_NEVER_CONNECTED_MS;
  expect(fallback.isRecoveryHealthy()).toBe(false);
  await fallback.check();
  expect(fallback.nativeStatus()).toBe("ok");
  // Once an encrypted worker appears, page traffic cannot replace its proof,
  // even if those private APIs subsequently disappear.
  setupModuleAvailable = setupInProgress = true;
  await fallback.check();
  expect(fallback.nativeStatus()).toBe("pending");
  setupModuleAvailable = setupInProgress = false;
  await fallback.check();
  expect(fallback.isRecoveryHealthy()).toBe(false);
  expect(fallback.nativeStatus()).toBe("pending");
  const otherAccount = createMonitor("2001");
  await otherAccount.check();
  expect(otherAccount.nativeStatus()).toBe("ok");
  bridgeAvailable = moduleAvailable = setupModuleAvailable = true;
  let { tracker, check } = createMonitor();
  await check();
  expect(tracker.status(now)).toBe("ok");
  connected = false;
  await check();
  now += REALTIME_CONNECT_GRACE_MS - 1;
  await check();
  expect(tracker.needsRecovery(now)).toBe(false);
  now += 1;
  await check();
  expect(probes).toBe(4);
  expect(tracker.status(now)).toBe("stale");
  connected = true;
  await check();
  expect(tracker.status(now)).toBe("ok");
  connected = false;
  await check();
  now += REALTIME_CONNECT_GRACE_MS;
  await check();
  expect(tracker.status(now)).toBe("stale");
  // Missing or changed APIs cannot clear a confirmed encrypted disconnect.
  moduleAvailable = false;
  await check();
  expect(tracker.status(now)).toBe("stale");
  moduleAvailable = true;
  connected = "false";
  now += REALTIME_CONNECT_GRACE_MS;
  await check();
  expect(tracker.status(now)).toBe("stale");
  connected = true;
  await check();
  expect(tracker.status(now)).toBe("ok");
  // A recovery reload must not forget that encrypted sync is expected.
  connected = false;
  ({ tracker, check } = createMonitor());
  await check();
  now += REALTIME_NEVER_CONNECTED_MS - 1;
  await check();
  expect(tracker.needsRecovery(now)).toBe(false);
  now += 1;
  await check();
  expect(tracker.status(now)).toBe("stale");
  ({ tracker, check } = createMonitor());
  await check();
  now += REALTIME_NEVER_CONNECTED_MS;
  await check();
  expect(tracker.status(now)).toBe("stale");
  // Connection history must not arm an uninitialized worker in another account.
  ({ tracker, check } = createMonitor("456"));
  await check();
  now += REALTIME_NEVER_CONNECTED_MS;
  await check();
  expect(tracker.status(now)).toBe("ok");
  // An explicit failed bootstrap is authoritative even without connection
  // history; unrelated MQTT traffic must not hide this first-start failure.
  setupFailed = true;
  await check();
  expect(tracker.status(now)).toBe("stale");
  // A successful first bootstrap is not proof its encrypted socket opened.
  setupFailed = false;
  setupReady = true;
  const fresh = createMonitor("789");
  await fresh.check();
  expect(fresh.isVerifiedHealthy()).toBe(false);
  now += REALTIME_NEVER_CONNECTED_MS;
  await fresh.check();
  expect(fresh.tracker.status(now)).toBe("stale");
  connected = true;
  await fresh.check();
  expect(fresh.isVerifiedHealthy()).toBe(true);
  expect(fresh.nativeStatus()).toBe("ok");
  now += REALTIME_CONNECT_GRACE_MS;
  expect(fresh.isVerifiedHealthy()).toBe(false);
  await fresh.check();
  expect(fresh.isVerifiedHealthy()).toBe(true);
  // A missing private API can fall back for observation, but must not refill
  // a recovery budget as if the encrypted connection had been verified.
  moduleAvailable = false;
  await fresh.check();
  expect(fresh.isVerifiedHealthy()).toBe(false);
  moduleAvailable = true;
  connected = false;
  await fresh.check();
  expect(fresh.isVerifiedHealthy()).toBe(false);

  // An actual bootstrap has a deadline independent of both page traffic and
  // whether the worker has published its bridge/connection-state modules yet.
  setupReady = false;
  setupInProgress = true;
  for (const missingApis of [false, true]) {
    bridgeAvailable = moduleAvailable = !missingApis;
    const starting = createMonitor(missingApis ? "1001" : "1000");
    await starting.check();
    now += REALTIME_NEVER_CONNECTED_MS - 1;
    await starting.check();
    expect(starting.tracker.status(now)).toBe("ok");
    expect(starting.nativeStatus()).toBe("pending");
    now += 1;
    await starting.check();
    expect(starting.tracker.status(now)).toBe("stale");
    expect(starting.nativeStatus()).toBe("stale");
    expect(starting.isVerifiedHealthy()).toBe(false);
  }
  for (const missingSetupModule of [false, true]) {
    setupReady = false;
    setupInProgress = setupModuleAvailable = true;
    const starting = createMonitor(missingSetupModule ? "1003" : "1002");
    await starting.check();
    now += 45_000;
    setupModuleAvailable = !missingSetupModule;
    setupInProgress = false;
    await starting.check();
    now += 44_999;
    await starting.check();
    expect(starting.tracker.status(now)).toBe("ok");
    now += 1;
    await starting.check();
    expect(starting.tracker.status(now)).toBe("stale");
    setupModuleAvailable = setupInProgress = true;
    await starting.check();
    expect(starting.tracker.status(now)).toBe("stale");
    setupReady = true;
    setupInProgress = false;
    await starting.check();
    expect(starting.tracker.status(now)).toBe("ok");
  }
});

function stateProbeFixture(
  initialAccount: string | null = "123",
  options: { withCookieStore?: boolean } = {},
) {
  let now = 0;
  let account: string | null = initialAccount;
  let cookieReads = 0;
  let href = "https://www.facebook.com/messages/";
  let id = "worker-1";
  let cached: unknown = true;
  let mode: "normal" | "drop" | "after-reply" | "missing" | "pending" = "normal";
  let nextTimer = 0;
  let complete: ((value?: unknown) => void) | undefined;
  let reject: ((error: unknown) => void) | undefined;
  const timers = new Map<number, { due: number; run: () => void }>();
  const listeners = new Set<(value: unknown) => void>();
  const requests: string[] = [];
  const storage = new Map<string, string>();
  const docEvents = new EventTarget();
  const winEvents = new EventTarget();
  const cookieStore = options.withCookieStore === false ? undefined : new EventTarget();
  let identityChanges = 0;
  const tracker = new RealtimeRecoveryTracker(now);
  const schedule = (run: () => void, delay: number) => {
    const timer = ++nextTimer;
    timers.set(timer, { due: now + delay, run });
    return timer;
  };
  const deliver = (value: unknown) => {
    cached = value;
    for (const listener of listeners) listener(value);
  };
  const connection = {
    isConnected: () => cached,
    onSet: (listener: (value: unknown) => void) => {
      listener(cached);
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const modules: Record<string, unknown> = {
    WACommsConnectionState: { WACommsConnectionState: connection },
    MAWWaitForBackendSetup: {
      isBackendSetupSettled: () => true,
      isBackendSetupSuccessful: () => true,
      getCurrentWorkerID: () => id,
    },
    MAWBridgeSendAndReceive: {
      sendAndReceive: async (_namespace: string, route: string) => {
        requests.push(route);
        if (route === "getWorkerHeartbeat") return true;
        if (mode === "normal") deliver(cached);
        else if (mode === "after-reply") schedule(() => deliver(cached), 1);
        else if (mode === "missing") {
          throw new Error("resendWorkerStateManagerValuesToMainThread is not defined for backend");
        } else if (mode === "pending") {
          return new Promise((resolve, fail) => {
            complete = resolve;
            reject = fail;
          });
        }
      },
    },
  };
  const context: {
    monitor?: typeof monitorRealtimeHealth;
    scheduledSendConnectionReady?: typeof scheduledSendConnectionReady;
  } = {};
  const environment = {
    window: {
      WebSocket: class extends EventTarget {},
      require: (name: string) => modules[name],
      addEventListener: winEvents.addEventListener.bind(winEvents),
      ...(cookieStore ? { cookieStore } : {}),
    },
    navigator: { onLine: true },
    document: {
      addEventListener: docEvents.addEventListener.bind(docEvents),
      get cookie() {
        cookieReads += 1;
        return account ? `c_user=${account}` : "";
      },
    },
    localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
    },
    location: {
      get href() {
        return href;
      },
    },
    Date: { now: () => now },
    performance: { now: () => now },
    setTimeout: schedule,
    clearTimeout: (timer: number) => timers.delete(timer),
    URL,
    globalThis: context,
  };
  runInNewContext(source, environment);
  const monitor = context.monitor!({
    onHealthy: (source) => tracker.healthy(source, now),
    onStale: (source) => tracker.stale(source),
    onUnknown: (source) => tracker.withdraw(source),
    onWorkerChanged: () => identityChanges++,
  });
  const flush = async () => {
    for (let i = 0; i < 24; i++) await Promise.resolve();
  };
  return {
    get identityChanges() {
      return identityChanges;
    },
    get cookieReads() {
      return cookieReads;
    },
    requests,
    storage,
    listeners,
    tracker,
    monitor,
    scheduledSendConnectionReady: () => context.scheduledSendConnectionReady!(),
    deliver,
    flush,
    replaceSchedulingAPIs: () => {
      environment.setTimeout = () => {
        throw new Error("page timer wrapper must not run");
      };
      environment.clearTimeout = () => {
        throw new Error("page timer wrapper must not run");
      };
    },
    setMode: (value: typeof mode) => {
      mode = value;
    },
    setRawAccount: (value: string | null) => {
      account = value;
    },
    changeAccount: () => {
      account = "456";
      cookieStore?.dispatchEvent(new Event("change"));
    },
    dispatchVisibilityChange: () => {
      docEvents.dispatchEvent(new Event("visibilitychange"));
    },
    navigate: (nextHref: string) => {
      href = nextHref;
    },
    dispatchPopstate: () => {
      winEvents.dispatchEvent(new Event("popstate"));
    },
    changeWorker: () => {
      id = "worker-2";
    },
    changeState: () => {
      modules.WACommsConnectionState = { WACommsConnectionState: { ...connection } };
    },
    openSocket: () => {
      const socket = Reflect.construct(environment.window.WebSocket, [
        "wss://edge-chat.facebook.com/chat",
      ]) as EventTarget;
      socket.dispatchEvent(new Event("open"));
      return socket;
    },
    complete: () => complete?.(),
    reject: (error: unknown) => reject?.(error),
    probe: async () => {
      tracker.healthy("socket", now);
      monitor.check();
      await flush();
    },
    advance: async (ms: number) => {
      now += ms;
      for (const [timer, task] of [...timers]) {
        if (task.due <= now) {
          timers.delete(timer);
          task.run();
        }
      }
      await flush();
    },
  };
}

test("RPC replies and a cached connected value cannot hide missing state delivery", async () => {
  const fixture = stateProbeFixture();
  fixture.setMode("drop");
  for (let attempt = 0; attempt < 3; attempt++) {
    await fixture.probe();
    await fixture.probe();
    expect(fixture.requests.length).toBe(attempt + 1);
    expect(fixture.monitor.isVerifiedHealthy()).toBe(false);
    await fixture.advance(8000);
    expect(fixture.listeners.size).toBe(0);
  }
  expect(fixture.tracker.needsRecovery(24_000)).toBe(true);
  fixture.setMode("normal");
  await fixture.probe();
  expect(fixture.monitor.isVerifiedHealthy()).toBe(true);
  expect(fixture.tracker.needsRecovery(24_000)).toBe(false);
  expect(fixture.listeners.size).toBe(0);
});

for (const replacement of ["changeWorker", "changeState"] as const) {
  test(`retained worker APIs cannot establish a new account before ${replacement}`, async () => {
    const fixture = stateProbeFixture();
    fixture.setMode("drop");
    await fixture.probe();
    expect(fixture.storage.size).toBe(0);
    await fixture.advance(8000);
    fixture.setMode("normal");
    await fixture.probe();
    expect(fixture.storage.size).toBe(1);
    fixture.changeAccount();
    fixture.openSocket();
    await fixture.probe();
    expect(fixture.requests).toHaveLength(2);
    expect(fixture.monitor.isVerifiedHealthy()).toBe(false);
    expect(fixture.monitor.isRecoveryHealthy()).toBe(true);
    expect(fixture.storage.size).toBe(1);
    fixture[replacement]();
    await fixture.probe();
    expect(fixture.monitor.isVerifiedHealthy()).toBe(true);
    expect(fixture.storage.size).toBe(2);
  });
}

test("worker probes retain native deadlines after Facebook replaces page timers", async () => {
  const fixture = stateProbeFixture();
  fixture.replaceSchedulingAPIs();
  fixture.setMode("pending");
  await fixture.probe();
  await fixture.advance(8000);
  expect(fixture.listeners.size).toBe(0);
  fixture.setMode("normal");
  await fixture.probe();
  expect(fixture.monitor.isVerifiedHealthy()).toBe(true);
  expect(fixture.requests).toHaveLength(2);
});

test("state delivery may arrive after the RPC response", async () => {
  const fixture = stateProbeFixture();
  fixture.setMode("after-reply");
  await fixture.probe();
  expect(fixture.monitor.isVerifiedHealthy()).toBe(false);
  expect(fixture.listeners.size).toBe(1);
  await fixture.advance(1);
  expect(fixture.monitor.isVerifiedHealthy()).toBe(true);
  expect(fixture.listeners.size).toBe(0);
});

for (const boundary of ["changeAccount", "changeWorker", "changeState"] as const) {
  for (const pending of [false, true]) {
    test(`${boundary} withdraws the old failed-probe verdict synchronously (pending=${pending})`, async () => {
      const fixture = stateProbeFixture();
      fixture.setMode("drop");
      for (let attempt = 0; attempt < 3; attempt++) {
        await fixture.probe();
        await fixture.advance(8000);
      }
      expect(fixture.tracker.needsRecovery(24_000)).toBe(true);
      if (pending) await fixture.probe();
      fixture[boundary]();
      fixture.monitor.check();
      // auto-refresh calls the recovery controller immediately after check(),
      // before any replacement probe or the old pending probe can settle.
      expect(fixture.tracker.needsRecovery(24_000)).toBe(false);
      expect(fixture.monitor.isVerifiedHealthy()).toBe(false);
      expect(fixture.identityChanges).toBe(1);
      await fixture.advance(8000);
      expect(fixture.tracker.needsRecovery(32_000)).toBe(false);
    });
  }
}

test("a worker without the state route falls back without certifying encrypted health", async () => {
  const fixture = stateProbeFixture();
  fixture.setMode("missing");
  await fixture.probe();
  await fixture.probe();
  expect(fixture.requests).toEqual([
    "resendWorkerStateManagerValuesToMainThread",
    "getWorkerHeartbeat",
    "getWorkerHeartbeat",
  ]);
  expect(fixture.monitor.isVerifiedHealthy()).toBe(false);
  expect(fixture.tracker.needsRecovery(0)).toBe(false);
  expect(fixture.listeners.size).toBe(0);
  // A replacement worker may implement a route missing from the old version.
  fixture.changeWorker();
  fixture.setMode("normal");
  await fixture.probe();
  expect(fixture.requests.at(-1)).toBe("resendWorkerStateManagerValuesToMainThread");
  expect(fixture.monitor.isVerifiedHealthy()).toBe(true);
});

for (const boundary of ["changeAccount", "changeWorker"] as const) {
  test(`a reply cannot verify recovery after ${boundary}`, async () => {
    const fixture = stateProbeFixture();
    fixture.setMode("pending");
    await fixture.probe();
    fixture.deliver(true);
    fixture[boundary]();
    fixture.complete();
    await fixture.flush();
    expect(fixture.monitor.isVerifiedHealthy()).toBe(false);
    expect(fixture.listeners.size).toBe(0);
  });
}

test("a late missing-route error cannot launch another request after timeout", async () => {
  const fixture = stateProbeFixture();
  fixture.setMode("pending");
  await fixture.probe();
  await fixture.advance(8000);
  fixture.reject(
    new Error("resendWorkerStateManagerValuesToMainThread is not defined for backend"),
  );
  fixture.deliver(true);
  await fixture.flush();
  expect(fixture.requests).toHaveLength(1);
  expect(fixture.monitor.isVerifiedHealthy()).toBe(false);
  expect(fixture.listeners.size).toBe(0);
});

test("a delayed RPC reply cannot extend the age of an earlier state notification", async () => {
  const fixture = stateProbeFixture();
  fixture.setMode("pending");
  await fixture.probe();
  fixture.deliver(true);
  await fixture.advance(7000);
  fixture.complete();
  await fixture.flush();
  expect(fixture.monitor.isVerifiedHealthy()).toBe(true);
  await fixture.advance(8000);
  expect(fixture.monitor.isVerifiedHealthy()).toBe(false);
});

test("only fresh encrypted state or a new worker clears a confirmed disconnect", async () => {
  const fixture = stateProbeFixture();
  await fixture.probe();
  fixture.deliver(false);
  await fixture.probe();
  await fixture.advance(15_000);
  await fixture.probe();
  expect(fixture.tracker.needsRecovery(15_000)).toBe(true);
  fixture.setMode("missing");
  fixture.deliver(true);
  await fixture.probe();
  expect(fixture.tracker.needsRecovery(15_000)).toBe(true);
  expect(fixture.monitor.isVerifiedHealthy()).toBe(false);
  fixture.changeWorker();
  await fixture.probe();
  expect(fixture.tracker.needsRecovery(15_000)).toBe(false);
  expect(fixture.monitor.isVerifiedHealthy()).toBe(false);
  await fixture.advance(90_000);
  await fixture.probe();
  expect(fixture.tracker.needsRecovery(105_000)).toBe(true);
  fixture.setMode("normal");
  fixture.changeAccount();
  await fixture.probe();
  expect(fixture.monitor.isVerifiedHealthy()).toBe(false);
  fixture.changeState();
  await fixture.probe();
  expect(fixture.monitor.isVerifiedHealthy()).toBe(true);
});

test("a replacement connection state receives startup grace even with the same worker ID", async () => {
  const fixture = stateProbeFixture();
  await fixture.probe();
  fixture.deliver(false);
  await fixture.probe();
  await fixture.advance(15_000);
  await fixture.probe();
  expect(fixture.tracker.needsRecovery(15_000)).toBe(true);
  fixture.changeState();
  await fixture.probe();
  expect(fixture.tracker.needsRecovery(15_000)).toBe(false);
  await fixture.advance(89_999);
  await fixture.probe();
  expect(fixture.tracker.needsRecovery(104_999)).toBe(false);
  await fixture.advance(1);
  await fixture.probe();
  expect(fixture.tracker.needsRecovery(105_000)).toBe(true);
});

test("caches parsed account key across heartbeats and refreshes on null, visibility, navigation, worker change, and 60s TTL", async () => {
  // Null account is never cached so sign-in is picked up immediately.
  const signedOut = stateProbeFixture(null);
  expect(signedOut.cookieReads).toBe(1);
  await signedOut.probe();
  expect(signedOut.cookieReads).toBeGreaterThan(1);
  signedOut.setRawAccount("123");
  await signedOut.probe();
  const readsAfterSignIn = signedOut.cookieReads;
  await signedOut.probe();
  expect(signedOut.cookieReads).toBe(readsAfterSignIn);

  // Logged-in steady-state heartbeat ticks reuse the cached key without touching document.cookie.
  const fixture = stateProbeFixture("123");
  expect(fixture.cookieReads).toBe(1);
  // First probe confirms the account once before persisting localStorage history.
  await fixture.probe();
  const steadyBaseline = fixture.cookieReads;
  for (let i = 0; i < 10; i += 1) {
    await fixture.advance(5_000);
    await fixture.probe();
  }
  expect(fixture.cookieReads).toBe(steadyBaseline);

  // Refresh after 60s TTL.
  await fixture.advance(10_000);
  await fixture.probe();
  expect(fixture.cookieReads).toBe(steadyBaseline + 1);

  // Refresh on visibilitychange.
  fixture.dispatchVisibilityChange();
  await fixture.probe();
  expect(fixture.cookieReads).toBe(steadyBaseline + 2);

  // Refresh on navigation (href change or popstate).
  fixture.navigate("https://www.facebook.com/messages/t/42");
  await fixture.probe();
  expect(fixture.cookieReads).toBe(steadyBaseline + 3);
  fixture.dispatchPopstate();
  await fixture.probe();
  expect(fixture.cookieReads).toBe(steadyBaseline + 4);

  // Refresh on worker change.
  fixture.changeWorker();
  await fixture.probe();
  expect(fixture.cookieReads).toBe(steadyBaseline + 5);

  // Subsequent heartbeat checks stay cached again.
  await fixture.advance(5_000);
  await fixture.probe();
  expect(fixture.cookieReads).toBe(steadyBaseline + 5);
});

test("revalidates document.cookie and clears old-account socket health on account switch when cookieStore is absent", async () => {
  const fixture = stateProbeFixture("123", { withCookieStore: false });
  const oldSocket = fixture.openSocket();
  await fixture.probe();
  expect(fixture.monitor.isRecoveryHealthy()).toBe(true);
  const steadyReads = fixture.cookieReads;

  // Steady-state heartbeat ticks (monitor.check()) stay cached without cookieStore.
  for (let i = 0; i < 4; i += 1) {
    await fixture.advance(5_000);
    await fixture.probe();
  }
  expect(fixture.cookieReads).toBe(steadyReads);

  // Same-document account switch with no cookieStore, visibilitychange, navigation, or worker change:
  // isRecoveryHealthy() ALWAYS revalidates and clears the old-account socket so neither the old
  // worker nor the still-open old-account page socket can certify recovery for the new account.
  fixture.setRawAccount("456");
  expect(fixture.monitor.isRecoveryHealthy()).toBe(false);
  expect(fixture.scheduledSendConnectionReady()).toBe(false);
  expect(fixture.monitor.isVerifiedHealthy()).toBe(false);
  // Subsequent traffic on the previous account's socket cannot re-establish health for account 456.
  oldSocket.dispatchEvent(new Event("message"));
  expect(fixture.monitor.isRecoveryHealthy()).toBe(false);

  // Post-fault recovery with an active old-account socket also refuses recovery after account switch.
  const recovering = stateProbeFixture("123", { withCookieStore: false });
  const priorSocket = recovering.openSocket();
  await recovering.probe();
  recovering.deliver(false);
  await recovering.probe();
  await recovering.advance(15_000);
  await recovering.probe();
  expect(recovering.tracker.needsRecovery(15_000)).toBe(true);
  recovering.deliver(true);
  await recovering.probe();
  priorSocket.dispatchEvent(new Event("message"));
  recovering.setRawAccount("456");
  expect(recovering.monitor.isRecoveryHealthy()).toBe(false);
  priorSocket.dispatchEvent(new Event("message"));
  expect(recovering.monitor.isRecoveryHealthy()).toBe(false);
});
