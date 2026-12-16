import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { CALL_ENCRYPTION_GATE, GATE_MODULE } from "../lib/calls";
import { CALL_NOTIFICATION_MODULE, PRE_CALL_MODULE } from "../lib/incoming-call";
import { setMessengerDndUntil } from "../lib/messenger-dnd";

// Messenger's call context as `RTWebPreCallContextSingleton.create()` builds
// it: an invite model that emits `callInvite`, declines, and reports the
// invite it is on.
class FakeInviteModel {
  listeners: ((invite: unknown) => void)[] = [];
  current: unknown = null;
  declined: string[] = [];
  addListener(_event: string, listener: (invite: unknown) => void) {
    this.listeners.push(listener);
  }
  getCurrentInvite() {
    return this.current;
  }
  decline(reason: string) {
    this.declined.push(reason);
  }
  emit(invite: unknown) {
    this.current = invite;
    for (const listener of this.listeners) listener(invite);
  }
}

const ringing = {
  type: "ringing",
  ringID: "7411",
  inviterID: "100200",
  requestingVideo: true,
  participants: ["100900"],
  context: { type: "thread", thread: { id: "100200", type: 15 } },
};

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("incoming-call hook", () => {
  const scope = globalThis as unknown as Record<string, unknown>;
  const original = {
    window: scope.window,
    document: scope.document,
    chatpaneCallAlert: scope.chatpaneCallAlert,
  };
  let reports: Record<string, unknown>[];
  let accepted: unknown[];
  let model: FakeInviteModel;
  let settings: Record<string, unknown>;
  let shown: unknown[];
  // Messenger modules the page can load, besides the call ones.
  let pageModules: Record<string, unknown>;
  let feature: typeof import("./incoming-call");

  // Register the call modules through the interceptor, as Facebook's loader
  // would, and create the page's call context.
  async function boot(engineHasCalls: boolean, platform = "macos") {
    scope.chatpaneMediaPlatform = platform;
    const engine = engineHasCalls
      ? {
          RTCPeerConnection() {},
          RTCRtpScriptTransform() {},
          RTCRtpSender: { prototype: { transform: null } },
        }
      : {};
    settings = {};
    const fakeWindow: Record<string, unknown> = {
      ...engine,
      __TAURI_INTERNALS__: { invoke: () => Promise.resolve() },
      require: (name: string) => {
        if (name in pageModules) return pageModules[name];
        if (name === "ZenonUsers") return { get: async () => ({ name: "Jane Doe" }) };
        if (name === "ZenonPreCallHookBuilderHelper") {
          return {
            acceptCall: async (context: unknown, hide: boolean) => accepted.push([context, hide]),
          };
        }
        throw new Error(`unexpected module ${name}`);
      },
    };
    Object.defineProperty(fakeWindow, "__CHATPANE_SETTINGS__", { get: () => settings });
    // Other suites leave `window` read-only: define it, as they do.
    Object.defineProperty(globalThis, "window", { value: fakeWindow, configurable: true });
    scope.chatpaneCallAlert = async (payload: Record<string, unknown>) => reports.push(payload);
    // A fresh copy: the hook keeps the context it found in module state.
    feature = await import(`./incoming-call?case=${Math.random()}`);
    const modules = new Map<string, Record<string, unknown>>();
    const define = feature.interceptCallModules((...args: unknown[]) => {
      const exports: Record<string, unknown> = {};
      (args[2] as (...factoryArgs: unknown[]) => unknown)({}, {}, {}, {}, {}, {}, exports);
      modules.set(args[0] as string, exports);
    });
    model = new FakeInviteModel();
    const context = { callInviteModel: model };
    define(PRE_CALL_MODULE, [], (...args: unknown[]) => {
      (args[6] as Record<string, unknown>).create = () => context;
    });
    define(CALL_NOTIFICATION_MODULE, [], (...args: unknown[]) => {
      (args[6] as Record<string, unknown>).default = () => (options: unknown) =>
        shown.push(options);
    });
    // Messenger's gatekeeper, with every gate closed.
    define(GATE_MODULE, [], (...args: unknown[]) => {
      (args[6] as Record<string, unknown>).default = () => false;
    });
    feature.initIncomingCalls();
    (modules.get(PRE_CALL_MODULE)!.create as () => unknown)();
    return {
      context,
      gate: modules.get(GATE_MODULE)!.default as (name: string) => unknown,
      notify: (
        modules.get(CALL_NOTIFICATION_MODULE)!.default as () => (options: unknown) => void
      )(),
    };
  }

  beforeEach(() => {
    reports = [];
    accepted = [];
    shown = [];
    pageModules = {};
  });
  afterEach(() => {
    Object.defineProperty(globalThis, "window", { value: original.window, configurable: true });
    scope.chatpaneCallAlert = original.chatpaneCallAlert;
    delete scope.chatpaneMediaPlatform;
    Object.defineProperty(globalThis, "document", {
      value: original.document,
      configurable: true,
    });
    setMessengerDndUntil(null);
  });

  test("reports a ring with its caller, then its end, in that order", async () => {
    await boot(true);
    model.emit(ringing);
    model.emit({ ...ringing });
    await flush();
    await flush();
    model.emit(null);
    await flush();
    expect(reports).toEqual([
      {
        state: "ringing",
        ring: "7411",
        video: true,
        group_call: false,
        name: "Jane Doe",
        group: "",
        icon: "",
      },
      { state: "ended", ring: "7411" },
    ]);
  });

  test("a ring that ends while its caller is looked up is never announced", async () => {
    await boot(true);
    model.emit(ringing);
    model.emit(null);
    await flush();
    await flush();
    expect(reports).toEqual([{ state: "ended", ring: "7411" }]);
  });

  test("Hide Message Preview keeps the caller's name on the page", async () => {
    await boot(true);
    settings = { hide_notification_preview: true };
    model.emit(ringing);
    await flush();
    await flush();
    expect(reports[0]).toMatchObject({ state: "ringing", name: "", icon: "" });
  });

  test("answer and decline act only on the call that is ringing", async () => {
    const { context } = await boot(true);
    const action = (scope.window as Window).__chatpaneCallAction!;
    expect(action("7411", "decline")).toBe(false);
    model.emit(ringing);
    expect(action("9999", "answer")).toBe(false);
    expect(action("7411", "decline")).toBe(true);
    expect(model.declined).toEqual(["IgnoreCall"]);
    expect(action("7411", "answer")).toBe(true);
    await flush();
    expect(accepted).toEqual([[context, false]]);
  });

  test("a room's invite is left to Messenger's own dialog", async () => {
    await boot(true);
    const action = (scope.window as Window).__chatpaneCallAction!;
    model.emit({
      ...ringing,
      context: { type: "room", room: { linkHash: "abc", roomName: "Room" } },
    });
    expect(action("7411", "answer")).toBe(false);
    await flush();
    expect(accepted).toEqual([]);
    expect(action("7411", "decline")).toBe(true);
  });

  test("No Alert also holds for Messenger's own Do Not Disturb, which native cannot see", async () => {
    await boot(true);
    settings = { calls_while_muted: "none" };
    // A page that has just loaded: Do Not Disturb is on in Messenger's
    // database and has not been read yet.
    Object.defineProperty(globalThis, "document", {
      value: { cookie: "c_user=100200" },
      configurable: true,
    });
    pageModules = {
      LSDatabaseSingleton: {
        LSDatabaseSingleton: Promise.resolve({
          tables: { notification_settings: { get: async () => ({ globalMuteUntil: -1 }) } },
        }),
      },
      I64: { of_string: (value: string) => value },
    };
    model.emit(ringing);
    await flush();
    await flush();
    model.emit(null);
    await flush();
    expect(reports).toEqual([{ state: "ended", ring: "7411" }]);
  });

  test("Messenger's own call notification is dropped while Chatpane follows the call", async () => {
    const { notify } = await boot(true);
    notify({ title: "Incoming call" });
    expect(shown).toEqual([]);
  });

  test("the ringtone is silent only for a muted call that Chatpane alerts without sound", async () => {
    await boot(true);
    expect(feature.ringtoneSilenced()).toBe(false);
    settings = { mute_notifications: true, calls_while_muted: "silent" };
    expect(feature.ringtoneSilenced()).toBe(true);
    settings = { mute_notifications: true, calls_while_muted: "none" };
    expect(feature.ringtoneSilenced()).toBe(true);
    settings = { mute_notifications: true, calls_while_muted: "ring" };
    expect(feature.ringtoneSilenced()).toBe(false);
  });

  test("the gate for WebKit's call encryption answers open on macOS only", async () => {
    const mac = await boot(true);
    expect(mac.gate(CALL_ENCRYPTION_GATE)).toBe(true);
    expect(mac.gate("1")).toBe(false);
    const windows = await boot(true, "windows");
    expect(windows.gate(CALL_ENCRYPTION_GATE)).toBe(false);
  });

  test("an engine without calls leaves Messenger as it is", async () => {
    const { notify } = await boot(false);
    model.emit(ringing);
    await flush();
    notify({ title: "Incoming call" });
    expect(reports).toEqual([]);
    expect(shown).toEqual([{ title: "Incoming call" }]);
    settings = { mute_notifications: true };
    expect(feature.ringtoneSilenced()).toBe(false);
  });

  test("the default rings until Messenger's Do Not Disturb is read, then follows it", async () => {
    await boot(true);
    settings = { calls_while_muted: "silent" };
    expect(feature.ringtoneSilenced()).toBe(false);
    setMessengerDndUntil(-1);
    expect(feature.ringtoneSilenced()).toBe(true);
    setMessengerDndUntil(0);
    expect(feature.ringtoneSilenced()).toBe(false);
  });
});
