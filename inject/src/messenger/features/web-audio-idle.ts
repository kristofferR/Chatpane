/* ------------------------- Web Audio idle gate ------------------------ */
// Messenger creates an AudioContext at page load and leaves it running for the
// life of the page. A running context keeps a real-time CoreAudio output
// client rendering silence and, on macOS, holds a Bluetooth audio session:
// while Chatpane is the foreground audio owner that idle session competes with
// other apps for the route (hijacking playback) and can trip a HAL overload
// that stalls the shared output device, silencing Bluetooth headphones (#232 —
// the foreground failure, separate from the hidden-window suspend/resume flip
// that background_throttling already handles). Keep the context suspended
// unless something can actually produce sound: a scheduled source that has
// started and not ended, a playing media element, a live MediaStream input, an
// active call, or a short grace after any of those. Everything goes through the
// original methods captured here, so the page's own suspend()/resume() stay
// distinguishable and are respected.
import {
  isTrustedWebAudioFrameOrigin,
  type WebAudioDiagnostic,
  WebAudioIdleGate,
} from "../lib/web-audio-idle";

interface Entry {
  gate: WebAudioIdleGate;
  timer: number | undefined;
  onStateChange: () => void;
  sources: Map<() => void, { deref(): object | undefined }>;
}

// A context can outlive many elements and streams. Keep only a weak reference
// in its cleanup callbacks where supported, just as for the contexts themselves.
const mediaRef = <T extends object>(target: T) =>
  typeof WeakRef === "function" ? new WeakRef(target) : { deref: () => target };

type AudioContextCtor = typeof AudioContext;
type Reporter = (diagnostic: WebAudioDiagnostic) => void;
const CALL_STATE_MESSAGE = "chatpane:web-audio-call-state:v1";
const CALL_STATE_REQUEST = "chatpane:web-audio-call-state-request:v1";
const CALL_STATE_RELEASE = "chatpane:web-audio-call-state-release:v1";

export function initWebAudioIdle(report: Reporter) {
  const NativeAudioContext = window.AudioContext;
  if (typeof NativeAudioContext !== "function") return;

  const proto = NativeAudioContext.prototype;
  const originalResume = proto.resume;
  const originalSuspend = proto.suspend;
  const originalClose = proto.close;
  const entries = new WeakMap<BaseAudioContext, Entry>();
  // Weak refs where supported so dropped contexts can be collected even if the
  // page forgets to call close(); closed contexts are pruned on transition and scan.
  type LiveRef = WeakRef<AudioContext> | AudioContext;
  const live = new Set<LiveRef>();
  const liveRefs = new WeakMap<AudioContext, LiveRef>();
  const now = () => performance.now();
  // Aggregate counters — one diag line a minute instead of per-event spam.
  let suspends = 0;
  let resumes = 0;
  let statsTimer: number | undefined;

  const derefContext = (ref: LiveRef): AudioContext | undefined =>
    typeof WeakRef === "function" && ref instanceof WeakRef ? ref.deref() : (ref as AudioContext);

  const stopStatsTimerIfEmpty = () => {
    if (live.size === 0 && statsTimer !== undefined) {
      window.clearInterval(statsTimer);
      statsTimer = undefined;
    }
  };

  const pruneSources = (entry: Entry, closing = false) => {
    for (const [cleanup, target] of entry.sources) {
      if (!closing && target.deref()) continue;
      entry.sources.delete(cleanup);
      try {
        cleanup();
      } catch (_) {}
    }
  };

  const untrack = (ctx: AudioContext) => {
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

  const liveContexts = (): AudioContext[] => {
    const active: AudioContext[] = [];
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

  const isClosedWindow = (win: Window) => {
    try {
      return win.closed === true;
    } catch (_) {
      return true;
    }
  };
  const isDirectChild = (source: MessageEventSource | null) => {
    for (let index = 0; index < window.frames.length; index += 1) {
      if (window.frames[index] === source) return true;
    }
    return false;
  };
  const childOrigins = new Map<Window, string>();
  const pruneChildOrigins = () => {
    for (const child of [...childOrigins.keys()]) {
      if (isClosedWindow(child) || !isDirectChild(child)) {
        childOrigins.delete(child);
      }
    }
  };

  // Start the 60s stats timer lazily so audio-less subframes create zero timers.
  const ensureStatsTimer = () => {
    if (statsTimer !== undefined || live.size === 0) return;
    statsTimer = window.setInterval(() => {
      const contexts = liveContexts();
      // Release holds and track watchers even when a discarded target never
      // dispatched a final pause or ended event.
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
          states: contexts.map((context) => context.state),
        });
        suspends = 0;
        resumes = 0;
      }
      stopStatsTimerIfEmpty();
    }, 60_000);
  };

  const sync = (ctx: AudioContext) => {
    const entry = entries.get(ctx);
    if (!entry) return;
    if (ctx.state === "closed") {
      untrack(ctx);
      return;
    }
    clearTimeout(entry.timer);
    entry.timer = undefined;
    const { gate } = entry;
    if (!gate.active()) return;
    const at = now();
    if (gate.wantsRunning(at)) {
      // Only ever undo OUR OWN suspend. A context the page left suspended is
      // the page's business — resuming it would start audio nobody asked for.
      if (ctx.state === "suspended" && !gate.isPageSuspended() && gate.autoSuspendedByUs()) {
        originalResume.call(ctx).then(
          () => gate.autoResumed(),
          () => {
            // WebKit refused (autoplay policy or interruption); leave the page
            // in control rather than risk swallowing sound later.
            gate.giveUp();
            report({ type: "resume-rejected" });
          },
        );
      }
      const idleAt = gate.nextIdleAt(at);
      if (idleAt !== null) {
        entry.timer = window.setTimeout(() => sync(ctx), Math.max(0, idleAt - at) + 1);
      }
    } else if (ctx.state === "running") {
      suspends += 1;
      gate.autoSuspended(at);
      originalSuspend.call(ctx).catch(() => {});
    }
  };

  const track = (ctx: AudioContext) => {
    if (entries.has(ctx) || ctx.state === "closed") return;
    const gate = new WebAudioIdleGate(now());
    const onStateChange = () => sync(ctx);
    entries.set(ctx, { gate, timer: undefined, onStateChange, sources: new Map() });
    const ref: LiveRef = typeof WeakRef === "function" ? new WeakRef(ctx) : ctx;
    live.add(ref);
    liveRefs.set(ctx, ref);
    ensureStatsTimer();
    // WebKit can start a context without the page calling resume() (autoplay
    // policy, or a gesture-driven internal start), and that transition is the
    // moment it registers a route-eligible audio session. Without this listener
    // the gate would never re-evaluate and the context would stay running.
    ctx.addEventListener("statechange", onStateChange);
    // A context created mid-call must not be gated until the call ends.
    gate.setInCall(window.__chatpaneInCall === true);
    sync(ctx);
  };

  const gateOf = (ctx: BaseAudioContext) => entries.get(ctx)?.gate;
  const touch = (ctx: BaseAudioContext) => {
    const gate = gateOf(ctx);
    if (!gate) return;
    gate.activity(now());
    sync(ctx as AudioContext);
  };
  const hold = (ctx: BaseAudioContext) => {
    const gate = gateOf(ctx);
    if (!gate) return () => {};
    const release = gate.hold(now());
    sync(ctx as AudioContext);
    return () => {
      release();
      sync(ctx as AudioContext);
    };
  };

  /* ---- context lifecycle ---- */
  const wrapConstructor = (Ctor: AudioContextCtor) =>
    new Proxy(Ctor, {
      construct(target, args, newTarget) {
        const ctx = Reflect.construct(target, args, newTarget) as AudioContext;
        track(ctx);
        return ctx;
      },
    });
  const Wrapped = wrapConstructor(NativeAudioContext);
  window.AudioContext = Wrapped;
  const legacy = window as unknown as { webkitAudioContext?: AudioContextCtor };
  if (legacy.webkitAudioContext) {
    legacy.webkitAudioContext =
      legacy.webkitAudioContext === NativeAudioContext
        ? Wrapped
        : wrapConstructor(legacy.webkitAudioContext);
  }

  proto.resume = function (this: AudioContext) {
    const gate = gateOf(this);
    if (gate) {
      resumes += 1;
      gate.pageResumed(now());
    }
    const result = originalResume.call(this);
    sync(this);
    return result;
  };
  proto.suspend = function (this: AudioContext) {
    const entry = entries.get(this);
    if (entry) {
      entry.gate.pageSuspendedContext();
      clearTimeout(entry.timer);
      entry.timer = undefined;
    }
    return originalSuspend.call(this);
  };
  proto.close = function (this: AudioContext) {
    untrack(this);
    return originalClose.call(this);
  };

  /* ---- sound producers ---- */
  // Scheduled sources hold from start() until `ended` (which also follows
  // stop(), and never comes for a looping source that is still playing).
  const wrapStart = <T extends AudioScheduledSourceNode>(target: {
    prototype: T & { start: (...args: number[]) => void };
  }) => {
    const originalStart = target.prototype.start;
    target.prototype.start = function (this: T, ...args: number[]) {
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
  // AudioBufferSourceNode.start(when, offset, duration) shadows the base one.
  if (typeof AudioBufferSourceNode === "function") wrapStart(AudioBufferSourceNode);

  // A media element routed through the graph holds while it plays.
  const holdWhilePlaying = (ctx: BaseAudioContext, element: HTMLMediaElement) => {
    const entry = entries.get(ctx);
    if (!entry?.gate.active()) return;
    const ref = mediaRef(element);
    let targetCtx: BaseAudioContext | null = ctx;
    let release: (() => void) | undefined;
    const playing = () => {
      if (targetCtx && !release) release = hold(targetCtx);
    };
    const stopped = () => {
      release?.();
      release = undefined;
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

  // stop() fires no `ended`, so wrap it. Several contexts can share a track:
  // one wrapper per track notifies every watcher, and the track's own stop
  // returns once the last watcher leaves.
  type StopTracker = {
    original: PropertyDescriptor | undefined;
    watchers: Set<() => void>;
    wrapped: () => void;
  };
  const stopTrackers = new WeakMap<MediaStreamTrack, StopTracker>();
  const watchStop = (track: MediaStreamTrack, watcher: () => void) => {
    let tracker = stopTrackers.get(track);
    if (!tracker) {
      const originalStop = track.stop;
      const watchers = new Set<() => void>();
      const wrapped = () => {
        try {
          originalStop.call(track);
        } finally {
          for (const notify of [...watchers]) notify();
        }
      };
      tracker = { original: Object.getOwnPropertyDescriptor(track, "stop"), watchers, wrapped };
      stopTrackers.set(track, tracker);
      track.stop = wrapped;
    }
    const current = tracker;
    current.watchers.add(watcher);
    return () => {
      current.watchers.delete(watcher);
      if (current.watchers.size > 0) return;
      stopTrackers.delete(track);
      // Leave a stop() the page installed after ours alone.
      if (track.stop !== current.wrapped) return;
      if (current.original) Object.defineProperty(track, "stop", current.original);
      else delete (track as { stop?: unknown }).stop;
    };
  };

  // A MediaStream input holds while the stream carries a live audio track.
  const holdWhileLive = (ctx: BaseAudioContext, stream: MediaStream) => {
    const entry = entries.get(ctx);
    if (!entry?.gate.active()) return;
    let targetCtx: BaseAudioContext | null = ctx;
    const ref = mediaRef(stream);
    let release: (() => void) | undefined;
    const reevaluate = () => {
      const targetStream = ref.deref();
      if (!targetCtx || !targetStream) return;
      const hasLive = targetStream.getAudioTracks().some((track) => track.readyState === "live");
      if (hasLive) {
        if (!release) release = hold(targetCtx);
      } else {
        release?.();
        release = undefined;
      }
    };
    // Watch each audio track's `ended` and stop(), until the track ends or
    // leaves the stream, or the context closes.
    const watchedTracks = new Map<MediaStreamTrack, () => void>();
    const watchTrack = (track: MediaStreamTrack) => {
      if (watchedTracks.has(track) || track.readyState === "ended") return;
      let active = true;
      const detach = () => {
        if (!active) return;
        active = false;
        watchedTracks.delete(track);
        track.removeEventListener("ended", onEnded);
        unwatchStop();
      };
      const onEnded = () => {
        detach();
        reevaluate();
      };
      const unwatchStop = watchStop(track, onEnded);
      watchedTracks.set(track, detach);
      track.addEventListener("ended", onEnded, { once: true });
    };
    const onAddTrack = (event: MediaStreamTrackEvent) => {
      if (event.track.kind === "audio") watchTrack(event.track);
      reevaluate();
    };
    const onRemoveTrack = (event: MediaStreamTrackEvent) => {
      watchedTracks.get(event.track)?.();
      reevaluate();
    };
    for (const track of stream.getAudioTracks()) watchTrack(track);
    stream.addEventListener("addtrack", onAddTrack);
    stream.addEventListener("removetrack", onRemoveTrack);
    entry.sources.set(() => {
      targetCtx = null;
      release?.();
      release = undefined;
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
  proto.createMediaElementSource = function (this: AudioContext, element: HTMLMediaElement) {
    const node = originalCreateMediaElementSource.call(this, element);
    holdWhilePlaying(this, element);
    return node;
  };
  const originalCreateMediaStreamSource = proto.createMediaStreamSource;
  proto.createMediaStreamSource = function (this: AudioContext, stream: MediaStream) {
    const node = originalCreateMediaStreamSource.call(this, stream);
    holdWhileLive(this, stream);
    return node;
  };
  const wrapNodeConstructor = <
    C extends new (
      context: AudioContext,
      ...rest: never[]
    ) => AudioNode,
  >(
    name: string,
    onConstruct: (ctx: BaseAudioContext, node: InstanceType<C>) => void,
  ) => {
    const globals = window as unknown as Record<string, C | undefined>;
    const Ctor = globals[name];
    if (typeof Ctor !== "function") return;
    globals[name] = new Proxy(Ctor, {
      construct(target, args, newTarget) {
        const node = Reflect.construct(target, args, newTarget) as InstanceType<C>;
        onConstruct(node.context, node);
        return node;
      },
    });
  };
  wrapNodeConstructor<typeof MediaElementAudioSourceNode>("MediaElementAudioSourceNode", (ctx, n) =>
    holdWhilePlaying(ctx, n.mediaElement),
  );
  wrapNodeConstructor<typeof MediaStreamAudioSourceNode>("MediaStreamAudioSourceNode", (ctx, n) =>
    holdWhileLive(ctx, n.mediaStream),
  );
  // Capture-side and processing nodes exist for calls; the call itself (a
  // live getUserMedia track, see media-permissions) keeps the context awake.
  // Their creation still counts as activity for the grace window.
  wrapNodeConstructor<typeof MediaStreamAudioDestinationNode>(
    "MediaStreamAudioDestinationNode",
    (ctx) => touch(ctx),
  );
  wrapNodeConstructor<typeof AudioWorkletNode>("AudioWorkletNode", (ctx) => touch(ctx));
  const originalCreateMediaStreamDestination = proto.createMediaStreamDestination;
  if (typeof originalCreateMediaStreamDestination === "function") {
    proto.createMediaStreamDestination = function (this: AudioContext) {
      touch(this);
      return originalCreateMediaStreamDestination.call(this);
    };
  }
  if (typeof BaseAudioContext === "function") {
    const baseProto = BaseAudioContext.prototype;
    const originalCreateScriptProcessor = baseProto.createScriptProcessor;
    if (typeof originalCreateScriptProcessor === "function") {
      baseProto.createScriptProcessor = function (
        this: BaseAudioContext,
        ...args: Parameters<typeof originalCreateScriptProcessor>
      ) {
        touch(this);
        return originalCreateScriptProcessor.apply(this, args);
      };
    }
  }

  /* ---- calls ---- */
  const applyCallState = (inCall: boolean) => {
    for (const ctx of liveContexts()) {
      gateOf(ctx)?.setInCall(inCall);
      sync(ctx);
    }
  };
  const postCallState = (target: Window, targetOrigin: string, inCall: boolean) => {
    try {
      target.postMessage({ type: CALL_STATE_MESSAGE, inCall }, targetOrigin);
    } catch (_) {}
  };
  const postCallStateToChildren = (inCall: boolean) => {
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
    const data = event.data as { type?: unknown; inCall?: unknown } | null;
    if (
      data?.type === CALL_STATE_RELEASE &&
      event.source !== null &&
      childOrigins.get(event.source as Window) === event.origin
    ) {
      childOrigins.delete(event.source as Window);
      pruneChildOrigins();
      return;
    }
    if (
      data?.type === CALL_STATE_REQUEST &&
      isDirectChild(event.source) &&
      isTrustedWebAudioFrameOrigin(event.origin)
    ) {
      pruneChildOrigins();
      const child = event.source as Window;
      if (!isClosedWindow(child)) {
        childOrigins.set(child, event.origin);
        postCallState(child, event.origin, window.__chatpaneInCall === true);
      }
      return;
    }
    if (
      window.parent === window ||
      event.source !== window.parent ||
      !isTrustedWebAudioFrameOrigin(event.origin) ||
      data?.type !== CALL_STATE_MESSAGE ||
      typeof data.inCall !== "boolean"
    ) {
      return;
    }
    window.__chatpaneInCall = data.inCall;
    applyCallState(data.inCall);
    postCallStateToChildren(data.inCall);
  });

  // A call can already be active when a call-owned frame is created. Ask the
  // parent for its current state; nested frames relay the reply downward. The
  // request contains no state, and the parent only answers a trusted origin
  // using the exact origin recorded on this event.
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
