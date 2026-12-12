/*
 * Telemetry-blocking classification (Settings → Block Facebook telemetry).
 *
 * The blocklist is anchored path prefixes matching EasyPrivacy's Facebook
 * filters — pure logging sinks only. NEVER add broad rules here: /api/graphql
 * (every messaging op), /ajax/bootloader-endpoint (lazy JS chunks — blocking
 * it white-screens), /ajax/bulk-route-definitions, /ajax/mercury/*,
 * /ajax/dtsg*, the edge-chat/gateway MQTT websockets, and rupload.facebook.com
 * (attachment uploads) must all stay reachable. Known gaps, accepted: worker/
 * service-worker-originated logs, <img> pixels, and telemetry riding inside
 * /api/graphql mutations.
 */
export const TELEMETRY_BLOCK_RE = new RegExp(
  [
    "^/ajax/bz(/|$)", // Banzai batch logging — the main telemetry firehose
    "^/a/bz(/|$)", // newer short Banzai alias
    "^/ajax/bnzai(/|$)", // legacy Banzai path
    "^/ajax/qm(\\.php)?(/|$)", // Quick Metrics performance beacons
    "^/common/scribe_endpoint(\\.php)?$", // legacy Scribe logging sink
    "^/security/hsts-pixel\\.gif$", // HSTS beacon
    "^/tr(/|$)", // Meta Pixel
    "^/ajax/error/", // browser JS-error reporting
  ].join("|"),
);

export const RESOURCE_TIMING_BUFFER_CAP = 50;

export interface ResourceTimingPerformanceLike {
  setResourceTimingBufferSize?: (maxSize: number) => void;
  clearResourceTimings?: () => void;
  getEntriesByType?: (type: string) => ArrayLike<unknown>;
  addEventListener?: (type: string, listener: (event: Pick<Event, "isTrusted">) => void) => void;
}

/**
 * Caps the browser's PerformanceResourceTiming buffer while telemetry blocking
 * is enabled and clears it when full so long sessions do not retain thousands
 * of fbcdn resource timing entries in JS/WebKit heap. Also intercepts
 * `setResourceTimingBufferSize` so post-boot page calls cannot raise the cap
 * while blocking, and restores the page's last requested size on opt-out.
 */
export function installResourceTimingBufferCap(
  perf: ResourceTimingPerformanceLike | null | undefined,
  shouldBlockTelemetry: () => boolean,
  onSettingsChange?: (listener: () => void) => void,
): () => void {
  if (!perf) return () => {};
  let appliedCap = false;
  let clearedOnce = false;
  let clearPending = false;
  let requestedSize: number | undefined;

  // Prefer an own setter on `perf` so it cannot shadow a prototype patch.
  // biome-ignore lint/suspicious/noPrototypeBuiltins: Object.hasOwn is ES2022; the inject target is ES2020.
  const hasOwnSetSize = Object.prototype.hasOwnProperty.call(perf, "setResourceTimingBufferSize");
  const proto = Object.getPrototypeOf(perf) as ResourceTimingPerformanceLike | null;
  const patchTarget =
    hasOwnSetSize && typeof perf.setResourceTimingBufferSize === "function"
      ? perf
      : proto &&
          proto !== Object.prototype &&
          // biome-ignore lint/suspicious/noPrototypeBuiltins: Object.hasOwn is ES2022; the inject target is ES2020.
          Object.prototype.hasOwnProperty.call(proto, "setResourceTimingBufferSize") &&
          typeof proto.setResourceTimingBufferSize === "function"
        ? proto
        : perf;
  const nativeSetSize =
    typeof patchTarget.setResourceTimingBufferSize === "function"
      ? patchTarget.setResourceTimingBufferSize
      : typeof perf.setResourceTimingBufferSize === "function"
        ? perf.setResourceTimingBufferSize
        : undefined;

  const resize = (size: number, blocked: boolean) => {
    if (!nativeSetSize) return;
    const effective = blocked ? Math.min(size, RESOURCE_TIMING_BUFFER_CAP) : size;
    Reflect.apply(nativeSetSize, perf, [effective]);
    requestedSize = size;
    appliedCap = effective !== size;
  };

  if (nativeSetSize) {
    try {
      patchTarget.setResourceTimingBufferSize = function (this: unknown, ...args: unknown[]) {
        if (this !== perf || args.length === 0) return Reflect.apply(nativeSetSize, this, args);
        // Web IDL converts `unsigned long` via ToNumber + ToUint32 (`+x >>> 0`),
        // throwing TypeError on BigInt and wrapping negative values like `-1`
        // to 4_294_967_295 instead of bypassing the cap.
        const requested = +(args[0] as number) >>> 0;
        let blocked = false;
        try {
          blocked = shouldBlockTelemetry();
        } catch (_) {}
        resize(requested, blocked);
      };
    } catch (_) {}
  }

  const sync = () => {
    let blocked = false;
    try {
      blocked = shouldBlockTelemetry();
    } catch (_) {
      return;
    }
    if (
      requestedSize !== undefined &&
      requestedSize > RESOURCE_TIMING_BUFFER_CAP &&
      blocked !== appliedCap
    ) {
      try {
        resize(requestedSize, blocked);
      } catch (_) {}
    }
    if (!blocked) clearedOnce = false;
    else if (!clearedOnce && requestedSize !== 0) {
      try {
        perf.clearResourceTimings?.();
        clearedOnce = true;
      } catch (_) {}
    }
  };

  try {
    perf.addEventListener?.("resourcetimingbufferfull", (event) => {
      try {
        if (!event.isTrusted || clearPending || requestedSize === 0 || !shouldBlockTelemetry())
          return;
        // There is no capacity getter. Until the page sets a size, let the
        // native buffer fill once to learn the engine's actual default.
        if (requestedSize === undefined) {
          const capacity = perf.getEntriesByType?.("resource").length;
          if (capacity) requestedSize = capacity;
        }
        // WebKit is still draining pending entries during this event. Clearing
        // synchronously makes it rescan them or lose observer delivery at zero.
        clearPending = true;
        setTimeout(() => {
          clearPending = false;
          clearedOnce = false;
          sync();
        }, 0);
      } catch (_) {}
    });
  } catch (_) {}

  sync();
  try {
    onSettingsChange?.(sync);
  } catch (_) {}

  return sync;
}

/** Whether a request URL (resolved against `base`) is a pure telemetry sink. */
export function isBlockedTelemetryUrl(raw: string | URL, base: string): boolean {
  let u: URL;
  try {
    u = new URL(raw, base);
  } catch (_) {
    return false; // fail open — never block what we can't classify
  }
  if (!/(^|\.)(facebook\.com|messenger\.com)$/.test(u.hostname)) return false;
  if (u.hostname === "pixel.facebook.com") return true;
  return TELEMETRY_BLOCK_RE.test(u.pathname);
}
