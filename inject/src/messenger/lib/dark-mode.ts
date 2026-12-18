/* Facebook's own dark mode setting, overruled by Settings → Theme. */

import { sameArity } from "./module-factory";

type Factory = (...args: unknown[]) => unknown;

/** Facebook's module that applies the account's dark mode setting. */
export const DARK_MODE_MODULE = "CometDarkMode";

/** The server config `CometDarkMode` reads the account's setting from. */
const SETTING_MODULE = "CometDarkModeSetting";

/** Facebook's setting value for following the system's light or dark mode. */
const FOLLOW_SYSTEM = "USE_SYSTEM";

/**
 * The account's setting, read as "follow the system". Anything that isn't a
 * setting Chatpane recognises is returned as Facebook sent it.
 */
export function followSystemSetting(setting: unknown): unknown {
  if (!setting || typeof setting !== "object") return setting;
  const own = (setting as { initialSetting?: unknown }).initialSetting;
  if (typeof own !== "string" || own === FOLLOW_SYSTEM) return setting;
  return { ...setting, initialSetting: FOLLOW_SYSTEM };
}

/**
 * A Facebook account can turn dark mode on or off for itself. Messenger then
 * ignores `prefers-color-scheme`, which Chatpane sets from Settings → Theme,
 * and draws the account's mode inside Chatpane's window of the other one: dark
 * text on a dark translucent backdrop, for one. Wrap `CometDarkMode`'s factory
 * so its imports read the account's setting as "follow the system", which
 * leaves Chatpane's choice as the only one. `onOverride` gets the account's
 * own setting the first time it is overruled.
 */
export function wrapDarkModeFactory(factory: Factory, onOverride: (own: string) => void): Factory {
  let reported = false;
  const followSystem = (load: unknown) => {
    if (typeof load !== "function") return load;
    return function (this: unknown, ...args: unknown[]) {
      const setting = Reflect.apply(load, this, args);
      if (args[0] !== SETTING_MODULE) return setting;
      const followed = followSystemSetting(setting);
      if (followed !== setting && !reported) {
        reported = true;
        const own = (setting as { initialSetting: string }).initialSetting;
        onOverride(/^[A-Z_]{1,20}$/.test(own) ? own : "unknown");
      }
      return followed;
    };
  };
  return sameArity(function (this: unknown, ...args: unknown[]) {
    // Haste passes (global, require, importDefault, importNamespace, ...).
    for (let i = 1; i <= 3; i++) args[i] = followSystem(args[i]);
    return Reflect.apply(factory, this, args);
  }, factory);
}
