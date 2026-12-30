/*
 * Facebook's Bootloader fetches a component's JS/CSS bundles from the
 * component map it receives in `enableBootload(componentMap)`, keyed by Haste
 * module name. For roots Chatpane already renders as null, that download,
 * parse and JIT work is wasted. The patch defines the null stub first, then
 * gives the root an empty resource list. Facebook's loader then finishes its
 * own bookkeeping and resolves `loadModules` immediately with the stub.
 */

type Callable = (this: unknown, ...args: unknown[]) => unknown;

/** Component map entry with no resources; mirrors Facebook's `{r: [...]}` shape. */
const EMPTY_COMPONENT_ENTRY = Object.freeze({ r: Object.freeze([]) });

const patchedBootloaders = new WeakSet<object>();

/**
 * Return `componentMap` with each dead root that `predefine` could define
 * replaced by an empty resource entry. Facebook only accepts the first entry it
 * sees for a component, so the copy is made before the original call. Unknown
 * names and roots that could not be predefined pass through untouched, so
 * Bootloader never waits on a module that will not arrive.
 */
export function pruneBootloaderComponentMap(
  componentMap: unknown,
  deadRoots: Iterable<string>,
  predefine: (moduleName: string) => boolean,
): unknown {
  if (!componentMap || typeof componentMap !== "object" || Array.isArray(componentMap)) {
    return componentMap;
  }
  const map = componentMap as Record<string, unknown>;
  let pruned: Record<string, unknown> | undefined;
  for (const moduleName of deadRoots) {
    // biome-ignore lint/suspicious/noPrototypeBuiltins: Object.hasOwn is ES2022; the inject target is ES2020.
    if (!Object.prototype.hasOwnProperty.call(map, moduleName)) continue;
    if (!predefine(moduleName)) continue;
    pruned ??= { ...map };
    pruned[moduleName] = EMPTY_COMPONENT_ENTRY;
  }
  return pruned ?? componentMap;
}

function isBootloader(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== "object") return false;
  try {
    const record = value as Record<string, unknown>;
    return typeof record.enableBootload === "function" && typeof record.loadModules === "function";
  } catch (_) {
    return false;
  }
}

/**
 * Patch the Bootloader object in a Haste module's exports (the object itself
 * or its ES `default`). Returns whether a Bootloader was found. Any unexpected
 * shape leaves Facebook's loader untouched.
 */
export function patchBootloaderExports(
  value: unknown,
  deadRoots: Iterable<string>,
  predefine: (moduleName: string) => boolean,
): boolean {
  let target: unknown = value;
  if (!isBootloader(target)) {
    try {
      target = value && typeof value === "object" ? (value as { default?: unknown }).default : null;
    } catch (_) {
      return false;
    }
    if (!isBootloader(target)) return false;
  }
  if (patchedBootloaders.has(target)) return true;

  const bootloader = target;
  const original = bootloader.enableBootload as Callable;
  const wrapped = function (this: unknown, ...args: unknown[]) {
    try {
      args[0] = pruneBootloaderComponentMap(args[0], deadRoots, predefine);
    } catch (_) {}
    return Reflect.apply(original, this, args);
  };
  try {
    Object.defineProperty(wrapped, "length", { value: original.length });
  } catch (_) {}
  try {
    // Bootloader calls `enableBootload` through its own object, so replacing
    // the property also covers server payloads it handles internally.
    bootloader.enableBootload = wrapped;
  } catch (_) {
    return false;
  }
  if (bootloader.enableBootload !== wrapped) return false;
  patchedBootloaders.add(bootloader);
  return true;
}

export interface PreloadLinkDescriptor {
  as: string;
  hasBootloaderHash: boolean;
  hasId: boolean;
  rel: string;
}

/**
 * Whether a finished `<link rel=preload>` can be dropped. The fetched script
 * or stylesheet stays in WebKit's caches for its real `<script>`/`<link>`, so
 * only the extra element and its resource handle go away. Links Bootloader may
 * look up again (by id or `data-bootloader-hash`) and other preload types, such
 * as `fetch` (consumed by later request matching), stay.
 */
export function isReleasablePreload({
  as,
  hasBootloaderHash,
  hasId,
  rel,
}: PreloadLinkDescriptor): boolean {
  if (hasBootloaderHash || hasId) return false;
  if (!rel.toLowerCase().split(/\s+/).includes("preload")) return false;
  const kind = as.toLowerCase();
  return kind === "script" || kind === "style";
}
