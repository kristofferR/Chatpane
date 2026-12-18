import { describe, expect, test } from "bun:test";
import { followSystemSetting, wrapDarkModeFactory } from "./dark-mode";

const SETTING = {
  initialGuessForDarkModeOnClient: true,
  initialClientStateGuess: false,
  initialSetting: "DISABLED",
};

/** A factory shaped like CometDarkMode's: it reads the setting through `o`. */
function darkModeFactory(read: (setting: { initialSetting: string }) => void) {
  return (_global: unknown, _require: unknown, _importDefault: unknown, namespace: unknown) => {
    const importNamespace = namespace as (name: string) => unknown;
    read(importNamespace("CometDarkModeSetting") as { initialSetting: string });
    return importNamespace("CometDarkModeRootClass");
  };
}

describe("followSystemSetting", () => {
  test("reads an account's own setting as following the system", () => {
    for (const own of ["DISABLED", "ENABLED", "UNDECLARED"]) {
      expect(followSystemSetting({ ...SETTING, initialSetting: own })).toEqual({
        ...SETTING,
        initialSetting: "USE_SYSTEM",
      });
    }
  });

  test("leaves a system setting and unknown shapes as Facebook sent them", () => {
    const system = { ...SETTING, initialSetting: "USE_SYSTEM" };
    expect(followSystemSetting(system)).toBe(system);
    for (const odd of [null, undefined, "DISABLED", { initialSetting: 1 }, {}]) {
      expect(followSystemSetting(odd)).toBe(odd);
    }
  });
});

describe("wrapDarkModeFactory", () => {
  test("the module reads the setting as following the system and reports the account's once", () => {
    const seen: string[] = [];
    const reported: string[] = [];
    const factory = wrapDarkModeFactory(
      darkModeFactory((setting) => seen.push(setting.initialSetting)),
      (own) => reported.push(own),
    );
    const modules: Record<string, unknown> = {
      CometDarkModeSetting: SETTING,
      CometDarkModeRootClass: "root-class",
    };
    const load = (name: string) => modules[name];
    expect(factory(globalThis, load, load, load, null, {}, {})).toBe("root-class");
    factory(globalThis, load, load, load, null, {}, {});
    expect(seen).toEqual(["USE_SYSTEM", "USE_SYSTEM"]);
    expect(reported).toEqual(["DISABLED"]);
    expect(SETTING.initialSetting).toBe("DISABLED");
  });

  test("keeps the factory's arity for Haste", () => {
    const factory = wrapDarkModeFactory(
      darkModeFactory(() => {}),
      () => {},
    );
    expect(factory.length).toBe(4);
  });
});
