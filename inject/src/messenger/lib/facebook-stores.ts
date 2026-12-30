import { defaultExport, type Load } from "./facebook-loader";
import { sameArity } from "./module-factory";

const RELEASE_BUFFER_LIMIT = 10;
const constructors = new WeakMap<object, object>();
const wrappedGetters = new WeakSet<object>();

/**
 * Comet passes gcReleaseBufferSize into RelayModernStore. After construction
 * that field is minified, and shrinking a full buffer then wouldn't evict
 * the excess (Relay shifts just one entry per release).
 */
function wrapStoreConstructor(Store: unknown): unknown {
  if (typeof Store !== "function") return Store;
  const known = constructors.get(Store);
  if (known) return known;
  if (typeof Store.prototype?.retain !== "function") return Store;
  const wrapped = new Proxy(Store, {
    construct(target, args, newTarget) {
      try {
        const options: unknown = args[1];
        if (options && typeof options === "object") {
          const size = Object.getOwnPropertyDescriptor(options, "gcReleaseBufferSize");
          if (size && Number.isSafeInteger(size.value) && size.value > RELEASE_BUFFER_LIMIT) {
            // Don't mutate shared options or invoke unrelated getters.
            const descriptors = Object.getOwnPropertyDescriptors(options);
            descriptors.gcReleaseBufferSize = { ...size, value: RELEASE_BUFFER_LIMIT };
            args[1] = Object.create(Object.getPrototypeOf(options), descriptors);
          }
        }
      } catch {
        // Unrecognized options pass through. Always construct exactly once.
      }
      return Reflect.construct(target, args, newTarget);
    },
  });
  // Direct returns, namespace exports and live getters can all alias one class.
  constructors.set(Store, wrapped);
  constructors.set(wrapped, wrapped);
  return wrapped;
}

function patchStore(container: unknown, key: "exports" | "default") {
  if (!container || typeof container !== "object") return;
  const wrap = (value: unknown) => {
    try {
      if (key === "exports") patchStore(value, "default");
      return wrapStoreConstructor(value);
    } catch {
      return value;
    }
  };
  try {
    const descriptor = Object.getOwnPropertyDescriptor(container, key);
    if (!descriptor) return;
    const getter = descriptor.get;
    if (getter && descriptor.configurable && !wrappedGetters.has(getter)) {
      // Preserve lazy, live exports and their receiver. Don't read at install.
      const get = function (this: unknown) {
        return wrap(getter.call(this));
      };
      wrappedGetters.add(get);
      Object.defineProperty(container, key, { ...descriptor, get });
    } else if ("value" in descriptor) {
      const value = wrap(descriptor.value);
      if (value !== descriptor.value)
        Object.defineProperty(container, key, { ...descriptor, value });
    }
  } catch {
    // Frozen exports and unfamiliar namespaces stay with Facebook.
  }
}

type Factory = (...args: unknown[]) => unknown;

function wrapStoreFactory(factory: Factory) {
  return new Proxy(factory, {
    apply(target, receiver, params) {
      const result = Reflect.apply(target, receiver, params);
      // Haste's module slot varies, and dependencies can follow the exports.
      for (const candidate of params.slice(4)) {
        patchStore(candidate, "exports");
        patchStore(candidate, "default");
      }
      patchStore(result, "default");
      try {
        return wrapStoreConstructor(result);
      } catch {
        return result;
      }
    },
  });
}

/** Chain the existing Chatpane module interceptor, including Facebook's stub replay. */
export function interceptRelayStore(page: object) {
  const descriptor = Object.getOwnPropertyDescriptor(page, "__d");
  if (!descriptor?.configurable || !descriptor.get || !descriptor.set) return;
  const originalGet = descriptor.get;
  const wrapped = new WeakSet<object>();
  const loaders = new WeakMap<object, Factory>();
  // Wrap on read so a preinstalled loader is covered without invoking its setter twice.
  Object.defineProperty(page, "__d", {
    ...descriptor,
    get() {
      const value: unknown = originalGet.call(this);
      if (typeof value !== "function") return value;
      const known = loaders.get(value);
      if (known) return known;
      const define = sameArity(function (this: unknown, ...args: unknown[]) {
        const name = args[0];
        if (name === "relay-runtime/store/RelayModernStore" || name === "RelayModernStore") {
          const factory = args[2];
          if (typeof factory === "function" && !wrapped.has(factory)) {
            try {
              const patched = wrapStoreFactory(factory as Factory);
              wrapped.add(patched);
              args[2] = patched;
            } catch {}
          }
        }
        return Reflect.apply(value, this, args);
      }, value as Factory);
      loaders.set(value, define);
      loaders.set(define, define);
      return define;
    },
  });
}

/**
 * Only ask the live environment to collect. Relay checks its holds and marks
 * retained operations itself. RelayPrefetchedResponseProvider already clears
 * streams by actor/query/variables on unsubscribe. A completed stream alone
 * doesn't prove consumption, and a later clear can hit a new preloader.
 */
export function collectRelayStore(load: Load | null) {
  try {
    const environment = defaultExport(load?.("CometRelayEnvironment")) as {
      getStore?: () => { scheduleGC?: () => unknown; gc?: () => unknown };
    } | null;
    const store = environment?.getStore?.();
    const collect = store?.scheduleGC ?? store?.gc;
    if (typeof collect === "function") {
      const result = collect.call(store);
      if (result instanceof Promise) result.catch(() => {});
    }
  } catch {
    // Missing, renamed or still loading. Try again on the next idle transition.
  }
}
