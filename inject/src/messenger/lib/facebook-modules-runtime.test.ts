import { expect, mock, test } from "bun:test";
import { runInNewContext } from "node:vm";
import { build } from "esbuild";

async function bundleModuleInterception() {
  const bundle = await build({
    stdin: {
      contents: `import { initFacebookModuleInterception } from "../features/facebook-modules";
        initFacebookModuleInterception();`,
      resolveDir: import.meta.dir,
    },
    bundle: true,
    write: false,
  });
  return bundle.outputFiles[0]!.text;
}

test("gallery scrolling wakes a paused media restore and throttles active renewals", async () => {
  class Pane {
    constructor(readonly details: boolean) {}
    closest(selector: string) {
      return this.details && selector.includes("complementary") ? this : null;
    }
  }
  let now = 0;
  const arm = mock((pause: () => void, _ms: number) => pause);
  const window = {
    __d: (_name: string, _deps: string[], factory: () => unknown) => factory(),
    addEventListener() {},
    setTimeout: arm,
    clearTimeout: mock((_pause: () => void) => {}),
  };
  type Scroll = (event: { target: Pane; isTrusted: boolean }) => void;
  let scroll!: Scroll;
  runInNewContext(await bundleModuleInterception(), {
    window,
    document: {
      addEventListener(type: string, listener: Scroll) {
        if (type === "scroll") scroll = listener;
      },
    },
    HTMLMediaElement: class {},
    Element: Pane,
    navigator: { platform: "Linux" },
    performance: { now: () => now },
    setTimeout,
    clearTimeout,
  });

  const startMedia = mock(() => {});
  const startSearch = mock(() => {});
  const restore = (startSyncingLoop: () => void) => ({
    setKeepWhileLoop_FOR_TESTING_ONLY() {},
    setIsStarted() {},
    startSyncingLoop,
  });
  const media = restore(startMedia);
  const search = restore(startSearch);
  window.__d("MAWFTSRestoreSync", [], () => ({
    getMediaRestoreSync: () => media,
    getFTSRestoreSync: () => search,
  }));

  const gallery = { target: new Pane(true), isTrusted: true };
  scroll({ ...gallery, target: new Pane(false) });
  scroll({ ...gallery, isTrusted: false });
  expect(arm).not.toHaveBeenCalled();
  scroll(gallery);
  scroll(gallery);
  expect(arm).toHaveBeenCalledTimes(1);
  expect(arm.mock.calls[0]![1]).toBe(300_000);
  now += 10_000;
  scroll(gallery);
  expect(arm).toHaveBeenCalledTimes(2);
  expect(window.clearTimeout).toHaveBeenCalledWith(arm.mock.calls[0]![0]);
  expect(startMedia).toHaveBeenCalledTimes(1);
  now += 300_000;
  arm.mock.calls[1]![0]();
  scroll(gallery);
  expect(startMedia).toHaveBeenCalledTimes(2);
  expect(startSearch).not.toHaveBeenCalled();
});

test("Bootloader resolves pruned top-nav roots through the installed __d chain", async () => {
  type Factory = (...args: unknown[]) => unknown;
  // A minimal Haste loader: keeps the first definition of each module, as
  // Facebook's does, and requires modules on demand.
  const definitions = new Map<string, { deps: unknown; factory: Factory; flags: unknown }>();
  const required = new Map<string, Record<string, unknown>>();
  const realDefine = (name: string, deps: unknown, factory: Factory, flags?: unknown) => {
    if (!definitions.has(name)) definitions.set(name, { deps, factory, flags });
  };
  const requireDefault = (name: string) => {
    let exports = required.get(name);
    if (!exports) {
      exports = {};
      const module = { exports };
      definitions
        .get(name)!
        .factory(undefined, undefined, undefined, undefined, undefined, module, exports);
      required.set(name, exports);
    }
    return exports.default;
  };
  const window: Record<string, unknown> = {
    addEventListener() {},
    setTimeout,
    clearTimeout,
  };
  runInNewContext(await bundleModuleInterception(), {
    window,
    document: { addEventListener() {} },
    HTMLMediaElement: class {},
    Element: class {},
    navigator: { platform: "Linux" },
    performance: { now: () => 0 },
    setTimeout,
    clearTimeout,
  });
  // Facebook's loader script assigns the real define after Chatpane's init.
  window.__d = realDefine;
  const define = window.__d as typeof realDefine;

  const enabled: Record<string, unknown>[] = [];
  const bootloader = {
    enableBootload(map: Record<string, unknown>) {
      enabled.push(map);
    },
    loadModules() {},
  };
  define(
    "Bootloader",
    ["BootloaderConfig"],
    (...args: unknown[]) => {
      (args[6] as Record<string, unknown>).default = bootloader;
    },
    98,
  );
  expect(requireDefault("Bootloader")).toBe(bootloader);

  bootloader.enableBootload({
    "SearchCometGlobalTypeahead.react": { r: ["search-bundle"] },
    "MWChatSearch.react": { r: ["messenger-search-bundle"] },
  });
  expect(enabled[0]).toEqual({
    "SearchCometGlobalTypeahead.react": { r: [] },
    "MWChatSearch.react": { r: ["messenger-search-bundle"] },
  });
  expect(definitions.get("SearchCometGlobalTypeahead.react")?.deps).toEqual([]);
  expect((requireDefault("SearchCometGlobalTypeahead.react") as () => unknown)()).toBeNull();
  expect(definitions.has("MWChatSearch.react")).toBe(false);
});

test("Bootloader queued via startup stub predefines null components on the live loader", async () => {
  type Factory = (...args: unknown[]) => unknown;
  const queued: Array<[string, unknown, Factory, unknown]> = [];
  const retiredCalls: string[] = [];
  let retired = false;
  const stubDefine = (name: string, deps: unknown, factory: Factory, flags?: unknown) => {
    if (retired) {
      retiredCalls.push(name);
      return;
    }
    queued.push([name, deps, factory, flags]);
  };

  const definitions = new Map<string, { deps: unknown; factory: Factory; flags: unknown }>();
  const realDefine = (name: string, deps: unknown, factory: Factory, flags?: unknown) => {
    if (!definitions.has(name)) definitions.set(name, { deps, factory, flags });
  };
  const requireDefault = (name: string) => {
    const exports: Record<string, unknown> = {};
    const module = { exports };
    definitions
      .get(name)!
      .factory(undefined, undefined, undefined, undefined, undefined, module, exports);
    return exports.default;
  };

  const window: Record<string, unknown> = {
    __d: stubDefine,
    addEventListener() {},
    setTimeout,
    clearTimeout,
  };
  runInNewContext(await bundleModuleInterception(), {
    window,
    document: { addEventListener() {} },
    HTMLMediaElement: class {},
    Element: class {},
    navigator: { platform: "Linux" },
    performance: { now: () => 0 },
    setTimeout,
    clearTimeout,
  });

  const bootloader = {
    enableBootload(_map: Record<string, unknown>) {},
    loadModules() {},
  };
  // Bootloader is queued through the startup stub before the real loader arrives.
  (window.__d as typeof stubDefine)(
    "Bootloader",
    ["BootloaderConfig"],
    (...args: unknown[]) => {
      (args[6] as Record<string, unknown>).default = bootloader;
    },
    98,
  );

  // Real loader installs and replays queued definitions.
  retired = true;
  window.__d = realDefine;
  for (const [name, deps, factory, flags] of queued) {
    (window.__d as typeof realDefine)(name, deps, factory, flags);
  }
  expect(requireDefault("Bootloader")).toBe(bootloader);

  bootloader.enableBootload({
    "SearchCometGlobalTypeahead.react": { r: ["search-bundle"] },
  });
  expect(retiredCalls).toEqual([]);
  expect(definitions.get("SearchCometGlobalTypeahead.react")?.deps).toEqual([]);
  expect((requireDefault("SearchCometGlobalTypeahead.react") as () => unknown)()).toBeNull();
});
