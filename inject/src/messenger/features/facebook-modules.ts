import { GATE_MODULE } from "../lib/calls";
import { DARK_MODE_MODULE } from "../lib/dark-mode";
import {
  createFacebookModuleDefineInterceptor,
  drainBlockedTelemetryBuffers,
  FacebookFTSIdleCoordinator,
  type FacebookModuleDefine,
  interceptOnce,
  isConversationSearchInput,
  isMediaRestoreTrigger,
  opensConversationInfo,
} from "../lib/facebook-modules";
import { CALL_NOTIFICATION_MODULE, PRE_CALL_MODULE } from "../lib/incoming-call";
import { ERROR_BLOCK_MODULE } from "../lib/messenger-error-block";
import { nicknameMode } from "../lib/nicknames";
import { CHAT_POPPER_MODULE, DESKTOP_NOTIFICATIONS_MODULE } from "../lib/page-notifications";
import { THREAD_LIST_MODULE } from "../lib/pinned-chats-section";
import { isFacebookRateLimitError } from "../lib/rate-limit";
import { interceptDarkModeModule } from "./force-theme";
import { interceptCallModules } from "./incoming-call";
import { interceptErrorBlock } from "./messenger-error-block";
import { installMessengerSoundPlayback, interceptSoundModules } from "./messenger-sounds";
import { interceptNotificationModules } from "./page-notifications";
import { interceptPinnedChatModules } from "./pinned-chats";
import { reportRateLimit } from "./rate-limit";
import { syncProcessing } from "./sync-processing";
import { interceptUnsentMessageModules } from "./unsent-messages";
import { workerRecovery, workerReplacement } from "./worker-recovery";

const SEARCH_INDEX_WAKE_MS = 5 * 60_000;
// Scrolling the media gallery extends an active wake at most this often.
const WAKE_RENEW_THROTTLE_MS = 10_000;

// Exact module names owned by the feature interceptors below so non-matching
// __d() calls (~99.8% of ~12,000 Haste modules) skip every nested Proxy layer.
const UNSENT_MESSAGE_MODULES = [
  "LSUpsertMessage",
  "LSDeleteThenInsertMessage",
  "MAWBridgeDeleteMessagesHandler",
  "MAWBridgeNewMsgHandler",
  "MAWUpdateMsg",
  "MWV2ChatUnsentMessage.react",
] as const;

const SOUND_MODULES = ["SoundPlayer", "MWLSChatPopperCommon"] as const;

/**
 * Intercept the few Facebook modules Chatpane intentionally replaces before the
 * page's bootloader registers them. Failure is harmless: the original module
 * loader remains installed and messenger.css still hides Facebook's chrome.
 */
export function initFacebookModuleInterception() {
  const page = window as unknown as Record<string, unknown>;
  const shouldBlockTelemetry = () => window.__CHATPANE_SETTINGS__?.block_telemetry === true;
  const wrappedDefines = new WeakSet<object>();
  const interceptedFactories = new WeakSet<object>();
  let latestDefine: FacebookModuleDefine | undefined;
  const searchIndex = new FacebookFTSIdleCoordinator();
  const mediaIndex = new FacebookFTSIdleCoordinator();
  const nicknamePreference = {
    getSnapshot: () => nicknameMode(window.__CHATPANE_SETTINGS__),
    subscribe: (listener: () => void) => {
      window.addEventListener("chatpane:settings", listener);
      return () => window.removeEventListener("chatpane:settings", listener);
    },
  };
  installMessengerSoundPlayback();
  // Telemetry producers check the setting per call; queues filled before it was
  // switched on are emptied when it is.
  window.addEventListener("chatpane:settings", drainBlockedTelemetryBuffers);

  const createTimedWake = (coordinator: FacebookFTSIdleCoordinator) => {
    let pauseTimer: number | undefined;
    let armedAt = 0;
    return (throttle = false) => {
      const now = performance.now();
      if (throttle && pauseTimer !== undefined && now - armedAt < WAKE_RENEW_THROTTLE_MS) return;
      coordinator.wake();
      if (pauseTimer !== undefined) window.clearTimeout(pauseTimer);
      armedAt = now;
      pauseTimer = window.setTimeout(() => {
        pauseTimer = undefined;
        coordinator.pause();
      }, SEARCH_INDEX_WAKE_MS);
    };
  };
  const wakeSearchIndex = createTimedWake(searchIndex);
  const wakeMediaIndex = createTimedWake(mediaIndex);
  window.__chatpaneWakeSearchIndex = wakeSearchIndex;

  // Messenger focuses a real input when conversation search opens. Unlike its
  // translated button label, this control shape is locale-independent.
  document.addEventListener(
    "focusin",
    (event) => {
      const input = event.target instanceof HTMLInputElement ? event.target : null;
      if (
        input &&
        isConversationSearchInput({
          hasAccessibleName: input.hasAttribute("aria-label"),
          insideForm: input.closest("form") !== null,
          insideMain: input.closest('[role="main"]') !== null,
          role: input.getAttribute("role"),
          type: input.type,
        })
      ) {
        wakeSearchIndex();
      }
    },
    true,
  );

  // Wake encrypted media-gallery restoration only when the user explicitly
  // opens or interacts with the conversation details / media sidebar, without
  // waking full-text message search indexing.
  const isInsideDetailsPane = (el: Element): boolean => {
    if (el.closest('[role="complementary"], [data-chatpane-ui="details"]') !== null) {
      return true;
    }
    const chatRow = el.closest("[data-chatpane-chat-row]");
    const detailsPane = chatRow?.children[1];
    return detailsPane?.contains(el) === true && detailsPane.querySelector('[role="log"]') === null;
  };

  const isDetailsPaneOpen = (): boolean => {
    if (document.querySelector('[role="complementary"], [data-chatpane-ui="details"]')) return true;
    const detailsPane = document.querySelector("[data-chatpane-chat-row]")?.children[1];
    return detailsPane !== undefined && detailsPane.querySelector('[role="log"]') === null;
  };

  // View → Toggle Conversation Info and Cmd+Shift+I click the info button from
  // script, so the click is untrusted and the listener below ignores it.
  window.__chatpaneWakeMediaRestore = (infoButton) => {
    if (opensConversationInfo(infoButton.getAttribute("aria-expanded"), isDetailsPaneOpen())) {
      wakeMediaIndex();
    }
  };

  const isInsideComposer = (el: Element): boolean => {
    if (el.closest('[data-chatpane-ui="composer"]') !== null) return true;
    const region = el.closest('[role="region"]');
    return (
      region !== null &&
      region.querySelector('[role="log"]') === null &&
      region.querySelector('[role="textbox"][contenteditable="true"]') !== null
    );
  };

  const maybeWakeMediaIndex = (event: Event) => {
    if (!event.isTrusted) return;
    const target =
      event.target instanceof Element
        ? event.target
        : event.target instanceof Node
          ? event.target.parentElement
          : null;
    if (!target) return;
    const control = target.closest(
      'button, a, [role="button"], [role="tab"], [role="link"], [role="menuitem"]',
    );
    const anchor = control ?? target;
    if (
      isMediaRestoreTrigger({
        ariaExpanded: control?.getAttribute("aria-expanded") ?? null,
        insideComposer: isInsideComposer(anchor),
        insideDetails: isInsideDetailsPane(anchor),
        insideLog: anchor.closest('[role="log"]') !== null,
        insideMain: anchor.closest('[role="main"]') !== null,
        isInteractive: control !== null,
        isTextInput:
          target.closest('input, textarea, [role="searchbox"], [role="textbox"]') !== null,
      })
    ) {
      wakeMediaIndex();
    }
  };

  document.addEventListener("click", maybeWakeMediaIndex, true);
  document.addEventListener(
    "keydown",
    (event) => {
      if (event.key === "Enter" || event.key === " ") maybeWakeMediaIndex(event);
    },
    true,
  );
  // Scrolling must also resume a gallery left open past the idle timeout.
  document.addEventListener(
    "scroll",
    (event) => {
      if (event.isTrusted && event.target instanceof Element && isInsideDetailsPane(event.target)) {
        wakeMediaIndex(true);
      }
    },
    { capture: true, passive: true },
  );

  const wrap = (value: unknown): unknown => {
    if (typeof value !== "function" || wrappedDefines.has(value)) return value;
    const wrapped = interceptOnce(
      value as FacebookModuleDefine,
      (define) => {
        const unsent = interceptUnsentMessageModules(define) as FacebookModuleDefine;
        const pinned = interceptPinnedChatModules(define) as FacebookModuleDefine;
        const notifications = interceptNotificationModules(define) as FacebookModuleDefine;
        const errorBlock = interceptErrorBlock(define) as FacebookModuleDefine;
        const sounds = interceptSoundModules(define) as FacebookModuleDefine;
        const calls = interceptCallModules(define) as FacebookModuleDefine;
        const darkMode = interceptDarkModeModule(define) as FacebookModuleDefine;
        const externalDefines = new Map<string, FacebookModuleDefine>([
          ...UNSENT_MESSAGE_MODULES.map((name) => [name, unsent] as const),
          [THREAD_LIST_MODULE, pinned],
          [CHAT_POPPER_MODULE, notifications],
          [DESKTOP_NOTIFICATIONS_MODULE, notifications],
          [ERROR_BLOCK_MODULE, errorBlock],
          ...SOUND_MODULES.map((name) => [name, sounds] as const),
          [PRE_CALL_MODULE, calls],
          [CALL_NOTIFICATION_MODULE, calls],
          [GATE_MODULE, calls],
          [DARK_MODE_MODULE, darkMode],
        ]);
        return createFacebookModuleDefineInterceptor(
          define,
          shouldBlockTelemetry,
          (restore, kind) => {
            if (kind === "media") mediaIndex.register(restore);
            else searchIndex.register(restore);
          },
          (error) => {
            if (isFacebookRateLimitError(error)) reportRateLimit("graphql-1675004");
          },
          (exports) => workerRecovery.observeSetupExports(exports),
          (exports) => syncProcessing.observeLogger(exports),
          (exports) => {
            workerRecovery.observeLifecycleExports(exports);
            workerReplacement.observeLifecycleExports(exports);
          },
          // macOS keeps Messenger's encrypted engine per window (#295), unless a
          // second window moved the session onto Facebook's shared engine.
          /mac/i.test(navigator.platform) && window.__CHATPANE_SHARED_ENGINE__ !== true,
          nicknamePreference,
          externalDefines,
          () => latestDefine,
        );
      },
      interceptedFactories,
    );
    wrappedDefines.add(wrapped);
    latestDefine = wrapped;
    return wrapped;
  };

  try {
    const inherited = Object.getOwnPropertyDescriptor(window, "__d");
    if (typeof inherited?.get === "function" && typeof inherited.set === "function") {
      Object.defineProperty(window, "__d", {
        configurable: inherited.configurable,
        enumerable: inherited.enumerable,
        get: () => inherited.get?.call(window),
        set: (value) => inherited.set?.call(window, wrap(value)),
      });
      return;
    }

    let current = wrap(page.__d);
    Object.defineProperty(window, "__d", {
      configurable: true,
      enumerable: true,
      get: () => current,
      set: (value) => {
        current = wrap(value);
      },
    });
  } catch (_) {
    // Fail open if Facebook makes the loader property non-configurable.
  }
}
