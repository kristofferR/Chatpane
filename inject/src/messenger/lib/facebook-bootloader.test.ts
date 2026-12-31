import { describe, expect, mock, test } from "bun:test";
import {
  isReleasablePreload,
  patchBootloaderExports,
  pruneBootloaderComponentMap,
} from "./facebook-bootloader";
import {
  createFacebookModuleDefineInterceptor,
  type FacebookModuleDefine,
} from "./facebook-modules";

const DEAD = "CometNotificationsBadgeCount.react";
const LIVE = "MWChatSearchTypeahead.react";

const componentMap = () => ({
  [DEAD]: { r: ["dead1", "dead2"], rdfds: { m: ["DeadDeferred"], r: ["dead3"] }, be: 1 },
  [LIVE]: { r: ["live1"] },
});

describe("pruneBootloaderComponentMap", () => {
  test("empties predefined dead roots in a copy and leaves Messenger components alone", () => {
    const original = componentMap();
    const predefine = mock((_name: string) => true);
    const pruned = pruneBootloaderComponentMap(original, [DEAD, "NotInThisMap.react"], predefine);

    expect(pruned).not.toBe(original);
    expect((pruned as Record<string, unknown>)[DEAD]).toEqual({ r: [] });
    expect((pruned as Record<string, unknown>)[LIVE]).toBe(original[LIVE]);
    // Facebook's own payload object is not mutated.
    expect(original[DEAD].r).toEqual(["dead1", "dead2"]);
    // Only roots present in the map are predefined.
    expect(predefine.mock.calls).toEqual([[DEAD]]);
  });

  test("fails open when a root cannot be predefined or the map has an unknown shape", () => {
    const original = componentMap();
    expect(pruneBootloaderComponentMap(original, [DEAD], () => false)).toBe(original);
    expect(pruneBootloaderComponentMap(original, [], () => true)).toBe(original);
    expect(pruneBootloaderComponentMap(null, [DEAD], () => true)).toBeNull();
    const list = [DEAD];
    expect(pruneBootloaderComponentMap(list, [DEAD], () => true)).toBe(list);
  });
});

function fakeBootloader() {
  const received: unknown[] = [];
  const bootloader = {
    enableBootload(map: unknown, _stats?: unknown) {
      received.push(map);
    },
    loadModules: mock((_modules: string[], _callback: () => void) => ({ remove() {} })),
  };
  return { bootloader, received };
}

describe("patchBootloaderExports", () => {
  test("patches an ES namespace's default Bootloader once and keeps its arity", () => {
    const { bootloader, received } = fakeBootloader();
    const original = bootloader.enableBootload;
    const namespace = { default: bootloader };

    expect(patchBootloaderExports(namespace, [DEAD], () => true)).toBeTrue();
    const wrapped = bootloader.enableBootload;
    expect(wrapped).not.toBe(original);
    expect(wrapped.length).toBe(original.length);
    expect(patchBootloaderExports(bootloader, [DEAD], () => true)).toBeTrue();
    expect(bootloader.enableBootload).toBe(wrapped);

    const stats = { comp: 0 };
    bootloader.enableBootload(componentMap(), stats);
    const map = received[0] as Record<string, unknown>;
    expect(map[DEAD]).toEqual({ r: [] });
    expect(map[LIVE]).toEqual({ r: ["live1"] });
    expect(bootloader.loadModules).not.toHaveBeenCalled();
  });

  test("leaves unknown and frozen loader shapes untouched", () => {
    expect(patchBootloaderExports(undefined, [DEAD], () => true)).toBeFalse();
    expect(patchBootloaderExports({ enableBootload() {} }, [DEAD], () => true)).toBeFalse();
    const { bootloader } = fakeBootloader();
    const original = bootloader.enableBootload;
    Object.freeze(bootloader);
    expect(patchBootloaderExports(bootloader, [DEAD], () => true)).toBeFalse();
    expect(bootloader.enableBootload).toBe(original);
  });

  test("passes payloads through when pruning throws", () => {
    const { bootloader, received } = fakeBootloader();
    patchBootloaderExports(bootloader, [DEAD], () => {
      throw new Error("loader changed");
    });
    const map = componentMap();
    bootloader.enableBootload(map);
    expect(received[0]).toBe(map);
  });
});

describe("Bootloader pruning through the module interceptor", () => {
  type Factory = (...args: unknown[]) => unknown;

  function harness() {
    const definitions = new Map<string, { deps: unknown; factory: Factory; flags: unknown }>();
    const define: FacebookModuleDefine = (name, deps, factory, flags) => {
      // Haste keeps the first definition and ignores later ones.
      if (typeof name === "string" && !definitions.has(name)) {
        definitions.set(name, { deps, factory: factory as Factory, flags });
      }
    };
    const intercepted = createFacebookModuleDefineInterceptor(define, () => false);
    const { bootloader, received } = fakeBootloader();
    intercepted(
      "Bootloader",
      ["BootloaderConfig"],
      (...args: unknown[]) => {
        (args[6] as Record<string, unknown>).default = bootloader;
      },
      98,
    );
    const exports: Record<string, unknown> = {};
    definitions
      .get("Bootloader")!
      .factory(undefined, undefined, undefined, undefined, undefined, { exports }, exports);
    return { bootloader, definitions, intercepted, received };
  }

  function loadDefault(factory: Factory) {
    const exports: Record<string, unknown> = {};
    const module = { exports };
    factory(undefined, undefined, undefined, undefined, undefined, module, exports);
    return exports.default as (() => unknown) | undefined;
  }

  test("defines the dead root as a dependency-free null stub before Bootloader sees it", () => {
    const { bootloader, definitions, received } = harness();
    bootloader.enableBootload(componentMap());

    const stub = definitions.get(DEAD)!;
    expect(stub.deps).toEqual([]);
    expect(stub.flags).toBe(98);
    expect(stub.factory.length).toBe(7);
    expect(loadDefault(stub.factory)?.()).toBeNull();
    expect((received[0] as Record<string, unknown>)[DEAD]).toEqual({ r: [] });
    expect(definitions.has(LIVE)).toBeFalse();
  });

  test("keeps the stub when Facebook's real bundle defines the root later", () => {
    const { bootloader, definitions, intercepted } = harness();
    bootloader.enableBootload(componentMap());
    const realFactory = mock((..._args: unknown[]) => {});
    intercepted(DEAD, ["CometRelay", "setupNotificationsLiveQuery"], realFactory, 226);

    expect(definitions.get(DEAD)!.deps).toEqual([]);
    expect(loadDefault(definitions.get(DEAD)!.factory)?.()).toBeNull();
    expect(realFactory).not.toHaveBeenCalled();
  });

  test("predefines each root once across payloads", () => {
    const { bootloader, received } = harness();
    bootloader.enableBootload(componentMap());
    bootloader.enableBootload({ [DEAD]: { r: ["dead1"] } });
    expect((received[1] as Record<string, unknown>)[DEAD]).toEqual({ r: [] });
  });
});

describe("isReleasablePreload", () => {
  const link = { as: "script", hasBootloaderHash: false, hasId: false, rel: "preload" };

  test("releases finished script and style preloads", () => {
    expect(isReleasablePreload(link)).toBeTrue();
    expect(isReleasablePreload({ ...link, as: "STYLE", rel: "Preload" })).toBeTrue();
  });

  test("keeps stylesheets, prefetches, fetch preloads and links Bootloader looks up", () => {
    expect(isReleasablePreload({ ...link, rel: "stylesheet" })).toBeFalse();
    expect(isReleasablePreload({ ...link, rel: "prefetch" })).toBeFalse();
    expect(isReleasablePreload({ ...link, as: "fetch" })).toBeFalse();
    expect(isReleasablePreload({ ...link, as: "font" })).toBeFalse();
    expect(isReleasablePreload({ ...link, hasBootloaderHash: true })).toBeFalse();
    expect(isReleasablePreload({ ...link, hasId: true })).toBeFalse();
  });
});
