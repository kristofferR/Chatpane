/*
 * Unread and mute state straight from Messenger's local database (Ref #352).
 * The chat list's bold text and mute icons are a rendering of the same facts;
 * reading the source is exact in every language and theme. Messenger's own
 * "Unread message:" label uses MWPIsThreadUnread, and its top-bar badge leaves
 * out chats whose muteExpireTimeMs is -1 (forever) or still in the future.
 * Idea from fMess (github.com/toanbku/fmess, MIT).
 */

import { callFromAttachment, type ExportCall, messengerUnvault } from "./conversation-export";
import {
  type InboxThreadTypes,
  isInboxThread,
  type MessengerDatabaseAccess,
  readMessengerDatabase,
} from "./messenger-db";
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

function stateReader({ i64, load }: MessengerDatabaseAccess, now: number) {
  const { isThreadUnreadForViewer } = load("MWPIsThreadUnread") as {
    isThreadUnreadForViewer?: (thread: unknown) => unknown;
  };
  if (typeof isThreadUnreadForViewer !== "function")
    throw new Error("Messenger thread APIs changed");
  const nowBig = BigInt(Math.floor(now));
  const i64ToString = i64.to_string?.bind(i64);
  return (thread: unknown): ThreadState | null => {
    if (!thread || typeof thread !== "object") return null;
    const unread = isThreadUnreadForViewer(thread);
    const expiry = parseMuteExpiry(
      (thread as { muteExpireTimeMs?: unknown }).muteExpireTimeMs ?? 0,
      i64ToString,
    );
    if (typeof unread !== "boolean" || expiry === null) return null;
    const state: ThreadState = { unread, muted: expiry === -1n || expiry > nowBig };
    if (expiry > nowBig && expiry <= BigInt(Number.MAX_SAFE_INTEGER))
      state.muteUntil = Number(expiry);
    return state;
  };
}

interface InboxQueries {
  fromTableAscending(table: unknown): { subscribe?(listener: () => void): unknown };
  toArrayAsync(query: unknown): Promise<unknown>;
}

export interface InboxSnapshot {
  states: ReadonlyMap<string, ThreadState>;
  /** Archived, hidden and request rows must not re-enter through the visible list. */
  excluded: ReadonlySet<string>;
  /** Keep badge updates on scroll proportional to unread chats, not the whole history. */
  unread: ReadonlyMap<string, ThreadState>;
}

/**
 * One local threads snapshot, independent of the selected filter and which
 * rows Messenger has mounted. Only reuse it while ReQL can invalidate it.
 * An empty or unreadable inbox during startup leaves the DOM fallback intact.
 */
export function createInboxReader(onChange: () => void) {
  let watched: unknown;
  let unsubscribe: unknown;
  let generation = 0;
  let cached: InboxSnapshot | null = null;
  return (load: unknown, now: number) =>
    readMessengerDatabase(load, async (access) => {
      const { db, i64, load } = access;
      const table = db.tables.threads;
      if (watched === table && cached) return cached;
      const q = load("ReQL") as InboxQueries;
      const types = load("LSMessagingThreadTypeUtil") as InboxThreadTypes;
      if (
        typeof types?.isMessengerOrE2EEInbox !== "function" ||
        typeof types.isArmadilloSecure !== "function" ||
        !i64.to_string
      )
        return null;
      const read = stateReader(access, now);
      const query = q.fromTableAscending(table);
      if (watched !== table) {
        cached = null;
        watched = undefined;
        if (typeof unsubscribe === "function") unsubscribe();
        unsubscribe = undefined;
        if (query.subscribe) {
          try {
            unsubscribe = query.subscribe(() => {
              if (watched !== table) return;
              cached = null;
              generation++;
              onChange();
            });
            watched = table;
          } catch {
            // Still read on title, list and focus changes.
          }
        }
      }
      const started = generation;
      const rows = await q.toArrayAsync(query);
      if (!Array.isArray(rows)) return null;
      const states = new Map<string, ThreadState>();
      const excluded = new Set<string>();
      const unread = new Map<string, ThreadState>();
      for (const row of rows) {
        if (!row || typeof row !== "object") continue;
        try {
          const thread = row as Record<string, unknown>;
          const id = i64.to_string(thread.threadKey);
          if (typeof id !== "string" || !/^\d+$/.test(id)) continue;
          if (!isInboxThread(thread, types)) {
            if (thread.folderName != null) excluded.add(id);
            continue;
          }
          const state = read(thread);
          if (!state) continue;
          states.set(id, state);
          if (state.unread) unread.set(id, state);
        } catch {
          // A partial thread must not discard the rest of the inbox.
        }
      }
      if (!states.size || started !== generation) return null;
      const snapshot = { states, excluded, unread };
      if (watched === table) cached = snapshot;
      return snapshot;
    });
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
    async (access) => {
      const { db, i64 } = access;
      const read = stateReader(access, now);
      const states = new Map<string, ThreadState>();
      for (const id of ids) {
        if (!/^\d+$/.test(id)) continue;
        const state = read(await db.tables.threads.get(i64.of_string(id)));
        if (state) states.set(id, state);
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
