import { describe, expect, test } from "bun:test";
import { CALL_ENCRYPTION_GATE, engineSupportsCalls, openCallEncryptionGate } from "./calls";

function PeerConnection() {}
function ScriptTransform() {}

describe("engineSupportsCalls", () => {
  test("WebKitGTK without WebRTC cannot call", () => {
    expect(engineSupportsCalls({})).toBe(false);
  });

  test("WebRTC without a media transform cannot call in encrypted chats", () => {
    expect(
      engineSupportsCalls({
        RTCPeerConnection: PeerConnection,
        RTCRtpSender: { prototype: {} },
      }),
    ).toBe(false);
  });

  test("Safari's script transforms and Chromium's encoded streams both work", () => {
    expect(
      engineSupportsCalls({
        RTCPeerConnection: PeerConnection,
        RTCRtpScriptTransform: ScriptTransform,
        RTCRtpSender: { prototype: { transform: null } },
      }),
    ).toBe(true);
    expect(
      engineSupportsCalls({
        RTCPeerConnection: PeerConnection,
        RTCRtpSender: { prototype: { createEncodedStreams() {} } },
      }),
    ).toBe(true);
  });
});

describe("openCallEncryptionGate", () => {
  // Messenger's `gkx`: a function with methods, that throws for unknown gates.
  function gatekeeper(gates: Record<string, boolean>) {
    const asked: string[] = [];
    const gkx = Object.assign(
      (name: string) => {
        asked.push(name);
        if (!(name in gates)) throw new Error(`unknown gate ${name}`);
        return gates[name];
      },
      { getLogged: () => asked },
    );
    return { exports: { default: gkx } as Record<string, unknown>, asked };
  }
  const ask = (exports: Record<string, unknown>, name: string) =>
    (exports.default as (name: string) => unknown)(name);

  test("answers the call gate as open and leaves every other gate to Messenger", () => {
    const { exports } = gatekeeper({ [CALL_ENCRYPTION_GATE]: false, "23430": true, "1": false });
    expect(openCallEncryptionGate(exports)).toBe(true);
    expect(ask(exports, CALL_ENCRYPTION_GATE)).toBe(true);
    expect(ask(exports, "23430")).toBe(true);
    expect(ask(exports, "1")).toBe(false);
    expect(() => ask(exports, "2")).toThrow("unknown gate 2");
    expect((exports.default as { getLogged(): string[] }).getLogged()).toContain("23430");
  });

  test("tells once what Messenger's own gate said", () => {
    for (const [gates, own] of [
      [{ [CALL_ENCRYPTION_GATE]: false }, "closed"],
      [{ [CALL_ENCRYPTION_GATE]: true }, "open"],
      [{}, "unknown"],
    ] as const) {
      const { exports } = gatekeeper(gates);
      const heard: string[] = [];
      openCallEncryptionGate(exports, (answer) => heard.push(answer));
      expect(ask(exports, CALL_ENCRYPTION_GATE)).toBe(true);
      expect(ask(exports, CALL_ENCRYPTION_GATE)).toBe(true);
      expect(heard).toEqual([own]);
    }
  });

  test("leaves exports it does not recognise alone", () => {
    const exports = { default: { not: "a function" } };
    expect(openCallEncryptionGate(exports)).toBe(false);
    expect(exports.default).toEqual({ not: "a function" });
  });
});
