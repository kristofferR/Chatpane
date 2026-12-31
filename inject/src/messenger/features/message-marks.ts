/* ---------------------------- Message marks ----------------------------- */
// Per-message marks for layout themes (lib/message-marks.ts), under the
// theme-marks gate: html[data-chatpane-theme-hooks]. One MutationObserver on
// the open chat's log, batched before paint; nothing while the gate is off.
//
// On each message row: data-chatpane-sender ("me" or "them"),
// data-chatpane-sender-name, data-chatpane-sender-repeat, data-chatpane-time
// ("14:32"; and --chatpane-time, a CSS string on the user's clock that
// inherits into the row's parts),
// data-chatpane-reactions (with data-chatpane-bubble-box and
// data-chatpane-reactions-box on the parts that hold the bubble and the
// pills), on a run's first message data-chatpane-run-start
// with --chatpane-sender-picture and --chatpane-sender-name, and on its last
// data-chatpane-run-end. data-chatpane-date on a date between messages. On
// <html>: --chatpane-me-name, --chatpane-me-picture, --chatpane-me-handle,
// --chatpane-me-handle-length, and data-chatpane-chat-kind ("direct" or
// "group") while a chat is open and Messenger's database knows its kind.
//
// Hide Names & Avatars still hides: while it is on, the names and pictures
// are left out, so a theme can't show what it blurs.
import { t, timeOfDay } from "../../i18n";
import { defaultExport, type Load, pageRequire } from "../lib/facebook-loader";
import {
  type ChatKind,
  capMap,
  capSet,
  chatKind,
  chatReceipts,
  type FetchProgress,
  handleFor,
  MESSAGE_FETCH_TIERS,
  MESSAGE_ROW,
  type MessageRow,
  MISSING_CACHE_LIMIT,
  mergeSentEntries,
  messageMarks,
  needsDeeperFetch,
  nextFetchTier,
  OWN_COLUMN,
  type Participant,
  REACTION_PILL,
  type Receipt,
  type Receipts,
  type RowMarks,
  reactionBoxes,
  receiptsOff,
  SENDER_PICTURE,
  type Sent,
  selectFetchLimit,
  sendState,
  type ThreadTypes,
  TRIES_CACHE_LIMIT,
} from "../lib/message-marks";
import { readMessengerDatabase } from "../lib/messenger-db";
import { onRouteChange, whenMessengerReady } from "../lib/messenger-surface";
import { messengerMillis, pageId } from "../lib/page-notifications";
import { accountId, threadIdFromHref } from "../lib/threads";
import { LIST_CHANGED_EVENT } from "./theme-marks";

const HOOKS_ATTR = "data-chatpane-theme-hooks";
const HIDE_NAMES = "data-chatpane-hide-names";
const HIDE_AVATARS = "data-chatpane-hide-avatars";
const BUBBLE_BOX = "data-chatpane-bubble-box";
const REACTIONS_BOX = "data-chatpane-reactions-box";
const KIND_ATTR = "data-chatpane-chat-kind";
const ME_VARS = [
  "--chatpane-me-name",
  "--chatpane-me-picture",
  "--chatpane-me-handle",
  "--chatpane-me-handle-length",
] as const;
// Progressive DB hydration (MESSAGE_FETCH_TIERS: 120 -> 300 -> 1000) reads
// only recent messages first and widens when older rendered rows are missing.
const READ_EVERY_MS = 3_000;
/** How often a message the database doesn't hold is asked for. */
const READ_TRIES = 3;
/** Receipts that arrive together are read once. */
const RECEIPTS_WAIT_MS = 250;
/** How often receipts are read again when Messenger offers no change notices. */
const RECEIPTS_POLL_MS = 10_000;

/** Messenger's change notice for a table row: its key and the change. */
type Notice = (key: unknown, change?: { value?: unknown; prevValue?: unknown }) => void;
const cssString = (text: string) => JSON.stringify(text);
const receiptLabel = (receipt: Receipt) =>
  receipt === "read"
    ? t("page.receipt.read")
    : receipt === "delivered"
      ? t("page.receipt.delivered")
      : t("page.receipt.sent");
const cssUrl = (url: string) => `url(${JSON.stringify(url)})`;
/** MAWVault's at-rest marker: such text is sealed, not a name. */
const VAULTED = /\d{10}##\d{10}/;
/** Senders whose names are remembered; one chat shows far fewer. */
const NAMES_KEEP = 250;
const TOOLBAR = '[role="toolbar"]';

/** Whether `node`'s ancestor chain still matches `ancestors` (O(depth), no DOM queries). */
function sameAncestors(node: Element, ancestors: readonly Element[]): boolean {
  let current = node.parentElement;
  for (let i = 0; i < ancestors.length; i++) {
    if (current !== ancestors[i]) return false;
    current = current.parentElement;
  }
  return current === null;
}

const emptyProgress = (): FetchProgress => ({
  hydratedLimit: 0,
  tier0OldestAt: null,
  hydratedOldestAt: null,
  exhaustedLimit: null,
});

function readRowIds(scope: Element): { id: string | null }[] {
  return [...scope.querySelectorAll<HTMLElement>(MESSAGE_ROW)].map((element) => ({
    id: element.getAttribute("data-message-id"),
  }));
}

/** The toolbar or its wrappers, but never a row that also contains a toolbar. */
function isToolbarNode(node: Node): boolean {
  while (node instanceof Element && !node.matches(MESSAGE_ROW)) {
    if (node.matches(TOOLBAR)) return true;
    if (node.childElementCount !== 1) return false;
    node = node.firstElementChild!;
  }
  return false;
}

/** All marks are scalar, including the URL of a run's picture. */
function sameMarks(previous: RowMarks, next: RowMarks): boolean {
  for (const key in next) {
    const field = key as keyof RowMarks;
    if (previous[field] !== next[field]) return false;
  }
  return true;
}

function readRow(element: Element): MessageRow {
  const picture = element.querySelector<HTMLImageElement>(SENDER_PICTURE);
  return {
    id: element.getAttribute("data-message-id"),
    date: Boolean(element.querySelector('[data-scope="date_break"]')),
    heading: Boolean(element.querySelector("h4")),
    own: [...element.children].some((part) => part.querySelector(OWN_COLUMN)),
    picture: picture?.src ? { src: picture.src, name: picture.alt.trim() } : null,
    reactions: Boolean(element.querySelector(REACTION_PILL)),
  };
}

function put(element: Element, name: string, value: string | null) {
  if (value === null) {
    if (element.hasAttribute(name)) element.removeAttribute(name);
  } else if (element.getAttribute(name) !== value) {
    element.setAttribute(name, value);
  }
}

function putVar(element: HTMLElement, name: string, value: string | null) {
  if (value === null) {
    if (element.style.getPropertyValue(name)) element.style.removeProperty(name);
  } else if (element.style.getPropertyValue(name) !== value) {
    element.style.setProperty(name, value);
  }
}

export function initMessageMarks() {
  whenMessengerReady(startMessageMarks);
}

function startMessageMarks() {
  const root = document.documentElement;
  const hooked = () => root.hasAttribute(HOOKS_ATTR);
  let log: Element | null = null;
  let scheduled = false;
  let frame = 0;

  // Bumped whenever the feature turns off or hides so in-flight DB reads cannot
  // repopulate cleared caches; `chatGen` also bumps on thread changes.
  let activeGen = 0;
  let chatGen = 0;

  // What Messenger's database says about the open chat. A message it doesn't
  // hold yet is asked for again, a few times (an old one never comes).
  let thread: string | null = null;
  const sent = new Map<string, Sent>();
  const tries = new Map<string, number>();
  // Messages a read that worked didn't hold: older than the database keeps.
  const missing = new Set<string>();
  let progress = emptyProgress();
  let lastAttemptedLimit = 0;
  let readAt = 0;
  let readRetryTimer = 0;
  let reading = false;
  const names = new Map<string, string>();
  const namesAsked = new Set<string>();
  const nameTries = new Map<string, number>();
  const nameRetryPending = new Set<string>();
  let nameRetryTimer = 0;
  let me: {
    id: string | null;
    name: string | null;
    username: string | null;
    picture: string | null;
  } = { id: null, name: null, username: null, picture: null };
  // Your name, username and picture, once Messenger's database answers.
  let profileRead = false;
  let readingMe = false;
  let profileTries = 0;
  let profileRetryTimer = 0;
  // The open chat's kind and receipts, once its thread is read; asked once
  // per chat, then again whenever Messenger writes a receipt for it.
  let kind: ChatKind | null = null;
  let receipts: Receipts | null = null;
  let kindAsked = false;
  let threadRetryTimer = 0;
  let threadRetryPending = false;
  // Messenger's change notices for the open chat, while subscribed.
  let unwatch: (() => void)[] = [];
  let receiptsTimer = 0;
  let receiptsPending = false;
  // Each thread read counts up; only the newest one's answer is used.
  let threadReads = 0;
  let threadReadsInFlight = 0;
  // Bumped by Messenger's notice that a message changed: a messages read
  // started before it is stale.
  let messageNotices = 0;
  // A message's send status or unsent flag changed: read the messages again.
  let messagesChanged = false;
  // Silent rehydration after caches were dropped while hidden.
  let hadSentBeforeHide = false;
  let rehydratingAfterHide = false;

  const cancelTimer = (id: number) => {
    if (id) clearTimeout(id);
    return 0;
  };

  const cancelPendingWork = () => {
    scheduled = false;
    if (frame) {
      cancelAnimationFrame(frame);
      frame = 0;
    }
    readRetryTimer = cancelTimer(readRetryTimer);
    nameRetryTimer = cancelTimer(nameRetryTimer);
    nameRetryPending.clear();
    profileRetryTimer = cancelTimer(profileRetryTimer);
    threadRetryTimer = cancelTimer(threadRetryTimer);
  };

  const clearTransientCaches = () => {
    sent.clear();
    tries.clear();
    missing.clear();
    names.clear();
    namesAsked.clear();
    nameTries.clear();
    nameRetryPending.clear();
    progress = emptyProgress();
    lastAttemptedLimit = 0;
    readAt = 0;
    reading = false;
    readingMe = false;
  };

  const contactOf = (load: Load, id: string) =>
    readMessengerDatabase(load, ({ db, i64 }) =>
      (db.tables.contacts as { get(key: unknown): Promise<unknown> }).get(i64.of_string(id)),
    ) as Promise<{ name?: unknown; username?: unknown } | null>;

  const scheduleReadRetry = (wait: number) => {
    if (readRetryTimer || !hooked() || document.hidden) return;
    readRetryTimer = window.setTimeout(() => {
      readRetryTimer = 0;
      schedule();
    }, wait);
  };

  const scheduleNameRetry = (id: string) => {
    const attempt = (nameTries.get(id) ?? 0) + 1;
    nameTries.set(id, attempt);
    capMap(nameTries, NAMES_KEEP);
    if (attempt >= READ_TRIES) return;
    nameRetryPending.add(id);
    if (nameRetryTimer || !hooked() || document.hidden) return;
    nameRetryTimer = window.setTimeout(() => {
      nameRetryTimer = 0;
      if (!hooked() || document.hidden) return;
      for (const pendingId of nameRetryPending) namesAsked.delete(pendingId);
      nameRetryPending.clear();
      schedule();
    }, READ_EVERY_MS);
  };

  const scheduleProfileRetry = () => {
    if (
      profileRetryTimer ||
      !hooked() ||
      document.hidden ||
      profileRead ||
      profileTries >= READ_TRIES
    )
      return;
    profileRetryTimer = window.setTimeout(() => {
      profileRetryTimer = 0;
      if (!hooked() || document.hidden || profileRead) return;
      watch();
    }, READ_EVERY_MS);
  };

  /** Read the chat's newest `limit` messages; escalate progressively if older rendered rows remain missing. */
  const readChat = async (
    id: string,
    load: Load,
    asked: string[],
    visibleIds: ReadonlySet<string>,
    limit: number,
  ) => {
    readRetryTimer = cancelTimer(readRetryTimer);
    reading = true;
    lastAttemptedLimit = Math.max(lastAttemptedLimit, limit);
    readAt = Date.now();
    const notices = messageNotices;
    const readGen = chatGen;
    try {
      const rows = await readMessengerDatabase(
        load,
        async ({ db, i64, load }) => {
          const q = load("ReQL") as {
            fromTableDescending(table: unknown): {
              getKeyRange(key: unknown): { take(n: number): unknown };
            };
            toArrayAsync(query: unknown): Promise<unknown>;
          };
          const messages = (db.tables as Record<string, unknown>).messages;
          return q.toArrayAsync(
            q.fromTableDescending(messages).getKeyRange(i64.of_string(id)).take(limit),
          );
        },
        3000,
      );
      // Another chat, hidden/cleared, or a read that started before a message
      // changed: it answers nothing (the notice has the chat read again).
      if (
        readGen !== chatGen ||
        thread !== id ||
        notices !== messageNotices ||
        !hooked() ||
        document.hidden
      )
        return;
      // A failed read (not ready, or too slow) answers nothing: the messages
      // are asked about again, at most every 3 s, without using up their tries.
      if (!Array.isArray(rows)) return;
      // Every message the read held, also one it couldn't make sense of.
      const returned = new Set<string>();
      const validEntries: [string, Sent][] = [];
      const baseTier = MESSAGE_FETCH_TIERS[0];
      let fetchedOldestAt: number | null = null;
      let baseOldestAt: number | null = null;
      const typedRows = rows as {
        messageId?: unknown;
        senderId?: unknown;
        timestampMs?: unknown;
        sendStatusV2?: unknown;
        isAdminMessage?: unknown;
        isUnsent?: unknown;
      }[];
      for (let i = 0; i < typedRows.length; i++) {
        const row = typedRows[i]!;
        const sender = pageId(row.senderId, load);
        const at = messengerMillis(row.timestampMs, load);
        // Admin lines and unsent messages show no receipt, as in Messenger.
        const state =
          row.isAdminMessage === true || row.isUnsent === true
            ? "none"
            : sendState(messengerMillis(row.sendStatusV2, load));
        if (typeof row.messageId === "string") returned.add(row.messageId);
        if (typeof row.messageId === "string" && sender && at) {
          validEntries.push([row.messageId, { sender, at, state }]);
          if (fetchedOldestAt === null || at < fetchedOldestAt) fetchedOldestAt = at;
          if (i < baseTier && (baseOldestAt === null || at < baseOldestAt)) baseOldestAt = at;
        }
      }

      const liveRows = log?.isConnected ? readRowIds(log) : asked.map((mid) => ({ id: mid }));
      const liveVisible = new Set<string>(visibleIds);
      for (const row of liveRows) if (row.id) liveVisible.add(row.id);

      mergeSentEntries(sent, validEntries, liveVisible);

      if (typedRows.length >= baseTier && baseOldestAt !== null) {
        progress.tier0OldestAt = baseOldestAt;
      } else if (typedRows.length < baseTier) {
        progress.tier0OldestAt = null;
      }
      if (limit >= progress.hydratedLimit) {
        progress.hydratedLimit = limit;
        progress.hydratedOldestAt = fetchedOldestAt;
      }
      if (typedRows.length < limit) {
        progress.exhaustedLimit =
          progress.exhaustedLimit === null ? limit : Math.min(progress.exhaustedLimit, limit);
      } else if (progress.exhaustedLimit !== null && limit >= progress.exhaustedLimit) {
        progress.exhaustedLimit = null;
      }

      const unreturned = asked.filter((message) => !returned.has(message));
      const canEscalate =
        unreturned.length > 0 &&
        typedRows.length >= limit &&
        nextFetchTier(limit) !== null &&
        needsDeeperFetch(liveRows, sent, new Set(unreturned), fetchedOldestAt);

      if (!canEscalate) {
        // One the database doesn't hold is asked about a few times; one still
        // sending, until it has sent (mark keeps asking, at most every 3 s).
        for (const message of asked) {
          if (!returned.has(message)) missing.add(message);
          if (!sent.has(message) && (!returned.has(message) || liveVisible.has(message)))
            tries.set(message, (tries.get(message) ?? 0) + 1);
        }
        capSet(missing, MISSING_CACHE_LIMIT, liveVisible);
        capMap(tries, TRIES_CACHE_LIMIT, liveVisible);
      }
      // Without Messenger's change notices, receipts follow the messages.
      if (!unwatch.length) refreshReceipts(id);
    } finally {
      if (readGen === chatGen) {
        reading = false;
        rehydratingAfterHide = false;
        schedule();
      }
    }
  };

  /** The names of senders shown in the chat, one lookup each; claimed in `mark`. */
  const readNames = async (senders: string[], load: Load) => {
    const readGen = activeGen;
    let found = false;
    for (const id of senders) {
      if (readGen !== activeGen || !hooked() || document.hidden) return;
      const contact = await contactOf(load, id);
      if (readGen !== activeGen || !hooked() || document.hidden) return;
      // The database wasn't ready (or has no contact row): retry a bounded number of times.
      if (contact === null) {
        scheduleNameRetry(id);
        continue;
      }
      nameTries.delete(id);
      const name = contact?.name;
      if (typeof name === "string" && name.trim() && !VAULTED.test(name)) {
        names.delete(id);
        names.set(id, name.trim());
        capMap(names, NAMES_KEEP);
        found = true;
      }
    }
    if (found && readGen === activeGen && hooked() && !document.hidden) schedule();
  };

  const readMe = async (load: Load) => {
    const id = accountId(document.cookie);
    if (!id || readingMe || !hooked() || document.hidden) return;
    const readGen = activeGen;
    readingMe = true;
    try {
      // Null while the database isn't ready (or can't be read): the page's
      // own name still shows, and a bounded retry asks again for the rest.
      const contact = await contactOf(load, id);
      if (readGen !== activeGen || !hooked() || document.hidden) return;
      let name: string | null = null;
      try {
        const current = (load("CurrentUser") as { getName?(): unknown }).getName?.();
        if (typeof current === "string" && current.trim()) name = current.trim();
      } catch {}
      if (!name && typeof contact?.name === "string" && !VAULTED.test(contact.name))
        name = contact.name;
      let picture: string | null = null;
      try {
        const pictureOf = defaultExport(load("getLSMediaContactProfilePictureUrl"));
        const url = contact && typeof pictureOf === "function" ? pictureOf(contact) : null;
        if (typeof url === "string" && url.startsWith("https://")) picture = url;
      } catch {}
      const next = {
        id,
        name,
        username: typeof contact?.username === "string" ? contact.username : null,
        picture,
      };
      if (contact !== null) {
        profileRead = true;
        profileTries = 0;
      } else {
        profileTries++;
        scheduleProfileRetry();
      }
      if (JSON.stringify(next) === JSON.stringify(me)) return;
      me = next;
      showMe();
      schedule();
    } finally {
      if (readGen === activeGen) readingMe = false;
    }
  };

  /**
   * The open chat's thread: its kind, and how far everyone else has got
   * (its participants' watermarks and the read-receipt settings). Asked again
   * a few times while unknown.
   */
  const readThread = async (id: string, load: Load, attempt = 1): Promise<void> => {
    const reads = ++threadReads;
    const readGen = chatGen;
    threadReadsInFlight++;
    let read: { kind: ChatKind | null; receipts: Receipts | null } | null;
    try {
      read = await readMessengerDatabase(
        load,
        async ({ db, i64, load }) => {
          const key = i64.of_string(id);
          const found = (await db.tables.threads.get(key)) as {
            threadType?: unknown;
            memberCount?: unknown;
            readReceiptsDisabledV2?: unknown;
          } | null;
          if (!found) return null;
          const q = load("ReQL") as {
            fromTableAscending(table: unknown): { getKeyRange(key: unknown): unknown };
            toArrayAsync(query: unknown): Promise<unknown>;
          };
          const tables = db.tables as Record<string, unknown>;
          const members = (await q.toArrayAsync(
            q.fromTableAscending(tables.participants).getKeyRange(key),
          )) as {
            contactId?: unknown;
            readWatermarkTimestampMs?: unknown;
            deliveredWatermarkTimestampMs?: unknown;
          }[];
          const int = (value: unknown) => messengerMillis(value, load);
          // A read-receipt setting, as Messenger decodes it: missing is the
          // default (0), and one that can't be read is unknown.
          const setting = (value: unknown) => {
            if (value == null) return 0;
            try {
              const number = (
                load("LSIntEnum") as { toNumber?(value: unknown): unknown }
              ).toNumber?.(value);
              if (typeof number === "number" && Number.isInteger(number)) return number;
            } catch {}
            return int(value);
          };
          const meKey = me.id ? i64.of_string(me.id) : null;
          // The account's setting: its row in Messenger's privacy settings,
          // else the page's copy (useMWIsReadReceiptsDisabledForUser).
          let account: number | null = null;
          try {
            const settings = meKey
              ? ((await q.toArrayAsync(
                  q.fromTableAscending(tables.messaging_privacy_settings).getKeyRange(meKey),
                )) as { readReceiptsDisabled?: unknown }[])
              : [];
            if (settings[0]) account = setting(settings[0].readReceiptsDisabled);
            else {
              const page = (
                load("MessengerWebPrivacySettings") as { read_receipts_disabled?: unknown }
              ).read_receipts_disabled;
              account = typeof page === "number" ? page : null;
            }
          } catch {}
          // Messenger's notices for this chat: a receipt moving its watermarks,
          // a read-receipt setting changing, a message's status changing.
          if (!unwatch.length && thread === id && hooked()) {
            const watchTable = (
              table: unknown,
              bound: unknown,
              fields: string[],
              onChange: Notice,
            ) => {
              try {
                const off = (
                  table as {
                    subscribe?(onChange: Notice, bounds: unknown, fields: string[]): unknown;
                  }
                ).subscribe?.(onChange, { gte: [bound], lte: [bound] }, fields);
                if (typeof off === "function") unwatch.push(off as () => void);
              } catch {}
            };
            // A notice makes any read already under way stale.
            const receiptsMoved = () => {
              threadReads++;
              refreshReceipts(id);
            };
            // A setting changed: no "read" on the old one while it's read again.
            const settingChanged = () => {
              withholdRead();
              receiptsMoved();
            };
            watchTable(
              tables.participants,
              key,
              ["readWatermarkTimestampMs", "deliveredWatermarkTimestampMs"],
              receiptsMoved,
            );
            watchTable(tables.threads, key, ["readReceiptsDisabledV2"], settingChanged);
            if (meKey)
              watchTable(
                tables.messaging_privacy_settings,
                meKey,
                ["readReceiptsDisabled"],
                settingChanged,
              );
            // A message sent, failed or unsent in place: it is unknown until
            // read again, so its old receipt goes at once.
            watchTable(tables.messages, key, ["sendStatusV2", "isUnsent"], (_key, change) => {
              const row = (change?.value ?? change?.prevValue) as
                | { messageId?: unknown }
                | undefined;
              if (typeof row?.messageId === "string") {
                sent.delete(row.messageId);
                tries.delete(row.messageId);
                missing.delete(row.messageId);
              }
              messageNotices++;
              messagesChanged = true;
              schedule();
            });
          }
          const participants: Participant[] = [];
          for (const member of Array.isArray(members) ? members : []) {
            const contact = pageId(member.contactId, load);
            if (contact)
              participants.push({
                id: contact,
                read: int(member.readWatermarkTimestampMs) ?? 0,
                delivered: int(member.deliveredWatermarkTimestampMs) ?? 0,
              });
          }
          return {
            kind: chatKind(found.threadType, load("LSMessagingThreadTypeUtil") as ThreadTypes),
            receipts: chatReceipts(
              participants,
              me.id,
              int(found.memberCount),
              receiptsOff(setting(found.readReceiptsDisabledV2), account),
            ),
          };
        },
        3000,
      );
    } finally {
      if (readGen === chatGen) threadReadsInFlight = Math.max(0, threadReadsInFlight - 1);
    }
    // Another chat, hidden/cleared, or a newer read answers instead.
    if (
      readGen !== chatGen ||
      thread !== id ||
      reads !== threadReads ||
      !hooked() ||
      document.hidden
    )
      return;
    if (read == null) {
      // Not ready, or a chat Messenger hasn't stored yet: asked again a few
      // times, and meanwhile no "read" on what was known before.
      if (attempt < READ_TRIES) {
        threadRetryTimer = cancelTimer(threadRetryTimer);
        threadRetryTimer = window.setTimeout(() => {
          threadRetryTimer = 0;
          // Only while it is still this chat's newest read and visible.
          if (thread === id && reads === threadReads && hooked() && !document.hidden)
            readThread(id, load, attempt + 1).catch(() => {});
        }, READ_EVERY_MS);
      }
      withholdRead();
      return;
    }
    threadRetryPending = false;
    kind = read.kind;
    showKind();
    if (JSON.stringify(read.receipts) !== JSON.stringify(receipts)) {
      receipts = read.receipts;
      schedule();
    }
  };

  /** Show no message as read until the receipts are read again. */
  const withholdRead = () => {
    if (!receipts || receipts.off) return;
    receipts = { ...receipts, off: true };
    schedule();
  };

  /** Read the receipts again shortly: several often arrive together. Paused while hidden. */
  const refreshReceipts = (id: string, wait = RECEIPTS_WAIT_MS) => {
    if (!hooked() || thread !== id) return;
    if (document.hidden) {
      receiptsPending = true;
      return;
    }
    if (receiptsTimer) return;
    receiptsTimer = window.setTimeout(() => {
      receiptsTimer = 0;
      if (document.hidden) {
        receiptsPending = true;
        return;
      }
      const load = pageRequire();
      if (!load || thread !== id || !hooked()) return;
      readThread(id, load)
        .catch(() => {})
        // Without Messenger's change notices nothing says a receipt moved or a
        // message was unsent, so read the chat again now and then while it's
        // open and visible: its watermarks here, its messages through mark.
        .finally(() => {
          if (unwatch.length || thread !== id || !hooked()) return;
          if (document.hidden) {
            receiptsPending = true;
            return;
          }
          messagesChanged = true;
          schedule();
          refreshReceipts(id, RECEIPTS_POLL_MS);
        });
    }, wait);
  };

  const unwatchThread = () => {
    for (const off of unwatch) {
      try {
        off();
      } catch {}
    }
    unwatch = [];
    receiptsTimer = cancelTimer(receiptsTimer);
    threadRetryTimer = cancelTimer(threadRetryTimer);
    threadReadsInFlight = 0;
    receiptsPending = false;
    threadRetryPending = false;
    receipts = null;
    messagesChanged = false;
  };

  const resetThread = (nextId: string | null) => {
    chatGen++;
    thread = nextId;
    sent.clear();
    tries.clear();
    missing.clear();
    progress = emptyProgress();
    lastAttemptedLimit = 0;
    readAt = 0;
    reading = false;
    rehydratingAfterHide = false;
    hadSentBeforeHide = false;
    readRetryTimer = cancelTimer(readRetryTimer);
    kind = null;
    kindAsked = false;
    unwatchThread();
  };

  /** One-to-one or group on <html> while the open chat's kind is known. */
  const showKind = () => put(root, KIND_ATTR, hooked() && log?.isConnected && kind ? kind : null);

  /** Your name, picture and handle on <html>, unless Hide Names & Avatars hides them. */
  const showMe = () => {
    const on = hooked();
    const hideNames = root.hasAttribute(HIDE_NAMES);
    const handle = handleFor(me.username, me.name);
    putVar(root, "--chatpane-me-name", on && !hideNames && me.name ? cssString(me.name) : null);
    putVar(root, "--chatpane-me-handle", on && !hideNames && handle ? cssString(handle) : null);
    putVar(
      root,
      "--chatpane-me-handle-length",
      on && !hideNames && handle ? String(handle.length) : null,
    );
    putVar(
      root,
      "--chatpane-me-picture",
      on && !root.hasAttribute(HIDE_AVATARS) && me.picture ? cssUrl(me.picture) : null,
    );
  };

  // Every row that carries marks, in the page or not: Facebook takes rows and
  // logs out and may put them back, and their marks must go with a theme
  // change, and their names and pictures with Hide Names & Avatars.
  const marked = new Map<HTMLElement, { row: MessageRow | null; marks: RowMarks }>();
  let elements: HTMLElement[] | null = null;
  // The boxes each row's reactions were placed with, to take their marks off.
  const boxes = new WeakMap<HTMLElement, Element[]>();

  /** Mark where a row's reaction pills sit, and unmark where they sat. */
  const markBoxes = (element: HTMLElement, reactions: boolean) => {
    const found = reactions ? reactionBoxes(element) : null;
    const next = found ? [found.bubbleBox, found.reactionsBox] : [];
    // Each mark stays only on the box that still has that role.
    for (const box of boxes.get(element) ?? []) {
      if (box !== found?.bubbleBox) box.removeAttribute(BUBBLE_BOX);
      if (box !== found?.reactionsBox) box.removeAttribute(REACTIONS_BOX);
    }
    if (found) {
      put(found.bubbleBox, BUBBLE_BOX, "");
      put(found.reactionsBox, REACTIONS_BOX, "");
      boxes.set(element, next);
    } else boxes.delete(element);
  };

  const apply = (element: HTMLElement, marks: RowMarks | null) => {
    if (!marks) marked.delete(element);
    const hideNames = root.hasAttribute(HIDE_NAMES);
    const hideAvatars = root.hasAttribute(HIDE_AVATARS);
    put(element, "data-chatpane-sender", marks?.sender ?? null);
    put(element, "data-chatpane-sender-name", !hideNames ? (marks?.name ?? null) : null);
    put(element, "data-chatpane-sender-repeat", marks?.repeat ? "" : null);
    put(element, "data-chatpane-time", marks?.time ?? null);
    putVar(element, "--chatpane-time", marks?.at ? cssString(timeOfDay(marks.at)) : null);
    put(element, "data-chatpane-date", marks?.date ? "" : null);
    put(element, "data-chatpane-reactions", marks?.reactions ? "" : null);
    markBoxes(element, marks?.reactions ?? false);
    put(element, "data-chatpane-receipt", marks?.receipt ?? null);
    putVar(
      element,
      "--chatpane-receipt-label",
      marks?.newestOwn && marks.receipt ? cssString(receiptLabel(marks.receipt)) : null,
    );
    put(element, "data-chatpane-run-start", marks?.runStart ? "" : null);
    put(element, "data-chatpane-run-end", marks?.runEnd ? "" : null);
    putVar(
      element,
      "--chatpane-sender-picture",
      marks?.picture && !hideAvatars ? cssUrl(marks.picture) : null,
    );
    putVar(
      element,
      "--chatpane-sender-name",
      marks?.runStart && marks.name && !hideNames ? cssString(marks.name) : null,
    );
  };

  const clearRows = () => {
    elements = null;
    for (const element of marked.keys()) apply(element, null);
  };

  const pruneDisconnectedMarked = () => {
    for (const element of marked.keys()) if (!element.isConnected) apply(element, null);
  };

  const mark = () => {
    scheduled = false;
    frame = 0;
    if (!hooked() || document.hidden) return;
    pruneDisconnectedMarked();
    if (!log?.isConnected) return clearRows();
    const load = pageRequire();
    const id = threadIdFromHref(location.pathname);
    if (id !== thread) {
      resetThread(id);
    } else if (rehydratingAfterHide) {
      return;
    }
    showKind();
    me.id ??= accountId(document.cookie);
    // A run's last picture can name its first row, and a later receipt can
    // update older rows. Regroup in memory, reading only changed rows.
    if (!elements) {
      elements = [...log.querySelectorAll<HTMLElement>(MESSAGE_ROW)];
      const current = new Set(elements);
      for (const element of marked.keys()) if (!current.has(element)) apply(element, null);
    }
    const rows = elements.map((element) => marked.get(element)?.row ?? readRow(element));
    const marks = messageMarks(rows, {
      me: me.id,
      meName: me.name,
      sent,
      names,
      receipts,
      missing,
    });
    elements.forEach((element, at) => {
      const previous = marked.get(element);
      const next = marks[at]!;
      // Even identical marks can belong to newly mounted reaction boxes.
      if (previous?.row && sameMarks(previous.marks, next)) return;
      apply(element, next);
      marked.set(element, { row: rows[at]!, marks: next });
    });
    if (!id || !load) return;
    if (!kindAsked) {
      kindAsked = true;
      readThread(id, load).catch(() => {});
    }
    // Messages the database hasn't told about yet: ask again, at most every 3 s.
    const unknown = rows.filter(
      (row) =>
        row.id &&
        (sent.get(row.id)?.state === "sending" ||
          (!sent.has(row.id) && (tries.get(row.id) ?? 0) < READ_TRIES)),
    );
    // At once when Messenger said a message changed, or when widening to an untried fetch tier.
    if ((unknown.length || messagesChanged) && !reading) {
      const askedIds = unknown.map((row) => row.id!);
      const changed = messagesChanged;
      const limit = selectFetchLimit(rows, sent, askedIds, progress, changed);
      const escalating = limit > progress.hydratedLimit && limit > lastAttemptedLimit;
      const wait = changed || escalating ? 0 : READ_EVERY_MS - (Date.now() - readAt);
      messagesChanged = false;
      if (wait > 0) {
        // Scrolling past unknown messages shouldn't queue a retry per frame.
        scheduleReadRetry(wait);
      } else {
        const visibleIds = new Set<string>();
        for (const row of rows) if (row.id) visibleIds.add(row.id);
        readChat(id, load, askedIds, visibleIds, limit).catch(() => {});
      }
    }
    const senders = new Set<string>();
    for (const row of rows) {
      const sender = row.id ? sent.get(row.id)?.sender : undefined;
      if (sender && sender !== me.id && !namesAsked.has(sender)) senders.add(sender);
    }
    for (const sender of senders) namesAsked.add(sender);
    while (namesAsked.size > NAMES_KEEP) {
      const oldest = namesAsked.values().next().value!;
      namesAsked.delete(oldest);
      names.delete(oldest);
      nameTries.delete(oldest);
    }
    if (senders.size) readNames([...senders], load).catch(() => {});
  };

  const schedule = () => {
    if (scheduled || !hooked() || document.hidden) return;
    scheduled = true;
    // Messenger mounts rows during animation frames. Give them their layout
    // before that frame paints, so a theme doesn't move them a frame later.
    if (!elements) queueMicrotask(mark);
    else frame = requestAnimationFrame(mark);
  };
  const invalidate = (element: HTMLElement) => {
    const previous = marked.get(element);
    if (previous) previous.row = null;
  };
  // New rows, and rows Facebook reuses for another message or sender. Hovering
  // a message adds and removes its toolbar, which changes no marks.
  let observingLog = false;
  const observer = new MutationObserver((records) => {
    for (const record of records) {
      const target = record.target;
      if (!(target instanceof Element)) continue;
      // Only a picture's style matters, never the custom properties we write.
      if (record.attributeName === "style" && !(target instanceof HTMLImageElement)) continue;
      if (target.closest(TOOLBAR)) continue;
      if (
        record.type === "childList" &&
        [...record.addedNodes, ...record.removedNodes].every(isToolbarNode)
      )
        continue;
      const row = target.closest<HTMLElement>(MESSAGE_ROW);
      if (row) invalidate(row);
      if (record.attributeName === "data-scope" || (!row && record.type === "childList")) {
        elements = null;
        // A virtualized row may have changed while outside the observed log.
        for (const node of record.addedNodes) {
          if (!(node instanceof HTMLElement)) continue;
          if (node.matches(MESSAGE_ROW)) invalidate(node);
          else {
            for (const child of node.querySelectorAll<HTMLElement>(MESSAGE_ROW)) invalidate(child);
          }
        }
      } else if (!row) continue;
      schedule();
    }
  });
  const disconnectLogObserver = () => {
    if (!observingLog) return;
    observer.disconnect();
    observingLog = false;
  };
  const observeCurrentLog = (target: Element) => {
    if (observingLog) return;
    observer.observe(target, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["data-message-id", "data-scope", "role", "src", "alt", "style"],
    });
    observingLog = true;
  };

  // Event/observer-driven discovery for `[role="main"]` and `[role="log"]`
  // with zero idle intervals:
  // - "await-main": watch documentElement only until `[role="main"]` mounts.
  // - "await-log": watch `[role="main"]` subtree + direct ancestors of main.
  // - "attached": watch only `role` on log/main + direct childList of log's
  //   ancestor chain (no `subtree: true`), so message and sidebar churn never
  //   wakes this observer and unrelated sibling portals skip in O(depth).
  let watchedMain: Element | null = null;
  let watchedLog: Element | null = null;
  let watchedAncestors: Element[] = [];
  let watchMode: "none" | "await-main" | "await-log" | "attached" = "none";

  const syncStructureObserver = (
    main: Element | null,
    currentLog: Element | null,
    force = false,
  ) => {
    const active = hooked() && !document.hidden;
    const nextMode: typeof watchMode = !active
      ? "none"
      : main && currentLog
        ? "attached"
        : main
          ? "await-log"
          : "await-main";
    if (
      !force &&
      nextMode === watchMode &&
      main === watchedMain &&
      currentLog === watchedLog &&
      (!main || main.isConnected) &&
      (!currentLog || currentLog.isConnected)
    ) {
      return;
    }
    structureObserver.disconnect();
    watchedMain = main;
    watchedLog = currentLog;
    watchedAncestors = [];
    watchMode = nextMode;
    if (nextMode === "none") return;
    if (nextMode === "await-main") {
      structureObserver.observe(document.documentElement, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["role"],
      });
      return;
    }
    if (nextMode === "await-log" && main) {
      structureObserver.observe(main, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["role"],
      });
      for (let el = main.parentElement; el; el = el.parentElement) {
        structureObserver.observe(el, { childList: true });
      }
      return;
    }
    if (nextMode === "attached" && main && currentLog) {
      structureObserver.observe(currentLog, { attributes: true, attributeFilter: ["role"] });
      if (main !== currentLog) {
        structureObserver.observe(main, { attributes: true, attributeFilter: ["role"] });
      }
      for (let el = currentLog.parentElement; el; el = el.parentElement) {
        watchedAncestors.push(el);
        structureObserver.observe(el, { childList: true });
      }
    }
  };

  const structureObserver = new MutationObserver((records) => {
    if (!hooked() || document.hidden) return;
    if (watchMode === "await-main") {
      let relevant = false;
      for (let i = 0; i < records.length; i++) {
        const record = records[i]!;
        if (record.type === "attributes") {
          if (
            record.target instanceof Element &&
            record.target.matches('[role="main"], [role="log"]')
          ) {
            relevant = true;
            break;
          }
          continue;
        }
        for (let j = 0; j < record.addedNodes.length; j++) {
          if (record.addedNodes[j] instanceof Element) {
            relevant = true;
            break;
          }
        }
        if (relevant) break;
      }
      if (!relevant) return;
      watch();
      return;
    }
    if (watchMode === "await-log") {
      if (!watchedMain?.isConnected) {
        watch();
        return;
      }
      for (let i = 0; i < records.length; i++) {
        const record = records[i]!;
        if (record.type === "attributes") {
          if (
            record.target instanceof Element &&
            (record.target === watchedMain || record.target.matches('[role="log"]'))
          ) {
            watch();
            return;
          }
          continue;
        }
        if (record.target !== watchedMain && !watchedMain.contains(record.target)) {
          watch();
          return;
        }
        for (let j = 0; j < record.addedNodes.length; j++) {
          const node = record.addedNodes[j];
          if (
            node instanceof Element &&
            (node.matches('[role="log"]') || node.querySelector('[role="log"]') !== null)
          ) {
            watch();
            return;
          }
        }
      }
      return;
    }
    if (
      watchedLog?.isConnected &&
      watchedMain?.isConnected &&
      watchedMain.contains(watchedLog) &&
      watchedLog.getAttribute("role") === "log" &&
      watchedMain.getAttribute("role") === "main" &&
      sameAncestors(watchedLog, watchedAncestors)
    ) {
      return;
    }
    watch(true);
  });

  // The open chat's log, which Facebook builds anew per chat; the old one's
  // marks go with it.
  const watch = (forceRebind = false) => {
    if (!hooked()) return;
    if (document.hidden) {
      syncStructureObserver(null, null);
      return;
    }
    const load = pageRequire();
    const currentAccount = accountId(document.cookie);
    if (currentAccount && !profileRead && !readingMe && profileTries < READ_TRIES) {
      if (load) readMe(load).catch(() => {});
      else {
        profileTries++;
        scheduleProfileRetry();
      }
    }
    const main = document.querySelector('[role="main"]');
    const next = main?.querySelector('[role="log"]') ?? null;
    syncStructureObserver(main, next, forceRebind);
    if (next === log) {
      if (log) {
        observeCurrentLog(log);
        // The same log can return after a frame cleared it while detached.
        if (!elements) schedule();
      }
      return;
    }
    disconnectLogObserver();
    // Also when Facebook already took it out: it may put it back.
    clearRows();
    log = next;
    if (!log) {
      if (threadIdFromHref(location.pathname) !== thread) resetThread(null);
      showKind();
    }
    if (log) {
      observeCurrentLog(log);
      schedule();
    }
  };

  let unsubRoute: (() => void) | null = null;
  const onRoute = () => {
    if (!hooked() || document.hidden) return;
    if (!profileRead) profileTries = 0;
    watch();
    if (log?.isConnected && threadIdFromHref(location.pathname) !== thread) schedule();
  };
  const onListChanged = () => {
    if (hooked() && !document.hidden) watch();
  };

  const activateListeners = () => {
    if (unsubRoute) return;
    unsubRoute = onRouteChange(onRoute);
    document.addEventListener(LIST_CHANGED_EVENT, onListChanged);
  };

  const deactivateListeners = () => {
    unsubRoute?.();
    unsubRoute = null;
    document.removeEventListener(LIST_CHANGED_EVENT, onListChanged);
  };

  const clear = () => {
    activeGen++;
    chatGen++;
    cancelPendingWork();
    deactivateListeners();
    disconnectLogObserver();
    syncStructureObserver(null, null);
    log = null;
    clearRows();
    for (const name of ME_VARS) root.style.removeProperty(name);
    root.removeAttribute(KIND_ATTR);
    unwatchThread();
    clearTransientCaches();
    // Read the chat afresh when a theme turns the marks on again.
    thread = null;
    kind = null;
    kindAsked = false;
    hadSentBeforeHide = false;
    rehydratingAfterHide = false;
    profileTries = 0;
  };

  if (hooked()) {
    activateListeners();
    watch();
  }

  document.addEventListener("visibilitychange", () => {
    if (!hooked()) return;
    if (!document.hidden) {
      for (const previous of marked.values()) previous.row = null;
      profileTries = 0;
      watch();
      if (log?.isConnected) {
        const id = threadIdFromHref(location.pathname);
        if (id && id === thread) {
          const load = pageRequire();
          if (hadSentBeforeHide && load) {
            hadSentBeforeHide = false;
            const visibleIds = readRowIds(log)
              .map((row) => row.id)
              .filter((rowId): rowId is string => rowId !== null);
            if (visibleIds.length) {
              rehydratingAfterHide = true;
              messagesChanged = false;
              readChat(id, load, visibleIds, new Set(visibleIds), MESSAGE_FETCH_TIERS[0]).catch(
                () => {},
              );
            } else {
              schedule();
            }
          } else {
            hadSentBeforeHide = false;
            schedule();
          }
          if (threadRetryPending && load) {
            threadRetryPending = false;
            receiptsPending = false;
            readThread(id, load).catch(() => {});
          } else if (receiptsPending || threadRetryPending || (!unwatch.length && kindAsked)) {
            receiptsPending = false;
            threadRetryPending = false;
            refreshReceipts(id, RECEIPTS_WAIT_MS);
          }
        } else {
          hadSentBeforeHide = false;
          rehydratingAfterHide = false;
          receiptsPending = false;
          threadRetryPending = false;
          schedule();
        }
      } else {
        hadSentBeforeHide = false;
        rehydratingAfterHide = false;
        receiptsPending = false;
        threadRetryPending = false;
      }
      return;
    }
    // Hidden: pause timers, stop observing structure, release detached DOM
    // nodes, and drop transient DB caches until the window returns.
    const hadThreadReadInFlight = threadReadsInFlight > 0;
    threadReadsInFlight = 0;
    activeGen++;
    chatGen++;
    const hadThreadRetry = Boolean(threadRetryTimer);
    cancelPendingWork();
    if (hadThreadRetry || (kindAsked && kind === null)) threadRetryPending = true;
    syncStructureObserver(null, null);
    if (receiptsTimer || hadThreadReadInFlight || (!unwatch.length && thread && kindAsked)) {
      receiptsTimer = cancelTimer(receiptsTimer);
      receiptsPending = true;
    }
    disconnectLogObserver();
    if (log && !log.isConnected) {
      clearRows();
      log = null;
      showKind();
    }
    pruneDisconnectedMarked();
    elements = null;
    hadSentBeforeHide = hadSentBeforeHide || rehydratingAfterHide || sent.size > 0;
    rehydratingAfterHide = false;
    clearTransientCaches();
  });

  new MutationObserver(() => {
    if (!hooked()) return clear();
    profileTries = 0;
    activateListeners();
    // Hide Names & Avatars changed too: names and pictures follow at once,
    // on every marked row, in the page or not.
    showMe();
    for (const [element, previous] of marked) {
      previous.row = null;
      if (root.hasAttribute(HIDE_NAMES)) {
        element.removeAttribute("data-chatpane-sender-name");
        element.style.removeProperty("--chatpane-sender-name");
      }
      if (root.hasAttribute(HIDE_AVATARS))
        element.style.removeProperty("--chatpane-sender-picture");
    }
    if (!document.hidden) {
      watch();
      schedule();
    }
  }).observe(root, { attributes: true, attributeFilter: [HOOKS_ATTR, HIDE_NAMES, HIDE_AVATARS] });
}
