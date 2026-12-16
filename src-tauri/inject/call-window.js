/*
 * GENERATED FILE — DO NOT EDIT.
 * Source: inject/src/call-window.ts (bundled by inject/build.ts via `bun run build:inject`).
 */
"use strict";
(() => {
  // inject/src/messenger/lib/calls.ts
  var GATE_MODULE = "gkx";
  var CALL_ENCRYPTION_GATE = "16078";
  function openCallEncryptionGate(exports, heard) {
    const gate = exports.default;
    if (typeof gate !== "function") return false;
    let told = false;
    exports.default = new Proxy(gate, {
      apply(target, thisArg, args) {
        if (args[0] !== CALL_ENCRYPTION_GATE) return Reflect.apply(target, thisArg, args);
        if (heard && !told) {
          told = true;
          let own = "unknown";
          try {
            own = Reflect.apply(target, thisArg, args) === true ? "open" : "closed";
          } catch (_) {
          }
          heard(own);
        }
        return true;
      }
    });
    return true;
  }

  // inject/src/messenger/lib/module-factory.ts
  function sameArity(wrapped, original) {
    try {
      Object.defineProperty(wrapped, "length", { value: original.length });
    } catch {
    }
    return wrapped;
  }
  function wrapFactoryExports(factory, patch) {
    const tryPatch = (exports) => Boolean(exports) && typeof exports === "object" && patch(exports);
    return sameArity(function(...args) {
      const result = Reflect.apply(factory, this, args);
      for (const candidate of [result, ...args.slice(-2)]) {
        try {
          if (tryPatch(candidate)) break;
          if (candidate && typeof candidate === "object" && tryPatch(candidate.exports)) {
            break;
          }
        } catch {
        }
      }
      return result;
    }, factory);
  }

  // inject/src/call-window.ts
  var wrappedDefines = /* @__PURE__ */ new WeakSet();
  var wrappedFactories = /* @__PURE__ */ new WeakSet();
  var wrap = (value) => {
    if (typeof value !== "function" || wrappedDefines.has(value)) return value;
    const wrapped = new Proxy(value, {
      apply(target, thisArg, args) {
        const factory = args[2];
        if (args[0] === GATE_MODULE && typeof factory === "function" && !wrappedFactories.has(factory)) {
          const patched = wrapFactoryExports(factory, openCallEncryptionGate);
          wrappedFactories.add(patched);
          args[2] = patched;
        }
        return Reflect.apply(target, thisArg, args);
      }
    });
    wrappedDefines.add(wrapped);
    return wrapped;
  };
  try {
    let current = wrap(window.__d);
    Object.defineProperty(window, "__d", {
      configurable: true,
      enumerable: true,
      get: () => current,
      set: (value) => {
        current = wrap(value);
      }
    });
  } catch (_) {
  }
})();
