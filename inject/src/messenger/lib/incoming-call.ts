/*
 * Messenger's incoming-call invite, as its own dialog sees it (#347).
 *
 * `RTWebPreCallContextSingleton.create()` builds the page's one call context.
 * Its `callInviteModel` emits `callInvite` with the invite Messenger's dialog,
 * ringtone and title blink all render from: an object while a call rings (or
 * was just missed), null once it is answered, declined or dismissed. Chatpane
 * listens there, so its alert rings exactly while Messenger's dialog does.
 */

import type { ExportCall } from "./conversation-export";

/** Builds the call context; its exports are `create`, `init` and `get`. */
export const PRE_CALL_MODULE = "RTWebPreCallContextSingleton";
/** Shows Messenger's own "Incoming call" web notification, its only user. */
export const CALL_NOTIFICATION_MODULE = "showDesktopNotification";

/** A ringing invite reduced to what the native alert needs. */
export interface Ring {
  /** Messenger's signalling id for the ring. */
  ringId: string;
  /** The caller's Messenger id, or "" when the invite has none. */
  inviterId: string;
  video: boolean;
  group: boolean;
  /** The group conversation's id, to look its name up; "" for other calls. */
  groupThread: string;
  /** A chat's call, which Messenger's accept takes; a room's invite is not. */
  thread: boolean;
}

const RING_ID = /^[\w.:@-]{1,128}$/;
const DIGITS = /^\d{1,32}$/;
// LSMessagingThreadType: a group, and an end-to-end encrypted group.
const GROUP_THREAD_TYPES = new Set([2, 16]);

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : null;
}

function identifier(value: unknown): string {
  return typeof value === "string" || typeof value === "number" ? String(value) : "";
}

/** The invite as a ring, or null unless Messenger is ringing for it. */
export function ringingInvite(invite: unknown): Ring | null {
  const model = record(invite);
  if (model?.type !== "ringing") return null;
  const ringId = identifier(model.ringID);
  if (!RING_ID.test(ringId)) return null;
  const inviterId = identifier(model.inviterID);
  const context = record(model.context);
  const thread = context?.type === "thread" ? record(context.thread) : null;
  const groupThread = identifier(thread?.id);
  // Messenger's own rule for a group call is more than one listed participant.
  const group =
    (Array.isArray(model.participants) && model.participants.length > 1) ||
    GROUP_THREAD_TYPES.has(Number(thread?.type));
  return {
    ringId,
    inviterId: DIGITS.test(inviterId) ? inviterId : "",
    video: model.requestingVideo === true,
    group,
    groupThread: group && DIGITS.test(groupThread) && groupThread !== "0" ? groupThread : "",
    thread: thread !== null,
  };
}

/**
 * The invite's shape for the log: its state and kinds, never a name or an id.
 * A call that misbehaves in the field can then be told apart by type.
 */
export function inviteShape(invite: unknown): string {
  const model = record(invite);
  if (!model) return "none";
  const context = record(model.context);
  const thread = record(context?.thread);
  return [
    `state=${typeof model.type === "string" ? model.type.slice(0, 24) : typeof model.type}`,
    `video=${model.requestingVideo === true}`,
    `participants=${Array.isArray(model.participants) ? model.participants.length : "?"}`,
    `context=${typeof context?.type === "string" ? context.type.slice(0, 12) : "?"}`,
    `thread=${typeof thread?.type === "number" ? thread.type : "?"}`,
    `e2ee=${model.isE2eeMandated === true}`,
  ].join(" ");
}

/**
 * Whether a chat's newest message is a call's own entry that needs no message
 * notification. Messenger writes a call into its chat as a message, so the
 * chat turns unread while the call still rings and again when it is over. The
 * ring has its own alert and a finished call is no news; a missed call is.
 * `rangJustNow` is whether a call rings here or stopped ringing a moment ago.
 */
export function callEntryNeedsNoNotification(
  call: ExportCall | null,
  rangJustNow: boolean,
): boolean {
  if (!call || call.outcome === "missed") return false;
  return call.outcome === "ended" || rangJustNow;
}

/** Follows `callInvite` emissions and reports where a ring starts and ends. */
export class RingTracker {
  private ring: Ring | null = null;
  private endedAt = Number.NEGATIVE_INFINITY;

  get current(): Ring | null {
    return this.ring;
  }

  /** Whether a call rings now, or stopped ringing no more than `ms` ago. */
  rangWithin(ms: number, now: number): boolean {
    return this.ring !== null || now - this.endedAt <= ms;
  }

  /**
   * Feed every emission. A repeat of the ring already tracked reports nothing;
   * anything else ends it, and a new ringing invite starts the next.
   */
  update(invite: unknown, now = Date.now()): { ended?: string; started?: Ring } {
    const next = ringingInvite(invite);
    if (next && next.ringId === this.ring?.ringId) return {};
    const ended = this.ring?.ringId;
    if (ended) this.endedAt = now;
    this.ring = next;
    return { ...(ended ? { ended } : {}), ...(next ? { started: next } : {}) };
  }
}
