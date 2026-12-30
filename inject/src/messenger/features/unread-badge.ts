/* --------------------------- Unread badge ----------------------------- */
// Mirror the unread count onto the Dock / taskbar badge, and tell Rust so the
// tray tooltip can show it too. The count is either unread *messages*
// (Facebook's total, parsed from the "(N)" it puts in the page title) or
// unread *conversations* in the local inbox, per `badge_mode`.
import { diag, invoke } from "../bridge";
import {
  CHAT_LIST_TOP_TOLERANCE,
  type ChatListSnapshot,
  sharedChatListCache,
} from "../lib/chat-list-cache";
import { conversationTextParts } from "../lib/conversation-row";
import { pageRequire } from "../lib/facebook-loader";
import {
  badgeIgnoresMutedConversations,
  mutedThreads,
  observeConversationMuteSignal,
  observeDatabaseMute,
} from "../lib/mute";
import { pageReloadSafeStorage } from "../lib/reload-safe-storage";
import { afterScroll, isScrolling } from "../lib/scroll-activity";
import {
  createInboxReader,
  type InboxSnapshot,
  readThreadStates,
  type ThreadState,
} from "../lib/thread-state";
import { isMessengerContentPath, threadIdFromHref } from "../lib/threads";
import {
  didMutedFilterPolicyChange,
  type MutedUnreadObservation,
  MutedUnreadStore,
  mutedUnreadStorageKey,
  reconcileUnreadConversationCount,
  reconcileUnreadMessageCount,
  UnreadListReadiness,
  unreadCountFromTitle,
} from "../lib/unread";
import { RATE_LIMIT_EVENT, rateLimitRemainingMs } from "./rate-limit";

export function initUnreadBadge() {
  if (!window.__TAURI_INTERNALS__) return;

  const unreadStorage = pageReloadSafeStorage();
  const accountStorageKey = mutedUnreadStorageKey(document.cookie);
  const listReadiness = new UnreadListReadiness();

  // Only the fallback cache is bounded by the number of recently listed
  // chats. The inbox covers every local conversation, even with a filter on.
  let inbox: InboxSnapshot | null = null;
  const readInbox = createInboxReader(() => {
    stateEpoch++;
    // Notifications still need current mute state while the badge is off.
    lastAppliedVersion = -1;
    schedule();
  });
  const THREAD_STATE_LIMIT = 500;
  const threadStates = new Map<string, ThreadState>();
  const pendingUnreads = new Set<string>();
  let refreshingStates = false;
  let pendingStateIds: string[] | null = null;
  let statesFailing = false;
  // A database change or explicit mute action invalidates in-flight reads.
  // Hold the action briefly while Messenger writes the change.
  let stateEpoch = 0;
  const MUTE_ACTION_HOLD_MS = 5_000;
  const muteActions = new Map<string, { muted: boolean; at: number }>();
  const heldMute = (id: string, muted: boolean, now: number) => {
    const action = muteActions.get(id);
    if (!action) return muted;
    if (now - action.at < MUTE_ACTION_HOLD_MS) return action.muted;
    muteActions.delete(id);
    return muted;
  };
  const activeMute = (id: string, state: ThreadState, now: number) =>
    heldMute(id, state.muted && (state.muteUntil ?? Infinity) > now, now);
  const inboxMute = (id: string) => {
    const state = inbox?.states.get(id);
    return state && activeMute(id, state, Date.now());
  };
  const refreshThreadStates = (ids: string[]) => {
    if (!isMessengerContentPath(location.pathname)) return;
    if (refreshingStates) {
      // Each request covers the whole mounted list. Only the latest matters.
      pendingStateIds = ids;
      return;
    }
    refreshingStates = true;
    const epoch = stateEpoch;
    const load = pageRequire();
    readInbox(load, Date.now())
      .then(async (snapshot) => {
        if (epoch !== stateEpoch) return;
        // An open archived chat can still need a mute lookup for notifications.
        const missing = snapshot ? ids.filter((id) => !snapshot.states.has(id)) : ids;
        const states = missing.length ? await readThreadStates(missing, load, Date.now()) : null;
        if (epoch !== stateEpoch) return;
        if (!snapshot && states === null && ids.length) {
          if (!statesFailing) diag("badge.thread-state", "Messenger database unavailable");
          statesFailing = true;
        } else statesFailing = false;
        // Every requested chat ends up with a current answer or none: chats
        // the database could not answer for fall back to rendered evidence.
        let changed = inbox !== snapshot;
        if (changed) {
          inbox = snapshot;
          mutedThreads.setInbox(inbox ? inboxMute : undefined);
        }
        const now = Date.now();
        for (const id of ids) {
          const read = states?.get(id);
          if (!read) {
            if (threadStates.delete(id)) changed = true;
            continue;
          }
          const expiry = read.muteUntil ?? Infinity;
          const muted = activeMute(id, read, now);
          const state: ThreadState = { unread: read.unread, muted };
          if (muted && expiry > now && Number.isFinite(expiry)) state.muteUntil = expiry;
          const old = threadStates.get(id);
          if (
            old?.unread !== state.unread ||
            old?.muted !== state.muted ||
            old?.muteUntil !== state.muteUntil
          ) {
            changed = true;
          }
          threadStates.delete(id);
          threadStates.set(id, state);
          if (threadStates.size > THREAD_STATE_LIMIT) {
            threadStates.delete(threadStates.keys().next().value!);
          }
        }
        if (changed) apply(false, false);
      })
      .finally(() => {
        refreshingStates = false;
        if (pendingStateIds) {
          const pending = pendingStateIds;
          pendingStateIds = null;
          refreshThreadStates(pending);
        }
      });
  };

  const chatList = sharedChatListCache();
  let scrolledList: Element | null = null;
  const onScroll = () => {
    if (scrolledList && scrolledList.scrollTop <= CHAT_LIST_TOP_TOLERANCE) schedule();
  };

  // Mounted rows still feed mute detection and provide a fallback count
  // when Messenger's local inbox is unavailable.
  const unreadConversationState = (snapshot: ChatListSnapshot, skipScrollCheck = false) => {
    const now = Date.now();
    const resolveKnownState = (id: string): ThreadState | undefined => {
      const state = inbox?.states.get(id);
      if (state) return { unread: state.unread, muted: activeMute(id, state, now) };
      let known = threadStates.get(id);
      if (!known) return undefined;
      if (known.muted && known.muteUntil !== undefined && known.muteUntil <= now) {
        known = { unread: known.unread, muted: heldMute(id, false, now) };
        threadStates.set(id, known);
      }
      observeDatabaseMute(id, known.muted);
      return known;
    };
    const ignoreMuted = badgeIgnoresMutedConversations(window.__CHATPANE_SETTINGS__);
    // The open chat is read from the database even when its row is not
    // mounted, so a mute changed there reaches the cache too.
    const openId = threadIdFromHref(location.pathname);
    if (openId && !inbox?.states.has(openId)) resolveKnownState(openId);
    const listedIds: string[] = [];
    const seen = new Set<string>();
    let count = inbox?.unread.size ?? 0;
    let hasMutedUnread = false;
    const rowObservations: (MutedUnreadObservation & { hasTitle: boolean })[] = [];
    for (const entry of snapshot.rows) {
      const { id } = entry;
      if (seen.has(id)) continue;
      seen.add(id);
      listedIds.push(id);
      const known = resolveKnownState(id);
      let unread: boolean;
      let hydrated: boolean;
      let hasTitle: boolean;
      let muted: boolean;
      if (known) {
        // Messenger's database already answered authoritatively for this chat;
        // skip DOM span geometry and computed-style fallback sweeps.
        unread = known.unread;
        hydrated = true;
        hasTitle = true;
        muted = known.muted;
      } else {
        const scraped = entry.scrape();
        unread = scraped.unread;
        hydrated = conversationTextParts(scraped.candidates).body.length > 0;
        hasTitle = scraped.candidates.length > 0;
        muted = observeConversationMuteSignal(id, entry.hasMutedIcon());
      }
      rowObservations.push({ id, unread, muted, hydrated, hasTitle });
      if (inbox?.states.has(id) || inbox?.excluded.has(id)) continue;
      if (!unread) {
        pendingUnreads.delete(id);
        continue;
      }
      // A new chat can appear and be filtered out before the inbox catches up.
      if (inbox) {
        pendingUnreads.add(id);
        if (pendingUnreads.size > THREAD_STATE_LIMIT) {
          pendingUnreads.delete(pendingUnreads.keys().next().value!);
        }
      }
      if (ignoreMuted && muted) hasMutedUnread = true;
      else count++;
    }

    let nextExpiry = Infinity;
    for (const id of pendingUnreads) {
      if (!inbox || inbox.states.has(id) || inbox.excluded.has(id)) {
        pendingUnreads.delete(id);
        continue;
      }
      if (seen.has(id)) continue;
      const state = resolveKnownState(id);
      if (state?.unread === false) pendingUnreads.delete(id);
      else if (ignoreMuted && (state?.muted ?? mutedThreads.isMuted(id))) {
        hasMutedUnread = true;
        nextExpiry = Math.min(nextExpiry, state?.muteUntil ?? Infinity);
      } else count++;
    }

    // A virtualized list only represents the newest chats while it is at the
    // top. Do not let a user scrolling through older rows invalidate the title
    // count merely because the unread rows are temporarily outside the DOM.
    // A return to the top need not change which rows are mounted. Listen
    // only while we're retaining a baseline because the list is scrolled.
    const checkList = !inbox?.unread.size && !pendingUnreads.size;
    const scrolled = skipScrollCheck || !checkList ? null : snapshot.scrolledContainer();
    if (scrolled !== scrolledList) {
      scrolledList?.removeEventListener("scroll", onScroll);
      scrolledList = scrolled;
      scrolledList?.addEventListener("scroll", onScroll, { passive: true });
    }
    const listHydrated =
      rowObservations.length > 0 && rowObservations.every(({ hydrated }) => hydrated === true);
    const ready = listReadiness.observe(checkList ? rowObservations : []);
    if (inbox && ignoreMuted) {
      for (const [id, state] of inbox.unread) {
        if (!activeMute(id, state, now)) continue;
        count--;
        hasMutedUnread = true;
        const expiry = state.muteUntil ?? Infinity;
        if (expiry > now) nextExpiry = Math.min(nextExpiry, expiry);
      }
    }
    return {
      count,
      hasMutedUnread,
      nextExpiry,
      stateIds: openId && !seen.has(openId) ? [...listedIds, openId] : listedIds,
      // Settled title-only rows can drive the badge, but keep the stricter
      // preview requirement before retiring persisted muted-unread evidence.
      muteObservations: rowObservations.map((observation) => ({
        ...observation,
        hydrated: listHydrated,
      })),
      ready: !!inbox || ready,
      trustworthy: !!inbox || (ready && !scrolled),
      // During startup a positive title can precede the first local unreads.
      canReconcileTitle: !checkList || (ready && !scrolled),
    };
  };

  let last: number | null = null;
  let lastDockError = false;
  const isMac = /mac/i.test(navigator.platform);
  let filteredUnreadBaseline: number | null = null;
  const knownMutedUnreads = new MutedUnreadStore(
    accountStorageKey ? unreadStorage : null,
    accountStorageKey || "__chatpane_muted_unreads_anonymous__",
  );
  let ignoreMutedPolicy: boolean | null = null;
  // Themes can show it too (a title strip's "3 unread", a rail's badge): the
  // badge's count, or its dot in dot mode; gone at 0 and while the badge is off.
  const markUnread = (n: number) => {
    const dot = window.__CHATPANE_SETTINGS__?.badge_mode === "dot";
    if (n > 0) document.documentElement.setAttribute("data-chatpane-unread", dot ? "•" : String(n));
    else document.documentElement.removeAttribute("data-chatpane-unread");
  };
  const setBadge = (n: number, force: boolean) => {
    const dockError = isMac && rateLimitRemainingMs() > 0;
    if (n === last && dockError === lastDockError && !force) return;
    last = n;
    lastDockError = dockError;
    // NB: the command's argument is `value` (the Tauri `setter!` macro names
    // it that), not `count` — passing `count` silently clears the badge.
    // Use a single setter on macOS so an unread update cannot race ERR away.
    // Dot mode shows that something is unread, never how much. Off macOS the
    // native side draws the dot itself (tray, taskbar overlay).
    const dot = window.__CHATPANE_SETTINGS__?.badge_mode === "dot";
    const command = isMac ? "plugin:window|set_badge_label" : "plugin:window|set_badge_count";
    const value = isMac
      ? dockError
        ? "ERR"
        : n > 0
          ? dot
            ? "•"
            : String(n)
          : null
      : n > 0 && !dot
        ? n
        : null;
    invoke(command, { value })?.catch?.(() => diag("badge.set", "badge update failed"));
    invoke("plugin:event|emit", { event: "chatpane:unread", payload: n })?.catch?.(() =>
      diag("badge.emit", "chatpane:unread emit failed"),
    );
    markUnread(n);
  };

  const MAX_TIMEOUT_MS = 2_147_483_647;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let lastAppliedVersion = -1;
  let lastAppliedBadgeOff = false;
  let nextInboxExpiry = Infinity;

  const hasExpiredDbMute = (mountedIds: ReadonlySet<string>, now: number): boolean => {
    for (const id of mountedIds) {
      const state = threadStates.get(id);
      if (state?.unread && state.muted && state.muteUntil !== undefined && state.muteUntil <= now) {
        return true;
      }
    }
    return false;
  };

  const nextMuteExpiryDelay = (
    mountedIds: ReadonlySet<string>,
    now: number,
    badgeDisabled: boolean,
    ignoreMuted: boolean,
  ): number | null => {
    if (badgeDisabled && knownMutedUnreads.size === 0) return null;
    if (!badgeDisabled && !ignoreMuted && knownMutedUnreads.size === 0) return null;
    let soonest =
      ignoreMuted && !badgeDisabled ? Math.max(50, nextInboxExpiry - now + 50) : Infinity;
    for (const id of mountedIds) {
      const state = threadStates.get(id);
      if (!state?.unread || !state.muted || state.muteUntil === undefined) continue;
      const remaining = state.muteUntil - now;
      soonest = Math.min(soonest, remaining <= 0 ? 50 : remaining + 50);
    }
    return Number.isFinite(soonest) ? Math.min(MAX_TIMEOUT_MS, soonest) : null;
  };

  // Bounded retries run only while a time-gated confirmation or finite DB mute
  // expiry is in flight (title-only settling,
  // persisted muted-unread clearing, mute-icon absence confirmation, or a
  // finite unread mute expiring). Once settled, an idle list runs zero timers.
  const syncRetryTimer = (
    badgeDisabled: boolean,
    ignoreMuted: boolean,
    mountedIds: ReadonlySet<string>,
  ) => {
    if (retryTimer !== undefined) {
      clearTimeout(retryTimer);
      retryTimer = undefined;
    }
    const now = Date.now();
    const clearDelay = knownMutedUnreads.nextClearCheckDelay(now, mountedIds);
    const settleDelay = badgeDisabled ? null : listReadiness.nextSettleDelay(now);
    const absenceDelay = mutedThreads.nextAbsenceCheckDelay(mountedIds, now);
    const muteExpiryDelay = nextMuteExpiryDelay(mountedIds, now, badgeDisabled, ignoreMuted);
    let delay: number | null = null;
    for (const candidate of [clearDelay, settleDelay, absenceDelay, muteExpiryDelay]) {
      if (candidate !== null && (delay === null || candidate < delay)) {
        delay = candidate;
      }
    }
    if (delay !== null) {
      retryTimer = setTimeout(() => {
        retryTimer = undefined;
        apply(false);
      }, delay);
    }
  };

  // `force` re-applies even when the count is unchanged — used for the initial
  // applications, which must survive the async macOS badge-authorization grant
  // (it lands shortly after launch) and the chat list's first render.
  const apply = (force: boolean, refreshStates = true) => {
    const s = window.__CHATPANE_SETTINGS__ || {};
    const badgeDisabled = s.unread_badge === false;
    const ignoreMuted = badgeIgnoresMutedConversations(s);
    if (didMutedFilterPolicyChange(ignoreMutedPolicy, ignoreMuted)) {
      filteredUnreadBaseline = null;
    }
    ignoreMutedPolicy = ignoreMuted;
    const snapshot = chatList.snapshot();
    const mountedIds = new Set(snapshot.rows.map((entry) => entry.id));
    const now = Date.now();
    if (
      badgeDisabled &&
      refreshStates &&
      !force &&
      lastAppliedBadgeOff &&
      lastAppliedVersion === snapshot.version &&
      knownMutedUnreads.nextClearCheckDelay(now, mountedIds) === null &&
      mutedThreads.nextAbsenceCheckDelay(mountedIds, now) === null &&
      !hasExpiredDbMute(mountedIds, now)
    ) {
      setBadge(0, false);
      syncRetryTimer(true, ignoreMuted, mountedIds);
      return;
    }
    const conversations = unreadConversationState(snapshot, badgeDisabled);
    nextInboxExpiry = conversations.nextExpiry;
    if (refreshStates) refreshThreadStates(conversations.stateIds);
    lastAppliedVersion = snapshot.version;
    lastAppliedBadgeOff = badgeDisabled;
    // Persisted evidence remains an account-level fact even while the badge UI
    // is disabled. Keep mounted-row read/unmute confirmation current so a
    // later re-enable cannot resurrect stale virtualized state.
    knownMutedUnreads.reconcile(conversations.muteObservations);
    if (badgeDisabled) {
      setBadge(0, force);
      syncRetryTimer(true, ignoreMuted, mountedIds);
      return;
    }
    const titleCount = unreadCountFromTitle(document.title || "");
    if (ignoreMuted && conversations.trustworthy) {
      filteredUnreadBaseline = conversations.count;
    }
    const conv = s.badge_mode === "conversations";
    const n = conv
      ? reconcileUnreadConversationCount(
          conversations.count,
          conversations.trustworthy,
          ignoreMuted,
          filteredUnreadBaseline,
        )
      : reconcileUnreadMessageCount(
          titleCount,
          conversations.count,
          conversations.canReconcileTitle,
          ignoreMuted && (inbox ? conversations.hasMutedUnread : knownMutedUnreads.size > 0),
          filteredUnreadBaseline,
        );
    // While Facebook is reloading the page, the title carries no "(N)" and the
    // chat list hasn't rendered yet, so both counts read 0. The OS keeps the
    // Dock badge across the reload on its own, so don't clear it during that
    // window — it would blink off and back. Only a "ready" page can be trusted
    // to mean 0 unread. (A non-zero count only happens once ready anyway.)
    const ready = conv
      ? conversations.ready
      : document.readyState === "complete" && (document.title || "").trim().length > 0;
    if (n === null || (n === 0 && !ready)) {
      // Errors must be visible even before Messenger manages to render chats.
      if (isMac && rateLimitRemainingMs() > 0) setBadge(last ?? 0, force);
      // The badge keeps its last count; the page's copy follows a mode change.
      else if (last !== null) markUnread(last);
      syncRetryTimer(false, ignoreMuted, mountedIds);
      return;
    }
    setBadge(n, force);
    syncRetryTimer(false, ignoreMuted, mountedIds);
  };

  window.addEventListener("chatpane:thread-mute", (event) => {
    const detail = (event as CustomEvent<{ id?: unknown; muted?: unknown }>).detail;
    if (typeof detail?.muted !== "boolean" || typeof detail.id !== "string") return;
    if (!detail.muted) knownMutedUnreads.invalidate(detail.id);
    // The user's action outranks any database answer read before it.
    stateEpoch++;
    muteActions.set(detail.id, { muted: detail.muted, at: Date.now() });
    mutedThreads.observe(detail.id, detail.muted);
    if (muteActions.size > THREAD_STATE_LIMIT) {
      muteActions.delete(muteActions.keys().next().value!);
    }
    const cached = threadStates.get(detail.id);
    if (cached) {
      threadStates.set(detail.id, {
        unread: cached.unread,
        muted: detail.muted,
        ...(detail.muted && cached.muteUntil !== undefined ? { muteUntil: cached.muteUntil } : {}),
      });
    }
    // The click is captured before Messenger updates aria-checked/the row icon.
    // Repaint both directions after that render: the old glyph must not add an
    // explicitly unmuted identity back, and muting does not change the title
    // count that normally drives badge updates.
    setTimeout(() => apply(true), 500);
    // A database write can arrive after the first repaint. Once the local
    // override expires, pick up the actual mute duration even on an idle row.
    setTimeout(() => apply(true), MUTE_ACTION_HOLD_MS);
  });

  // Re-evaluate whenever the title changes — Facebook updates "(N)" the moment a
  // message arrives or is read, which is exactly when the unread count (and the
  // bolded conversations) change too, so this drives both modes promptly.
  // Observe <head> (not the <title> node directly) so it survives Facebook
  // replacing the element.
  let pending = false;
  let scrollDeferred = false;
  let scheduleToken = 0;
  let followUpRequested = false;
  let followUpTimer: ReturnType<typeof setTimeout> | undefined;
  const flushScheduledApply = (token: number) => {
    if (!pending || token !== scheduleToken) return;
    pending = false;
    scrollDeferred = false;
    apply(false); // snappy
    if (followUpRequested) {
      followUpRequested = false;
      // Re-check shortly after a title change: in conversation mode the
      // (un)bolding of a row can lag the title change by a frame or two.
      if (followUpTimer !== undefined) clearTimeout(followUpTimer);
      followUpTimer = setTimeout(() => {
        followUpTimer = undefined;
        apply(false);
      }, 800);
    }
  };
  const schedule = (withFollowUp = false) => {
    followUpRequested ||= withFollowUp;
    // A title change supersedes an already-deferred scroll refresh so arrivals
    // and reads update the badge promptly without waiting for scroll to stop.
    if (pending) {
      if (withFollowUp && scrollDeferred) {
        scrollDeferred = false;
        const token = ++scheduleToken;
        setTimeout(() => flushScheduledApply(token), 120);
      }
      return;
    }
    pending = true;
    const token = ++scheduleToken;
    setTimeout(() => {
      if (!followUpRequested && isScrolling()) {
        scrollDeferred = true;
        afterScroll(() => flushScheduledApply(token));
      } else {
        flushScheduledApply(token);
      }
    }, 120);
  };
  // This runs at document-start, where <head> may not exist yet; if so, wait
  // for it rather than permanently falling back to an interval. Ignore
  // <script>/<style>/<link> injections in <head> that leave document.title
  // unchanged.
  let lastObservedTitle = document.title || "";
  const headObserver = new MutationObserver(() => {
    const title = document.title || "";
    if (title === lastObservedTitle) return;
    lastObservedTitle = title;
    schedule(true);
  });
  const observeHead = () => {
    if (!document.head) return false;
    headObserver.observe(document.head, { childList: true, subtree: true, characterData: true });
    return true;
  };
  if (!observeHead()) {
    const waitForHead = new MutationObserver(() => {
      if (observeHead()) waitForHead.disconnect();
    });
    waitForHead.observe(document.documentElement, { childList: true });
  }
  chatList.subscribe(() => schedule(false));
  window.addEventListener(RATE_LIMIT_EVENT, () => apply(true));
  window.addEventListener("chatpane:settings", () => apply(true));
  window.addEventListener("focus", () => apply(false));
  if (document.readyState !== "complete") {
    window.addEventListener("load", () => apply(false), { once: true });
  }
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) {
      chatList.reconcile(false);
      apply(false);
    }
  });
  apply(true);
  setTimeout(() => apply(true), 1500);
  setTimeout(() => apply(true), 4000);
}
