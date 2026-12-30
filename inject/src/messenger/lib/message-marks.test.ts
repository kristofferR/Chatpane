import { expect, test } from "bun:test";
import {
  capMap,
  capSet,
  chatKind,
  chatReceipts,
  type FetchProgress,
  handleFor,
  MESSAGE_FETCH_TIERS,
  type MessageRow,
  mergeSentEntries,
  messageMarks,
  needsDeeperFetch,
  nextFetchTier,
  receiptsOff,
  type Sent,
  selectFetchLimit,
  sendState,
} from "./message-marks";

const row = (id: string | null, rest: Partial<MessageRow> = {}): MessageRow => ({
  id,
  date: false,
  heading: false,
  own: false,
  picture: null,
  reactions: false,
  ...rest,
});
const at = (hours: number, minutes: number) => new Date(2026, 11, 3, hours, minutes).getTime();
const context = (sent: Record<string, Sent> = {}, names: Record<string, string> = {}) => ({
  me: "1",
  meName: "Ada",
  sent: new Map(Object.entries(sent)),
  names: new Map(Object.entries(names)),
});

test("runs start at Messenger's heading and carry their sender's name and picture", () => {
  const marks = messageMarks(
    [
      row("a", { heading: true }),
      row("b"),
      row("c", { picture: { src: "https://x/p.jpg", name: "Bo" } }),
      row("d", { heading: true, own: true }),
      row("e"),
    ],
    context(),
  );
  expect(marks.map((m) => m.sender)).toEqual(["them", "them", "them", "me", "me"]);
  expect(marks.map((m) => m.runStart)).toEqual([true, false, false, true, false]);
  expect(marks.map((m) => m.runEnd)).toEqual([false, false, true, false, true]);
  expect(marks.map((m) => m.repeat)).toEqual([false, true, true, false, true]);
  // The picture sits by the run's last message; it goes on the first.
  expect(marks[0]!.picture).toBe("https://x/p.jpg");
  expect(marks[0]!.name).toBe("Bo");
  expect(marks[2]!.picture).toBeNull();
  // Yours carry your name and no picture (themes use --chatpane-me-picture).
  expect(marks[3]!.name).toBe("Ada");
  expect(marks[3]!.picture).toBeNull();
});

test("a date ends a run and is marked itself", () => {
  const marks = messageMarks(
    [row("a", { heading: true }), row(null, { date: true }), row("b")],
    context(),
  );
  expect(marks[1]!.date).toBe(true);
  expect(marks[1]!.sender).toBeNull();
  expect(marks.map((m) => m.runEnd)).toEqual([true, false, true]);
  expect(marks[2]!.runStart).toBe(true);
  expect(marks[2]!.repeat).toBe(false);
});

test("Messenger's database gives times, senders and names, and wins over the page", () => {
  const sent = {
    a: { sender: "2", at: at(9, 5) },
    b: { sender: "3", at: at(14, 32) },
    c: { sender: "1", at: at(14, 33) },
  };
  // No headings: the change of sender alone splits the runs.
  const marks = messageMarks([row("a"), row("b"), row("c")], context(sent, { 2: "Bo", 3: "Cy" }));
  expect(marks.map((m) => m.time)).toEqual(["09:05", "14:32", "14:33"]);
  expect(marks.map((m) => m.at)).toEqual([at(9, 5), at(14, 32), at(14, 33)]);
  expect(marks.map((m) => m.name)).toEqual(["Bo", "Cy", "Ada"]);
  expect(marks.map((m) => m.sender)).toEqual(["them", "them", "me"]);
  expect(marks.map((m) => m.runStart)).toEqual([true, true, true]);
  // A read-receipt column can't make someone else's message yours.
  expect(messageMarks([row("a", { own: true })], context(sent))[0]!.sender).toBe("them");
});

test("a message repeats its sender across Messenger's pause, not across a date", () => {
  const sent = { a: { sender: "2", at: at(9, 5) }, b: { sender: "2", at: at(11, 0) } };
  // Messenger starts a new run after a pause: same sender, a new heading.
  const marks = messageMarks(
    [row("a", { heading: true }), row("b", { heading: true }), row(null, { date: true }), row("c")],
    context({ ...sent, c: { sender: "2", at: at(9, 0) } }),
  );
  expect(marks.map((m) => m.runStart)).toEqual([true, true, false, true]);
  expect(marks.map((m) => m.runEnd)).toEqual([true, true, false, true]);
  expect(marks.map((m) => m.repeat)).toEqual([false, true, false, false]);
});

test("your older rows separate runs from another database sender without headings", () => {
  const sent = { incoming: { sender: "2", at: at(9, 5) } };
  for (const rows of [
    [row("older", { own: true }), row("incoming")],
    [row("incoming"), row("older", { own: true })],
  ]) {
    const marks = messageMarks(rows, context(sent, { 2: "Bo" }));
    expect(marks.map((m) => m.sender)).toEqual(rows.map((r) => (r.id === "older" ? "me" : "them")));
    expect(marks.map((m) => m.name)).toEqual(rows.map((r) => (r.id === "older" ? "Ada" : "Bo")));
    expect(marks.map((m) => m.runStart)).toEqual([true, true]);
    expect(marks.map((m) => m.repeat)).toEqual([false, false]);
  }
});

test("reactions are marked on their row only", () => {
  const marks = messageMarks([row("a", { heading: true, reactions: true }), row("b")], context());
  expect(marks.map((m) => m.reactions)).toEqual([true, false]);
});

test("your handle is your username, else your name without accents or spaces", () => {
  expect(handleFor("ada.lovelace", "Ada Lovelace")).toBe("ada.lovelace");
  expect(handleFor(null, "Åse Ødegård Bjørnstad")).toBe("aseødegardbjørnstad");
  expect(handleFor("", "Toàn Nguyễn")).toBe("toannguyen");
  expect(handleFor(null, "A".repeat(40))).toHaveLength(24);
  expect(handleFor(null, null)).toBeNull();
});

test("a chat's kind follows Messenger's own thread-type tests", () => {
  // Messenger's I64 thread types are objects; its tests compare them.
  const type = (n: number) => ({ n });
  const types = {
    isOneToOne: (t: unknown) => [1, 15].includes((t as { n: number }).n),
    isGroup: (t: unknown) => [2, 16].includes((t as { n: number }).n),
  };
  expect(chatKind(type(15), types)).toBe("direct");
  expect(chatKind(type(16), types)).toBe("group");
  // A page or channel is neither: no kind rather than a guess.
  expect(chatKind(type(17), types)).toBeNull();
  expect(chatKind(undefined, types)).toBeNull();
  expect(chatKind(type(1), null)).toBeNull();
  expect(
    chatKind(type(1), {
      isOneToOne: () => {
        throw new Error("changed");
      },
    }),
  ).toBeNull();
});

test("your messages tick as Messenger tells them: sent, delivered, read", () => {
  const sent: Record<string, Sent> = {
    a: { sender: "1", at: at(9, 0), state: "sent" },
    b: { sender: "1", at: at(9, 1), state: "sent" },
    c: { sender: "1", at: at(9, 2), state: "sent" },
    d: { sender: "1", at: at(9, 3), state: "sending" },
    e: { sender: "2", at: at(9, 4), state: "sent" },
  };
  const rows = ["a", "b", "c", "d", "e"].map((id) => row(id));
  const receipts = { read: at(9, 0), delivered: at(9, 1), off: false };
  const marks = messageMarks(rows, { ...context(sent), receipts });
  expect(marks.map((m) => m.receipt)).toEqual(["read", "delivered", "sent", null, null]);
  // Only your newest message spells its receipt out (here: still sending).
  expect(marks.map((m) => m.newestOwn)).toEqual([false, false, false, true, false]);
  // Before the database answers for the chat: no ticks rather than wrong ones.
  expect(messageMarks(rows, context(sent)).map((m) => m.receipt)).toEqual(rows.map(() => null));
});

test("with read receipts off, read shows as delivered, as in Messenger", () => {
  const sent = { a: { sender: "1", at: at(9, 0), state: "sent" as const } };
  const receipts = { read: at(9, 5), delivered: 0, off: true };
  expect(messageMarks([row("a")], { ...context(sent), receipts })[0]!.receipt).toBe("delivered");
});

test("messages the database no longer holds get as far as a later one of yours", () => {
  const sent = {
    newer: { sender: "1", at: at(9, 5), state: "sent" as const },
    failed: { sender: "1", at: at(9, 6), state: "failed" as const },
  };
  const receipts = { read: at(9, 5), delivered: 0, off: false };
  const rows = [row("old", { own: true }), row("theirs"), row("newer"), row("failed")];
  const held = { ...context({ ...sent, theirs: { sender: "2", at: at(9, 1) } }), receipts };
  const marks = messageMarks(rows, { ...held, missing: new Set(["old"]) });
  expect(marks.map((m) => m.receipt)).toEqual(["read", null, "read", null]);
  // Not asked about yet (a row Facebook just reused): no tick until it is.
  expect(messageMarks(rows, held)[0]!.receipt).toBeNull();
  // One the database hasn't answered for, among those it holds, gets none.
  const between = messageMarks([row("theirs"), row("unread-yet", { own: true }), row("newer")], {
    ...context({ ...sent, theirs: { sender: "2", at: at(9, 1) } }),
    receipts,
  });
  expect(between.map((m) => m.receipt)).toEqual([null, null, "read"]);
  // Nothing later to go by: no tick.
  const alone = messageMarks([row("old", { own: true })], { ...context(), receipts });
  expect(alone[0]!.receipt).toBeNull();
});

test("a chat's receipts are the least anyone else has got, never guessed", () => {
  const member = (id: string, read: number, delivered = 0) => ({ id, read, delivered });
  expect(chatReceipts([member("1", 9), member("2", 5, 7), member("3", 6)], "1", 3, false)).toEqual({
    read: 5,
    delivered: 6,
    off: false,
  });
  // No one else, an unknown account, or members Messenger hasn't loaded.
  expect(chatReceipts([member("1", 9)], "1", null, false)).toBeNull();
  expect(chatReceipts([member("2", 9)], null, null, false)).toBeNull();
  expect(chatReceipts([member("1", 9), member("2", 9)], "1", 40, false)).toBeNull();
});

test("read receipts are off by the chat's setting, else the account's", () => {
  expect(receiptsOff(1, 2)).toBe(true);
  expect(receiptsOff(2, 1)).toBe(false);
  expect(receiptsOff(0, 1)).toBe(true);
  expect(receiptsOff(0, 0)).toBe(false);
  expect(receiptsOff(0, 2)).toBe(false);
  // A setting that can't be read hides "read".
  expect(receiptsOff(0, null)).toBe(true);
  expect(receiptsOff(null, 2)).toBe(true);
});

test("Messenger's send status says where a message is", () => {
  expect([1, 2, 4, 5, 6, 0, null].map(sendState)).toEqual([
    "sending",
    "sent",
    "failed",
    "failed",
    "sent",
    undefined,
    undefined,
  ]);
});

test("progressive fetch tiers step 120 -> 300 -> 1000 and stop at the cap", () => {
  expect([...MESSAGE_FETCH_TIERS]).toEqual([120, 300, 1000]);
  expect(nextFetchTier(0)).toBe(120);
  expect(nextFetchTier(120)).toBe(300);
  expect(nextFetchTier(300)).toBe(1000);
  expect(nextFetchTier(1000)).toBeNull();
});

test("needsDeeperFetch escalates for older rendered rows, never for optimistic newest ones", () => {
  const sent = new Map<string, Sent>([
    ["m10", { sender: "2", at: at(9, 10) }],
    ["m11", { sender: "1", at: at(9, 11) }],
    ["m2", { sender: "2", at: at(9, 2) }],
    ["m4", { sender: "1", at: at(9, 4) }],
  ]);
  const floor = at(9, 5);
  // Optimistic message after cached rows newer than floor: cannot live in an older slice.
  expect(
    needsDeeperFetch([row("m10"), row("m11"), row("m_new")], sent, new Set(["m_new"]), floor),
  ).toBe(false);
  // Older scrolled-up message above the floor: can live in a deeper slice.
  expect(
    needsDeeperFetch([row("m_old"), row("m10"), row("m11")], sent, new Set(["m_old"]), floor),
  ).toBe(true);
  // Jumped entirely above the cached window: escalates.
  expect(needsDeeperFetch([row("m_far1"), row("m_far2")], sent, new Set(["m_far1"]), floor)).toBe(
    true,
  );
  // Unsent/deleted row between two older scrolled-back rows (at <= floor): needs deeper tier.
  expect(needsDeeperFetch([row("m2"), row("m3"), row("m4")], sent, new Set(["m3"]), floor)).toBe(
    true,
  );
  // Offscreen asked ID no longer in DOM: no escalation.
  expect(needsDeeperFetch([row("m10"), row("m11")], sent, new Set(["m_gone"]), floor)).toBe(false);
});

test("selectFetchLimit starts small, escalates on older missing rows, and respects exhaustion", () => {
  const sent = new Map<string, Sent>([
    ["m400", { sender: "1", at: at(9, 40) }],
    ["m401", { sender: "2", at: at(9, 41) }],
    ["m250", { sender: "1", at: at(9, 25) }],
    ["m252", { sender: "2", at: at(9, 27) }],
  ]);
  const fresh: FetchProgress = {
    hydratedLimit: 0,
    tier0OldestAt: null,
    hydratedOldestAt: null,
    exhaustedLimit: null,
  };
  expect(selectFetchLimit([row("m400")], sent, ["m400"], fresh)).toBe(120);

  const atTier0: FetchProgress = {
    hydratedLimit: 120,
    tier0OldestAt: at(9, 30),
    hydratedOldestAt: at(9, 30),
    exhaustedLimit: null,
  };
  // Optimistic message at bottom stays at 120.
  expect(selectFetchLimit([row("m400"), row("m401"), row("m_opt")], sent, ["m_opt"], atTier0)).toBe(
    120,
  );
  // Older rendered row escalates 120 -> 300.
  expect(selectFetchLimit([row("m250"), row("m400")], sent, ["m250"], atTier0)).toBe(300);
  // Exhausted DB at 120 never escalates.
  expect(
    selectFetchLimit([row("m250"), row("m400")], sent, ["m250"], {
      ...atTier0,
      exhaustedLimit: 120,
    }),
  ).toBe(120);

  const atTier1: FetchProgress = {
    hydratedLimit: 300,
    tier0OldestAt: at(9, 30),
    hydratedOldestAt: at(9, 20),
    exhaustedLimit: null,
  };
  // In-place unsend inside already-hydrated tier 1 keeps 300 without jumping to 1000.
  expect(
    selectFetchLimit([row("m250"), row("m251"), row("m252")], sent, ["m251"], atTier1, true),
  ).toBe(300);
  // Even older row above tier 1 escalates 300 -> 1000.
  expect(selectFetchLimit([row("m50"), row("m250")], sent, ["m50"], atTier1)).toBe(1000);
  // Back at the bottom after a deep scroll: in-place change returns to 120.
  expect(selectFetchLimit([row("m400"), row("m401")], sent, [], atTier1, true)).toBe(120);
});

test("mergeSentEntries bounds deep fetches around visible rows plus newest headroom", () => {
  const entries: [string, Sent][] = [];
  for (let i = 0; i < 1000; i++) {
    entries.push([`m${999 - i}`, { sender: "1", at: 1_000_000 - i * 1000 }]);
  }
  const sent = new Map<string, Sent>();
  const visible = new Set(["m180", "m179", "m178"]); // descending indices 819..821
  mergeSentEntries(sent, entries, visible, 100, 10);
  expect(sent.size).toBe(100);
  // Visible rows and immediate scroll headroom survive.
  expect(sent.has("m180")).toBe(true);
  expect(sent.has("m178")).toBe(true);
  expect(sent.has("m189")).toBe(true);
  expect(sent.has("m169")).toBe(true);
  // Remaining budget stays warm on the newest messages.
  expect(sent.has("m999")).toBe(true);
  expect(sent.has("m950")).toBe(true);

  // If more rows are mounted than the nominal cap, visible rows are never evicted.
  const largeVisible = new Set(["m999", "m998", "m997", "m996", "m995"]);
  const smallSent = new Map<string, Sent>();
  mergeSentEntries(smallSent, entries.slice(0, 20), largeVisible, 3, 1);
  expect(smallSent.size).toBe(5);
  for (const id of largeVisible) expect(smallSent.has(id)).toBe(true);
});

test("capMap and capSet evict oldest non-protected keys first", () => {
  const map = new Map([
    ["a", 1],
    ["b", 2],
    ["c", 3],
    ["d", 4],
  ]);
  capMap(map, 2, new Set(["a"]));
  expect([...map.keys()]).toEqual(["a", "d"]);

  const set = new Set(["a", "b", "c", "d"]);
  capSet(set, 2, new Set(["b"]));
  expect([...set]).toEqual(["b", "d"]);
});
