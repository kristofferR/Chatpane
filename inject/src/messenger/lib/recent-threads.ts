/*
 * The most recent conversations, read from Messenger's local database for the
 * Dock, tray and jump-list menus (Ref #362). Unlike the rendered chat list,
 * the database is complete regardless of scrolling, filters or rendering.
 * Query shape from fMess (github.com/toanbku/fmess, MIT).
 */
import { readMessengerDatabase } from "./messenger-db";
import { type NicknameMode, showNicknames } from "./nicknames";
import {
  type ConversationNotificationNames,
  participantFirstName,
  readConversationNotificationNames,
} from "./notification-names";

export interface RecentThread {
  name: string;
  href: string;
}

interface Query {
  take(limit: number): Query;
  subscribe?(listener: () => void): unknown;
}
interface ReQL {
  fromTableDescending(table: unknown): Query;
  fromTableAscending?(table: unknown): Query;
  toArrayAsync(query: Query): Promise<unknown>;
}
interface ThreadTypes {
  isMessengerOrE2EEInbox(folderName: unknown): unknown;
  isArmadilloSecure(threadType: unknown): unknown;
  isGroup(threadType: unknown): unknown;
}

const MAX_NAME_CHARS = 60;

/** The menu title Messenger's chat list would show, or "" when unknown. */
export function conversationTitle(
  names: ConversationNotificationNames,
  viewer: string,
  mode: NicknameMode,
): string {
  const nicknames = showNicknames(mode, names.isGroup);
  const others = names.participants.filter((person) => person.id !== viewer);
  if (!names.isGroup) {
    const [person, extra] = others;
    return person && !extra ? (nicknames && person.nickname) || person.name : "";
  }
  if (names.title.trim()) return names.title;
  return others
    .map((person) => (nicknames && person.nickname) || participantFirstName(person))
    .filter(Boolean)
    .join(", ");
}

/**
 * Inbox conversations by last activity, newest first. Archived chats, message
 * requests and spam live outside the inbox folders and are skipped. A
 * conversation whose name the database cannot give takes `fallbackName`, or is
 * left out. Null when the database or its APIs are unavailable.
 */
/** How far back to look for enough inbox conversations. */
const MAX_ROWS_READ = 576;

interface RecentCandidate {
  id: string;
  activity: string;
  groupName: string;
}

interface CachedRecentThreads {
  signature: string;
  generation: number;
  threads: RecentThread[];
}

interface NameTableTracker {
  generation: number;
  subscribed: boolean;
}

const recentThreadsCache = new WeakMap<object, CachedRecentThreads>();
const nameTableTrackers = new WeakMap<object, NameTableTracker>();

/**
 * Subscribe to `participants` and `contacts` once per database instance so
 * cached display names invalidate immediately on any nickname or contact rename.
 * Returns null when ReQL table subscriptions are unavailable (falls back to uncached).
 */
function watchNameTables(
  db: { tables: { participants?: unknown; contacts?: unknown } },
  q: ReQL,
): NameTableTracker | null {
  const existing = nameTableTrackers.get(db);
  if (existing) return existing.subscribed ? existing : null;
  if (
    typeof q.fromTableAscending !== "function" ||
    !db.tables.participants ||
    !db.tables.contacts
  ) {
    nameTableTrackers.set(db, { generation: 0, subscribed: false });
    return null;
  }
  const participants = q.fromTableAscending(db.tables.participants);
  const contacts = q.fromTableAscending(db.tables.contacts);
  if (typeof participants?.subscribe !== "function" || typeof contacts?.subscribe !== "function") {
    nameTableTrackers.set(db, { generation: 0, subscribed: false });
    return null;
  }
  const tracker: NameTableTracker = { generation: 0, subscribed: true };
  const invalidate = () => {
    tracker.generation += 1;
    recentThreadsCache.delete(db);
  };
  let unsubParticipants: unknown;
  try {
    unsubParticipants = participants.subscribe(invalidate);
    contacts.subscribe(invalidate);
  } catch (_) {
    if (typeof unsubParticipants === "function") {
      try {
        (unsubParticipants as () => void)();
      } catch (_) {}
    }
    nameTableTrackers.set(db, { generation: 0, subscribed: false });
    return null;
  }
  nameTableTrackers.set(db, tracker);
  return tracker;
}

const candidateSignature = (
  viewer: string,
  mode: NicknameMode,
  limit: number,
  candidates: readonly RecentCandidate[],
) =>
  `${viewer}\u0000${mode}\u0000${limit}\n${candidates
    .map((candidate) => `${candidate.id}\u0000${candidate.activity}\u0000${candidate.groupName}`)
    .join("\n")}`;

export function readRecentThreads(
  load: unknown,
  options: {
    viewer: string;
    mode: NicknameMode;
    limit: number;
    fallbackName?: (id: string) => string;
  },
  timeoutMs = 2000,
): Promise<RecentThread[] | null> {
  const { viewer, mode, limit, fallbackName } = options;
  // The timeout cannot cancel an in-flight database promise. Stop scheduling
  // further reads when it settles, including after a late database result.
  let stopped = false;
  return readMessengerDatabase(
    load,
    async ({ db, i64, load }) => {
      const q = load("ReQL") as ReQL;
      const types = load("LSMessagingThreadTypeUtil") as ThreadTypes;
      if (
        typeof q?.toArrayAsync !== "function" ||
        typeof types?.isMessengerOrE2EEInbox !== "function" ||
        typeof types.isArmadilloSecure !== "function" ||
        typeof types.isGroup !== "function" ||
        typeof i64.to_string !== "function"
      ) {
        throw new Error("Messenger thread APIs changed");
      }

      const idString = i64.to_string;
      const seen = new Set<string>();
      const toCandidate = (row: unknown): RecentCandidate | null => {
        if (!row || typeof row !== "object") return null;
        const thread = row as Record<string, unknown>;
        if (types.isMessengerOrE2EEInbox(thread.folderName) !== true) return null;
        // Encrypted chats' rows are all marked hidden (the chat list shows
        // them through other tables), so isHidden only rules out plain ones.
        if (thread.isHidden === true && types.isArmadilloSecure(thread.threadType) !== true) {
          return null;
        }
        const id = idString(thread.threadKey);
        if (typeof id !== "string" || !/^\d+$/.test(id) || seen.has(id)) return null;
        seen.add(id);
        const activity =
          thread.lastActivityTimestampMs == null
            ? ""
            : String(idString(thread.lastActivityTimestampMs));
        const groupName =
          types.isGroup(thread.threadType) === true && typeof thread.threadName === "string"
            ? thread.threadName.trim()
            : "";
        return { id, activity, groupName };
      };

      // Phase 1: collect the top `limit` qualifying inbox rows using only the
      // threads table so unchanged polls skip the per-thread participant joins.
      const candidates: RecentCandidate[] = [];
      let want = limit * 4;
      let checked = 0;
      let rows: unknown[] = [];
      let rowIndex = 0;
      let exhausted = false;
      for (;;) {
        if (stopped) return [];
        const fetched = await q.toArrayAsync(
          q.fromTableDescending(db.tables.threads.index("lastActivityTimestampMs")).take(want),
        );
        if (!Array.isArray(fetched)) throw new Error("Messenger thread APIs changed");
        rows = fetched;
        rowIndex = checked;
        for (; rowIndex < rows.length && candidates.length < limit; rowIndex++) {
          const candidate = toCandidate(rows[rowIndex]);
          if (candidate) candidates.push(candidate);
        }
        checked = rows.length;
        if (rows.length < want || want >= MAX_ROWS_READ) exhausted = true;
        if (candidates.length >= limit || exhausted) break;
        want *= 4;
      }

      const nameTracker = watchNameTables(db, q);
      const signature = candidateSignature(viewer, mode, limit, candidates);
      const startGeneration = nameTracker?.generation ?? 0;
      const cached = nameTracker ? recentThreadsCache.get(db) : undefined;
      if (cached && cached.signature === signature && cached.generation === startGeneration) {
        return cached.threads.map((item) => ({ ...item }));
      }

      // Phase 2: hydrate display names for the qualifying candidates, reading
      // further back only if a candidate has no name and must be skipped.
      const out: RecentThread[] = [];
      let usedFallback = false;
      const hydrate = async (candidate: RecentCandidate) => {
        let name = candidate.groupName;
        if (!name) {
          const names = await readConversationNotificationNames(candidate.id, load);
          if (stopped) return;
          name = names ? conversationTitle(names, viewer, mode).trim() : "";
        }
        if (!name) {
          usedFallback = true;
          name = fallbackName?.(candidate.id) ?? "";
        }
        if (!name) return;
        out.push({ name: name.slice(0, MAX_NAME_CHARS), href: `/t/${candidate.id}/` });
      };

      for (const candidate of candidates) {
        if (stopped || out.length >= limit) break;
        await hydrate(candidate);
      }

      // Consume any remaining rows from the last fetch, then expand if needed.
      while (!stopped && out.length < limit) {
        for (; rowIndex < rows.length && out.length < limit; rowIndex++) {
          if (stopped) return out;
          const candidate = toCandidate(rows[rowIndex]);
          if (candidate) await hydrate(candidate);
        }
        if (out.length >= limit || exhausted) break;
        want *= 4;
        const fetched = await q.toArrayAsync(
          q.fromTableDescending(db.tables.threads.index("lastActivityTimestampMs")).take(want),
        );
        if (!Array.isArray(fetched)) throw new Error("Messenger thread APIs changed");
        rows = fetched;
        rowIndex = checked;
        checked = rows.length;
        if (rows.length < want || want >= MAX_ROWS_READ) exhausted = true;
      }

      if (!stopped) {
        if (nameTracker && !usedFallback && nameTracker.generation === startGeneration) {
          recentThreadsCache.set(db, {
            signature,
            generation: startGeneration,
            threads: out.map((item) => ({ ...item })),
          });
        } else {
          recentThreadsCache.delete(db);
        }
      }
      return out;
    },
    timeoutMs,
  ).finally(() => {
    stopped = true;
  });
}
