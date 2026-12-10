import { patchNicknameReplies } from "./nickname-replies";
import { nativeSnippetPrefixes, patchNicknameSnippets, readDraftLabel } from "./nickname-snippets";
import { patchNicknameThreadTitles } from "./nickname-thread-titles";
import {
  type NicknamePreference,
  patchNicknameContext,
  patchNicknameThreadContext,
} from "./nicknames";

export type FacebookModuleDefine = (this: unknown, ...args: unknown[]) => unknown;

type FacebookModuleFactory = (this: unknown, ...args: unknown[]) => unknown;

export interface FacebookFTSRestoreSync {
  setKeepWhileLoop_FOR_TESTING_ONLY(keepRunning: boolean): void;
  setIsStarted(started: boolean): void;
  startSyncingLoop(): unknown;
}

export interface FacebookSearchInputDescriptor {
  hasAccessibleName: boolean;
  insideForm: boolean;
  insideMain: boolean;
  role: string | null;
  type: string;
}

export function isConversationSearchInput({
  hasAccessibleName,
  insideForm,
  insideMain,
  role,
  type,
}: FacebookSearchInputDescriptor): boolean {
  if (!insideMain || insideForm) return false;
  return (
    type === "search" ||
    role === "searchbox" ||
    (type === "text" && role === null && hasAccessibleName)
  );
}

const NULL_COMPONENT_MODULES = new Set([
  // Chatpane's CSS already hides this entire Facebook-wide header tree. Removing
  // the React root prevents its search, notification, account, and portal work.
  "CometBaseAppNavigation.react",
  // Messenger's server-driven promotion banner is not part of messaging.
  "MWInboxQuickPromotionWrapper.react",
  "MWInboxQuickPromotionWrapperImportUnconditionally.react",
  "MAWSecureThreadQuickPromotion.react",
  "MWThreadListQP.react",
  "MWMessageSearchEBRestoreUpsell.react",
  // Chatpane owns desktop notification delivery; Facebook's browser-push root
  // is redundant inside the native WebView.
  "CometBrowserPushRoot.react",
  // Casting is Facebook-wide video chrome, not Messenger media playback.
  "CometCastingMiniplayerRoot.react",
]);

const TELEMETRY_MODULES = new Set([
  "Banzai",
  "BanzaiLazyQueue",
  "DOMMutationTracker",
  "FalcoLoggerInternal",
  "ImageMutationTracker",
  "ODS",
  "RSTWebWorkerClientMainThreadImpl",
  "ResponsiveTrackerMainThread",
  "ScrollPerfTracker",
  "TimeSpentImmediateActiveSecondsLogger",
  "TimeSpentImmediateActiveSecondsLoggerComet",
  "TypingPerfMetric",
  "ZenonLSLogsUploader",
  "hyperionAutoLogging",
]);
const BACKGROUND_SERVICE_MODULES = new Set(["MAWFTSRestoreSync"]);
const ODS_METHODS = ["bumpEntityKey", "bumpFraction", "flush", "setEntitySample"] as const;
const FALCO_METHODS = ["log", "logAsync", "logCritical", "logImmediately"] as const;
const HYPERION_METHODS = ["init", "initSurfaces"] as const;
const TYPING_PERF_METHODS = ["init", "track", "start", "measure"] as const;
const NICKNAME_DEPS = ["react", "I64", "LSMessagingThreadTypeUtil"] as const;
const NICKNAME_SNIPPET_DEPS = [
  "react",
  "I64",
  "LSMessagingThreadTypeUtil",
  "ReStoreVaulting",
] as const;

type TelemetryMethodSpec = readonly [method: string, blockedResult: () => unknown];

const returnUndefined = () => undefined;
const returnFalse = () => false;
const returnEmptyArray = () => [];
const returnResolvedPromise = () => Promise.resolve();
const noop = () => {};
const returnNoop = () => noop;

const TYPING_PERF_SPECS: readonly TelemetryMethodSpec[] = TYPING_PERF_METHODS.map(
  (method) => [method, returnNoop] as const,
);

// Repeated telemetry producers consult shouldBlockTelemetry() on every call so
// toggling the setting takes effect immediately. One-shot boot-time setup hooks
// (RSTWebWorkerClientMainThreadImpl.startRSTFromMainThread,
// ResponsiveTrackerMainThread.init/start, hyperionAutoLogging.AutoLogging.init*,
// DOMMutationTracker.init, ImageMutationTracker.init, ScrollPerfTracker.init)
// suppress calls made while blocking is on; toggling after boot takes effect on
// reload without replaying skipped setup or tearing down running trackers.
const TELEMETRY_METHOD_SPECS = new Map<string, readonly TelemetryMethodSpec[]>([
  ["Banzai", [["post", returnUndefined]]],
  ["ODS", ODS_METHODS.map((method) => [method, returnUndefined] as const)],
  ["TimeSpentImmediateActiveSecondsLogger", [["maybeReportActiveSecond", returnUndefined]]],
  ["TimeSpentImmediateActiveSecondsLoggerComet", [["maybeReportActiveSecond", returnUndefined]]],
  ["RSTWebWorkerClientMainThreadImpl", [["startRSTFromMainThread", returnUndefined]]],
  [
    "ResponsiveTrackerMainThread",
    (["init", "postEvent", "postEventLightweight", "start"] as const).map(
      (method) => [method, returnUndefined] as const,
    ),
  ],
  ["DOMMutationTracker", [["init", returnUndefined]]],
  ["ImageMutationTracker", [["init", returnUndefined]]],
  ["ScrollPerfTracker", [["init", returnUndefined]]],
  ["TypingPerfMetric", TYPING_PERF_SPECS],
  [
    "BanzaiLazyQueue",
    [
      ["queuePost", returnUndefined],
      ["flushQueue", returnEmptyArray],
    ],
  ],
  [
    "ZenonLSLogsUploader",
    (
      [
        "logCallStartEvents",
        "uploadLogs",
        "uploadLSLogs",
        "uploadPendingLogs",
        "maybeUploadLogs",
        "upload",
        "startUploadingLogs",
      ] as const
    ).map((method) => [method, returnResolvedPromise] as const),
  ],
]);

const wrappedTelemetryMethods = new WeakSet<object>();
const wrappedFalcoFactories = new WeakSet<object>();

function nullComponent() {
  return null;
}

Object.defineProperty(nullComponent, "displayName", {
  value: "ChatpaneNullFacebookComponent",
});

type ComponentReplacement = typeof nullComponent;

function replaceFunctionExport(value: unknown, replacement: ComponentReplacement): unknown {
  if (typeof value === "function") return replacement;
  if (!value || typeof value !== "object") return value;

  const record = value as Record<string, unknown>;
  if (typeof record.default === "function") {
    try {
      record.default = replacement;
    } catch (_) {}
  }
  return value;
}

function replaceComponentExports(
  result: unknown,
  factoryArgs: unknown[],
  replacement: ComponentReplacement,
): unknown {
  // Facebook's Haste factory ABI exposes module and exports in the final two
  // positions. Do not inspect dependency arguments: some are objects with
  // unrelated default exports that must remain untouched.
  const firstExportIndex = Math.max(0, factoryArgs.length - 2);
  for (let index = firstExportIndex; index < factoryArgs.length; index++) {
    const candidate = factoryArgs[index];
    if (!candidate || typeof candidate !== "object") continue;
    const record = candidate as Record<string, unknown>;
    // biome-ignore lint/suspicious/noPrototypeBuiltins: Object.hasOwn is ES2022; the inject target is ES2020.
    if (Object.prototype.hasOwnProperty.call(record, "exports")) {
      try {
        record.exports = replaceFunctionExport(record.exports, replacement);
      } catch (_) {}
    }
    replaceFunctionExport(record, replacement);
  }
  return replaceFunctionExport(result, replacement);
}

function findFTSRestoreSync(
  value: unknown,
  seen: WeakSet<object>,
): FacebookFTSRestoreSync | undefined {
  if (!value || typeof value !== "object" || seen.has(value)) return undefined;
  seen.add(value);
  const record = value as Record<string, unknown>;
  const getter = record.getFTSRestoreSync;
  if (typeof getter === "function") {
    try {
      const restore = Reflect.apply(getter, value, []) as
        | Partial<FacebookFTSRestoreSync>
        | undefined;
      if (
        restore &&
        typeof restore.setKeepWhileLoop_FOR_TESTING_ONLY === "function" &&
        typeof restore.setIsStarted === "function" &&
        typeof restore.startSyncingLoop === "function"
      ) {
        return restore as FacebookFTSRestoreSync;
      }
    } catch (_) {}
  }
  return findFTSRestoreSync(record.default, seen);
}

function captureFTSRestoreSync(
  result: unknown,
  factoryArgs: unknown[],
  onFTSRestoreSync: (restore: FacebookFTSRestoreSync) => void,
) {
  const seen = new WeakSet<object>();
  const inspect = (value: unknown) => {
    const restore = findFTSRestoreSync(value, seen);
    if (restore) onFTSRestoreSync(restore);
  };
  inspect(result);
  for (let index = 4; index < factoryArgs.length; index++) {
    const candidate = factoryArgs[index];
    inspect(candidate);
    if (candidate && typeof candidate === "object") {
      inspect((candidate as Record<string, unknown>).exports);
    }
  }
}

/**
 * Keeps Messenger's expensive encrypted-history index restoration asleep until
 * the user explicitly opens conversation search.
 */
export class FacebookFTSIdleCoordinator {
  private active = false;
  private readonly restores = new Set<FacebookFTSRestoreSync>();

  register(restore: FacebookFTSRestoreSync) {
    if (this.restores.has(restore)) return;
    this.restores.add(restore);
    if (this.active) this.start(restore);
    else this.stop(restore);
  }

  wake() {
    if (this.active) return;
    this.active = true;
    for (const restore of this.restores) this.start(restore);
  }

  pause() {
    this.active = false;
    for (const restore of this.restores) this.stop(restore);
  }

  private start(restore: FacebookFTSRestoreSync) {
    try {
      restore.setKeepWhileLoop_FOR_TESTING_ONLY(true);
      restore.setIsStarted(false);
      const result = restore.startSyncingLoop();
      if (result && typeof (result as PromiseLike<unknown>).then === "function") {
        Promise.resolve(result).catch(() => {});
      }
    } catch (_) {}
  }

  private stop(restore: FacebookFTSRestoreSync) {
    try {
      restore.setKeepWhileLoop_FOR_TESTING_ONLY(false);
    } catch (_) {}
  }
}

function preserveArity<T extends (...args: unknown[]) => unknown>(
  wrapper: T,
  original: { length: number },
): T {
  try {
    Object.defineProperty(wrapper, "length", { value: original.length });
  } catch (_) {}
  return wrapper;
}

function readProperty(record: Record<string, unknown>, key: string): unknown {
  try {
    return record[key];
  } catch (_) {
    return undefined;
  }
}

function wrapTelemetryFunction(
  original: FacebookModuleFactory,
  shouldBlockTelemetry: () => boolean,
  blockedResult: () => unknown,
): FacebookModuleFactory {
  if (wrappedTelemetryMethods.has(original)) return original;
  const wrapped = preserveArity(function (this: unknown, ...args: unknown[]) {
    if (shouldBlockTelemetry()) return blockedResult();
    return Reflect.apply(original, this, args);
  }, original);
  wrappedTelemetryMethods.add(wrapped);
  return wrapped;
}

function wrapTelemetryMethod(
  record: Record<string, unknown>,
  key: string,
  shouldBlockTelemetry: () => boolean,
  blockedResult: () => unknown = returnUndefined,
): boolean {
  const original = readProperty(record, key);
  if (typeof original !== "function") return false;
  if (wrappedTelemetryMethods.has(original)) return true;

  const wrapped = wrapTelemetryFunction(
    original as FacebookModuleFactory,
    shouldBlockTelemetry,
    blockedResult,
  );
  try {
    record[key] = wrapped;
    return readProperty(record, key) === wrapped;
  } catch (_) {
    return false;
  }
}

function patchFalcoLogger(value: unknown, shouldBlockTelemetry: () => boolean) {
  if (!value || typeof value !== "object") return;
  const logger = value as Record<string, unknown>;
  for (const method of FALCO_METHODS) {
    wrapTelemetryMethod(logger, method, shouldBlockTelemetry);
  }
}

function wrapFalcoFactory(record: Record<string, unknown>, shouldBlockTelemetry: () => boolean) {
  const original = readProperty(record, "create");
  if (typeof original !== "function" || wrappedFalcoFactories.has(original)) return;

  const wrapped = function (this: unknown, ...args: unknown[]) {
    const logger = Reflect.apply(original, this, args);
    patchFalcoLogger(logger, shouldBlockTelemetry);
    return logger;
  };
  wrappedFalcoFactories.add(wrapped);
  try {
    record.create = wrapped;
  } catch (_) {}
}

function patchHyperionAutoLogging(
  record: Record<string, unknown>,
  shouldBlockTelemetry: () => boolean,
) {
  const autoLogging = readProperty(record, "AutoLogging");
  if (!autoLogging || typeof autoLogging !== "object") return;
  const target = autoLogging as Record<string, unknown>;

  let needsProxy = false;
  for (const method of HYPERION_METHODS) {
    if (
      typeof readProperty(target, method) === "function" &&
      !wrapTelemetryMethod(target, method, shouldBlockTelemetry, returnFalse)
    ) {
      needsProxy = true;
    }
  }
  if (!needsProxy) return;

  // AutoLogging can be a frozen namespace object while the Haste exports object
  // holding it is writable. Proxy a mutable shadow shell (to avoid frozen-target
  // Proxy invariants) so untouched methods keep `target` as their receiver.
  try {
    const overrides = new Map<PropertyKey, FacebookModuleFactory>();
    for (const method of HYPERION_METHODS) {
      const original = readProperty(target, method);
      if (typeof original !== "function" || wrappedTelemetryMethods.has(original)) continue;
      const wrapped = function (this: unknown, ...args: unknown[]) {
        if (shouldBlockTelemetry()) return false;
        return Reflect.apply(original, this === proxy ? target : this, args);
      };
      wrappedTelemetryMethods.add(wrapped);
      overrides.set(method, wrapped);
    }
    if (overrides.size === 0) return;

    const boundMethods = new WeakMap<FacebookModuleFactory, FacebookModuleFactory>();
    const wrapMethod = (fn: FacebookModuleFactory): FacebookModuleFactory => {
      let bound = boundMethods.get(fn);
      if (!bound) {
        bound = function (this: unknown, ...args: unknown[]) {
          return Reflect.apply(fn, this === proxy ? target : this, args);
        };
        boundMethods.set(fn, bound);
      }
      return bound;
    };

    const shadow = Object.create(Object.getPrototypeOf(target) as object | null) as Record<
      string,
      unknown
    >;
    const proxy: Record<string, unknown> = new Proxy(shadow, {
      get(_shadow, prop) {
        const overridden = overrides.get(prop);
        if (overridden !== undefined) return overridden;
        const value: unknown = Reflect.get(target, prop, target);
        return typeof value === "function" ? wrapMethod(value as FacebookModuleFactory) : value;
      },
      has(_shadow, prop) {
        return Reflect.has(target, prop);
      },
      ownKeys() {
        return Reflect.ownKeys(target);
      },
      getOwnPropertyDescriptor(_shadow, prop) {
        const descriptor = Reflect.getOwnPropertyDescriptor(target, prop);
        if (!descriptor) return undefined;
        const overridden = overrides.get(prop);
        if (overridden !== undefined) {
          return {
            configurable: true,
            enumerable: descriptor.enumerable ?? true,
            writable: true,
            value: overridden,
          };
        }
        return { ...descriptor, configurable: true };
      },
    });
    record.AutoLogging = proxy;
  } catch (_) {}
}

function patchMethodsOnObject(
  record: Record<string, unknown>,
  specs: readonly TelemetryMethodSpec[],
  shouldBlockTelemetry: () => boolean,
) {
  for (const [method, blockedResult] of specs) {
    wrapTelemetryMethod(record, method, shouldBlockTelemetry, blockedResult);
  }
}

function patchTelemetryTarget(
  value: unknown,
  specs: readonly TelemetryMethodSpec[],
  shouldBlockTelemetry: () => boolean,
  seen: WeakSet<object>,
  namedExportKey?: string,
) {
  if (!value || (typeof value !== "object" && typeof value !== "function")) return;
  if (seen.has(value)) return;
  seen.add(value);

  const record = value as Record<string, unknown>;
  patchMethodsOnObject(record, specs, shouldBlockTelemetry);

  if (typeof value === "function") {
    const proto = readProperty(record, "prototype");
    if (proto && typeof proto === "object" && !seen.has(proto)) {
      seen.add(proto);
      patchMethodsOnObject(proto as Record<string, unknown>, specs, shouldBlockTelemetry);
    }
    return;
  }

  const defaultExport = readProperty(record, "default");
  if (defaultExport !== undefined && defaultExport !== value) {
    patchTelemetryTarget(defaultExport, specs, shouldBlockTelemetry, seen, namedExportKey);
  }
  if (namedExportKey) {
    const namedExport = readProperty(record, namedExportKey);
    if (namedExport !== undefined && namedExport !== value) {
      patchTelemetryTarget(namedExport, specs, shouldBlockTelemetry, seen);
    }
  }
}

function patchTelemetryValue(
  moduleName: string,
  value: unknown,
  shouldBlockTelemetry: () => boolean,
  seen: WeakSet<object>,
) {
  const specs = TELEMETRY_METHOD_SPECS.get(moduleName);
  if (specs) {
    patchTelemetryTarget(value, specs, shouldBlockTelemetry, seen, moduleName);
    return;
  }
  if (!value || typeof value !== "object" || seen.has(value)) return;
  seen.add(value);
  const record = value as Record<string, unknown>;

  if (moduleName === "FalcoLoggerInternal") {
    wrapFalcoFactory(record, shouldBlockTelemetry);
  } else if (moduleName === "hyperionAutoLogging") {
    patchHyperionAutoLogging(record, shouldBlockTelemetry);
  }

  const defaultExport = readProperty(record, "default");
  if (defaultExport && defaultExport !== value && typeof defaultExport === "object") {
    patchTelemetryValue(moduleName, defaultExport, shouldBlockTelemetry, seen);
  }
}

function patchTelemetryExports(
  moduleName: string,
  result: unknown,
  factoryArgs: unknown[],
  shouldBlockTelemetry: () => boolean,
) {
  const seen = new WeakSet<object>();
  patchTelemetryValue(moduleName, result, shouldBlockTelemetry, seen);
  const firstExportIndex = Math.max(0, factoryArgs.length - 2);
  for (let index = firstExportIndex; index < factoryArgs.length; index++) {
    const candidate = factoryArgs[index];
    patchTelemetryValue(moduleName, candidate, shouldBlockTelemetry, seen);
    if (!candidate || typeof candidate !== "object") continue;
    const record = candidate as Record<string, unknown>;
    // biome-ignore lint/suspicious/noPrototypeBuiltins: Object.hasOwn is ES2022; the inject target is ES2020.
    if (Object.prototype.hasOwnProperty.call(record, "exports")) {
      patchTelemetryValue(moduleName, readProperty(record, "exports"), shouldBlockTelemetry, seen);
    }
  }
  return result;
}

function wrapFactory(
  moduleName: string,
  factory: FacebookModuleFactory,
  shouldBlockTelemetry: () => boolean,
  onFTSRestoreSync: (restore: FacebookFTSRestoreSync) => void,
  onFacebookError: (error: unknown) => void,
  onWorkerSetup: (exports: unknown) => void,
  onProcessingLogger: (exports: unknown) => void,
  onWorkerLifecycle: (exports: unknown) => void,
  nicknamePreference?: NicknamePreference,
): FacebookModuleFactory {
  const wrapped = function (this: unknown, ...factoryArgs: unknown[]) {
    const result = Reflect.apply(factory, this, factoryArgs);
    try {
      if (
        (moduleName === "MWPContactContext.react" ||
          moduleName === "useLSGetThreadTitle.react" ||
          moduleName === "MWPThreadCapabilitiesContext" ||
          moduleName === "MWThreadSnippetForDisplay.react" ||
          moduleName === "useMWReplySnippetContent") &&
        nicknamePreference
      ) {
        // This Haste module imports React through the namespace dependency slot.
        // Patch before consumers receive the provider, so React owns every render.
        if (moduleName === "MWThreadSnippetForDisplay.react") {
          nativeSnippetPrefixes.draftLabel = readDraftLabel(
            Function.prototype.toString.call(factory),
          );
        }
        const importModule = factoryArgs[3];
        if (typeof importModule === "function") {
          const react: unknown = importModule("react");
          const patch = (value: unknown) => {
            if (moduleName === "useMWReplySnippetContent") {
              patchNicknameReplies(value, (name) => importModule(name), nicknamePreference);
            } else if (moduleName === "MWThreadSnippetForDisplay.react") {
              patchNicknameSnippets(value, (name) => importModule(name), nicknamePreference);
            } else if (moduleName === "useLSGetThreadTitle.react") {
              patchNicknameThreadTitles(value, (name) => importModule(name), nicknamePreference);
            } else if (moduleName === "MWPThreadCapabilitiesContext") {
              const types = importModule("LSMessagingThreadTypeUtil") as { isGroup?: unknown };
              patchNicknameThreadContext(value, react, types?.isGroup);
            } else patchNicknameContext(value, react, nicknamePreference);
          };
          for (const candidate of [result, ...factoryArgs.slice(-2)]) {
            patch(candidate);
            if (candidate && typeof candidate === "object") {
              patch((candidate as Record<string, unknown>).exports);
            }
          }
        }
        return result;
      }
      if (
        moduleName === "MAWSetupWorker" ||
        moduleName === "MAWWebWorkerSingleton" ||
        moduleName === "shouldUseMAWSharedWorker" ||
        moduleName === "MAWBridgeUIEventQueueQPLLogger"
      ) {
        const observe =
          moduleName === "MAWSetupWorker"
            ? onWorkerSetup
            : moduleName === "MAWWebWorkerSingleton"
              ? onWorkerLifecycle
              : moduleName === "shouldUseMAWSharedWorker"
                ? preferDedicatedWorkerExports
                : onProcessingLogger;
        for (const candidate of [result, ...factoryArgs.slice(-2)]) {
          try {
            observe(candidate);
            if (candidate && typeof candidate === "object") {
              observe((candidate as Record<string, unknown>).exports);
            }
          } catch (_) {}
        }
        return result;
      }
      if (moduleName === "ErrorPubSub") {
        observeFacebookErrors(result, factoryArgs, onFacebookError);
        return result;
      }
      if (NULL_COMPONENT_MODULES.has(moduleName)) {
        return replaceComponentExports(result, factoryArgs, nullComponent);
      }
      if (BACKGROUND_SERVICE_MODULES.has(moduleName)) {
        captureFTSRestoreSync(result, factoryArgs, onFTSRestoreSync);
        return result;
      }
      return patchTelemetryExports(moduleName, result, factoryArgs, shouldBlockTelemetry);
    } catch (_) {
      return result;
    }
  };
  // Haste records the generated factory arity and uses it to select the
  // invocation ABI. Rest-parameter wrappers otherwise report length 0.
  return preserveArity(wrapped, factory);
}

/**
 * Run each module definition through `intercept` once. Until Facebook's loader
 * arrives, a stub queues definitions, and the loader replays them with the
 * factories Chatpane already wrapped; a second pass would wrap the wrapper.
 * `intercepted` is shared by every define this wraps, the stub and the loader.
 */
export function interceptOnce(
  define: FacebookModuleDefine,
  intercept: (define: FacebookModuleDefine) => FacebookModuleDefine,
  intercepted: WeakSet<object>,
): FacebookModuleDefine {
  const record: FacebookModuleDefine = preserveArity(function (this: unknown, ...args: unknown[]) {
    const factory = args[2];
    if (typeof factory === "function") intercepted.add(factory);
    return define.apply(this, args);
  }, define);
  const chain = intercept(record);
  return preserveArity(function (this: unknown, ...args: unknown[]) {
    const factory = args[2];
    if (typeof factory === "function" && intercepted.has(factory)) {
      return define.apply(this, args);
    }
    return chain.apply(this, args);
  }, define);
}

/**
 * Wrap Facebook's Haste module registration function. Exact module names keep
 * the optimization fail-open when Facebook changes its internals: unknown
 * names and loader shapes pass through untouched in a single O(1) Map lookup
 * with zero Proxy traps.
 */
export function createFacebookModuleDefineInterceptor(
  define: FacebookModuleDefine,
  shouldBlockTelemetry: () => boolean,
  onFTSRestoreSync: (restore: FacebookFTSRestoreSync) => void = () => {},
  onFacebookError: (error: unknown) => void = () => {},
  onWorkerSetup: (exports: unknown) => void = () => {},
  onProcessingLogger: (exports: unknown) => void = () => {},
  onWorkerLifecycle: (exports: unknown) => void = () => {},
  preferDedicatedWorker = false,
  nicknamePreference?: NicknamePreference,
  externalDefines?: ReadonlyMap<string, FacebookModuleDefine>,
): FacebookModuleDefine {
  const dispatch = new Map<string, (thisArg: unknown, args: unknown[]) => unknown>();
  const targetFor = (moduleName: string): FacebookModuleDefine =>
    externalDefines?.get(moduleName) ?? define;

  const registerWrapped = (moduleName: string, extraDeps?: readonly string[]) => {
    const nextDefine = targetFor(moduleName);
    dispatch.set(moduleName, (thisArg, args) => {
      // Haste only permits imports declared at registration. Nickname hooks
      // need React's external-store hook and key/type helpers declared upfront.
      if (extraDeps && Array.isArray(args[1])) {
        args[1] = [...new Set([...args[1], ...extraDeps])];
      }
      args[2] = wrapFactory(
        moduleName,
        args[2] as FacebookModuleFactory,
        shouldBlockTelemetry,
        onFTSRestoreSync,
        onFacebookError,
        onWorkerSetup,
        onProcessingLogger,
        onWorkerLifecycle,
        nicknamePreference,
      );
      return nextDefine.apply(thisArg, args);
    });
  };

  if (nicknamePreference !== undefined) {
    registerWrapped("MWPContactContext.react");
    registerWrapped("useLSGetThreadTitle.react", NICKNAME_DEPS);
    registerWrapped("MWPThreadCapabilitiesContext", NICKNAME_DEPS);
    registerWrapped("MWThreadSnippetForDisplay.react", NICKNAME_SNIPPET_DEPS);
    registerWrapped("useMWReplySnippetContent", NICKNAME_DEPS);
  }
  if (preferDedicatedWorker) registerWrapped("shouldUseMAWSharedWorker");
  registerWrapped("MAWSetupWorker");
  registerWrapped("MAWWebWorkerSingleton");
  registerWrapped("MAWBridgeUIEventQueueQPLLogger");
  registerWrapped("ErrorPubSub");
  for (const moduleName of NULL_COMPONENT_MODULES) registerWrapped(moduleName);
  for (const moduleName of BACKGROUND_SERVICE_MODULES) registerWrapped(moduleName);
  for (const moduleName of TELEMETRY_MODULES) registerWrapped(moduleName);

  if (externalDefines) {
    for (const [moduleName, externalDefine] of externalDefines) {
      if (!dispatch.has(moduleName)) {
        dispatch.set(moduleName, (thisArg, args) => externalDefine.apply(thisArg, args));
      }
    }
  }

  return preserveArity(function (this: unknown, ...args: unknown[]) {
    const moduleName = args[0];
    if (typeof moduleName === "string") {
      const handle = dispatch.get(moduleName);
      if (handle !== undefined && typeof args[2] === "function") {
        return handle(this, args);
      }
    }
    return define.apply(this, args);
  }, define);
}

const dedicatedWorkerGates = new WeakSet<object>();

/** Keep Messenger's backend in the page's process on macOS, not an expendable shared-worker process. */
function preferDedicatedWorkerExports(value: unknown) {
  if (!value || typeof value !== "object") return;
  const exports = value as Record<string, unknown>;
  const gate = exports.shouldUseMAWSharedWorker;
  if (typeof gate !== "function" || gate.length !== 0 || dedicatedWorkerGates.has(gate)) return;
  const wrapped = new Proxy(gate, {
    apply(target, receiver, args) {
      const result: unknown = Reflect.apply(target, receiver, args);
      // A changed export contract must retain Facebook's original behavior.
      return typeof result === "boolean" ? false : result;
    },
  });
  exports.shouldUseMAWSharedWorker = wrapped;
  dedicatedWorkerGates.add(wrapped);
}

const observedErrorStreams = new WeakSet<object>();
function observeFacebookErrors(
  result: unknown,
  args: unknown[],
  listener: (error: unknown) => void,
) {
  const inspect = (value: unknown) => {
    if (!value || typeof value !== "object" || observedErrorStreams.has(value)) return;
    try {
      const stream = value as Record<string, unknown>;
      if (typeof stream.addListener !== "function") return;
      observedErrorStreams.add(value);
      Reflect.apply(stream.addListener, value, [
        (error: unknown) => {
          try {
            listener(error);
          } catch (_) {}
        },
      ]);
    } catch (_) {}
  };
  // Only return/module/exports slots; never inspect arbitrary dependencies.
  for (const value of [result, ...args.slice(-2)]) {
    try {
      inspect(value);
      if (value && typeof value === "object") {
        const record = value as Record<string, unknown>;
        inspect(record.default);
        inspect(record.exports);
        if (record.exports && typeof record.exports === "object") {
          inspect((record.exports as Record<string, unknown>).default);
        }
      }
    } catch (_) {}
  }
}
