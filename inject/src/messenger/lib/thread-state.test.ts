import { describe, expect, test } from "bun:test";
import {
  createInboxReader,
  muteIsActive,
  readMessageCall,
  readNewestMessage,
  readThreadStates,
} from "./thread-state";

const NOW = 1_800_000_000_000;

describe("muteIsActive", () => {
  test("reads forever, future, past and unmuted expiries in every representation", () => {
    expect(muteIsActive(-1, NOW)).toBe(true);
    expect(muteIsActive("-1", NOW)).toBe(true);
    expect(muteIsActive(BigInt(NOW + 60_000), NOW)).toBe(true);
    expect(muteIsActive(NOW - 1, NOW)).toBe(false);
    expect(muteIsActive(0, NOW)).toBe(false);
    // Messenger's I64 values are opaque; their string form decides.
    expect(muteIsActive({ i64: true }, NOW, () => String(NOW + 1))).toBe(true);
  });

  test("returns null for values it does not understand", () => {
    expect(muteIsActive(undefined, NOW)).toBeNull();
    expect(muteIsActive("soon", NOW)).toBeNull();
    expect(muteIsActive({}, NOW)).toBeNull();
    expect(muteIsActive({}, NOW, () => undefined)).toBeNull();
  });
});

function harness(threads: Record<string, unknown>) {
  const modules: Record<string, unknown> = {
    LSDatabaseSingleton: {
      LSDatabaseSingleton: Promise.resolve({
        tables: { threads: { get: async (key: unknown) => threads[String(key)] } },
      }),
    },
    I64: { of_string: (value: string) => value, to_string: (value: unknown) => String(value) },
    MWPIsThreadUnread: {
      isThreadUnreadForViewer: (thread: { unread?: unknown }) => thread.unread,
    },
  };
  return { modules, load: (name: string) => modules[name] };
}

test("an inbox change during a read cannot cache the superseded count", async () => {
  const h = harness({});
  const row = { threadKey: "123", folderName: "inbox", unread: true };
  let invalidate!: () => void;
  let reads = 0;
  h.modules.LSMessagingThreadTypeUtil = {
    isMessengerOrE2EEInbox: (name: string) => name === "inbox",
    isArmadilloSecure: () => false,
  };
  h.modules.ReQL = {
    fromTableAscending: () => ({
      subscribe(listener: () => void) {
        invalidate = listener;
      },
    }),
    toArrayAsync: async () => {
      if (++reads > 1) return [null, { ...row, threadKey: "?" }, { ...row, unread: false }];
      invalidate();
      return [row];
    },
  };
  const read = createInboxReader(() => {});
  expect(await read(h.load, NOW)).toBeNull();
  const current = await read(h.load, NOW);
  expect(current?.unread.size).toBe(0);
  expect(current?.states.get("123")).toEqual({ unread: false, muted: false });
  expect(await read(h.load, NOW)).toBe(current);
  expect(reads).toBe(2);
});

describe("readThreadStates", () => {
  test("reads unread and mute state for known chats and skips the rest", async () => {
    const h = harness({
      "1": { unread: true, muteExpireTimeMs: 0 },
      "2": { unread: false, muteExpireTimeMs: -1 },
      "3": { unread: "maybe", muteExpireTimeMs: 0 },
    });
    const states = await readThreadStates(["1", "2", "3", "4", "x"], h.load, NOW);
    expect(states).toEqual(
      new Map([
        ["1", { unread: true, muted: false }],
        ["2", { unread: false, muted: true }],
      ]),
    );
  });

  test("exposes muteUntil only for finite future mutes", async () => {
    const h = harness({
      "1": { unread: true, muteExpireTimeMs: NOW + 15_000 },
      "2": { unread: true, muteExpireTimeMs: -1 },
      "3": { unread: true, muteExpireTimeMs: NOW - 1 },
      "4": { unread: true, muteExpireTimeMs: BigInt("9223372036854775807") },
    });
    const states = await readThreadStates(["1", "2", "3", "4"], h.load, NOW);
    expect(states).toEqual(
      new Map([
        ["1", { unread: true, muted: true, muteUntil: NOW + 15_000 }],
        ["2", { unread: true, muted: true }],
        ["3", { unread: true, muted: false }],
        ["4", { unread: true, muted: true }],
      ]),
    );
  });

  test("is null when Messenger's modules are missing, changed or never ready", async () => {
    expect(await readThreadStates(["1"], undefined, NOW)).toBeNull();
    expect(
      await readThreadStates(
        ["1"],
        () => {
          throw new Error("module unavailable");
        },
        NOW,
      ),
    ).toBeNull();
    const changed = harness({});
    changed.modules.MWPIsThreadUnread = {};
    expect(await readThreadStates(["1"], changed.load, NOW)).toBeNull();
    const pending = harness({});
    pending.modules.LSDatabaseSingleton = { LSDatabaseSingleton: new Promise(() => {}) };
    expect(await readThreadStates(["1"], pending.load, NOW, 1)).toBeNull();
  });
});

describe("readNewestMessage", () => {
  const messages = { name: "messages" };
  const load =
    (byThread: Record<string, { messageId: unknown; senderId?: unknown }[]>) => (name: string) =>
      ({
        LSDatabaseSingleton: {
          LSDatabaseSingleton: Promise.resolve({ tables: { threads: { get() {} }, messages } }),
        },
        I64: { of_string: (value: string) => `i64:${value}` },
        ReQL: {
          fromTableDescending: (table: unknown) => ({
            getKeyRange: (key: string) => ({
              take: (limit: number) =>
                table === messages ? (byThread[key.slice(4)] ?? []).slice(0, limit) : [],
            }),
          }),
          toArrayAsync: async (query: unknown) => query,
        },
      })[name];

  test("reads the newest message and its sender, newest first as Messenger stores them", async () => {
    const db = load({
      "10": [
        { messageId: "mid.new", senderId: "42" },
        { messageId: "mid.old", senderId: "7" },
      ],
    });
    expect(await readNewestMessage("10", db)).toEqual({ id: "mid.new", sender: "42" });
    const anonymous = load({ "10": [{ messageId: "mid.new" }] });
    expect(await readNewestMessage("10", anonymous)).toEqual({ id: "mid.new", sender: null });
  });

  test("is null for an empty or unreadable conversation", async () => {
    expect(await readNewestMessage("10", load({}))).toBeNull();
    expect(await readNewestMessage("10", load({ "10": [{ messageId: 7 }] }))).toBeNull();
    expect(await readNewestMessage("x", load({}))).toBeNull();
    expect(await readNewestMessage("10", undefined)).toBeNull();
  });
});

describe("readMessageCall", () => {
  const attachments = { name: "attachments" };
  // Attachment rows by "<thread>/<message id>".
  const load = (byMessage: Record<string, unknown[]>) => (name: string) =>
    ({
      LSDatabaseSingleton: {
        LSDatabaseSingleton: Promise.resolve({ tables: { threads: { get() {} }, attachments } }),
      },
      I64: { of_string: (value: string) => `i64:${value}` },
      ReQL: {
        fromTableAscending: (table: unknown) => ({
          getKeyRange: (key: string, messageId: string) =>
            table === attachments ? (byMessage[`${key.slice(4)}/${messageId}`] ?? []) : [],
        }),
        toArrayAsync: async (query: unknown) => query,
      },
    })[name];
  const record = (call_state: string) => ({
    xmaDataclass: JSON.stringify({
      content: {
        __typename: "XMSGXmaSingleContent",
        custom_template_data: {
          __typename: "XMSGXmaCallingTemplateData",
          call_type: "AUDIO",
          call_state,
        },
      },
    }),
  });

  test("reads the call a message records, from that message's own attachments", async () => {
    const db = load({ "10/mid.call": [{}, record("STARTED")], "10/mid.old": [record("ENDED")] });
    expect(await readMessageCall("10", "mid.call", db)).toEqual({
      type: "audio",
      outcome: "started",
      durationSec: null,
    });
    expect(await readMessageCall("10", "mid.old", db)).toMatchObject({ outcome: "ended" });
  });

  test("is null for any other message and when unreadable", async () => {
    const db = load({ "10/mid.photo": [{ filename: "a.jpg" }] });
    expect(await readMessageCall("10", "mid.photo", db)).toBeNull();
    expect(await readMessageCall("10", "mid.text", db)).toBeNull();
    expect(await readMessageCall("x", "mid.call", db)).toBeNull();
    expect(await readMessageCall("10", "mid.call", undefined)).toBeNull();
  });
});
