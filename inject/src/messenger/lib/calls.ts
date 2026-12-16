/** The engine features Messenger's calls depend on. */
export interface CallEngine {
  RTCPeerConnection?: unknown;
  RTCRtpScriptTransform?: unknown;
  RTCRtpSender?: { prototype: object };
}

/**
 * Whether this engine can run Messenger calls: WebRTC, plus a way to transform
 * call media, which Messenger requires before it offers calls in encrypted
 * chats (Safari's script transforms or Chromium's encoded streams). WebKitGTK
 * builds without WebRTC have neither (#345).
 */
export function engineSupportsCalls(engine: CallEngine): boolean {
  const sender = engine.RTCRtpSender?.prototype;
  if (typeof engine.RTCPeerConnection !== "function" || !sender) return false;
  const scriptTransform =
    "transform" in sender && typeof engine.RTCRtpScriptTransform === "function";
  const encodedStreams =
    typeof (sender as { createEncodedStreams?: unknown }).createEncodedStreams === "function";
  return scriptTransform || encodedStreams;
}

/** Messenger's gatekeeper module, and its gate for script transforms in calls. */
export const GATE_MODULE = "gkx";
export const CALL_ENCRYPTION_GATE = "16078";

/** What Messenger's own gate said before Chatpane answered it as open. */
export type OwnGate = "open" | "closed" | "unknown";

/**
 * Messenger encrypts a call's media on WebKit with script transforms, behind
 * a gate it has not opened for every account. With the gate closed a call in
 * an end-to-end encrypted chat has no way to encrypt its media there (#355).
 * Patch the gate module's exports so that this one gate answers open; every
 * other gate, and the methods on the function, stay Messenger's. Messenger
 * only asks the gate where the engine has script transforms and is not
 * Blink. `heard` gets Messenger's own answer the first time the gate is
 * asked; without it Messenger's gate is not asked at all.
 */
export function openCallEncryptionGate(
  exports: Record<string, unknown>,
  heard?: (own: OwnGate) => void,
): boolean {
  const gate = exports.default;
  if (typeof gate !== "function") return false;
  let told = false;
  exports.default = new Proxy(gate, {
    apply(target, thisArg, args: unknown[]) {
      if (args[0] !== CALL_ENCRYPTION_GATE) return Reflect.apply(target, thisArg, args);
      if (heard && !told) {
        told = true;
        let own: OwnGate = "unknown";
        try {
          // Messenger's gate throws for a name the page was not given.
          own = Reflect.apply(target, thisArg, args) === true ? "open" : "closed";
        } catch (_) {}
        heard(own);
      }
      return true;
    },
  });
  return true;
}
