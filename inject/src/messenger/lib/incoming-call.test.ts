import { describe, expect, test } from "bun:test";
import {
  callEntryNeedsNoNotification,
  inviteShape,
  RingTracker,
  ringingInvite,
} from "./incoming-call";

// The invite models `ZenonCallInviteModel` emits, with made-up ids.
const voice = {
  type: "ringing",
  ringID: "7411",
  inviterID: "100200",
  requestingVideo: false,
  isE2eeMandated: true,
  participants: ["100900"],
  context: { type: "thread", thread: { id: "100200", type: 15 } },
};
const groupVideo = {
  ...voice,
  ringID: "7412",
  requestingVideo: true,
  participants: ["100900", "100300", "100400"],
  context: { type: "thread", thread: { id: "555000", type: 2 } },
};

describe("ringingInvite", () => {
  test("reads a one-to-one voice call", () => {
    expect(ringingInvite(voice)).toEqual({
      ringId: "7411",
      inviterId: "100200",
      video: false,
      group: false,
      groupThread: "",
      thread: true,
    });
  });

  test("reads a group video call and its conversation", () => {
    expect(ringingInvite(groupVideo)).toEqual({
      ringId: "7412",
      inviterId: "100200",
      video: true,
      group: true,
      groupThread: "555000",
      thread: true,
    });
  });

  test("an encrypted group counts as a group by its thread type alone", () => {
    const invite = {
      ...voice,
      context: { type: "thread", thread: { id: "555000", type: 16 } },
    };
    expect(ringingInvite(invite)).toMatchObject({ group: true, groupThread: "555000" });
  });

  test("a room call has no conversation to name", () => {
    const invite = { ...groupVideo, context: { type: "room", room: { roomName: "x" } } };
    expect(ringingInvite(invite)).toMatchObject({ group: true, groupThread: "", thread: false });
  });

  test("only a ringing invite with a usable id is a ring", () => {
    expect(ringingInvite(null)).toBeNull();
    expect(ringingInvite({ ...voice, type: "missed" })).toBeNull();
    expect(ringingInvite({ ...voice, type: "unsupported_browser" })).toBeNull();
    expect(ringingInvite({ ...voice, ringID: "" })).toBeNull();
    expect(ringingInvite({ ...voice, ringID: "7411'); alert(1); ('" })).toBeNull();
    expect(ringingInvite({ ...voice, ringID: {} })).toBeNull();
  });

  test("accepts a numeric ring id and drops a malformed caller id", () => {
    expect(ringingInvite({ ...voice, ringID: 7411, inviterID: "someone" })).toMatchObject({
      ringId: "7411",
      inviterId: "",
    });
  });
});

describe("RingTracker", () => {
  test("reports a ring once, then its end", () => {
    const tracker = new RingTracker();
    expect(tracker.update(voice)).toEqual({ started: ringingInvite(voice)! });
    // Messenger re-emits the same invite as its details resolve.
    expect(tracker.update({ ...voice })).toEqual({});
    expect(tracker.current?.ringId).toBe("7411");
    expect(tracker.update(null)).toEqual({ ended: "7411" });
    expect(tracker.update(null)).toEqual({});
    expect(tracker.current).toBeNull();
  });

  test("a caller who hangs up ends the ring", () => {
    const tracker = new RingTracker();
    tracker.update(voice);
    expect(tracker.update({ ...voice, type: "missed" })).toEqual({ ended: "7411" });
  });

  test("a second call replaces the first", () => {
    const tracker = new RingTracker();
    tracker.update(voice);
    expect(tracker.update(groupVideo)).toEqual({
      ended: "7411",
      started: ringingInvite(groupVideo)!,
    });
  });

  test("knows a ring that just stopped from one long over", () => {
    const tracker = new RingTracker();
    expect(tracker.rangWithin(15_000, 1_000)).toBe(false);
    tracker.update(voice, 1_000);
    expect(tracker.rangWithin(15_000, 60_000)).toBe(true);
    tracker.update(null, 60_000);
    expect(tracker.rangWithin(15_000, 75_000)).toBe(true);
    expect(tracker.rangWithin(15_000, 75_001)).toBe(false);
  });
});

describe("callEntryNeedsNoNotification", () => {
  const entry = (outcome: "missed" | "ended" | "started" | null) => ({
    type: "audio" as const,
    outcome,
    durationSec: null,
  });

  test("a ringing call's entry is announced by the call alert", () => {
    expect(callEntryNeedsNoNotification(entry("started"), true)).toBe(true);
    // Older records carry no state.
    expect(callEntryNeedsNoNotification(entry(null), true)).toBe(true);
  });

  test("a call nobody rang here for is news", () => {
    expect(callEntryNeedsNoNotification(entry("started"), false)).toBe(false);
    expect(callEntryNeedsNoNotification(entry(null), false)).toBe(false);
  });

  test("a finished call is not news, a missed one is", () => {
    expect(callEntryNeedsNoNotification(entry("ended"), false)).toBe(true);
    expect(callEntryNeedsNoNotification(entry("missed"), false)).toBe(false);
    expect(callEntryNeedsNoNotification(entry("missed"), true)).toBe(false);
  });

  test("any other message is left to the notification rules", () => {
    expect(callEntryNeedsNoNotification(null, true)).toBe(false);
  });
});

test("inviteShape carries kinds, never ids or names", () => {
  expect(inviteShape(groupVideo)).toBe(
    "state=ringing video=true participants=3 context=thread thread=2 e2ee=true",
  );
  expect(inviteShape(null)).toBe("none");
  const shape = inviteShape({ ...voice, type: "missed" });
  expect(shape).toStartWith("state=missed");
  for (const secret of ["7411", "100200", "100900"]) expect(shape).not.toContain(secret);
});
