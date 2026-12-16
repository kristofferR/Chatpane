/* -------------------- The window Messenger opens for a call -------------------- */
// Chatpane's features stay out of a call's window (see `init_script` in
// window.rs). This is the one thing a call needs there: the call's own page
// decides how its media is encrypted, and asks the same gate the Messenger
// window does (#355, lib/calls.ts).
import { GATE_MODULE, openCallEncryptionGate } from "./messenger/lib/calls";
import { wrapFactoryExports } from "./messenger/lib/module-factory";

type Define = (this: unknown, ...args: unknown[]) => unknown;
type Factory = (...args: unknown[]) => unknown;

// Facebook's loader replays the definitions its stub queued: wrap each define
// function, and the gate's factory, once.
const wrappedDefines = new WeakSet<object>();
const wrappedFactories = new WeakSet<object>();
const wrap = (value: unknown): unknown => {
  if (typeof value !== "function" || wrappedDefines.has(value)) return value;
  const wrapped = new Proxy(value as Define, {
    apply(target, thisArg, args: unknown[]) {
      const factory = args[2];
      if (
        args[0] === GATE_MODULE &&
        typeof factory === "function" &&
        !wrappedFactories.has(factory)
      ) {
        const patched = wrapFactoryExports(factory as Factory, openCallEncryptionGate);
        wrappedFactories.add(patched);
        args[2] = patched;
      }
      return Reflect.apply(target, thisArg, args);
    },
  });
  wrappedDefines.add(wrapped);
  return wrapped;
};
try {
  let current = wrap((window as unknown as { __d?: unknown }).__d);
  Object.defineProperty(window, "__d", {
    configurable: true,
    enumerable: true,
    get: () => current,
    set: (value) => {
      current = wrap(value);
    },
  });
} catch (_) {
  // The loader property could not be replaced: the call runs as Messenger
  // would have run it.
}
