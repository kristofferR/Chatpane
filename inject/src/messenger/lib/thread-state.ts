/*
 * Unread and mute state straight from Messenger's local database (Ref #352).
 * The chat list's bold text and mute icons are a rendering of the same facts;
 * reading the source is exact in every language and theme. Messenger's own
 * "Unread message:" label uses MWPIsThreadUnread, and its top-bar badge leaves
 * out chats whose muteExpireTimeMs is -1 (forever) or still in the future.
 * Idea from fMess (github.com/toanbku/fmess, MIT).
 */

import { callFromAttachment, type ExportCall, messengerUnvault } from "./conversation-export";
import { readMessengerDatabase } from "./messenger-db";
import { pageId } from "./page-notifications";

export interface ThreadState {
  unread: boolean;
  muted: boolean;
  /** Epoch ms when a finite future mute expires; omitted for unmuted or forever-muted chats. */
  muteUntil?: number;
}

function parseMuteExpiry(raw: unknown, i64ToString?: (value: unknown) => unknown): bigint | null {
  try {
    if (typeof raw === "bigint") return raw;
    if (typeof raw === "number" && Number.isFinite(raw)) return BigInt(Math.trunc(raw));
    if (typeof raw === "string" && /^-?\d+$/.test(raw)) return BigInt(raw);
    if (raw != null && i64ToString) {
      const text = i64ToString(raw);
      if (typeof text !== "string" || !/^-?\d+$/.test(text)) return null;
      return BigInt(text);
    }
    return null;
  } catch {
    return null;
  }
}

/** True/false for a readable mute expiry; null when the value is not understood. */
export function muteIsActive(
  raw: unknown,
  now: number,
  i64ToString?: (value: unknown) => unknown,
): boolean | null {
  const value = parseMuteExpiry(raw, i64ToString);
  if (value === null) return null;
  return value === -1n || value > BigInt(Math.floor(now));
}

/**
 * Reads the given chats' state. Chats missing from the database, or whose
 * fields are not understood, are left out so the caller keeps its own
 * evidence for them. Null when the database or its APIs are unavailable.
 * Never writes to Messenger.
 */
export function readThreadStates(
  ids: readonly string[],
  load: unknown,
  now: number,
  timeoutMs = 750,
): Promise<Map<string, ThreadState> | null> {
  return readMessengerDatabase(
    load,
    async ({ db, i64, load }) => {
      const { isThreadUnreadForViewer } = load("MWPIsThreadUnread") as {
        isThreadUnreadForViewer?: (thread: unknown) => unknown;
      };
      if (typeof isThreadUnreadForViewer !== "function") {
        throw new Error("Messenger thread APIs changed");
      }
      const states = new Map<string, ThreadState>();
      const nowBig = BigInt(Math.floor(now));
      const maxSafe = BigInt(Number.MAX_SAFE_INTEGER);
      for (const id of ids) {
        if (!/^\d+$/.test(id)) continue;
        const thread = await db.tables.threads.get(i64.of_string(id));
        if (!thread || typeof thread !== "object") continue;
        const unread = isThreadUnreadForViewer(thread);
        const expiry = parseMuteExpiry(
          (thread as { muteExpireTimeMs?: unknown }).muteExpireTimeMs,
          i64.to_string?.bind(i64),
        );
        if (typeof unread !== "boolean" || expiry === null) continue;
        const muted = expiry === -1n || expiry > nowBig;
        const state: ThreadState = { unread, muted };
        if (expiry > nowBig && expiry <= maxSafe) {
          state.muteUntil = Number(expiry);
        }
        states.set(id, state);
      }
      return states;
    },
    timeoutMs,
  );
}

interface NewestMessageQueries {
  fromTableDescending(table: unknown): {
    getKeyRange(...key: unknown[]): { take(limit: number): unknown };
  };
  toArrayAsync(query: unknown): Promise<unknown>;
}

/** A conversation's newest message: its id, and who sent it when readable. */
export interface NewestMessage {
  id: string;
  sender: string | null;
}

export async function readNewestMessage(
  id: string,
  load: unknown,
  timeoutMs = 750,
): Promise<NewestMessage | null> {
  if (!/^\d+$/.test(id)) return null;
  const newest = await readMessengerDatabase(
    load,
    async ({ db, i64, load }) => {
      const q = load("ReQL") as NewestMessageQueries;
      const messages = (db.tables as Record<string, unknown>).messages;
      const rows = await q.toArrayAsync(
        q.fromTableDescending(messages).getKeyRange(i64.of_string(id)).take(1),
      );
      const row = Array.isArray(rows)
        ? (rows[0] as { messageId?: unknown; senderId?: unknown } | undefined)
        : undefined;
      const messageId = row?.messageId;
      return typeof messageId === "string" && messageId
        ? { id: messageId, sender: pageId(row?.senderId, load) }
        : null;
    },
    timeoutMs,
  );
  return newest ?? null;
}

interface MessageCallQueries {
  fromTableAscending(table: unknown): { getKeyRange(...key: unknown[]): unknown };
  toArrayAsync(query: unknown): Promise<unknown>;
}

/**
 * The call a message is Messenger's record of, which it keeps as the
 * message's attachment. Null for any other message, and when unreadable.
 */
export async function readMessageCall(
  threadId: string,
  messageId: string,
  load: unknown,
  timeoutMs = 750,
): Promise<ExportCall | null> {
  if (!/^\d+$/.test(threadId)) return null;
  const call = await readMessengerDatabase(
    load,
    async ({ db, i64, load }) => {
      const q = load("ReQL") as MessageCallQueries;
      const attachments = (db.tables as Record<string, unknown>).attachments;
      const rows = await q.toArrayAsync(
        q.fromTableAscending(attachments).getKeyRange(i64.of_string(threadId), messageId),
      );
      const unvault = messengerUnvault(load);
      for (const row of Array.isArray(rows) ? rows : []) {
        if (!row || typeof row !== "object") continue;
        const found = callFromAttachment(row as Record<string, unknown>, unvault);
        if (found) return found;
      }
      return null;
    },
    timeoutMs,
  );
  return call ?? null;
}
