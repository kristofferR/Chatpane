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
import { onRouteChange } from "../lib/messenger-surface";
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

type Subscription = (() => void) | { unsubscribe?(): void; dispose?(): void } | undefined;

interface Query {
  take(limit: number): Query;
  getKeyRange(...key: unknown[]): Query;
  subscribe?(listener: () => void): Subscription;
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

function pageAccountMatches(account: string) {
  try {
    const user = defaultExport(pageRequire()?.("CurrentUserInitialData")) as
      | { ACCOUNT_ID?: unknown; USER_ID?: unknown }
      | undefined;
    return [user?.ACCOUNT_ID, user?.USER_ID].every((value) => {
      const id = String(value ?? "").trim();
      return !id || id === "0" || id === account;
    });
  } catch {
    // Older pages don't expose this module. Still enforce database ownership.
    return true;
  }
}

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
  let account = accountId(document.cookie);
  let generation = new AbortController();
  const dbOwner = new WeakMap<Database, string>();
  const dbSeenForAccount = new Set<string>();
  const unobservedAccounts = new Set<string>();
  let subscription: Subscription;
  let running = false;
  let rerun = false;
  const preloadedAt = new Map<string, number>();
  let cancelWait: (() => void) | undefined;

  const wait = (ms: number) =>
    new Promise<false>((resolve) => {
      const id = window.setTimeout(() => resolve(false), ms);
      cancelWait = () => {
        window.clearTimeout(id);
        resolve(false);
      };
    });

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

  const reset = () => {
    generation.abort();
    generation = new AbortController();
    cancelPending();
    cancelStartup();
    cancelWait?.();
    cancelWait = undefined;
    preloadedAt.clear();
    lastRunAt = null;
    running = false;
    rerun = false;
    subscriptionStarted = false;
    chatListReady = false;
    startupAttempt = 0;
    try {
      if (typeof subscription === "function") subscription();
      else if (typeof subscription?.unsubscribe === "function") subscription.unsubscribe();
      else subscription?.dispose?.();
    } catch {}
    subscription = undefined;
  };
  const stop = () => {
    unloading = true;
    window.cookieStore?.removeEventListener?.("change", onCookieChange);
    reset();
  };
  window.addEventListener("pagehide", stop);
  window.addEventListener("pageshow", (event) => {
    if (!event.persisted) return;
    unloading = false;
    window.cookieStore?.addEventListener?.("change", onCookieChange);
    onVisibleOrActive();
  });
  window.addEventListener(SILENT_RECOVERY_RELOAD_EVENT, stop);

  const syncAccount = () => {
    const current = accountId(document.cookie);
    if (account === current) return;
    if (account && !dbSeenForAccount.has(account)) unobservedAccounts.add(account);
    reset();
    account = current;
    if (account) scheduleStartup();
  };

  const onCookieChange = (event: CookieChangeEvent) => {
    if (
      event.changed?.some((c) => c.name === "c_user") ||
      event.deleted?.some((c) => c.name === "c_user")
    ) {
      syncAccount();
    }
  };
  window.cookieStore?.addEventListener?.("change", onCookieChange);

  const hasUnobservedOtherAccount = (owner: string) => {
    for (const previous of unobservedAccounts) {
      if (previous !== owner) return true;
    }
    return false;
  };

  // Haste may keep the previous singleton long after c_user changes.
  const ownsDatabase = (db: Database | undefined, owner: string): db is Database => {
    if (!db || typeof db !== "object") return false;
    const existing = dbOwner.get(db);
    if (existing !== undefined) return existing === owner;
    // After switching away from an account whose database was never observed,
    // an unowned singleton cannot be proven to belong to the new account in
    // this document; wait for a fresh document instead.
    if (hasUnobservedOtherAccount(owner) || !pageAccountMatches(owner)) return false;
    // Remember the requesting account even if its promise settled after reset.
    dbOwner.set(db, owner);
    dbSeenForAccount.add(owner);
    if (unobservedAccounts.delete(owner) && account && account !== owner && canStart()) {
      scheduleStartup();
    }
    return true;
  };

  const allowed = () =>
    account !== null &&
    !hasUnobservedOtherAccount(account) &&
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
  const round = async () => {
    if (!account) return;
    running = true;
    const started = generation;
    const owner = account;
    const startedAt = Date.now();
    const stillAllowed = () => {
      syncAccount();
      return started === generation && allowed();
    };
    try {
      const [q, singleton, types, i64, secure] = (await loadFacebookModules(
        pageRequire(),
        MODULES,
        undefined,
        started.signal,
      )) as [ReQL, { LSDatabaseSingleton: Promise<unknown> }, ThreadTypeUtil, I64, unknown];
      const preload =
        (secure as { preloadSecureMessages?: Preload } | null)?.preloadSecureMessages ??
        (defaultExport(secure) as { preloadSecureMessages?: Preload } | null)
          ?.preloadSecureMessages;
      const db = (await singleton?.LSDatabaseSingleton) as Database | undefined;
      const owned = ownsDatabase(db, owner);
      if (!stillAllowed() || !owned || !pageAccountMatches(owner)) return;
      lastRunAt = startedAt;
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
      if (!stillAllowed()) return;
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
        if (!stillAllowed() || !pageAccountMatches(owner)) break;
        if (thread.id === openThreadId()) continue;
        const done = await Promise.race([
          Promise.resolve(
            preload(db, thread.threadKey, READ_AHEAD.messages, thread.authorityLevel),
          ).then(
            () => true,
            () => false,
          ),
          wait(READ_AHEAD.chatTimeoutMs),
        ]);
        if (!stillAllowed()) break;
        cancelWait?.();
        cancelWait = undefined;
        if (done && thread.lastActivityTimestampMs !== null) {
          preloadedAt.set(thread.id, thread.lastActivityTimestampMs);
        }
        if (i + 1 < pending.length) await wait(READ_AHEAD.chatGapMs);
      }
    } catch (error) {
      // Facebook changed something this relies on; the next round tries again.
      if (!started.signal.aborted)
        report(error instanceof Error ? error.message.slice(0, 200) : "round failed");
    } finally {
      if (started === generation) {
        cancelWait?.();
        cancelWait = undefined;
        running = false;
        if (rerun) {
          rerun = false;
          schedule(0);
        }
      }
    }
  };

  const schedule = (delay: number) => {
    if (timer || rerun || !allowed()) return;
    timer = window.setTimeout(() => {
      timer = 0;
      syncAccount();
      if (!chatListReady || !allowed()) return;
      if (running) {
        rerun = true;
        return;
      }
      const wait = readAheadWait(lastRunAt, Date.now());
      if (wait > 0) return schedule(wait);
      void round();
    }, delay);
  };

  const activate = () => {
    syncAccount();
    if (!canStart()) return;
    const started = generation;
    const owner = account!;
    subscriptionStarted = true;
    cancelStartup();
    const retry = chatListReady;
    chatListReady = true;
    if (!retry) {
      startupAttempt = 0;
      schedule(8_000);
    }
    loadFacebookModules(pageRequire(), ["ReQL", "LSDatabaseSingleton"], undefined, started.signal)
      .then(async ([q, singleton]) => {
        const db = (await (singleton as { LSDatabaseSingleton: Promise<unknown> })
          ?.LSDatabaseSingleton) as Database | undefined;
        const owned = ownsDatabase(db, owner);
        syncAccount();
        if (started !== generation) return;
        if (!owned || !pageAccountMatches(owner)) {
          throw new Error("Waiting for the current account's database");
        }
        const threads = (q as ReQL).fromTableAscending(db.tables.threads);
        if (typeof threads?.subscribe !== "function") {
          throw new Error("Messenger's thread subscription is unavailable");
        }
        subscription = threads.subscribe(() => {
          if (started !== generation) return;
          syncAccount();
          if (started === generation) schedule(5_000);
        });
        if (retry) schedule(2_000);
      })
      .catch(() => {
        if (started !== generation) return;
        subscriptionStarted = false;
        scheduleStartup();
      });
  };

  const canStart = () =>
    account !== null &&
    !hasUnobservedOtherAccount(account) &&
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
    syncAccount();
    if (chatListReady) schedule(2_000);
    if (!startTimer && canStart()) {
      startupAttempt = 0;
      scheduleStartup();
    }
  };

  let lastMessengerRoute = isMessengerContentPath(location.pathname);

  onRouteChange(() => {
    syncAccount();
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
  });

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

  // Start once the chat list is up on a Messenger surface; back off cleanly so
  // login or empty pages do not poll forever, and only run while visible.
  if (!document.hidden && isMessengerContentPath(location.pathname)) {
    if (chatRows().length > 0) activate();
    else scheduleStartup();
  }
}
