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

function createSoundHarness() {
  const diags: Array<{ key: string; msg: string }> = [];

  // Like a detached new Audio(), the element has no document in its event path.
  const dispatch = (type: "play" | "pause" | "ended", target: FakeMediaElement) => {
    target.paused = type !== "play";
    target.dispatchEvent(new Event(type));
  };

  class FakeMediaElement extends EventTarget {
    src = "";
    currentSrc = "";
    loop = false;
    muted = false;
    volume = 1;
    srcObject: unknown = null;
    playCalls = 0;
    pauseCalls = 0;
    rejectPlay = false;
    paused = true;

    play(): Promise<void> {
      this.playCalls += 1;
      if (this.rejectPlay) return Promise.reject(new Error("play blocked"));
      this.paused = false;
      queueMicrotask(() => this.dispatchEvent(new Event("play")));
      return Promise.resolve();
    }

    pause(): void {
      this.paused = true;
      this.pauseCalls += 1;
    }
  }

  class FakeAudioElement extends FakeMediaElement {}

  const document = new EventTarget();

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
  test("pauses native replay of a stopped, detached ringtone while allowing page plays", async () => {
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

    // Removing an element can pause it without calling the page's pause().
    dispatch("pause", ringtone);
    dispatch("play", ringtone);
    expect(ringtone.pauseCalls).toBe(3);
    await ringtone.play();
    ringtone.dispatchEvent(new Event("pause"));
    dispatch("play", ringtone);
    expect(ringtone.pauseCalls).toBe(3);
  });

  test("a rejected play cannot authorize replay or cancel a newer request", async () => {
    const { FakeAudioElement, define, dispatch } = createSoundHarness();
    const ringtone = new FakeAudioElement();
    ringtone.loop = true;
    const soundPlayer = define("SoundPlayer", [], () => ({
      play: () => ringtone.play(),
    })) as { play(): Promise<void> };

    ringtone.rejectPlay = true;
    await expect(soundPlayer.play()).rejects.toThrow("play blocked");
    dispatch("play", ringtone);
    expect(ringtone.pauseCalls).toBe(1);

    const failed = soundPlayer.play();
    ringtone.rejectPlay = false;
    const retry = soundPlayer.play();
    await expect(failed).rejects.toThrow("play blocked");
    await retry;
    expect(ringtone.pauseCalls).toBe(1);
  });

  test("a one-shot fallback can restart on ended, but not by native replay", async () => {
    const { FakeAudioElement, define, dispatch, diags } = createSoundHarness();
    const sound = new FakeAudioElement();
    sound.src = "https://static.example/ping.mp3";
    const soundPlayer = define("SoundPlayer", [], () => ({
      play: () => sound.play(),
    })) as { play(): Promise<void> };

    // An earlier page listener starts a second play before the guard sees ended.
    sound.addEventListener("ended", () => void sound.play(), { once: true });
    await soundPlayer.play();
    expect(sound.playCalls).toBe(1);
    dispatch("ended", sound);
    await Promise.resolve();
    expect(sound.playCalls).toBe(2);
    expect(sound.pauseCalls).toBe(0);
    dispatch("ended", sound);
    dispatch("play", sound);
    expect(sound.pauseCalls).toBe(1);
    expect(diags.map(({ key }) => key)).toEqual(["sound.web-audio", "sound.unrequested"]);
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
