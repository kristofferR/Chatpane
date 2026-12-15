/* Wrapping the factories Facebook registers its modules with. */

type Factory = (...args: unknown[]) => unknown;

/** Keep Haste's arity-based invocation ABI intact for a wrapped factory. */
export function sameArity(wrapped: Factory, original: Factory): Factory {
  try {
    Object.defineProperty(wrapped, "length", { value: original.length });
  } catch {}
  return wrapped;
}

/**
 * Wrap a Haste module factory so `patch` can adjust its exports once it has
 * run. Haste hands exports in the last two arguments (module, exports) or
 * returns them; `patch` returns true once it recognised them, and anything it
 * doesn't recognise is left as Facebook shipped it.
 */
export function wrapFactoryExports(
  factory: Factory,
  patch: (exports: Record<string, unknown>) => boolean,
): Factory {
  const tryPatch = (exports: unknown) =>
    Boolean(exports) && typeof exports === "object" && patch(exports as Record<string, unknown>);
  return sameArity(function (this: unknown, ...args: unknown[]) {
    const result = Reflect.apply(factory, this, args);
    for (const candidate of [result, ...args.slice(-2)]) {
      try {
        if (tryPatch(candidate)) break;
        if (
          candidate &&
          typeof candidate === "object" &&
          tryPatch((candidate as { exports?: unknown }).exports)
        ) {
          break;
        }
      } catch {}
    }
    return result;
  }, factory);
}
