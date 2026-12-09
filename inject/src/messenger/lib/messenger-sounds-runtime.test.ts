import { beforeAll, describe, expect, test } from "bun:test";
import { runInNewContext } from "node:vm";
import { build } from "esbuild";
import type {
  installMessengerSoundPlayback,
  interceptSoundModules,
} from "../features/messenger-sounds";

let source: string;

beforeAll(async () => {
  const bundle = await build({
    stdin: {
      contents: `import { installMessengerSoundPlayback, interceptSoundModules } from "../features/messenger-sounds";
        Object.assign(globalThis, { installMessengerSoundPlayback, interceptSoundModules });`,
      resolveDir: import.meta.dir,
    },
    bundle: true,
    write: false,
  });
  source = bundle.outputFiles[0]!.text;
});

type CaptureListener = (event: { target: unknown }) => void;

function createSoundHarness() {
  const captureListeners = new Map<string, Set<CaptureListener>>();
  const diags: Array<{ key: string; msg: string }> = [];

  const dispatch = (type: string, target: unknown) => {
    for (const listener of captureListeners.get(type) ?? []) {
      listener({ target });
    }
  };

  class FakeMediaElement {
    src = "";
    currentSrc = "";
    loop = false;
    muted = false;
    volume = 1;
    srcObject: unknown = null;
    playCalls = 0;
    pauseCalls = 0;

    play(): Promise<void> {
      this.playCalls += 1;
      dispatch("play", this);
      return Promise.resolve();
    }

    pause(): void {
      this.pauseCalls += 1;
    }
  }

  class FakeAudioElement extends FakeMediaElement {}

  const document = {
    addEventListener(
      type: string,
      listener: CaptureListener,
      options?: boolean | { capture?: boolean },
    ) {
      // Media events do not bubble, so only capturing listeners receive them.
      const capture =
        options === true || (typeof options === "object" && options !== null && options.capture);
      if (!capture) return;
      let listeners = captureListeners.get(type);
      if (!listeners) captureListeners.set(type, (listeners = new Set()));
      listeners.add(listener);
    },
    querySelectorAll: () => [],
  };

  const window = {
    __CHATPANE_SETTINGS__: {},
    __TAURI_INTERNALS__: {
      invoke: (
        cmd: string,
        args?: { event?: string; payload?: { key?: string; msg?: string } },
      ) => {
        if (cmd === "plugin:event|emit" && args?.event === "chatpane:diag" && args.payload) {
          diags.push({
            key: String(args.payload.key ?? ""),
            msg: String(args.payload.msg ?? ""),
          });
        }
        return Promise.resolve();
      },
    },
  };

  const runtime = runInNewContext(
    `${source}; ({ installMessengerSoundPlayback, interceptSoundModules })`,
    {
      window,
      document,
      HTMLMediaElement: FakeMediaElement,
      HTMLAudioElement: FakeAudioElement,
      localStorage: {},
      location: { href: "https://www.facebook.com/messages/" },
      navigator: { userAgent: "" },
      URL,
      Date,
      setTimeout,
      clearTimeout,
      console,
    },
  ) as {
    installMessengerSoundPlayback: typeof installMessengerSoundPlayback;
    interceptSoundModules: typeof interceptSoundModules;
  };

  runtime.installMessengerSoundPlayback();
  const define = runtime.interceptSoundModules((...args: unknown[]) =>
    (args[2] as () => unknown)(),
  );

  return {
    FakeAudioElement,
    FakeMediaElement,
    define,
    dispatch,
    diags,
    installMessengerSoundPlayback: runtime.installMessengerSoundPlayback,
  };
}

describe("messenger sound playback guard runtime", () => {
  test("pauses a stopped looping SoundPlayer ringtone on native replay while allowing page plays", async () => {
    const { FakeAudioElement, define, dispatch, diags } = createSoundHarness();
    const ringtone = new FakeAudioElement();
    ringtone.src = "https://static.example/ring.mp3";

    const soundPlayer = define("SoundPlayer", [], () => ({
      play(_url: string, opts?: { loop?: boolean }) {
        ringtone.loop = opts?.loop === true;
        return ringtone.play();
      },
    })) as { play(url: string, opts?: { loop?: boolean }): Promise<void> };

    await soundPlayer.play("https://static.example/ring.mp3", { loop: true });
    expect(ringtone.loop).toBe(true);
    expect(ringtone.playCalls).toBe(1);
    expect(ringtone.pauseCalls).toBe(0);
    expect(diags).toEqual([]);

    ringtone.pause();
    expect(ringtone.pauseCalls).toBe(1);

    // System/headset resume fires a native play event without calling wrapped play().
    dispatch("play", ringtone);
    expect(ringtone.pauseCalls).toBe(2);
    expect(diags).toEqual([
      {
        key: "sound.unrequested",
        msg: "paused a Messenger sound the system replayed",
      },
    ]);

    // A later page-requested play is allowed again.
    await soundPlayer.play("https://static.example/ring.mp3", { loop: true });
    expect(ringtone.playCalls).toBe(2);
    expect(ringtone.pauseCalls).toBe(2);
  });

  test("pauses a SoundPlayer audio element if the system replays it after ended", async () => {
    const { FakeAudioElement, define, dispatch, diags } = createSoundHarness();
    const ringtone = new FakeAudioElement();
    ringtone.src = "https://static.example/ring.mp3";

    const soundPlayer = define("SoundPlayer", [], () => ({
      play(_url: string, opts?: { loop?: boolean }) {
        ringtone.loop = opts?.loop === true;
        return ringtone.play();
      },
    })) as { play(url: string, opts?: { loop?: boolean }): Promise<void> };

    await soundPlayer.play("https://static.example/ring.mp3", { loop: true });
    dispatch("ended", ringtone);
    expect(ringtone.pauseCalls).toBe(0);

    dispatch("play", ringtone);
    expect(ringtone.pauseCalls).toBe(1);
    expect(diags).toEqual([
      {
        key: "sound.unrequested",
        msg: "paused a Messenger sound the system replayed",
      },
    ]);
  });

  test("leaves unrelated audio (voice messages, media) allowed on native replay", async () => {
    const { FakeAudioElement, dispatch, diags } = createSoundHarness();

    const voiceMessage = new FakeAudioElement();
    voiceMessage.src = "https://cdn.example/voice.mp4";
    await voiceMessage.play();
    voiceMessage.pause();
    expect(voiceMessage.pauseCalls).toBe(1);

    dispatch("play", voiceMessage);
    expect(voiceMessage.pauseCalls).toBe(1);

    const unstartedMedia = new FakeAudioElement();
    unstartedMedia.src = "https://cdn.example/clip.mp3";
    dispatch("play", unstartedMedia);
    expect(unstartedMedia.pauseCalls).toBe(0);
    expect(diags).toEqual([]);
  });

  test("resets SoundPlayer call tracking if SoundPlayer.play throws", async () => {
    const { FakeAudioElement, define, dispatch, diags } = createSoundHarness();
    const soundPlayer = define("SoundPlayer", [], () => ({
      play() {
        throw new Error("boom");
      },
    })) as { play(): void };

    expect(() => soundPlayer.play()).toThrow("boom");

    const voiceMessage = new FakeAudioElement();
    voiceMessage.src = "https://cdn.example/voice.mp4";
    await voiceMessage.play();
    voiceMessage.pause();
    dispatch("play", voiceMessage);
    expect(voiceMessage.pauseCalls).toBe(1);
    expect(diags).toEqual([]);
  });
});
