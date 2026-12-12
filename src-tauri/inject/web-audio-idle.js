/*
 * GENERATED FILE — DO NOT EDIT.
 * Source: inject/src/web-audio-idle.ts (bundled by inject/build.ts via `bun run build:inject`).
 */
"use strict";
(() => {
  var __defProp = Object.defineProperty;
  var __defNormalProp = (obj, key, value) => key in obj ? __defProp(obj, key, { enumerable: true, configurable: true, writable: true, value }) : obj[key] = value;
  var __publicField = (obj, key, value) => __defNormalProp(obj, typeof key !== "symbol" ? key + "" : key, value);

  // inject/src/native-timers.ts
  var page = window;
  var setTimeout = page.setTimeout.bind(page);
  var clearTimeout = page.clearTimeout.bind(page);
  var setInterval = page.setInterval.bind(page);
  var clearInterval = page.clearInterval.bind(page);

  // inject/src/messenger/lib/web-audio-idle.ts
  var WEB_AUDIO_IDLE_MS = 5e3;
  var WEB_AUDIO_PING_PONG_WINDOW_MS = 2e3;
  var trustedAudioFrameHost = (host) => host === "facebook.com" || host.endsWith(".facebook.com") || host === "messenger.com" || host.endsWith(".messenger.com") || host === "fbsbx.com" || host.endsWith(".fbsbx.com");
  function isTrustedWebAudioFrameOrigin(origin) {
    try {
      const url = new URL(origin);
      return url.protocol === "https:" && trustedAudioFrameHost(url.hostname.toLowerCase());
    } catch (_) {
      return false;
    }
  }
  function firstAccessibleAncestorHost(start) {
    const seen = /* @__PURE__ */ new Set();
    let ancestor = start;
    while (!seen.has(ancestor)) {
      seen.add(ancestor);
      try {
        if (ancestor.location.hostname) return ancestor.location.hostname;
        if (ancestor.parent === ancestor) return "";
        ancestor = ancestor.parent;
      } catch (_) {
        return "";
      }
    }
    return "";
  }
  var safeDiagnosticCount = (value) => Number.isFinite(value) ? Math.min(Number.MAX_SAFE_INTEGER, Math.max(0, Math.trunc(value))) : 0;
  var AUDIO_CONTEXT_STATES = /* @__PURE__ */ new Set(["closed", "interrupted", "running", "suspended"]);
  function formatWebAudioDiagnostic(diagnostic) {
    switch (diagnostic.type) {
      case "stats": {
        const states = diagnostic.states.filter((state) => AUDIO_CONTEXT_STATES.has(state)).join(",");
        return {
          key: "web-audio.stats",
          message: `suspends=${safeDiagnosticCount(diagnostic.suspends)} pageResumes=${safeDiagnosticCount(diagnostic.pageResumes)} state=${states}`
        };
      }
      case "resume-rejected":
        return {
          key: "web-audio.idle",
          message: "resume rejected; leaving the context alone"
        };
      case "initialization-failed":
        return {
          key: "init.web-audio-idle",
          message: "initialization failed"
        };
    }
  }
  var WebAudioIdleGate = class {
    constructor(_createdAt, idleMs = WEB_AUDIO_IDLE_MS) {
      __publicField(this, "idleMs", idleMs);
      __publicField(this, "holds", 0);
      __publicField(this, "inCall", false);
      __publicField(this, "lastActivityAt");
      __publicField(this, "lastAutoSuspendAt", Number.NEGATIVE_INFINITY);
      __publicField(this, "pingPongs", 0);
      __publicField(this, "givenUp", false);
      __publicField(this, "pageSuspended", false);
      __publicField(this, "weSuspended", false);
      __publicField(this, "closed", false);
      this.lastActivityAt = Number.NEGATIVE_INFINITY;
    }
    /** Something touched the graph; keep the context awake for the grace window. */
    activity(now) {
      if (now > this.lastActivityAt) this.lastActivityAt = now;
    }
    /** Keep the context awake until the returned release runs (idempotent). */
    hold(now) {
      this.activity(now);
      this.holds += 1;
      let released = false;
      return () => {
        if (released) return;
        released = true;
        this.holds = Math.max(0, this.holds - 1);
      };
    }
    setInCall(inCall) {
      this.inCall = inCall;
    }
    /** The page called resume() itself. */
    pageResumed(now) {
      this.pageSuspended = false;
      this.weSuspended = false;
      if (now - this.lastAutoSuspendAt < WEB_AUDIO_PING_PONG_WINDOW_MS) {
        this.pingPongs += 1;
      } else {
        this.pingPongs = 0;
      }
      this.activity(now);
    }
    /** How many times the page re-resumed right after an automatic suspend. */
    fights() {
      return this.pingPongs;
    }
    /** The page called suspend() itself; never auto-resume over it. */
    pageSuspendedContext() {
      this.pageSuspended = true;
    }
    pageClosedContext() {
      this.closed = true;
    }
    /** Record that the caller just suspended the context on the gate's verdict. */
    autoSuspended(now) {
      this.lastAutoSuspendAt = now;
      this.weSuspended = true;
    }
    /** True when the current suspended state was produced by this gate. */
    autoSuspendedByUs() {
      return this.weSuspended;
    }
    /** The gate's own resume took effect; a later suspend is not ours to undo. */
    autoResumed() {
      this.weSuspended = false;
    }
    /** Stop intervening; the page keeps full control from now on. */
    giveUp() {
      this.givenUp = true;
    }
    /** False once the gate should no longer touch the context at all. */
    active() {
      return !this.givenUp && !this.closed;
    }
    /** Whether the page itself has suspended the context. */
    isPageSuspended() {
      return this.pageSuspended;
    }
    wantsRunning(now) {
      if (this.closed || this.pageSuspended) return false;
      return this.holds > 0 || this.inCall || now - this.lastActivityAt < this.idleMs;
    }
    /**
     * When the grace window ends, if that is what currently keeps the context
     * awake; null when it should not run, or when a hold or call keeps it awake
     * (those release through their own events).
     */
    nextIdleAt(now) {
      if (!this.wantsRunning(now) || this.holds > 0 || this.inCall) return null;
      return this.lastActivityAt + this.idleMs;
    }
  };

  // inject/src/messenger/features/web-audio-idle.ts
  var mediaRef = (target) => typeof WeakRef === "function" ? new WeakRef(target) : { deref: () => target };
  var CALL_STATE_MESSAGE = "chatpane:web-audio-call-state:v1";
  var CALL_STATE_REQUEST = "chatpane:web-audio-call-state-request:v1";
  var CALL_STATE_RELEASE = "chatpane:web-audio-call-state-release:v1";
  function initWebAudioIdle(report) {
    const NativeAudioContext = window.AudioContext;
    if (typeof NativeAudioContext !== "function") return;
    const proto = NativeAudioContext.prototype;
    const originalResume = proto.resume;
    const originalSuspend = proto.suspend;
    const originalClose = proto.close;
    const entries = /* @__PURE__ */ new WeakMap();
    const live = /* @__PURE__ */ new Set();
    const liveRefs = /* @__PURE__ */ new WeakMap();
    const now = () => performance.now();
    let suspends = 0;
    let resumes = 0;
    let statsTimer;
    const derefContext = (ref) => typeof WeakRef === "function" && ref instanceof WeakRef ? ref.deref() : ref;
    const stopStatsTimerIfEmpty = () => {
      if (live.size === 0 && statsTimer !== void 0) {
        clearInterval(statsTimer);
        statsTimer = void 0;
      }
    };
    const pruneSources = (entry, closing = false) => {
      for (const [cleanup, target] of entry.sources) {
        if (!closing && target.deref()) continue;
        entry.sources.delete(cleanup);
        try {
          cleanup();
        } catch (_) {
        }
      }
    };
    const untrack = (ctx) => {
      const entry = entries.get(ctx);
      if (entry) {
        entries.delete(ctx);
        entry.gate.pageClosedContext();
        clearTimeout(entry.timer);
        ctx.removeEventListener("statechange", entry.onStateChange);
        pruneSources(entry, true);
      }
      const ref = liveRefs.get(ctx);
      if (ref) {
        live.delete(ref);
        liveRefs.delete(ctx);
      }
      stopStatsTimerIfEmpty();
    };
    const liveContexts = () => {
      const active = [];
      for (const ref of [...live]) {
        const ctx = derefContext(ref);
        if (!ctx || ctx.state === "closed") {
          live.delete(ref);
          if (ctx) untrack(ctx);
          continue;
        }
        active.push(ctx);
      }
      stopStatsTimerIfEmpty();
      return active;
    };
    const isClosedWindow = (win) => {
      try {
        return win.closed === true;
      } catch (_) {
        return true;
      }
    };
    const isDirectChild = (source) => {
      for (let index = 0; index < window.frames.length; index += 1) {
        if (window.frames[index] === source) return true;
      }
      return false;
    };
    const childOrigins = /* @__PURE__ */ new Map();
    const pruneChildOrigins = () => {
      for (const child of [...childOrigins.keys()]) {
        if (isClosedWindow(child) || !isDirectChild(child)) {
          childOrigins.delete(child);
        }
      }
    };
    const ensureStatsTimer = () => {
      if (statsTimer !== void 0 || live.size === 0) return;
      statsTimer = setInterval(() => {
        const contexts = liveContexts();
        for (const ctx of contexts) {
          const entry = entries.get(ctx);
          if (entry) pruneSources(entry);
        }
        pruneChildOrigins();
        if (suspends || resumes) {
          report({
            type: "stats",
            suspends,
            pageResumes: resumes,
            states: contexts.map((context) => context.state)
          });
          suspends = 0;
          resumes = 0;
        }
        stopStatsTimerIfEmpty();
      }, 6e4);
    };
    const sync = (ctx) => {
      const entry = entries.get(ctx);
      if (!entry) return;
      if (ctx.state === "closed") {
        untrack(ctx);
        return;
      }
      clearTimeout(entry.timer);
      entry.timer = void 0;
      const { gate } = entry;
      if (!gate.active()) return;
      const at = now();
      if (gate.wantsRunning(at)) {
        if (ctx.state === "suspended" && !gate.isPageSuspended() && gate.autoSuspendedByUs()) {
          originalResume.call(ctx).then(
            () => gate.autoResumed(),
            () => {
              gate.giveUp();
              report({ type: "resume-rejected" });
            }
          );
        }
        const idleAt = gate.nextIdleAt(at);
        if (idleAt !== null) {
          entry.timer = setTimeout(() => sync(ctx), Math.max(0, idleAt - at) + 1);
        }
      } else if (ctx.state === "running") {
        suspends += 1;
        gate.autoSuspended(at);
        originalSuspend.call(ctx).catch(() => {
        });
      }
    };
    const track = (ctx) => {
      if (entries.has(ctx) || ctx.state === "closed") return;
      const gate = new WebAudioIdleGate(now());
      const onStateChange = () => sync(ctx);
      entries.set(ctx, { gate, timer: void 0, onStateChange, sources: /* @__PURE__ */ new Map() });
      const ref = typeof WeakRef === "function" ? new WeakRef(ctx) : ctx;
      live.add(ref);
      liveRefs.set(ctx, ref);
      ensureStatsTimer();
      ctx.addEventListener("statechange", onStateChange);
      gate.setInCall(window.__chatpaneInCall === true);
      sync(ctx);
    };
    const gateOf = (ctx) => entries.get(ctx)?.gate;
    const touch = (ctx) => {
      const gate = gateOf(ctx);
      if (!gate) return;
      gate.activity(now());
      sync(ctx);
    };
    const hold = (ctx) => {
      const gate = gateOf(ctx);
      if (!gate) return () => {
      };
      const release = gate.hold(now());
      sync(ctx);
      return () => {
        release();
        sync(ctx);
      };
    };
    const wrapConstructor = (Ctor) => new Proxy(Ctor, {
      construct(target, args, newTarget) {
        const ctx = Reflect.construct(target, args, newTarget);
        track(ctx);
        return ctx;
      }
    });
    const Wrapped = wrapConstructor(NativeAudioContext);
    window.AudioContext = Wrapped;
    const legacy = window;
    if (legacy.webkitAudioContext) {
      legacy.webkitAudioContext = legacy.webkitAudioContext === NativeAudioContext ? Wrapped : wrapConstructor(legacy.webkitAudioContext);
    }
    proto.resume = function() {
      const gate = gateOf(this);
      if (gate) {
        resumes += 1;
        gate.pageResumed(now());
      }
      const result = originalResume.call(this);
      sync(this);
      return result;
    };
    proto.suspend = function() {
      const entry = entries.get(this);
      if (entry) {
        entry.gate.pageSuspendedContext();
        clearTimeout(entry.timer);
        entry.timer = void 0;
      }
      return originalSuspend.call(this);
    };
    proto.close = function() {
      untrack(this);
      return originalClose.call(this);
    };
    const wrapStart = (target) => {
      const originalStart = target.prototype.start;
      target.prototype.start = function(...args) {
        const release = hold(this.context);
        this.addEventListener("ended", release, { once: true });
        try {
          originalStart.apply(this, args);
        } catch (error) {
          release();
          throw error;
        }
      };
    };
    if (typeof AudioScheduledSourceNode === "function") wrapStart(AudioScheduledSourceNode);
    if (typeof AudioBufferSourceNode === "function") wrapStart(AudioBufferSourceNode);
    const holdWhilePlaying = (ctx, element) => {
      const entry = entries.get(ctx);
      if (!entry?.gate.active()) return;
      const ref = mediaRef(element);
      let targetCtx = ctx;
      let release;
      const playing = () => {
        if (targetCtx && !release) release = hold(targetCtx);
      };
      const stopped = () => {
        release?.();
        release = void 0;
      };
      element.addEventListener("playing", playing);
      element.addEventListener("play", playing);
      element.addEventListener("pause", stopped);
      element.addEventListener("ended", stopped);
      element.addEventListener("emptied", stopped);
      entry.sources.set(() => {
        targetCtx = null;
        stopped();
        const target = ref.deref();
        target?.removeEventListener("playing", playing);
        target?.removeEventListener("play", playing);
        target?.removeEventListener("pause", stopped);
        target?.removeEventListener("ended", stopped);
        target?.removeEventListener("emptied", stopped);
      }, ref);
      if (!element.paused && !element.ended) playing();
      else touch(ctx);
    };
    const stopTrackers = /* @__PURE__ */ new WeakMap();
    const watchStop = (track2, watcher) => {
      let tracker = stopTrackers.get(track2);
      if (!tracker) {
        const originalStop = track2.stop;
        const watchers = /* @__PURE__ */ new Set();
        const wrapped = () => {
          try {
            originalStop.call(track2);
          } finally {
            for (const notify of [...watchers]) notify();
          }
        };
        tracker = { original: Object.getOwnPropertyDescriptor(track2, "stop"), watchers, wrapped };
        stopTrackers.set(track2, tracker);
        track2.stop = wrapped;
      }
      const current = tracker;
      current.watchers.add(watcher);
      return () => {
        current.watchers.delete(watcher);
        if (current.watchers.size > 0) return;
        stopTrackers.delete(track2);
        if (track2.stop !== current.wrapped) return;
        if (current.original) Object.defineProperty(track2, "stop", current.original);
        else delete track2.stop;
      };
    };
    const holdWhileLive = (ctx, stream) => {
      const entry = entries.get(ctx);
      if (!entry?.gate.active()) return;
      let targetCtx = ctx;
      const ref = mediaRef(stream);
      let release;
      const reevaluate = () => {
        const targetStream = ref.deref();
        if (!targetCtx || !targetStream) return;
        const hasLive = targetStream.getAudioTracks().some((track2) => track2.readyState === "live");
        if (hasLive) {
          if (!release) release = hold(targetCtx);
        } else {
          release?.();
          release = void 0;
        }
      };
      const watchedTracks = /* @__PURE__ */ new Map();
      const watchTrack = (track2) => {
        if (watchedTracks.has(track2) || track2.readyState === "ended") return;
        let active = true;
        const detach = () => {
          if (!active) return;
          active = false;
          watchedTracks.delete(track2);
          track2.removeEventListener("ended", onEnded);
          unwatchStop();
        };
        const onEnded = () => {
          detach();
          reevaluate();
        };
        const unwatchStop = watchStop(track2, onEnded);
        watchedTracks.set(track2, detach);
        track2.addEventListener("ended", onEnded, { once: true });
      };
      const onAddTrack = (event) => {
        if (event.track.kind === "audio") watchTrack(event.track);
        reevaluate();
      };
      const onRemoveTrack = (event) => {
        watchedTracks.get(event.track)?.();
        reevaluate();
      };
      for (const track2 of stream.getAudioTracks()) watchTrack(track2);
      stream.addEventListener("addtrack", onAddTrack);
      stream.addEventListener("removetrack", onRemoveTrack);
      entry.sources.set(() => {
        targetCtx = null;
        release?.();
        release = void 0;
        const target = ref.deref();
        target?.removeEventListener("addtrack", onAddTrack);
        target?.removeEventListener("removetrack", onRemoveTrack);
        for (const detach of [...watchedTracks.values()]) detach();
        watchedTracks.clear();
      }, ref);
      reevaluate();
      touch(ctx);
    };
    const originalCreateMediaElementSource = proto.createMediaElementSource;
    proto.createMediaElementSource = function(element) {
      const node = originalCreateMediaElementSource.call(this, element);
      holdWhilePlaying(this, element);
      return node;
    };
    const originalCreateMediaStreamSource = proto.createMediaStreamSource;
    proto.createMediaStreamSource = function(stream) {
      const node = originalCreateMediaStreamSource.call(this, stream);
      holdWhileLive(this, stream);
      return node;
    };
    const wrapNodeConstructor = (name, onConstruct) => {
      const globals = window;
      const Ctor = globals[name];
      if (typeof Ctor !== "function") return;
      globals[name] = new Proxy(Ctor, {
        construct(target, args, newTarget) {
          const node = Reflect.construct(target, args, newTarget);
          onConstruct(node.context, node);
          return node;
        }
      });
    };
    wrapNodeConstructor(
      "MediaElementAudioSourceNode",
      (ctx, n) => holdWhilePlaying(ctx, n.mediaElement)
    );
    wrapNodeConstructor(
      "MediaStreamAudioSourceNode",
      (ctx, n) => holdWhileLive(ctx, n.mediaStream)
    );
    wrapNodeConstructor(
      "MediaStreamAudioDestinationNode",
      (ctx) => touch(ctx)
    );
    wrapNodeConstructor("AudioWorkletNode", (ctx) => touch(ctx));
    const originalCreateMediaStreamDestination = proto.createMediaStreamDestination;
    if (typeof originalCreateMediaStreamDestination === "function") {
      proto.createMediaStreamDestination = function() {
        touch(this);
        return originalCreateMediaStreamDestination.call(this);
      };
    }
    if (typeof BaseAudioContext === "function") {
      const baseProto = BaseAudioContext.prototype;
      const originalCreateScriptProcessor = baseProto.createScriptProcessor;
      if (typeof originalCreateScriptProcessor === "function") {
        baseProto.createScriptProcessor = function(...args) {
          touch(this);
          return originalCreateScriptProcessor.apply(this, args);
        };
      }
    }
    const applyCallState = (inCall) => {
      for (const ctx of liveContexts()) {
        gateOf(ctx)?.setInCall(inCall);
        sync(ctx);
      }
    };
    const postCallState = (target, targetOrigin, inCall) => {
      try {
        target.postMessage({ type: CALL_STATE_MESSAGE, inCall }, targetOrigin);
      } catch (_) {
      }
    };
    const postCallStateToChildren = (inCall) => {
      for (const [child, origin] of [...childOrigins]) {
        if (!isClosedWindow(child) && isDirectChild(child)) postCallState(child, origin, inCall);
        else childOrigins.delete(child);
      }
    };
    window.addEventListener("chatpane:protection-change", () => {
      const inCall = window.__chatpaneInCall === true;
      applyCallState(inCall);
      postCallStateToChildren(inCall);
    });
    window.addEventListener("message", (event) => {
      const data = event.data;
      if (data?.type === CALL_STATE_RELEASE && event.source !== null && childOrigins.get(event.source) === event.origin) {
        childOrigins.delete(event.source);
        pruneChildOrigins();
        return;
      }
      if (data?.type === CALL_STATE_REQUEST && isDirectChild(event.source) && isTrustedWebAudioFrameOrigin(event.origin)) {
        pruneChildOrigins();
        const child = event.source;
        if (!isClosedWindow(child)) {
          childOrigins.set(child, event.origin);
          postCallState(child, event.origin, window.__chatpaneInCall === true);
        }
        return;
      }
      if (window.parent === window || event.source !== window.parent || !isTrustedWebAudioFrameOrigin(event.origin) || data?.type !== CALL_STATE_MESSAGE || typeof data.inCall !== "boolean") {
        return;
      }
      window.__chatpaneInCall = data.inCall;
      applyCallState(data.inCall);
      postCallStateToChildren(data.inCall);
    });
    if (window.parent !== window) {
      const requestCallState = () => {
        window.parent.postMessage({ type: CALL_STATE_REQUEST }, "*");
      };
      requestCallState();
      window.addEventListener("pagehide", () => {
        window.parent.postMessage({ type: CALL_STATE_RELEASE }, "*");
      });
      window.addEventListener("pageshow", (event) => {
        if (event.persisted) requestCallState();
      });
    }
  }

  // inject/src/web-audio-idle.ts
  var normalizeHost = (host) => host.toLowerCase().replace(/^www\./, "");
  var isMessengerHost = (host) => host === "facebook.com" || host.endsWith(".facebook.com") || host === "messenger.com" || host.endsWith(".messenger.com");
  var isFbsbxHost = (host) => host === "fbsbx.com" || host.endsWith(".fbsbx.com");
  var chatpaneHost = normalizeHost(location.hostname);
  var chatpaneAncestorHost = window.parent === window ? "" : normalizeHost(firstAccessibleAncestorHost(window.parent));
  var isMessengerFrame = isMessengerHost(chatpaneHost) || !chatpaneHost && isMessengerHost(chatpaneAncestorHost);
  var isAudioOnlyFrame = isFbsbxHost(chatpaneHost) || !chatpaneHost && isFbsbxHost(chatpaneAncestorHost);
  if (isMessengerFrame || isAudioOnlyFrame) {
    const report = (() => {
      if (window.top !== window.self) return (_diagnostic) => {
      };
      const lastSent = /* @__PURE__ */ new Map();
      return (diagnostic) => {
        try {
          const { key, message } = formatWebAudioDiagnostic(diagnostic);
          const now = Date.now();
          if (now - (lastSent.get(key) ?? 0) < 3e4) return;
          lastSent.set(key, now);
          window.__TAURI_INTERNALS__?.invoke("plugin:event|emit", {
            event: "chatpane:diag",
            payload: { key, msg: message }
          })?.catch?.(() => {
          });
        } catch (_) {
        }
      };
    })();
    try {
      initWebAudioIdle(report);
    } catch (_) {
      report({ type: "initialization-failed" });
    }
  }
})();
