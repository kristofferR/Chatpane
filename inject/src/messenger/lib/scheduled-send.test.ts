import { describe, expect, test } from "bun:test";
import { runInNewContext } from "node:vm";
import { build } from "esbuild";
import { formatLocale } from "../../i18n";
import {
  formatScheduleTime,
  isComposerDeliveryActive,
  localScheduleTime,
  nextDueMessage,
  nextScheduledPollDelay,
  SCHEDULE_POLL_DUE_RETRY_MS,
  SCHEDULE_POLL_MAX_SLEEP_MS,
  type ScheduledMessage,
  schedulePresets,
  sendWindow,
  withComposerDelivery,
  withComposerDeliveryWhenAvailable,
} from "./scheduled-send";

describe("scheduled sending", () => {
  test("allows exactly two minutes of grace, never an early or late submission", () => {
    expect(sendWindow(1000, 999)).toBe("early");
    expect(sendWindow(1000, 1000)).toBe("due");
    expect(sendWindow(1000, 121000)).toBe("due");
    expect(sendWindow(1000, 121001)).toBe("missed");
  });
  test("delivers the earliest due message after the app wakes", () => {
    const later = { id: "later", status: "scheduled" as const, due: 61_000 };
    const earlier = { id: "earlier", status: "scheduled" as const, due: 60_000 };
    const draft = { id: "draft", status: "draft" as const, due: 59_000 };
    const items = [later, earlier, draft].map((item) => ({
      ...item,
      account: "account",
      thread: "/t/1/",
      text: "message",
      toast_seen: false,
    }));
    expect(nextDueMessage(items, 61_000)?.id).toBe("earlier");
    expect(nextDueMessage(items, 59_000)).toBeUndefined();
  });
  test("accepts 24-hour times and rejects invalid or rolled dates", () => {
    const time = localScheduleTime("2026-09-24", "23:45");
    expect(time).not.toBeNull();
    expect(new Date(time!).getHours()).toBe(23);
    expect(localScheduleTime("2026-09-24", "00:00")).not.toBeNull();
    for (const invalid of ["24:00", "12:60", "9:30", "9:30 PM"])
      expect(localScheduleTime("2026-09-24", invalid)).toBeNull();
    expect(localScheduleTime("2026-02-30", "09:00")).toBeNull();
    expect(formatScheduleTime(time!, time!, "en-GB")).toMatch(/^23\D+45$/u);
  });
  test("shows a send time on the locale's clock", () => {
    const evening = new Date(2026, 8, 23, 21, 5).getTime();
    expect(formatScheduleTime(evening, evening, "en-GB")).toMatch(/^21\D+05$/u);
    const us = formatScheduleTime(evening, evening, "en-US");
    expect(us.match(/\d+/gu)).toEqual(["9", "05"]);
    const period = new Intl.DateTimeFormat("en-US", { hour: "numeric" })
      .formatToParts(evening)
      .find((part) => part.type === "dayPeriod")?.value;
    expect(period).toBeDefined();
    expect(us).toContain(period!);
    expect(formatScheduleTime(evening - 12 * 3_600_000, evening, "nb-NO")).toMatch(/^09\D+05$/u);
  });
  test("shows only as much date as a send time needs", () => {
    const at = (day: number, hour = 9) => new Date(2026, 8, day, hour, 0).getTime();
    const now = at(23, 18);
    const name = (time: number, options: Intl.DateTimeFormatOptions) =>
      new Intl.DateTimeFormat(formatLocale(), options).format(time);
    expect(formatScheduleTime(at(23, 23), now, "en-GB")).toMatch(/^23\D+00$/u);
    // Tomorrow through six days out name the weekday; a week out names the date.
    for (const day of [24, 29])
      expect(formatScheduleTime(at(day), now)).toContain(name(at(day), { weekday: "short" }));
    for (const day of [30, 22]) {
      const text = formatScheduleTime(at(day), now);
      expect(text).toContain(name(at(day), { month: "short" }));
      expect(text).not.toContain(name(at(day), { weekday: "short" }));
    }
  });
  test("presets are future times and omit an evening that already passed", () => {
    const now = new Date(2026, 8, 23, 19, 0).getTime();
    const presets = schedulePresets(now);
    expect(presets.map((p) => p.label)).not.toContain("This evening");
    expect(presets.every((p) => p.due > now)).toBe(true);
    expect(new Date(presets.at(-1)!.due).getHours()).toBe(9);
    expect(new Date(presets.at(-1)!.due).getDate()).toBe(24);
  });
  test("serializes composer users and releases after failure", async () => {
    expect(isComposerDeliveryActive()).toBe(false);
    let release: () => void = () => {};
    const held = withComposerDelivery(
      () =>
        new Promise<void>((resolve) => {
          expect(isComposerDeliveryActive()).toBe(true);
          release = resolve;
        }),
    );
    expect(await withComposerDelivery(async () => "collision")).toBeUndefined();
    release();
    await held;
    expect(isComposerDeliveryActive()).toBe(false);
    await expect(
      withComposerDelivery(async () => {
        expect(isComposerDeliveryActive()).toBe(true);
        throw new Error("failed");
      }),
    ).rejects.toThrow();
    expect(isComposerDeliveryActive()).toBe(false);
    expect(await withComposerDelivery(async () => "free")).toBe("free");
  });

  test("holds a draft fallback until the composer is free", async () => {
    let release: () => void = () => {};
    const held = withComposerDelivery(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    const order: number[] = [];
    const first = withComposerDeliveryWhenAvailable(async () => {
      expect(isComposerDeliveryActive()).toBe(true);
      order.push(1);
    });
    const second = withComposerDeliveryWhenAvailable(async () => {
      expect(isComposerDeliveryActive()).toBe(true);
      order.push(2);
    });
    expect(order).toEqual([]);
    release();
    await Promise.all([held, first, second]);
    expect(order).toEqual([1, 2]);
    expect(isComposerDeliveryActive()).toBe(false);
    expect(await withComposerDelivery(async () => "free")).toBe("free");
  });

  test("schedules next wakeup from pending jobs and stops polling when idle", () => {
    const base: ScheduledMessage = {
      id: "1",
      account: "acct",
      thread: "/t/1/",
      text: "hi",
      due: 100_000,
      status: "scheduled",
      toast_seen: false,
    };
    // Synced with 0 jobs: completely silent (null).
    expect(nextScheduledPollDelay([], 1_000, { synced: true })).toBeNull();
    // Unsynced (e.g. startup list failed): retries with bounded backoff.
    expect(nextScheduledPollDelay([], 1_000, { synced: false, retryDelayMs: 5_000 })).toBe(
      SCHEDULE_POLL_DUE_RETRY_MS,
    );
    expect(nextScheduledPollDelay([], 1_000, { synced: false, retryDelayMs: 120_000 })).toBe(
      SCHEDULE_POLL_MAX_SLEEP_MS,
    );
    // Future job within cap sleeps until due; far future caps at 60s.
    expect(nextScheduledPollDelay([{ ...base, due: 12_500 }], 1_000, { synced: true })).toBe(
      11_500,
    );
    expect(nextScheduledPollDelay([{ ...base, due: 500_000 }], 1_000, { synced: true })).toBe(
      SCHEDULE_POLL_MAX_SLEEP_MS,
    );
    // Already-due job retries promptly.
    expect(nextScheduledPollDelay([{ ...base, due: 1_000 }], 2_000, { synced: true })).toBe(
      SCHEDULE_POLL_DUE_RETRY_MS,
    );
    // Already-seen terminal items need no idle timer.
    expect(
      nextScheduledPollDelay([{ ...base, status: "missed", toast_seen: true }], 200_000, {
        synced: true,
      }),
    ).toBeNull();
  });

  test("idles with zero timers when empty, retries failed startup list, and wakes on sibling sync", async () => {
    const bundle = await build({
      stdin: {
        contents: `import { initScheduledSend } from "../features/scheduled-send";
          globalThis.init = initScheduledSend;`,
        resolveDir: import.meta.dir,
      },
      plugins: [
        {
          name: "scheduler-fixtures",
          setup(builder) {
            builder.onLoad({ filter: /download-anchors\.ts$/ }, () => ({
              contents: "export const registerAddedNodeSweep = () => {};",
            }));
            builder.onLoad({ filter: /realtime-health\.ts$/ }, () => ({
              contents: "export const scheduledSendConnectionReady = () => true;",
            }));
          },
        },
      ],
      bundle: true,
      write: false,
    });
    let now = 1_000;
    let nextId = 1;
    const timeouts = new Map<number, { due: number; run: () => void }>();
    let intervalCount = 0;
    const ops: string[] = [];
    let remainingListFailures = 1;
    let items: ScheduledMessage[] = [];
    const scheduleTimeout = (run: () => void, delay = 0) => {
      const id = nextId++;
      timeouts.set(id, { due: now + delay, run });
      return id;
    };
    const clearScheduledTimeout = (id: number) => {
      timeouts.delete(id);
    };
    const channels: Array<{ listeners: Set<() => void> }> = [];
    let broadcasts = 0;
    class FakeBroadcastChannel {
      listeners = new Set<() => void>();
      constructor() {
        channels.push(this);
      }
      addEventListener(_type: string, fn: () => void) {
        this.listeners.add(fn);
      }
      postMessage() {
        broadcasts++;
      }
    }
    const win = Object.assign(new EventTarget(), {
      __CHATPANE_SCHEDULED_SEND_AVAILABLE__: true,
      __TAURI_INTERNALS__: { invoke: async () => {} },
      setTimeout: scheduleTimeout,
      clearTimeout: clearScheduledTimeout,
      setInterval: () => {
        intervalCount++;
        return nextId++;
      },
      clearInterval: () => {},
      requestAnimationFrame: (run: () => void) => scheduleTimeout(run),
      BroadcastChannel: FakeBroadcastChannel,
      chatpaneScheduledSend: async (req: { op: string }) => {
        ops.push(req.op);
        if (req.op === "list" && remainingListFailures > 0) {
          remainingListFailures--;
          throw new Error("transient list failure");
        }
        return { items, claimed: null, saved: null, error: null, can_deliver: true };
      },
    });
    const doc = Object.assign(new EventTarget(), {
      cookie: "c_user=123",
      hidden: false,
      readyState: "complete",
      hasFocus: () => true,
      activeElement: { matches: () => true },
      body: {},
      documentElement: {},
      querySelector: () => null,
      querySelectorAll: () => [],
    });
    const context: { init?: () => void } = {};
    runInNewContext(bundle.outputFiles[0]!.text, {
      window: win,
      document: doc,
      navigator: { onLine: true },
      history: { pushState: () => {}, replaceState: () => {} },
      location: { pathname: "/messages/t/1/", href: "https://www.facebook.com/messages/t/1/" },
      localStorage: { getItem: () => null, setItem: () => {} },
      MutationObserver: class {
        observe() {}
        disconnect() {}
      },
      BroadcastChannel: FakeBroadcastChannel,
      Event,
      CustomEvent,
      Date: { now: () => now },
      setTimeout: scheduleTimeout,
      clearTimeout: clearScheduledTimeout,
      setInterval: win.setInterval,
      clearInterval: win.clearInterval,
      requestAnimationFrame: win.requestAnimationFrame,
      chatpaneScheduledSend: win.chatpaneScheduledSend,
      globalThis: context,
    });

    const flush = async () => {
      for (let i = 0; i < 12; i++) await Promise.resolve();
    };
    const advance = async (ms: number) => {
      now += ms;
      for (const [id, entry] of [...timeouts]) {
        if (entry.due <= now) {
          timeouts.delete(id);
          entry.run();
        }
      }
      await flush();
    };

    context.init!();
    await flush();
    // Startup list failed -> must NOT install a 5s interval, MUST arm a retry timeout.
    expect(intervalCount).toBe(0);
    expect(ops).toEqual(["list"]);
    expect(timeouts.size).toBe(1);

    // Retry fires, succeeds with 0 jobs -> timers drop to 0 (complete idle silence).
    await advance(15_000);
    expect(ops).toEqual(["list", "list"]);
    expect(timeouts.size).toBe(0);

    // Advancing an hour produces zero idle wakeups.
    await advance(3_600_000);
    expect(ops).toEqual(["list", "list"]);

    // Sibling window creates a job and broadcasts, but the first two refresh
    // attempts fail -> scheduler must drop synced state, back off (5s, 10s),
    // retry until list succeeds, and arm the due timer.
    items = [
      {
        id: "job-1",
        account: "123",
        thread: "/t/1/",
        text: "hello",
        due: now + 90_000,
        status: "scheduled",
        toast_seen: false,
      },
    ];
    remainingListFailures = 2;
    for (const listener of channels[0]!.listeners) listener();
    await flush();
    expect(ops).toEqual(["list", "list", "list"]);
    expect(timeouts.size).toBe(1);
    expect([...timeouts.values()][0]!.due).toBe(now + 5_000);

    // First retry fails -> backs off to 10s.
    await advance(5_000);
    expect(ops).toEqual(["list", "list", "list", "list"]);
    expect(timeouts.size).toBe(1);
    expect([...timeouts.values()][0]!.due).toBe(now + 10_000);

    // Second retry succeeds -> arms due timer (capped at 60s until due).
    await advance(10_000);
    expect(ops).toEqual(["list", "list", "list", "list", "list"]);
    expect(timeouts.size).toBe(1);
    expect([...timeouts.values()][0]!.due).toBe(now + 60_000);

    // Same recovery via `storage` event after the queue empties again.
    items = [];
    win.dispatchEvent(
      Object.assign(new Event("storage"), { key: "__chatpane_scheduled_send_sync__" }),
    );
    await flush();
    expect(timeouts.size).toBe(0);
    remainingListFailures = 1;
    items = [
      {
        id: "job-2",
        account: "123",
        thread: "/t/1/",
        text: "via storage",
        due: now + 30_000,
        status: "scheduled",
        toast_seen: false,
      },
    ];
    win.dispatchEvent(
      Object.assign(new Event("storage"), { key: "__chatpane_scheduled_send_sync__" }),
    );
    await flush();
    expect(timeouts.size).toBe(1);
    expect([...timeouts.values()][0]!.due).toBe(now + 5_000);
    await advance(5_000);
    expect(timeouts.size).toBe(1);
    expect([...timeouts.values()][0]!.due).toBe(now + 25_000);

    // The active text input prevents navigating to the due thread. Taking
    // and releasing the composer lock must not queue another immediate poll.
    items[0]!.thread = "/t/2/";
    const beforeDue = ops.length;
    await advance(25_000);
    await flush();
    expect(ops.length).toBe(beforeDue + 1);
    expect([...timeouts.values()].map((t) => t.due)).toEqual([now + SCHEDULE_POLL_DUE_RETRY_MS]);
    win.dispatchEvent(new Event("chatpane:protection-change"));
    await flush();
    expect(ops.length).toBe(beforeDue + 2);

    // A sibling already owns the native claim. A refused claim must not
    // trigger a reciprocal poll from that window.
    items[0]!.thread = "/t/1/";
    await advance(SCHEDULE_POLL_DUE_RETRY_MS);
    expect(ops.slice(-2)).toEqual(["list", "claim"]);
    expect(broadcasts).toBe(0);

    // The old account's pending retry must not delay the new account's list.
    items = [];
    doc.cookie = "c_user=456";
    win.dispatchEvent(new Event("focus"));
    await flush();
    expect(ops.at(-1)).toBe("list");
    expect(timeouts.size).toBe(0);
  });
});
