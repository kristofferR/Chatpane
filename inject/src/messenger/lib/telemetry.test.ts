import { describe, expect, mock, test } from "bun:test";
import {
  installResourceTimingBufferCap,
  installUserTimingGuard,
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
  test("caps and clears the resource timing buffer and clamps post-injection page raises", async () => {
    let blockedTelemetry = true;
    const listeners = new Map<string, (event: Pick<Event, "isTrusted">) => void>();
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
      addEventListener(type: string, listener: (event: Pick<Event, "isTrusted">) => void) {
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

    expect(recordedSizes).toEqual([]);
    expect(clearResourceTimings).toHaveBeenCalledTimes(1);

    // Facebook raises the buffer size after document-start: clamp while blocking.
    perf.setResourceTimingBufferSize(100_000);
    expect(recordedSizes.at(-1)).toEqual({ receiver: perf, size: RESOURCE_TIMING_BUFFER_CAP });

    const full = () => listeners.get("resourcetimingbufferfull")!({ isTrusted: true });
    full();
    full();
    expect(clearResourceTimings).toHaveBeenCalledTimes(1);
    await Bun.sleep(1);
    expect(clearResourceTimings).toHaveBeenCalledTimes(2);
    expect(recordedSizes.at(-1)).toEqual({ receiver: perf, size: RESOURCE_TIMING_BUFFER_CAP });

    // Opt-out before the queued clear restores the page's last request.
    full();
    blockedTelemetry = false;
    onSettings?.();
    expect(recordedSizes.at(-1)).toEqual({ receiver: perf, size: 100_000 });

    // Full events do not clear while telemetry blocking is disabled.
    full();
    await Bun.sleep(1);
    expect(clearResourceTimings).toHaveBeenCalledTimes(2);

    // Re-enabling clamps back to 50 and clears accumulated entries.
    blockedTelemetry = true;
    onSettings?.();
    expect(recordedSizes.at(-1)).toEqual({ receiver: perf, size: RESOURCE_TIMING_BUFFER_CAP });
    expect(clearResourceTimings).toHaveBeenCalledTimes(3);

    // A page request smaller than the cap is preserved rather than raised.
    perf.setResourceTimingBufferSize(20);
    expect(recordedSizes.at(-1)).toEqual({ receiver: perf, size: 20 });

    full();
    perf.setResourceTimingBufferSize(0);
    await Bun.sleep(1);
    full();
    await Bun.sleep(1);
    expect(clearResourceTimings).toHaveBeenCalledTimes(3);
    expect(recordedSizes.at(-1)).toEqual({ receiver: perf, size: 0 });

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

    expect(ownSizes).toEqual([]);
    expect(protoSizes).toEqual([]);

    perf.setResourceTimingBufferSize(100_000);
    expect(ownSizes.at(-1)).toBe(RESOURCE_TIMING_BUFFER_CAP);

    blockedTelemetry = false;
    onSettings?.();
    expect(ownSizes.at(-1)).toBe(100_000);
    expect(protoSizes).toEqual([]);
  });

  test.each([150, 250])(
    "learns and restores the engine's native capacity of %i",
    async (capacity) => {
      let blockedTelemetry = true;
      let full: () => void = () => {};
      const sizes: number[] = [];

      const sync = installResourceTimingBufferCap(
        {
          getEntriesByType: () => ({ length: capacity }),
          addEventListener: (_, listener) => {
            full = () => listener({ isTrusted: true });
          },
          setResourceTimingBufferSize: (size) => {
            sizes.push(size);
          },
        },
        () => blockedTelemetry,
      );

      full();
      expect(sizes).toEqual([]);
      await Bun.sleep(1);
      expect(sizes).toEqual([RESOURCE_TIMING_BUFFER_CAP]);
      blockedTelemetry = false;
      sync();
      expect(sizes).toEqual([RESOURCE_TIMING_BUFFER_CAP, capacity]);
    },
  );

  test("restores only successful page writes after the first cap fails", () => {
    let blocked = false;
    let size = 150;
    let fail = false;
    const perf = {
      setResourceTimingBufferSize(request: number) {
        if (fail) throw new Error("resize failed");
        size = request;
      },
    };
    const sync = installResourceTimingBufferCap(perf, () => blocked);
    perf.setResourceTimingBufferSize(200);
    fail = true;
    blocked = true;
    sync();
    expect(size).toBe(200);
    fail = false;
    perf.setResourceTimingBufferSize(300);
    expect(size).toBe(RESOURCE_TIMING_BUFFER_CAP);
    fail = true;
    expect(() => perf.setResourceTimingBufferSize(400)).toThrow();
    blocked = false;
    fail = false;
    sync();
    expect(size).toBe(300);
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

describe("installUserTimingGuard", () => {
  class FakePerformance {
    entries: string[] = [];
    receivers: unknown[] = [];
    clears = 0;
    mark(name: string) {
      this.receivers.push(this);
      this.entries.push(`mark:${name}`);
      return { name };
    }
    measure(name: string, start?: string) {
      this.receivers.push(this);
      if (start && !this.entries.includes(`mark:${start}`)) throw new SyntaxError("no mark");
      this.entries.push(`measure:${name}`);
      return { name };
    }
    clearMarks() {
      this.clears++;
      this.entries = this.entries.filter((entry) => !entry.startsWith("mark:"));
    }
    clearMeasures() {
      this.entries = this.entries.filter((entry) => !entry.startsWith("measure:"));
    }
  }

  test("records nothing while blocked and clears earlier entries once", () => {
    let blockedTelemetry = false;
    let onSettings: (() => void) | undefined;
    const perf = new FakePerformance();
    perf.mark("before");
    installUserTimingGuard(
      perf,
      () => blockedTelemetry,
      (listener) => {
        onSettings = listener;
      },
    );
    // Not blocked at install: nothing is cleared, calls pass through.
    expect(perf.clears).toBe(0);
    expect(perf.mark("live")).toEqual({ name: "live" });
    expect(perf.receivers.at(-1)).toBe(perf);

    blockedTelemetry = true;
    onSettings?.();
    expect(perf.entries).toEqual([]);
    expect(perf.clears).toBe(1);
    // A missing start mark must not throw for measure either.
    expect(perf.mark("range_start")).toBeUndefined();
    expect(perf.measure("range", "range_start")).toBeUndefined();
    expect(perf.entries).toEqual([]);
    onSettings?.();
    expect(perf.clears).toBe(1);

    blockedTelemetry = false;
    onSettings?.();
    expect(perf.mark("after")).toEqual({ name: "after" });
    expect(perf.measure("after-range", "after")).toEqual({ name: "after-range" });
    expect(perf.entries).toEqual(["mark:after", "measure:after-range"]);

    blockedTelemetry = true;
    onSettings?.();
    expect(perf.clears).toBe(2);
    expect(perf.entries).toEqual([]);
  });

  test("clears at install when blocking is already on and tolerates missing APIs", () => {
    const perf = new FakePerformance();
    perf.mark("boot");
    installUserTimingGuard(perf, () => true);
    expect(perf.entries).toEqual([]);
    expect(perf.mark("x")).toBeUndefined();

    expect(() => installUserTimingGuard(undefined, () => true)()).not.toThrow();
    const partial = {};
    expect(() => installUserTimingGuard(partial, () => true)()).not.toThrow();
    expect(partial).toEqual({});
  });

  test("passes calls through when the setting cannot be read", () => {
    const perf = new FakePerformance();
    installUserTimingGuard(perf, () => {
      throw new Error("settings unavailable");
    });
    expect(perf.mark("x")).toEqual({ name: "x" });
  });

  test("suppresses missing-mark SyntaxError on measure only after blocking has been active", () => {
    // Never blocked: missing-mark SyntaxError propagates.
    const neverBlocked = new FakePerformance();
    installUserTimingGuard(neverBlocked, () => false);
    expect(() => neverBlocked.measure("r", "missing")).toThrow(SyntaxError);

    // Mark while blocked, unblock, then measure -> returns undefined.
    let isBlocked = true;
    let onSettings: (() => void) | undefined;
    const afterBlockedMark = new FakePerformance();
    installUserTimingGuard(
      afterBlockedMark,
      () => isBlocked,
      (listener) => {
        onSettings = listener;
      },
    );
    expect(afterBlockedMark.mark("start")).toBeUndefined();
    isBlocked = false;
    onSettings?.();
    expect(afterBlockedMark.measure("r", "start")).toBeUndefined();

    // Mark before blocking, block (clearMarks), unblock, then measure -> returns undefined.
    isBlocked = false;
    const afterClearedMark = new FakePerformance();
    installUserTimingGuard(
      afterClearedMark,
      () => isBlocked,
      (listener) => {
        onSettings = listener;
      },
    );
    afterClearedMark.mark("before_block");
    isBlocked = true;
    onSettings?.();
    isBlocked = false;
    onSettings?.();
    expect(afterClearedMark.measure("r", "before_block")).toBeUndefined();

    // Non-SyntaxError still propagates after blocking was active.
    const otherError = {
      mark: () => undefined,
      measure: () => {
        throw new TypeError("bad measure options");
      },
    };
    isBlocked = true;
    installUserTimingGuard(otherError, () => isBlocked);
    otherError.mark();
    isBlocked = false;
    expect(() => otherError.measure()).toThrow(TypeError);
  });
});
