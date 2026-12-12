/* ------------------- Read ahead in encrypted chats -------------------- */
// Opening an encrypted chat is instant only when Messenger's worker has
// already loaded its newest messages into the page. Messenger does that for
// the chat row under the pointer (useMWPreloadThread); Chatpane makes the same
// local call for the encrypted chats at the top of the list, so they open at
// once too. Idea and approach from fMess (github.com/toanbku/fmess, MIT).
//
// Plain chats are deliberately left out: reading ahead in them asks
// Facebook's servers for message pages, and Chatpane has hit their rate limits.
//
// Preloading opens no chat, so nothing is marked as seen, and the older
// messages it loads raise no notification: Messenger notifies only for
// messages newer than any it has already seen.
import { diag } from "../bridge";
import { defaultExport, loadFacebookModules, pageRequire } from "../lib/facebook-loader";
import {
  prunePreloadedThreads,
  READ_AHEAD,
  readAheadStartupDelay,
  readAheadWait,
  selectReadAheadThreads,
  shouldPreloadThread,
  type ThreadTypeUtil,
} from "../lib/read-ahead";
import { accountId, isMessengerContentPath, threadIdFromHref } from "../lib/threads";
import { SILENT_RECOVERY_EVENT, SILENT_RECOVERY_RELOAD_EVENT } from "../lib/worker-recovery";
import { chatRows } from "./conversation-actions";
import { hasRateLimitEpisode, RATE_LIMIT_EVENT } from "./rate-limit";

interface Query {
  take(limit: number): Query;
  getKeyRange(...key: unknown[]): Query;
  subscribe?(listener: () => void): unknown;
}
interface ReQL {
  fromTableAscending(table: unknown): Query;
  fromTableDescending(table: unknown): Query;
  toArrayAsync(query: Query): Promise<unknown>;
  firstAsync(query: Query): Promise<unknown>;
}
interface Database {
  tables: {
    threads: { index(name: string): unknown };
    mi_act_mapping_table?: unknown;
  };
}
interface I64 {
  to_string(value: unknown): unknown;
}
type Preload = (db: unknown, threadKey: unknown, count: number, authority: unknown) => unknown;

const MODULES = [
  "ReQL",
  "LSDatabaseSingleton",
  "LSMessagingThreadTypeUtil",
  "I64",
  "MAWPreloadSecureMessages",
];

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function initReadAhead() {
  // Call windows share the session; reading ahead belongs to the main window.
  if (window.opener) return;

  let unloading = false;
  let recoveryFailed = false;
  let timer = 0;
  let startTimer = 0;
  let chatListReady = false;
  let subscriptionStarted = false;
  let startupAttempt = 0;
  let lastRunAt: number | null = null;

  const cancelPending = () => {
    if (!timer) return;
    window.clearTimeout(timer);
    timer = 0;
  };
  const cancelStartup = () => {
    if (!startTimer) return;
    window.clearTimeout(startTimer);
    startTimer = 0;
  };

  window.addEventListener("beforeunload", () => {
    unloading = true;
    cancelPending();
    cancelStartup();
  });
  window.addEventListener(SILENT_RECOVERY_RELOAD_EVENT, () => {
    unloading = true;
    cancelPending();
    cancelStartup();
  });

  const allowed = () =>
    !unloading &&
    !recoveryFailed &&
    !document.hidden &&
    navigator.onLine &&
    !hasRateLimitEpisode() &&
    isMessengerContentPath(location.pathname);

  let reported = false;
  const report = (detail: string) => {
    if (reported) return;
    reported = true;
    diag("read-ahead", detail);
  };

  const openThreadId = () => threadIdFromHref(location.pathname);
  const preloadedAt = new Map<string, number>();
  let lastAccount: string | null = null;

  let running = false;
  let rerun = false;
  const round = async () => {
    running = true;
    try {
      const currentAccount = accountId(document.cookie);
      if (!currentAccount) return;
      const stillAllowed = () => allowed() && accountId(document.cookie) === currentAccount;
      if (currentAccount !== lastAccount) {
        lastAccount = currentAccount;
        preloadedAt.clear();
      }
      const [q, singleton, types, i64, secure] = (await loadFacebookModules(
        pageRequire(),
        MODULES,
      )) as [ReQL, { LSDatabaseSingleton: Promise<unknown> }, ThreadTypeUtil, I64, unknown];
      const preload =
        (secure as { preloadSecureMessages?: Preload } | null)?.preloadSecureMessages ??
        (defaultExport(secure) as { preloadSecureMessages?: Preload } | null)
          ?.preloadSecureMessages;
      const db = (await singleton?.LSDatabaseSingleton) as Database | undefined;
      if (
        typeof preload !== "function" ||
        typeof q?.toArrayAsync !== "function" ||
        typeof q.firstAsync !== "function" ||
        typeof i64?.to_string !== "function" ||
        typeof types?.isOpenOrArmadilloFnFThread !== "function" ||
        typeof db?.tables?.threads?.index !== "function" ||
        !db.tables.mi_act_mapping_table
      ) {
        report("Messenger's preload APIs changed");
        return;
      }
      const toId = (value: unknown) => {
        try {
          const id = i64.to_string(value);
          return typeof id === "string" ? id : null;
        } catch {
          return null;
        }
      };
      const rows = await q.toArrayAsync(
        q
          .fromTableDescending(db.tables.threads.index("lastActivityTimestampMs"))
          .take(READ_AHEAD.rowsRead),
      );
      if (!Array.isArray(rows)) return report("Messenger's thread APIs changed");
      const currentOpen = openThreadId();
      const threads = selectReadAheadThreads(rows, types, toId, currentOpen);
      const activeIds = new Set(threads.map((thread) => thread.id));
      if (currentOpen) activeIds.add(currentOpen);
      prunePreloadedThreads(preloadedAt, activeIds);
      const pending = threads.filter((thread) => shouldPreloadThread(preloadedAt, thread));
      for (let i = 0; i < pending.length; i += 1) {
        const thread = pending[i]!;
        if (!stillAllowed()) break;
        if (thread.id === openThreadId()) continue;
        // The worker knows a chat only once it is mapped.
        const mapped = await q.firstAsync(
          q.fromTableAscending(db.tables.mi_act_mapping_table).getKeyRange(thread.threadKey),
        );
        if (!mapped) continue;
        if (!stillAllowed()) break;
        if (thread.id === openThreadId()) continue;
        let chatTimeout = 0;
        const done = await Promise.race([
          Promise.resolve(
            preload(db, thread.threadKey, READ_AHEAD.messages, thread.authorityLevel),
          ).then(
            () => true,
            () => false,
          ),
          new Promise<boolean>((resolve) => {
            chatTimeout = window.setTimeout(() => resolve(false), READ_AHEAD.chatTimeoutMs);
          }),
        ]).finally(() => {
          if (chatTimeout) window.clearTimeout(chatTimeout);
        });
        if (done && thread.lastActivityTimestampMs !== null) {
          preloadedAt.set(thread.id, thread.lastActivityTimestampMs);
        }
        if (i + 1 < pending.length) await pause(READ_AHEAD.chatGapMs);
      }
    } catch (error) {
      // Facebook changed something this relies on; the next round tries again.
      report(error instanceof Error ? error.message.slice(0, 200) : "round failed");
    } finally {
      running = false;
      if (rerun) {
        rerun = false;
        schedule(0);
      }
    }
  };

  const schedule = (delay: number) => {
    if (timer || rerun || !allowed()) return;
    timer = window.setTimeout(() => {
      timer = 0;
      if (!allowed()) return;
      if (running) {
        rerun = true;
        return;
      }
      const wait = readAheadWait(lastRunAt, Date.now());
      if (wait > 0) return schedule(wait);
      lastRunAt = Date.now();
      void round();
    }, delay);
  };

  const activate = () => {
    if (subscriptionStarted) return;
    subscriptionStarted = true;
    cancelStartup();
    const retry = chatListReady;
    chatListReady = true;
    if (!retry) {
      startupAttempt = 0;
      schedule(8_000);
    }
    loadFacebookModules(pageRequire(), ["ReQL", "LSDatabaseSingleton"])
      .then(async ([q, singleton]) => {
        const db = (await (singleton as { LSDatabaseSingleton: Promise<unknown> })
          ?.LSDatabaseSingleton) as Database | undefined;
        const threads = db && (q as ReQL).fromTableAscending(db.tables.threads);
        if (typeof threads?.subscribe !== "function") {
          throw new Error("Messenger's thread subscription is unavailable");
        }
        threads.subscribe(() => schedule(5_000));
        if (retry) schedule(2_000);
      })
      .catch(() => {
        subscriptionStarted = false;
        scheduleStartup();
      });
  };

  const canStart = () =>
    !subscriptionStarted &&
    !unloading &&
    !document.hidden &&
    isMessengerContentPath(location.pathname);

  const scheduleStartup = () => {
    if (startTimer || !canStart()) return;
    const delay = readAheadStartupDelay(startupAttempt);
    if (delay === null) return;
    startupAttempt += 1;
    startTimer = window.setTimeout(() => {
      startTimer = 0;
      if (!canStart()) return;
      if (chatListReady || chatRows().length > 0) {
        activate();
        return;
      }
      scheduleStartup();
    }, delay);
  };

  const onVisibleOrActive = () => {
    if (document.hidden || unloading) return;
    if (chatListReady) schedule(2_000);
    if (!startTimer && canStart()) {
      startupAttempt = 0;
      scheduleStartup();
    }
  };

  let lastMessengerRoute = isMessengerContentPath(location.pathname);

  const onRouteChange = () => {
    const isMessengerRoute = isMessengerContentPath(location.pathname);
    const enteredMessengerRoute = !lastMessengerRoute && isMessengerRoute;
    lastMessengerRoute = isMessengerRoute;
    if (unloading || document.hidden) return;
    if (!isMessengerRoute) {
      cancelPending();
      cancelStartup();
      return;
    }
    if (enteredMessengerRoute && !startTimer) {
      if (!chatListReady && chatRows().length > 0) activate();
      else onVisibleOrActive();
    }
  };

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      cancelPending();
      cancelStartup();
      return;
    }
    onVisibleOrActive();
  });
  window.addEventListener("focus", onVisibleOrActive);
  window.addEventListener("online", onVisibleOrActive);
  window.addEventListener(RATE_LIMIT_EVENT, () => {
    if (chatListReady && !hasRateLimitEpisode()) schedule(2_000);
  });
  window.addEventListener(SILENT_RECOVERY_EVENT, (event) => {
    recoveryFailed = (event as CustomEvent<unknown>).detail === true;
    if (chatListReady && !recoveryFailed) schedule(2_000);
  });
  window.addEventListener("popstate", onRouteChange);
  // Facebook navigates between routes via the History API; start read-ahead
  // when entering Messenger in the same document instead of staying dormant.
  try {
    if (typeof history !== "undefined") {
      for (const method of ["pushState", "replaceState"] as const) {
        const original = history[method];
        if (typeof original !== "function") continue;
        history[method] = function (this: History, ...args: Parameters<History["pushState"]>) {
          const result = original.apply(this, args);
          onRouteChange();
          return result;
        };
      }
    }
  } catch (_) {}

  // Start once the chat list is up on a Messenger surface; back off cleanly so
  // login or empty pages do not poll forever, and only run while visible.
  if (!document.hidden && isMessengerContentPath(location.pathname)) {
    if (chatRows().length > 0) activate();
    else scheduleStartup();
  }
}
