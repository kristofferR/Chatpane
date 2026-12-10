import { describe, expect, mock, test } from "bun:test";
import {
  installResourceTimingBufferCap,
  isBlockedTelemetryUrl,
  RESOURCE_TIMING_BUFFER_CAP,
} from "./telemetry";

const BASE = "https://www.facebook.com/messages/t/1/";
const blocked = (url: string) => isBlockedTelemetryUrl(url, BASE);

describe("isBlockedTelemetryUrl", () => {
  test("blocks the pure logging sinks", () => {
    expect(blocked("/ajax/bz")).toBe(true);
    expect(blocked("/ajax/bz/batch")).toBe(true);
    expect(blocked("/a/bz")).toBe(true);
    expect(blocked("/ajax/bnzai/")).toBe(true);
    expect(blocked("/ajax/qm")).toBe(true);
    expect(blocked("/ajax/qm.php")).toBe(true);
    expect(blocked("/common/scribe_endpoint.php")).toBe(true);
    expect(blocked("/security/hsts-pixel.gif")).toBe(true);
    expect(blocked("/tr/")).toBe(true);
    expect(blocked("/ajax/error/report")).toBe(true);
    expect(blocked("https://pixel.facebook.com/anything")).toBe(true);
    expect(blocked("https://www.messenger.com/ajax/bz")).toBe(true);
  });

  test("never blocks messaging-critical endpoints", () => {
    expect(blocked("/api/graphql/")).toBe(false);
    expect(blocked("/ajax/bootloader-endpoint/")).toBe(false);
    expect(blocked("/ajax/bulk-route-definitions/")).toBe(false);
    expect(blocked("/ajax/mercury/thread_info.php")).toBe(false);
    expect(blocked("/ajax/dtsg/")).toBe(false);
    expect(blocked("https://rupload.facebook.com/messenger_image/1")).toBe(false);
    // Anchored prefixes: similar-looking paths elsewhere don't match.
    expect(blocked("/something/ajax/bz")).toBe(false);
    expect(blocked("/ajax/bzz")).toBe(false);
    expect(blocked("/traffic")).toBe(false);
  });

  test("only classifies facebook.com / messenger.com hosts", () => {
    expect(blocked("https://example.com/ajax/bz")).toBe(false);
    expect(blocked("https://notfacebook.com/tr/")).toBe(false);
  });

  test("fails open on unclassifiable input", () => {
    expect(isBlockedTelemetryUrl("http://", "not a base")).toBe(false);
  });
});

describe("installResourceTimingBufferCap", () => {
  test("caps and clears the resource timing buffer and clamps post-injection page raises", () => {
    let blockedTelemetry = true;
    const listeners = new Map<string, () => void>();
    let onSettings: (() => void) | undefined;
    const recordedSizes: Array<{ receiver: unknown; size: number }> = [];
    const clearResourceTimings = mock(() => {});

    // Use a prototype method to verify Performance.prototype receiver binding.
    class FakePerformance {
      setResourceTimingBufferSize(size: number) {
        recordedSizes.push({ receiver: this, size });
      }
      clearResourceTimings() {
        clearResourceTimings();
      }
      addEventListener(type: string, listener: () => void) {
        listeners.set(type, listener);
      }
    }

    const perf = new FakePerformance();
    installResourceTimingBufferCap(
      perf,
      () => blockedTelemetry,
      (listener) => {
        onSettings = listener;
      },
    );

    expect(recordedSizes).toEqual([{ receiver: perf, size: RESOURCE_TIMING_BUFFER_CAP }]);
    expect(clearResourceTimings).toHaveBeenCalledTimes(1);

    // Facebook raises the buffer size after document-start: clamp while blocking.
    perf.setResourceTimingBufferSize(100_000);
    expect(recordedSizes.at(-1)).toEqual({ receiver: perf, size: RESOURCE_TIMING_BUFFER_CAP });

    listeners.get("resourcetimingbufferfull")?.();
    expect(clearResourceTimings).toHaveBeenCalledTimes(2);
    expect(recordedSizes.at(-1)).toEqual({ receiver: perf, size: RESOURCE_TIMING_BUFFER_CAP });

    // Opting out restores the page's last requested size (100,000), not the 250 default.
    blockedTelemetry = false;
    onSettings?.();
    expect(recordedSizes.at(-1)).toEqual({ receiver: perf, size: 100_000 });

    // Full events do not clear while telemetry blocking is disabled.
    listeners.get("resourcetimingbufferfull")?.();
    expect(clearResourceTimings).toHaveBeenCalledTimes(2);

    // Re-enabling clamps back to 50 and clears accumulated entries.
    blockedTelemetry = true;
    onSettings?.();
    expect(recordedSizes.at(-1)).toEqual({ receiver: perf, size: RESOURCE_TIMING_BUFFER_CAP });
    expect(clearResourceTimings).toHaveBeenCalledTimes(3);

    // A page request smaller than the cap is preserved rather than raised.
    perf.setResourceTimingBufferSize(20);
    expect(recordedSizes.at(-1)).toEqual({ receiver: perf, size: 20 });

    // Negative values follow Web IDL unsigned long ToUint32 (-1 -> 4_294_967_295).
    perf.setResourceTimingBufferSize(-1);
    expect(recordedSizes.at(-1)).toEqual({ receiver: perf, size: RESOURCE_TIMING_BUFFER_CAP });

    blockedTelemetry = false;
    onSettings?.();
    expect(recordedSizes.at(-1)).toEqual({ receiver: perf, size: 4_294_967_295 });
  });

  test("patches an own setResourceTimingBufferSize even when the prototype also defines one", () => {
    let blockedTelemetry = true;
    let onSettings: (() => void) | undefined;
    const ownSizes: number[] = [];
    const protoSizes: number[] = [];

    class FakePerformance {
      setResourceTimingBufferSize(size: number) {
        protoSizes.push(size);
      }
      clearResourceTimings() {}
    }

    const perf = new FakePerformance();
    perf.setResourceTimingBufferSize = (size: number) => {
      ownSizes.push(size);
    };

    installResourceTimingBufferCap(
      perf,
      () => blockedTelemetry,
      (listener) => {
        onSettings = listener;
      },
    );

    expect(ownSizes).toEqual([RESOURCE_TIMING_BUFFER_CAP]);
    expect(protoSizes).toEqual([]);

    perf.setResourceTimingBufferSize(100_000);
    expect(ownSizes.at(-1)).toBe(RESOURCE_TIMING_BUFFER_CAP);

    blockedTelemetry = false;
    onSettings?.();
    expect(ownSizes.at(-1)).toBe(100_000);
    expect(protoSizes).toEqual([]);
  });

  test("restores the 250 default on opt-out when the page never set a size", () => {
    let blockedTelemetry = true;
    let onSettings: (() => void) | undefined;
    const sizes: number[] = [];

    installResourceTimingBufferCap(
      {
        setResourceTimingBufferSize: (size) => {
          sizes.push(size);
        },
        clearResourceTimings: () => {},
      },
      () => blockedTelemetry,
      (listener) => {
        onSettings = listener;
      },
    );

    expect(sizes).toEqual([RESOURCE_TIMING_BUFFER_CAP]);
    blockedTelemetry = false;
    onSettings?.();
    expect(sizes).toEqual([RESOURCE_TIMING_BUFFER_CAP, 250]);
  });

  test("leaves performance untouched while disabled and fails open when APIs throw", () => {
    const setResourceTimingBufferSize = mock((_size: number) => {});
    const clearResourceTimings = mock(() => {});
    installResourceTimingBufferCap(
      { setResourceTimingBufferSize, clearResourceTimings },
      () => false,
    );
    expect(setResourceTimingBufferSize).not.toHaveBeenCalled();
    expect(clearResourceTimings).not.toHaveBeenCalled();

    expect(() =>
      installResourceTimingBufferCap(
        {
          setResourceTimingBufferSize: () => {
            throw new Error("unsupported");
          },
          clearResourceTimings: () => {
            throw new Error("unsupported");
          },
          addEventListener: () => {
            throw new Error("unsupported");
          },
        },
        () => true,
      ),
    ).not.toThrow();
    expect(() => installResourceTimingBufferCap(undefined, () => true)).not.toThrow();
  });
});
