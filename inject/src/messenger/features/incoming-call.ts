/* ------------------------- Incoming call alert (#347) ------------------------ */
// A call that rings while Chatpane is hidden or behind other windows showed
// only Messenger's in-page dialog. Chatpane follows Messenger's own invite
// (see lib/incoming-call.ts) and reports when a call starts and stops ringing;
// native shows an alert with Answer and Decline, and those buttons come back
// here to run Messenger's own accept and decline. Messenger's "Incoming call"
// web notification is dropped while Chatpane follows the invite: it would
// arrive as a message notification.
//
// While notifications are muted or paused, Calls While Muted decides: no
// alert, the alert without Messenger's ringtone, or the alert and the
// ringtone. Native applies it to the alert, this page to the ringtone.
//
// Only where the engine can run calls (#345). Elsewhere nothing is hooked and
// Messenger behaves as before.

import { diag } from "../bridge";
import { avatarToDataUrl } from "../lib/avatar-image";
import { engineSupportsCalls, GATE_MODULE, openCallEncryptionGate } from "../lib/calls";
import { pageRequire } from "../lib/facebook-loader";
import {
  CALL_NOTIFICATION_MODULE,
  inviteShape,
  PRE_CALL_MODULE,
  type Ring,
  RingTracker,
  ringingInvite,
} from "../lib/incoming-call";
import {
  messengerDndKnown,
  readMessengerDndUntil,
  setMessengerDndUntil,
} from "../lib/messenger-dnd";
import { wrapFactoryExports } from "../lib/module-factory";
import { notificationsGloballyMuted } from "../lib/mute";
import { readConversationNotificationNames } from "../lib/notification-names";
import { accountId } from "../lib/threads";

type Define = (...args: unknown[]) => unknown;
type Factory = (...args: unknown[]) => unknown;

interface InviteModel {
  addListener(event: "callInvite", listener: (invite: unknown) => void): unknown;
  getCurrentInvite(): unknown;
  decline(reason: string): void;
}
interface CallContext {
  callInviteModel: InviteModel;
}

// The caller's name and face are worth a short wait, not a late alert.
const DETAILS_WAIT_MS = 2000;
// A call's entry reaches its chat some seconds into the ring, and can trail a
// ring that was cut short.
const CALL_ENTRY_GRACE_MS = 15_000;

let context: CallContext | null = null;
const tracker = new RingTracker();
// Signing is asynchronous: keep a ring's start ahead of its end.
let reports: Promise<unknown> = Promise.resolve();

function report(payload: Record<string, unknown>) {
  reports = reports
    .then(() => chatpaneCallAlert(payload))
    .catch(() => diag("call.report", "incoming-call report failed"));
}

async function callerDetails(ring: Ring) {
  const load = pageRequire();
  const settings = window.__CHATPANE_SETTINGS__;
  const details = { name: "", group: "", icon: "" };
  if (!load || settings?.hide_notification_preview === true) return details;
  // Messenger's own call dialog names the caller through this lookup.
  let picture: unknown;
  try {
    const users = load("ZenonUsers") as {
      get(id: string): Promise<{ name?: unknown; profilePictureUrl?: unknown } | null>;
    };
    const caller = ring.inviterId ? await users.get(ring.inviterId) : null;
    if (typeof caller?.name === "string") details.name = caller.name;
    picture = caller?.profilePictureUrl;
  } catch (_) {}
  const [group, icon] = await Promise.all([
    ring.groupThread ? readConversationNotificationNames(ring.groupThread, load) : null,
    typeof picture === "string" ? avatarToDataUrl(picture) : "",
  ]);
  if (group?.isGroup) details.group = group.title;
  details.icon = icon;
  return details;
}

// No Alert also follows Messenger's own Do Not Disturb, which a page that has
// just loaded has not read yet: read it for this ring.
async function readDndForNoAlert() {
  if (window.__CHATPANE_SETTINGS__?.calls_while_muted !== "none" || messengerDndKnown()) return;
  try {
    const until = await readMessengerDndUntil(accountId(document.cookie) ?? "", pageRequire());
    if (until !== null) setMessengerDndUntil(until);
  } catch (_) {}
}

async function announce(ring: Ring) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const [details] = await Promise.all([
    Promise.race([
      callerDetails(ring).catch(() => null),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), DETAILS_WAIT_MS);
      }),
    ]),
    readDndForNoAlert(),
  ]);
  clearTimeout(timer);
  // Answered, declined or cancelled while the caller was looked up.
  if (tracker.current?.ringId !== ring.ringId) return;
  // Muted here also means Messenger's own Do Not Disturb, which native does
  // not see: No Alert keeps such a call off the screen. Decided now, as that
  // state may only have been read while the caller was looked up.
  const settings = window.__CHATPANE_SETTINGS__;
  if (settings?.calls_while_muted === "none" && notificationsGloballyMuted(settings)) return;
  report({
    state: "ringing",
    ring: ring.ringId,
    video: ring.video,
    group_call: ring.group,
    name: details?.name ?? "",
    group: details?.group ?? "",
    icon: details?.icon ?? "",
  });
}

function onInvite(invite: unknown) {
  const { ended, started } = tracker.update(invite);
  if (ended) report({ state: "ended", ring: ended });
  if (started) {
    diag("call.ring", inviteShape(invite));
    void announce(started);
  }
}

function watch(value: unknown) {
  const model = (value as CallContext | null)?.callInviteModel;
  if (!model || typeof model.addListener !== "function" || context?.callInviteModel === model) {
    return;
  }
  context = value as CallContext;
  model.addListener("callInvite", onInvite);
  try {
    onInvite(model.getCurrentInvite());
  } catch (_) {}
}

function patchPreCallContext(exports: Record<string, unknown>): boolean {
  const create = exports.create;
  if (typeof create !== "function") return false;
  exports.create = function (this: unknown, ...args: unknown[]) {
    const created: unknown = Reflect.apply(create, this, args);
    try {
      watch(created);
    } catch (_) {
      diag("call.hook", "Messenger's call context changed; calls ring only in the window");
    }
    return created;
  };
  return true;
}

function patchCallNotification(exports: Record<string, unknown>): boolean {
  const original = exports.default;
  if (typeof original !== "function") return false;
  exports.default = function (this: unknown, ...args: unknown[]) {
    const show: unknown = Reflect.apply(original, this, args);
    if (typeof show !== "function") return show;
    return function (this: unknown, ...shown: unknown[]) {
      // Chatpane's own alert announces this call.
      return context ? undefined : Reflect.apply(show, this, shown);
    };
  };
  return true;
}

/**
 * Whether Messenger's ringtone stays silent right now. Only where Chatpane
 * follows the call itself: elsewhere the ringtone is all a call has.
 *
 * Messenger's Do Not Disturb counts as off until it has been read. Silent is
 * the default, so a state that cannot be read must not take the ringtone
 * from every call.
 */
export function ringtoneSilenced(): boolean {
  const settings = window.__CHATPANE_SETTINGS__;
  return (
    context !== null &&
    settings?.calls_while_muted !== "ring" &&
    notificationsGloballyMuted(settings)
  );
}

/** Whether a call rings here now, or stopped ringing a moment ago. */
export function callRangJustNow(): boolean {
  return tracker.rangWithin(CALL_ENTRY_GRACE_MS, Date.now());
}

/** Wrap Facebook's module registration for the call modules. */
export function interceptCallModules(define: Define): Define {
  if (!engineSupportsCalls(window)) return define;
  // Only WebKit's way of encrypting call media sits behind the gate (#355).
  const gated = chatpaneMediaPlatform === "macos";
  return new Proxy(define, {
    apply(target, thisArg, args: unknown[]) {
      const factory = args[2];
      if (typeof factory === "function") {
        if (args[0] === PRE_CALL_MODULE) {
          args[2] = wrapFactoryExports(factory as Factory, patchPreCallContext);
        } else if (args[0] === CALL_NOTIFICATION_MODULE) {
          args[2] = wrapFactoryExports(factory as Factory, patchCallNotification);
        } else if (gated && args[0] === GATE_MODULE) {
          args[2] = wrapFactoryExports(factory as Factory, (exports) =>
            openCallEncryptionGate(exports, (own) => diag("call.encryption-gate", own)),
          );
        }
      }
      return Reflect.apply(target, thisArg, args);
    },
  });
}

/** Answer or decline the ringing call; native evals this from its alert. */
export function initIncomingCalls() {
  window.__chatpaneCallAction = (ringId, action) => {
    const model = context?.callInviteModel;
    try {
      const ring = ringingInvite(model?.getCurrentInvite());
      if (!model || ring?.ringId !== ringId) return false;
      if (action === "decline") {
        model.decline("IgnoreCall");
        return true;
      }
      // A room's invite is answered in Messenger's own dialog, which native
      // has just brought forward.
      if (!ring.thread) return false;
      // What Messenger's own Answer button runs: it opens the call window.
      const calls = pageRequire()?.("ZenonPreCallHookBuilderHelper") as {
        acceptCall(context: CallContext, hideE2eeAttributions: boolean): Promise<unknown>;
      };
      calls
        .acceptCall(context!, false)
        .catch(() => diag("call.answer", "Messenger could not answer the call"));
      return true;
    } catch (_) {
      diag("call.action", `incoming-call ${action === "decline" ? "decline" : "answer"} failed`);
      return false;
    }
  };
}
