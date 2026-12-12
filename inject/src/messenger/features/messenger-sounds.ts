/* --------------------- Messenger's in-page sounds ---------------------- */
// Messenger plays its short sounds (a new message, a sent like) from <audio>
// elements through `SoundPlayer.play`. WebKit offers any media element that
// has played as the system's Now Playing (macOS Control Center and media keys,
// MPRIS on Linux): "Messenger | Facebook" with a play button, left there after
// every message sound. Those one-shot sounds play through Web Audio instead,
// which is not offered; when that fails the element plays as before. Looping
// sounds (a call's ringtone) and other media keep using native playback.
// Once the page has had a user gesture, WebKit also offers a loaded, unmuted
// <audio> that never played, as soon as anything else starts playback (tested
// on macOS 27), so SoundPlayer's elements stay muted while Web Audio plays
// their sound, and are unmuted whenever they play themselves.
//
// Messenger's new-message sound (`MWLSChatPopperCommon.playChatTabSound`)
// never plays: Chatpane's own message sound replaces it (see
// lib/messenger-sounds.ts).
//
// A stopped ringtone stays the system's Now Playing item, so a Bluetooth
// headset's resume-after-call (or a media key) replays it natively, with
// Messenger's `loop` still set: it rang until reload. A Messenger sound that
// starts without the page's own play() is paused again.
/*! Includes code adapted from fMess (https://github.com/toanbku/fmess).
 *
 * MIT License
 *
 * Copyright (c) 2026 fMess contributors
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */
import { diag, invoke } from "../bridge";
import { playsMessageSound } from "../lib/messenger-sounds";
import { notificationsGloballyMuted } from "../lib/mute";
import {
  isOldNews,
  messageThreadId,
  messengerMillis,
  serverNowMs,
  wrapFactoryExports,
} from "../lib/page-notifications";

type Define = (...args: unknown[]) => unknown;
type Factory = (...args: unknown[]) => unknown;

const SOUND_PLAYER_MODULE = "SoundPlayer";
const CHAT_POPPER_COMMON_MODULE = "MWLSChatPopperCommon";
// A context the page may not start yet would wait for a gesture forever.
const RESUME_WAIT_MS = 1000;

const pageLoad = () => (window as unknown as { require?: unknown }).require;

/* ---- Web Audio playback ---- */

// While above zero, an <audio> element's play() comes from SoundPlayer.
let soundPlayerCalls = 0;
// A native notification this soon after the in-front message sound is silent.
const MESSAGE_SOUND_RING_MS = 5000;
let messageSound: {
  thread: string;
  /** Messenger's id for the message, when it had one. */
  messageId: string;
  at: number;
} | null = null;

/**
 * Chatpane's in-front message sound just played for this message, so its
 * native notification shouldn't ring too: a message rings once. A
 * notification that names its message matches by id; one that doesn't (the
 * row fallback) matches the conversation, and only once, so a later message
 * there rings.
 */
export function messageSoundJustPlayed(thread: string | null, messageId = ""): boolean {
  const sound = messageSound;
  if (!sound || Date.now() - sound.at >= MESSAGE_SOUND_RING_MS) return false;
  if (messageId) return sound.messageId === messageId;
  if (thread === null || sound.thread !== thread) return false;
  messageSound = null;
  return true;
}
let context: AudioContext | null = null;
let sounding = 0;
const buffers = new Map<string, Promise<AudioBuffer>>();
const sources = new WeakMap<HTMLMediaElement, Set<AudioBufferSourceNode>>();
// Pauses per element, so a pause stops a sound that is still loading.
const pauses = new WeakMap<HTMLMediaElement, number>();
const pausesOf = (element: HTMLMediaElement) => pauses.get(element) ?? 0;
// SoundPlayer elements Chatpane muted (see the header).
const quieted = new WeakSet<HTMLMediaElement>();
const quiet = (element: HTMLMediaElement) => {
  if (element.muted) return;
  element.muted = true;
  quieted.add(element);
};
const unquiet = (element: HTMLMediaElement) => {
  if (quieted.delete(element)) element.muted = false;
};

function decoded(audio: AudioContext, src: string): Promise<AudioBuffer> {
  let buffer = buffers.get(src);
  if (!buffer) {
    buffer = fetch(src)
      .then((response) =>
        response.ok ? response.arrayBuffer() : Promise.reject(new Error(`HTTP ${response.status}`)),
      )
      .then((data) => audio.decodeAudioData(data));
    buffers.set(src, buffer);
    buffer.catch(() => buffers.delete(src));
  }
  return buffer;
}

/**
 * Plays the element's sound through Web Audio. Resolves once it has started
 * (or a pause cancelled it); rejects when Web Audio can't play it. The
 * context sleeps between sounds, so it holds no audio route while idle
 * (#232); Chatpane's Web Audio idle gate also tracks it.
 */
async function playThroughWebAudio(element: HTMLMediaElement): Promise<void> {
  const pausesAtStart = pausesOf(element);
  const src = element.currentSrc || element.src;
  const Context = window.AudioContext;
  if (!src || typeof Context !== "function") throw new Error("no Web Audio");
  context ??= new Context();
  const audio = context;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const awake = Promise.race([
    audio.resume(),
    new Promise((resolve) => {
      timer = setTimeout(resolve, RESUME_WAIT_MS);
    }),
  ]).finally(() => clearTimeout(timer));
  const [data] = await Promise.all([decoded(audio, src), awake]);
  if (pausesOf(element) !== pausesAtStart) return;
  if (audio.state !== "running") throw new Error(`audio ${audio.state}`);
  const source = audio.createBufferSource();
  const gain = audio.createGain();
  source.buffer = data;
  gain.gain.value = element.muted && !quieted.has(element) ? 0 : element.volume;
  source.connect(gain).connect(audio.destination);
  let playing = sources.get(element);
  if (!playing) sources.set(element, (playing = new Set()));
  playing.add(source);
  sounding += 1;
  source.onended = () => {
    playing.delete(source);
    sounding -= 1;
    if (sounding === 0) audio.suspend().catch(() => {});
  };
  source.start();
}

let playbackInstalled = false;

// Only SoundPlayer elements are tracked. Null means no page play is active.
const soundRequests = new WeakMap<HTMLMediaElement, Promise<void> | null>();

function trackSound(element: HTMLAudioElement) {
  if (soundRequests.has(element)) return;
  soundRequests.set(element, null);
  // A detached Audio still plays, but its events never reach the document.
  element.addEventListener("play", () => {
    if (soundRequests.get(element) || element.paused) return;
    diag("sound.unrequested", "paused a Messenger sound the system replayed");
    element.pause();
  });
  const clearStopped = () => {
    // A queued pause or ended event can arrive after a new play request.
    if (element.paused) soundRequests.set(element, null);
  };
  element.addEventListener("pause", clearStopped);
  element.addEventListener("ended", clearStopped);
}

/** Route SoundPlayer's one-shot sounds through Web Audio. Idempotent. */
export function installMessengerSoundPlayback() {
  if (playbackInstalled) return;
  playbackInstalled = true;
  const proto = HTMLMediaElement.prototype;
  const nativePlay = proto.play;
  const nativePause = proto.pause;
  const playElement = (element: HTMLMediaElement) => {
    unquiet(element);
    const request = nativePlay.call(element);
    if (soundRequests.has(element)) {
      soundRequests.set(element, request);
      request.catch(() => {
        // A late rejection must not cancel a newer play on the same element.
        if (soundRequests.get(element) === request) soundRequests.set(element, null);
      });
    }
    return request;
  };
  proto.play = function (this: HTMLMediaElement) {
    if (soundPlayerCalls === 0 || !(this instanceof HTMLAudioElement)) return playElement(this);
    trackSound(this);
    if (!this.src || this.loop || this.srcObject) return playElement(this);
    quiet(this);
    // Do Not Disturb, Pause and Mute silence all of Messenger's sounds.
    if (notificationsGloballyMuted(window.__CHATPANE_SETTINGS__)) return Promise.resolve();
    const pausesAtStart = pausesOf(this);
    return playThroughWebAudio(this).catch(() => {
      diag("sound.web-audio", "Web Audio could not play a Messenger sound; using the element");
      if (pausesOf(this) !== pausesAtStart) return undefined;
      return playElement(this);
    });
  };
  proto.pause = function (this: HTMLMediaElement) {
    if (soundRequests.has(this)) soundRequests.set(this, null);
    if (this instanceof HTMLAudioElement) {
      pauses.set(this, pausesOf(this) + 1);
      for (const source of sources.get(this) ?? []) {
        try {
          source.stop();
        } catch (_) {}
      }
    }
    return nativePause.call(this);
  };
}

/* ---- Facebook modules ---- */

/** Mute the <audio> elements SoundPlayer keeps for these URLs (see the header). */
function quietPreloaded(urls: unknown) {
  const paths = new Set<string>();
  for (const url of Array.isArray(urls) ? urls : [urls]) {
    try {
      paths.add(new URL(String(url), location.href).pathname);
    } catch (_) {}
  }
  for (const element of document.querySelectorAll("audio")) {
    try {
      if (!element.loop && paths.has(new URL(element.src).pathname)) quiet(element);
    } catch (_) {}
  }
}

function patchSoundPlayer(exports: Record<string, unknown>): boolean {
  const play = exports.play;
  if (typeof play !== "function") return false;
  const preload = exports.preload;
  if (typeof preload === "function") {
    exports.preload = function (this: unknown, ...args: unknown[]) {
      const result = Reflect.apply(preload, this, args);
      quietPreloaded(args[0]);
      return result;
    };
  }
  exports.play = function (this: unknown, ...args: unknown[]) {
    // A looping sound is a ringtone: SoundPlayer sets `loop` first, so play()
    // leaves it a media element, as Messenger plays it.
    soundPlayerCalls += 1;
    try {
      return Reflect.apply(play, this, args);
    } finally {
      soundPlayerCalls -= 1;
    }
  };
  return true;
}

function patchChatPopperCommon(exports: Record<string, unknown>): boolean {
  if (typeof exports.playChatTabSound !== "function") return false;
  // Messenger's sound never plays; native plays Chatpane's own instead.
  exports.playChatTabSound = (...args: unknown[]) => {
    const load = pageLoad();
    const message = args[0] as { timestampMs?: unknown; messageId?: unknown } | null | undefined;
    const plays = playsMessageSound({
      globallyMuted: notificationsGloballyMuted(window.__CHATPANE_SETTINGS__),
      oldNews: isOldNews(messengerMillis(message?.timestampMs, load), serverNowMs(load), null),
      focused: document.hasFocus(),
    });
    if (!plays) return undefined;
    const thread = messageThreadId(message, load);
    const messageId = typeof message?.messageId === "string" ? message.messageId : "";
    messageSound = thread ? { thread, messageId, at: Date.now() } : null;
    invoke("plugin:event|emit", { event: "chatpane:message-sound", payload: null })?.catch?.(() =>
      diag("sound.message", "chatpane:message-sound emit failed"),
    );
    return undefined;
  };
  return true;
}

/** Wrap Facebook's module registration for the two sound modules. */
export function interceptSoundModules(define: Define): Define {
  return new Proxy(define, {
    apply(target, thisArg, args: unknown[]) {
      const factory = args[2];
      if (typeof factory === "function") {
        if (args[0] === SOUND_PLAYER_MODULE) {
          args[2] = wrapFactoryExports(factory as Factory, patchSoundPlayer);
        } else if (args[0] === CHAT_POPPER_COMMON_MODULE) {
          args[2] = wrapFactoryExports(factory as Factory, patchChatPopperCommon);
        }
      }
      return Reflect.apply(target, thisArg, args);
    },
  });
}
