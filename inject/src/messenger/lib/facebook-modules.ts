import { patchBootloaderExports } from "./facebook-bootloader";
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

export type FacebookRestoreSyncKind = "fts" | "media";

export interface FacebookSearchInputDescriptor {
  hasAccessibleName: boolean;
  insideForm: boolean;
  insideMain: boolean;
  role: string | null;
  type: string;
}

export interface FacebookMediaTriggerDescriptor {
  ariaExpanded: string | null;
  insideComposer: boolean;
  insideDetails: boolean;
  insideLog: boolean;
  insideMain: boolean;
  isInteractive: boolean;
  isTextInput: boolean;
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

export function isMediaRestoreTrigger({
  ariaExpanded,
  insideComposer,
  insideDetails,
  insideLog,
  insideMain,
  isInteractive,
  isTextInput,
}: FacebookMediaTriggerDescriptor): boolean {
  if (!isInteractive || isTextInput) return false;
  if (insideDetails) return true;
  return insideMain && !insideLog && !insideComposer && ariaExpanded === "false";
}

/**
 * Whether clicking the conversation-info toggle opens the details pane. Falls
 * back to the pane's presence when the button doesn't report `aria-expanded`.
 */
export function opensConversationInfo(ariaExpanded: string | null, detailsOpen: boolean): boolean {
  return ariaExpanded === null ? !detailsOpen : ariaExpanded === "false";
}

const NULL_COMPONENT_MODULES = new Set([
  // Chatpane's CSS already hides this entire Facebook-wide header tree. Stubbing
  // the React roots with zero dependencies skips loading their transitive
  // search, notification, account, and portal modules.
  "CometAppLoggedInNavigation.react",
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
  // Facebook-wide top-navigation pieces, only reached from the global header
  // (tab bar, notifications bell, global search box) that messenger.css
  // hides. The badges and search box load lazily, so Bootloader pruning
  // (facebook-bootloader.ts) skips their bundles; the notifications badge
  // alone runs a GraphQL query and a live subscription. Messenger's own
  // search, notifications and left-rail Facebook button use other modules.
  "CometTopNav.react",
  "CometTopNavTabBadge.react",
  "CometNotificationsDropdownTrigger.react",
  "CometNotificationsBadgeCount.react",
  "SearchCometGlobalTypeahead.react",
]);

const NULL_COMPONENT_NAMED_EXPORTS = new Map<string, readonly string[]>([
  ["MWThreadListQP.react", ["MWThreadListQP"]],
]);

const TELEMETRY_MODULES = new Set([
  "Banzai",
  "BanzaiLazyQueue",
  "DOMMutationTracker",
  "FalcoLoggerInternal",
  "ImageMutationTracker",
  "ODS",
  "QuickPerformanceLogger",
  "RSTWebWorkerClientMainThreadImpl",
  "ResourceTimingsStore",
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
// QPL keeps a marker (points, annotations, timeout) only when it passes
// sampling, so Facebook code already copes with a marker that was never
// stored. Blocking these producers makes every marker unsampled. markerEnd and
// markerDrop still run, so markers started before blocking end normally.
const QPL_RECORDING_METHODS = [
  "addAlignmentPointForJoin",
  "markEvent",
  "markerAnnotate",
  "markerPoint",
  "markerStart",
  "markerStartForJoin",
] as const;
// ResourceTimingsStore keeps up to 1,000 annotated entries per resource type.
// Callers only pass the UID back to it, and unknown UIDs are already no-ops.
const UNTRACKED_RESOURCE_UID = "chatpane_untracked";
const BANZAI_PRIORITIES = ["vital", "basic"] as const;
const NICKNAME_DEPS = ["react", "I64", "LSMessagingThreadTypeUtil"] as const;
const NICKNAME_SNIPPET_DEPS = [
  "react",
  "I64",
  "LSMessagingThreadTypeUtil",
  "ReStoreVaulting",
] as const;

type MethodPatchSpec = readonly [method: string, blockedResult: () => unknown];

const returnUndefined = () => undefined;
const returnTrue = () => true;
const returnFalse = () => false;
const returnEmptyArray = () => [];
const returnResolvedPromise = () => Promise.resolve();
const noop = () => {};
const returnNoop = () => noop;

// Always-on lazy-loading optimizations: Messenger eagerly spins up a dedicated
// Media WASM Web Worker (~35-60 MB) at boot even when no media is ever sent or
// transcoded. MediaWorkerPool constructs the worker lazily on real media work.
const DEFERRED_PREWARM_METHOD_SPECS = new Map<string, readonly MethodPatchSpec[]>([
  ["WAMediaWasmWorkerClient", [["prewarmMediaWasmWorker", returnResolvedPromise]]],
  ["WAPrewarmMediaValidate", [["prewarmMediaValidate", returnResolvedPromise]]],
]);

const TYPING_PERF_SPECS: readonly MethodPatchSpec[] = TYPING_PERF_METHODS.map(
  (method) => [method, returnNoop] as const,
);

// Repeated telemetry producers consult shouldBlockTelemetry() on every call so
// toggling the setting takes effect immediately. One-shot boot-time setup hooks
// (RSTWebWorkerClientMainThreadImpl.startRSTFromMainThread,
// ResponsiveTrackerMainThread.init/start, hyperionAutoLogging.AutoLogging.init*,
// DOMMutationTracker.init, ImageMutationTracker.init, ScrollPerfTracker.init)
// suppress calls made while blocking is on; toggling after boot takes effect on
// reload without replaying skipped setup or tearing down running trackers.
const TELEMETRY_METHOD_SPECS = new Map<string, readonly MethodPatchSpec[]>([
  ["Banzai", [["post", returnUndefined]]],
  [
    "QuickPerformanceLogger",
    QPL_RECORDING_METHODS.map((method) => [method, returnUndefined] as const),
  ],
  ["ResourceTimingsStore", [["getUID", () => UNTRACKED_RESOURCE_UID]]],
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

const wrappedPatchedMethods = new WeakSet<object>();
const banzaiQueues = new Map<Record<string, unknown>, () => boolean>();
const wrappedFalcoFactories = new WeakSet<object>();
const wrappedRestoreSyncGetters = new WeakSet<object>();

function nullComponent() {
  return null;
}

Object.defineProperty(nullComponent, "displayName", {
  value: "ChatpaneNullFacebookComponent",
});
// A CommonJS stub exports the function itself; its own `default` keeps
// `importNamespace(name).default` consumers rendering null too.
Object.defineProperty(nullComponent, "default", {
  enumerable: true,
  value: nullComponent,
});

// Haste's `__d` flag for ES-module exports (`special & R` in Facebook's loader):
// the loader then reads the module's default export from `exports.default`.
const HASTE_ES_MODULE_EXPORTS = 64;

function isHasteESModule(flags: unknown): boolean {
  return typeof flags === "number" && (flags & HASTE_ES_MODULE_EXPORTS) !== 0;
}

// What Facebook registers its own 7-argument ES modules with (QuickPerformanceLogger,
// Bootloader): the factory arity selects the ABI, flag 64 the ES exports.
const HASTE_PREDEFINE_FLAGS = 98;
const NULL_COMPONENT_PLACEHOLDER = (
  _global: unknown,
  _require: unknown,
  _importDefault: unknown,
  _importNamespace: unknown,
  _requireLazy: unknown,
  _module: unknown,
  _exports: unknown,
) => {};

function createNullComponentFactory(
  factory: FacebookModuleFactory,
  esModule: boolean,
  namedExports: readonly string[] = [],
): FacebookModuleFactory {
  const stub = function (this: unknown, ...factoryArgs: unknown[]) {
    // Facebook's Haste factory ABI exposes `module` and `exports` in the final
    // two positions. Fill one without invoking the original factory or touching
    // earlier dependency slots.
    let module: Record<string, unknown> | undefined;
    let namespace: Record<string, unknown> | undefined;
    for (const candidate of factoryArgs.slice(-2)) {
      if (!candidate || typeof candidate !== "object") continue;
      const record = candidate as Record<string, unknown>;
      // biome-ignore lint/suspicious/noPrototypeBuiltins: Object.hasOwn is ES2022; the inject target is ES2020.
      if (Object.prototype.hasOwnProperty.call(record, "exports")) module = record;
      else namespace = record;
    }
    try {
      // ES modules keep their namespace object; CommonJS exports the component.
      if (namespace && (esModule || !module)) {
        namespace.default = nullComponent;
        for (const name of namedExports) namespace[name] = nullComponent;
      } else if (module) {
        if (namedExports.length > 0) {
          const exportsValue = () => null;
          Object.defineProperty(exportsValue, "default", {
            enumerable: true,
            value: nullComponent,
          });
          for (const name of namedExports) {
            Object.defineProperty(exportsValue, name, {
              enumerable: true,
              value: nullComponent,
            });
          }
          module.exports = exportsValue;
        } else {
          module.exports = nullComponent;
        }
      }
    } catch (_) {}
    // Haste adopts any object or function a factory returns as the module's
    // whole export, which would replace an ES namespace with the bare function.
    return undefined;
  };
  // Haste records the generated factory arity and uses it to select the
  // invocation ABI. Rest-parameter wrappers otherwise report length 0.
  return preserveArity(stub, factory);
}

const RESTORE_SYNC_GETTERS: readonly (readonly [
  getterName: string,
  kind: FacebookRestoreSyncKind,
])[] = [
  ["getFTSRestoreSync", "fts"],
  ["getMediaRestoreSync", "media"],
];

function isFacebookFTSRestoreSync(value: unknown): value is FacebookFTSRestoreSync {
  if (!value || typeof value !== "object") return false;
  const restore = value as Record<string, unknown>;
  return (
    typeof readProperty(restore, "setKeepWhileLoop_FOR_TESTING_ONLY") === "function" &&
    typeof readProperty(restore, "setIsStarted") === "function" &&
    typeof readProperty(restore, "startSyncingLoop") === "function"
  );
}

function collectRestoreSyncs(
  value: unknown,
  seen: WeakSet<object>,
  emitted: Map<FacebookRestoreSyncKind, FacebookFTSRestoreSync>,
  onFTSRestoreSync: (restore: FacebookFTSRestoreSync, kind: FacebookRestoreSyncKind) => void,
) {
  if (!value || typeof value !== "object" || seen.has(value)) return;
  seen.add(value);
  const record = value as Record<string, unknown>;
  const notify = (candidate: unknown, kind: FacebookRestoreSyncKind) => {
    if (!isFacebookFTSRestoreSync(candidate)) return;
    if (emitted.get("fts") === candidate || emitted.get("media") === candidate) return;
    emitted.set(kind, candidate);
    try {
      onFTSRestoreSync(candidate, kind);
    } catch (_) {}
  };

  for (const [getterName, kind] of RESTORE_SYNC_GETTERS) {
    const getter = readProperty(record, getterName);
    if (typeof getter !== "function") continue;
    try {
      notify(Reflect.apply(getter, value, []), kind);
    } catch (_) {}

    // Wrap the getter too so restores created lazily after module boot (or
    // recreated after a worker reset) are paused before callers invoke them.
    if (!wrappedRestoreSyncGetters.has(getter)) {
      const originalGetter = getter as FacebookModuleFactory;
      const wrappedGetter = preserveArity(function (this: unknown, ...args: unknown[]) {
        const restore = Reflect.apply(originalGetter, this, args);
        notify(restore, kind);
        return restore;
      }, originalGetter);
      wrappedRestoreSyncGetters.add(wrappedGetter);
      assignMethod(record, getterName, wrappedGetter, true);
    }
  }

  collectRestoreSyncs(readProperty(record, "default"), seen, emitted, onFTSRestoreSync);
}

function captureFTSRestoreSync(
  result: unknown,
  factoryArgs: unknown[],
  onFTSRestoreSync: (restore: FacebookFTSRestoreSync, kind: FacebookRestoreSyncKind) => void,
) {
  const seen = new WeakSet<object>();
  const emitted = new Map<FacebookRestoreSyncKind, FacebookFTSRestoreSync>();
  const inspect = (value: unknown) => {
    collectRestoreSyncs(value, seen, emitted, onFTSRestoreSync);
  };
  inspect(result);
  const firstExportIndex = Math.max(0, factoryArgs.length - 2);
  for (let index = firstExportIndex; index < factoryArgs.length; index++) {
    const candidate = factoryArgs[index];
    inspect(candidate);
    if (!candidate || typeof candidate !== "object") continue;
    const record = candidate as Record<string, unknown>;
    // biome-ignore lint/suspicious/noPrototypeBuiltins: Object.hasOwn is ES2022; the inject target is ES2020.
    if (Object.prototype.hasOwnProperty.call(record, "exports")) {
      inspect(readProperty(record, "exports"));
    }
  }
}

/**
 * Keeps Messenger's expensive encrypted-history index and media-gallery
 * restoration asleep until the user explicitly opens search or media details.
 */
export class FacebookFTSIdleCoordinator {
  private active = false;
  private current?: FacebookFTSRestoreSync;
  private readonly wrapped = new WeakSet<FacebookFTSRestoreSync>();

  register(restore: FacebookFTSRestoreSync) {
    if (this.current === restore) return;
    // Worker replacement invalidates the previous singleton. Never restart it
    // when the user next opens search or the gallery.
    const previous = this.current;
    this.current = restore;
    if (previous && this.active) this.stop(previous);
    if (!this.wrapped.has(restore)) this.wrapStartSyncingLoop(restore);
    if (this.active) this.start(restore);
    else this.stop(restore);
  }

  wake() {
    if (this.active) return;
    this.active = true;
    if (this.current) this.start(this.current);
  }

  pause() {
    this.active = false;
    if (this.current) this.stop(this.current);
  }

  private wrapStartSyncingLoop(restore: FacebookFTSRestoreSync) {
    const original = restore.startSyncingLoop as FacebookModuleFactory;
    const isActive = () => this.active && this.current === restore;
    const wrapped = preserveArity(function (this: unknown, ...args: unknown[]) {
      if (!isActive()) return Promise.resolve();
      return Reflect.apply(original, this, args);
    }, original);
    try {
      restore.startSyncingLoop = wrapped;
      this.wrapped.add(restore);
    } catch (_) {}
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

/**
 * Assign `value` to `record[key]`. `allowGetterFallback` also replaces a
 * configurable getter-only export, the shape some media and restore modules
 * export; telemetry modules keep plain assignment.
 */
function assignMethod(
  record: Record<string, unknown>,
  key: string,
  value: unknown,
  allowGetterFallback = false,
): boolean {
  try {
    record[key] = value;
    if (readProperty(record, key) === value) return true;
  } catch (_) {}
  if (!allowGetterFallback) return false;

  try {
    const descriptor = Object.getOwnPropertyDescriptor(record, key);
    if (descriptor?.configurable && typeof descriptor.get === "function" && !descriptor.set) {
      Object.defineProperty(record, key, {
        configurable: true,
        enumerable: descriptor.enumerable ?? true,
        value,
        writable: true,
      });
      return readProperty(record, key) === value;
    }
  } catch (_) {}

  return false;
}

function wrapPatchedFunction(
  original: FacebookModuleFactory,
  shouldPatch: () => boolean,
  blockedResult: () => unknown,
): FacebookModuleFactory {
  if (wrappedPatchedMethods.has(original)) return original;
  const wrapped = preserveArity(function (this: unknown, ...args: unknown[]) {
    if (shouldPatch()) return blockedResult();
    return Reflect.apply(original, this, args);
  }, original);
  wrappedPatchedMethods.add(wrapped);
  return wrapped;
}

function wrapPatchedMethod(
  record: Record<string, unknown>,
  key: string,
  shouldPatch: () => boolean,
  blockedResult: () => unknown = returnUndefined,
  allowGetterFallback = false,
): boolean {
  const original = readProperty(record, key);
  if (typeof original !== "function") return false;
  if (wrappedPatchedMethods.has(original)) return true;

  const wrapped = wrapPatchedFunction(
    original as FacebookModuleFactory,
    shouldPatch,
    blockedResult,
  );
  return assignMethod(record, key, wrapped, allowGetterFallback);
}

function patchFalcoLogger(value: unknown, shouldBlockTelemetry: () => boolean) {
  if (!value || typeof value !== "object") return;
  const logger = value as Record<string, unknown>;
  for (const method of FALCO_METHODS) {
    wrapPatchedMethod(logger, method, shouldBlockTelemetry);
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
      !wrapPatchedMethod(target, method, shouldBlockTelemetry, returnFalse)
    ) {
      needsProxy = true;
    }
  }
  if (!needsProxy) return;

  // AutoLogging can be a frozen namespace object while the Haste exports object
  // holding it is writable. Give the shadow real forwarding properties so the
  // loader can freeze it too. Methods still run with the original receiver.
  try {
    const overrides = new Map<PropertyKey, FacebookModuleFactory>();
    for (const method of HYPERION_METHODS) {
      const original = readProperty(target, method);
      if (typeof original !== "function" || wrappedPatchedMethods.has(original)) continue;
      const wrapped = function (this: unknown, ...args: unknown[]) {
        if (shouldBlockTelemetry()) return false;
        return Reflect.apply(original, this === proxy ? target : this, args);
      };
      wrappedPatchedMethods.add(wrapped);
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
    const read = (prop: PropertyKey): unknown => {
      const overridden = overrides.get(prop);
      if (overridden !== undefined) return overridden;
      const value: unknown = Reflect.get(target, prop, target);
      return typeof value === "function" ? wrapMethod(value as FacebookModuleFactory) : value;
    };
    for (const prop of Reflect.ownKeys(target)) {
      Object.defineProperty(shadow, prop, {
        enumerable: Object.getOwnPropertyDescriptor(target, prop)?.enumerable,
        get: () => read(prop),
      });
    }
    // Inherited methods and getters also need the original receiver.
    const proxy: Record<string, unknown> = new Proxy(shadow, {
      get: (_, prop) => read(prop),
    });
    if (!Object.isExtensible(target)) Object.preventExtensions(shadow);
    record.AutoLogging = proxy;
  } catch (_) {}
}

function patchMethodsOnObject(
  record: Record<string, unknown>,
  specs: readonly MethodPatchSpec[],
  shouldPatch: () => boolean,
  allowGetterFallback: boolean,
) {
  for (const [method, blockedResult] of specs) {
    wrapPatchedMethod(record, method, shouldPatch, blockedResult, allowGetterFallback);
  }
}

function patchMethodTarget(
  value: unknown,
  specs: readonly MethodPatchSpec[],
  shouldPatch: () => boolean,
  seen: WeakSet<object>,
  namedExportKey?: string,
  allowGetterFallback = false,
) {
  if (!value || (typeof value !== "object" && typeof value !== "function")) return;
  if (seen.has(value)) return;
  seen.add(value);

  const record = value as Record<string, unknown>;
  patchMethodsOnObject(record, specs, shouldPatch, allowGetterFallback);

  if (typeof value === "function") {
    const proto = readProperty(record, "prototype");
    if (proto && typeof proto === "object" && !seen.has(proto)) {
      seen.add(proto);
      patchMethodsOnObject(
        proto as Record<string, unknown>,
        specs,
        shouldPatch,
        allowGetterFallback,
      );
    }
    return;
  }

  const defaultExport = readProperty(record, "default");
  if (defaultExport !== undefined && defaultExport !== value) {
    patchMethodTarget(defaultExport, specs, shouldPatch, seen, namedExportKey, allowGetterFallback);
  }
  if (namedExportKey) {
    const namedExport = readProperty(record, namedExportKey);
    if (namedExport !== undefined && namedExport !== value) {
      patchMethodTarget(namedExport, specs, shouldPatch, seen, undefined, allowGetterFallback);
    }
  }
}

function patchMethodExports(
  moduleName: string,
  result: unknown,
  factoryArgs: unknown[],
  specs: readonly MethodPatchSpec[],
  shouldPatch: () => boolean,
) {
  const seen = new WeakSet<object>();
  // Used exclusively for DEFERRED_PREWARM_METHOD_SPECS (WAMediaWasmWorkerClient
  // and WAPrewarmMediaValidate), whose Haste ESM exports are configurable
  // getter-only descriptors and therefore intentionally allow getter fallback.
  const patch = (value: unknown) =>
    patchMethodTarget(value, specs, shouldPatch, seen, moduleName, true);
  patch(result);
  const firstExportIndex = Math.max(0, factoryArgs.length - 2);
  for (let index = firstExportIndex; index < factoryArgs.length; index++) {
    const candidate = factoryArgs[index];
    patch(candidate);
    if (!candidate || typeof candidate !== "object") continue;
    const record = candidate as Record<string, unknown>;
    // biome-ignore lint/suspicious/noPrototypeBuiltins: Object.hasOwn is ES2022; the inject target is ES2020.
    if (Object.prototype.hasOwnProperty.call(record, "exports")) {
      patch(readProperty(record, "exports"));
    }
  }
  return result;
}

/**
 * Empty Banzai's queued posts. Posting is blocked while telemetry blocking is
 * on, so anything still queued came from before (or from posts restored out
 * of storage) and would only be "sent" into the blocked network path.
 */
function drainBanzai(banzai: Record<string, unknown>) {
  try {
    const flushBatchMap = readProperty(banzai, "_flushBatchMap");
    // Moves batched posts into the buffers and clears their expiry timer.
    if (typeof flushBatchMap === "function") Reflect.apply(flushBatchMap, banzai, []);
    const getPostBuffer = readProperty(banzai, "_getPostBuffer");
    if (typeof getPostBuffer !== "function") return;
    for (const priority of BANZAI_PRIORITIES) {
      const buffer: unknown = Reflect.apply(getPostBuffer, banzai, [priority]);
      if (Array.isArray(buffer)) buffer.length = 0;
    }
  } catch (_) {}
}

function trackBanzaiQueue(value: unknown, shouldBlockTelemetry: () => boolean) {
  for (const candidate of [
    value,
    value && readProperty(value as Record<string, unknown>, "default"),
  ]) {
    if (!candidate || typeof candidate !== "object") continue;
    const banzai = candidate as Record<string, unknown>;
    if (banzaiQueues.has(banzai) || typeof readProperty(banzai, "_getPostBuffer") !== "function") {
      continue;
    }
    banzaiQueues.set(banzai, shouldBlockTelemetry);
    // Banzai restores persisted posts after load and when the page shows again.
    const restore = readProperty(banzai, "_restore");
    if (typeof restore === "function") {
      assignMethod(
        banzai,
        "_restore",
        preserveArity(function (this: unknown, ...args: unknown[]) {
          const result = Reflect.apply(restore, this, args);
          if (shouldBlockTelemetry()) drainBanzai(banzai);
          return result;
        }, restore),
      );
    }
    if (shouldBlockTelemetry()) drainBanzai(banzai);
  }
}

/** Drop telemetry Facebook queued before blocking was switched on. */
export function drainBlockedTelemetryBuffers() {
  for (const [banzai, shouldBlockTelemetry] of banzaiQueues) {
    if (shouldBlockTelemetry()) drainBanzai(banzai);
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
    patchMethodTarget(value, specs, shouldBlockTelemetry, seen, moduleName);
    if (moduleName === "Banzai") trackBanzaiQueue(value, shouldBlockTelemetry);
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
  onFTSRestoreSync: (restore: FacebookFTSRestoreSync, kind: FacebookRestoreSyncKind) => void,
  onFacebookError: (error: unknown) => void,
  onWorkerSetup: (exports: unknown) => void,
  onProcessingLogger: (exports: unknown) => void,
  onWorkerLifecycle: (exports: unknown) => void,
  predefineNullComponent: (moduleName: string) => boolean,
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
      if (moduleName === "Bootloader") {
        for (const candidate of [result, ...factoryArgs.slice(-2)]) {
          if (patchBootloaderExports(candidate, NULL_COMPONENT_MODULES, predefineNullComponent)) {
            break;
          }
          if (candidate && typeof candidate === "object") {
            const exports = readProperty(candidate as Record<string, unknown>, "exports");
            if (patchBootloaderExports(exports, NULL_COMPONENT_MODULES, predefineNullComponent)) {
              break;
            }
          }
        }
        return result;
      }
      const prewarmSpecs = DEFERRED_PREWARM_METHOD_SPECS.get(moduleName);
      if (prewarmSpecs) {
        return patchMethodExports(moduleName, result, factoryArgs, prewarmSpecs, returnTrue);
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
    return Reflect.apply(define, this, args);
  }, define);
  const chain = intercept(record);
  return preserveArity(function (this: unknown, ...args: unknown[]) {
    const factory = args[2];
    if (typeof factory === "function" && intercepted.has(factory)) {
      return Reflect.apply(define, this, args);
    }
    return Reflect.apply(chain, this, args);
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
  onFTSRestoreSync: (
    restore: FacebookFTSRestoreSync,
    kind: FacebookRestoreSyncKind,
  ) => void = () => {},
  onFacebookError: (error: unknown) => void = () => {},
  onWorkerSetup: (exports: unknown) => void = () => {},
  onProcessingLogger: (exports: unknown) => void = () => {},
  onWorkerLifecycle: (exports: unknown) => void = () => {},
  preferDedicatedWorker = false,
  nicknamePreference?: NicknamePreference,
  externalDefines?: ReadonlyMap<string, FacebookModuleDefine>,
  resolveActiveDefine?: () => FacebookModuleDefine | undefined,
): FacebookModuleDefine {
  const dispatch = new Map<string, (thisArg: unknown, args: unknown[]) => unknown>();
  const targetFor = (moduleName: string): FacebookModuleDefine =>
    externalDefines?.get(moduleName) ?? define;

  // Define a null-component root before Bootloader is told it has no
  // resources, so `loadModules` resolves with the stub instead of waiting.
  // Haste ignores the real definition if its bundle arrives anyway.
  const predefined = new Set<string>();
  const predefineNullComponent = (moduleName: string): boolean => {
    if (predefined.has(moduleName)) return true;
    const handle = dispatch.get(moduleName);
    if (!NULL_COMPONENT_MODULES.has(moduleName) || handle === undefined) return false;
    try {
      const activeDefine = resolveActiveDefine?.();
      if (activeDefine) {
        activeDefine(moduleName, [], NULL_COMPONENT_PLACEHOLDER, HASTE_PREDEFINE_FLAGS);
      } else {
        handle(undefined, [moduleName, [], NULL_COMPONENT_PLACEHOLDER, HASTE_PREDEFINE_FLAGS]);
      }
      predefined.add(moduleName);
      return true;
    } catch (_) {
      return false;
    }
  };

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
        predefineNullComponent,
        nicknamePreference,
      );
      return Reflect.apply(nextDefine, thisArg, args);
    });
  };

  const registerNullComponent = (moduleName: string) => {
    const nextDefine = targetFor(moduleName);
    const namedExports = NULL_COMPONENT_NAMED_EXPORTS.get(moduleName);
    dispatch.set(moduleName, (thisArg, args) => {
      if (Array.isArray(args[1])) {
        args[1] = [];
      }
      args[2] = createNullComponentFactory(
        args[2] as FacebookModuleFactory,
        isHasteESModule(args[3]),
        namedExports,
      );
      return Reflect.apply(nextDefine, thisArg, args);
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
  registerWrapped("Bootloader");
  for (const moduleName of NULL_COMPONENT_MODULES) registerNullComponent(moduleName);
  for (const moduleName of DEFERRED_PREWARM_METHOD_SPECS.keys()) registerWrapped(moduleName);
  for (const moduleName of BACKGROUND_SERVICE_MODULES) registerWrapped(moduleName);
  for (const moduleName of TELEMETRY_MODULES) registerWrapped(moduleName);

  if (externalDefines) {
    for (const [moduleName, externalDefine] of externalDefines) {
      if (!dispatch.has(moduleName)) {
        dispatch.set(moduleName, (thisArg, args) => Reflect.apply(externalDefine, thisArg, args));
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
    return Reflect.apply(define, this, args);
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
