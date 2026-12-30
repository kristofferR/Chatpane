/* ---------------------- Recent conversations ------------------------- */
// The most recent conversations (display name + /t/<id> link), pushed to Rust,
// which mirrors them into the macOS Dock menu, the tray menu and the Windows
// jump list so a conversation is one right-click away. Read from Messenger's
// database; the chat-list scrape is the fallback when the database is
// unavailable. The list lives in memory only — nothing is persisted to disk.
import { invoke } from "../bridge";
import { sharedChatListCache } from "../lib/chat-list-cache";
import { nicknameMode } from "../lib/nicknames";
import { hidesNames } from "../lib/privacy";
import { readRecentThreads } from "../lib/recent-threads";
import { afterScroll, isScrolling } from "../lib/scroll-activity";
import { accountId } from "../lib/threads";

export function initRecentThreads() {
  if (!window.__TAURI_INTERNALS__) return;

  const MAX_THREADS = 9;
  const EMPTY_GRACE_MS = 15000;
  const chatList = sharedChatListCache();

  // Rendered row names by thread id, for chats the database cannot name.
  const rowNames = () => {
    const names = new Map<string, string>();
    for (const entry of chatList.snapshot().rows) {
      if (!names.has(entry.id)) names.set(entry.id, entry.scrape().name);
    }
    return names;
  };

  const readDatabase = (viewer: string) => {
    let names: Map<string, string> | undefined;
    return readRecentThreads((window as unknown as { require?: unknown }).require, {
      viewer,
      mode: nicknameMode(window.__CHATPANE_SETTINGS__),
      limit: MAX_THREADS,
      fallbackName: (id) => (names ??= rowNames()).get(id) ?? "",
    });
  };

  // Fallback: the visible chat list, top to bottom. Only trust it while the
  // virtualized list is at the top; after a manual scroll, visible rows no
  // longer equal Messenger's most recent conversations.
  const scan = () => {
    const snapshot = chatList.snapshot();
    if (snapshot.scrolledContainer()) return null;
    const seen = new Set<string>();
    const out: { name: string; href: string }[] = [];
    for (const entry of snapshot.rows) {
      if (seen.has(entry.id)) continue;
      const name = entry.scrape().name;
      if (!name) continue;
      seen.add(entry.id);
      out.push({ name, href: `/t/${entry.id}/` });
      if (out.length >= MAX_THREADS) break;
    }
    return out;
  };

  let lastSent: string | null = null;
  let emptySince = 0;
  let pushing = false;
  let pushAgain = false;
  const hidden = () => hidesNames(window.__CHATPANE_SETTINGS__);
  // One read at a time; a request made during a read (a settings change, say)
  // runs once it finishes.
  const push = async () => {
    if (pushing) {
      pushAgain = true;
      return;
    }
    pushing = true;
    try {
      do {
        pushAgain = false;
        await send();
      } while (pushAgain);
    } finally {
      pushing = false;
    }
  };
  const send = async () => {
    // Hide Names & Avatars: never let contact names cross into native menus.
    // Logged out (no account cookie, e.g. the login page after a logout):
    // nothing to show, and nothing stale either.
    const viewer = accountId(document.cookie);
    let threads = !viewer || hidden() ? [] : ((await readDatabase(viewer)) ?? scan());
    // Hide Names may have been switched on, or the account logged out or
    // changed, during the read.
    const clear = !viewer || hidden() || accountId(document.cookie) !== viewer;
    if (clear) threads = [];
    if (threads === null) return;
    // An empty list usually means the chat list hasn't loaded (mid-reload),
    // so give it a short grace period. If it stays empty, clear the menus so
    // offline/selector-break states do not leak stale contact names.
    if (!clear && threads.length === 0) {
      const now = Date.now();
      if (!emptySince) emptySince = now;
      if (now - emptySince < EMPTY_GRACE_MS) return;
    } else {
      emptySince = 0;
    }
    const key = JSON.stringify(threads);
    if (key === lastSent) return;
    lastSent = key;
    invoke("plugin:event|emit", { event: "chatpane:recent-threads", payload: threads })?.catch?.(
      () => {},
    );
  };

  // The list reorders when messages arrive or are read, so drive refreshes
  // from the shared chat-list observer plus settings/visibility hooks, with a
  // slow background fallback for updates that happen while scrolled or hidden.
  let pushTimer: ReturnType<typeof setTimeout> | undefined;
  const flushPush = () => {
    void push();
  };
  const schedulePush = () => {
    if (pushTimer !== undefined) return;
    pushTimer = setTimeout(() => {
      pushTimer = undefined;
      if (isScrolling()) afterScroll(flushPush);
      else flushPush();
    }, 500);
  };
  chatList.subscribe(schedulePush);
  let timer: number | undefined;
  const startPoll = () => {
    clearInterval(timer);
    timer = setInterval(push, 60_000);
  };
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) void push();
  });
  window.addEventListener("chatpane:settings", () => void push());
  startPoll();
  setTimeout(push, 1500);
  setTimeout(push, 4000);
}
