import { expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";

const chromium =
  (Bun.env.CHROME_BIN && Bun.which(Bun.env.CHROME_BIN)) ||
  Bun.which("google-chrome") ||
  Bun.which("chromium");

test.skipIf(!chromium)(
  "only turning Stop Media Autoplay on pauses media already playing",
  async () => {
    const directory = await mkdtemp(join(tmpdir(), "chatpane-media-autoplay-"));
    try {
      const bundle = await build({
        stdin: {
          contents: `
            import { initMediaAutoplay } from "../features/media-autoplay";
            (${runFixture.toString()})(initMediaAutoplay);
          `,
          resolveDir: import.meta.dir,
        },
        bundle: true,
        write: false,
      });
      const file = join(directory, "media.html");
      await writeFile(
        file,
        `<!doctype html><html><body><pre id="result">RUNNING</pre>
        <script>${bundle.outputFiles[0]!.text}</script></body></html>`,
      );
      const child = Bun.spawn(
        [
          chromium!,
          "--headless",
          "--disable-gpu",
          "--no-sandbox",
          "--no-first-run",
          `--user-data-dir=${join(directory, "profile")}`,
          "--virtual-time-budget=5000",
          "--dump-dom",
          pathToFileURL(file).href,
        ],
        { stdout: "pipe", stderr: "pipe", timeout: 30_000, killSignal: "SIGKILL" },
      );
      const [output, errors, exit] = await Promise.all([
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
        child.exited,
      ]);
      expect(exit, errors).toBe(0);
      expect(output.match(/<pre id="result">([^<]+)/)?.[1], errors).toBe("PASS");
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  },
  60_000,
);

function runFixture(initMediaAutoplay: () => void) {
  const result = document.getElementById("result")!;
  try {
    const settings = (stop_media_autoplay: boolean) => {
      window.__CHATPANE_SETTINGS__ = { stop_media_autoplay, spellcheck: true };
      window.dispatchEvent(new Event("chatpane:settings"));
    };

    const makeMockVideo = (options: {
      muted?: boolean;
      loop?: boolean;
      srcObject?: MediaProvider | null;
      paused?: boolean;
      top?: number;
    }) => {
      const video = document.createElement("video");
      video.muted = options.muted ?? false;
      video.loop = options.loop ?? false;
      video.style.cssText = `position:fixed;left:10px;top:${options.top ?? 10}px;width:120px;height:120px;`;
      let isPaused = options.paused ?? false;
      let pauses = 0;
      let plays = 0;
      Object.defineProperty(video, "paused", { get: () => isPaused });
      if (options.srcObject !== undefined) {
        Object.defineProperty(video, "srcObject", { get: () => options.srcObject });
      }
      video.pause = () => {
        pauses += 1;
        isPaused = true;
      };
      video.play = () => {
        plays += 1;
        isPaused = false;
        video.dispatchEvent(new Event("play"));
        return Promise.resolve();
      };
      document.body.append(video);
      return {
        video,
        pauses: () => pauses,
        plays: () => plays,
        paused: () => isPaused,
      };
    };

    // Mock IntersectionObserver synchronously so tests can drive viewport entry/exit deterministically.
    const ioState: { callback: IntersectionObserverCallback | null } = { callback: null };
    const observed = new Set<Element>();
    window.IntersectionObserver = class {
      constructor(cb: IntersectionObserverCallback) {
        ioState.callback = cb;
      }
      observe(el: Element) {
        observed.add(el);
      }
      unobserve(el: Element) {
        observed.delete(el);
      }
      disconnect() {
        observed.clear();
      }
      takeRecords() {
        return [];
      }
      root = null;
      rootMargin = "0px";
      thresholds = [0];
    } as unknown as typeof IntersectionObserver;

    const reportIntersection = (target: Element, isIntersecting: boolean) => {
      ioState.callback?.(
        [{ target, isIntersecting } as IntersectionObserverEntry],
        {} as IntersectionObserver,
      );
    };

    let docHidden = false;
    Object.defineProperty(document, "hidden", { configurable: true, get: () => docHidden });
    const setHidden = (next: boolean) => {
      docHidden = next;
      document.dispatchEvent(new Event("visibilitychange"));
    };

    // A regular non-looping unmuted video the user started, already playing.
    const regular = makeMockVideo({ muted: false, loop: false, paused: false });
    // Muted looping GIF/sticker video.
    const gif = makeMockVideo({ muted: true, loop: true, paused: false, top: 10 });
    // Muted looping call video (with srcObject) must never be paused.
    const callVideo = makeMockVideo({
      muted: true,
      loop: true,
      srcObject: {} as MediaProvider,
      paused: false,
      top: 10,
    });
    // User-paused muted looping video must stay paused when scrolling back into view.
    const userPausedGif = makeMockVideo({ muted: true, loop: true, paused: true, top: 10 });

    window.__CHATPANE_SETTINGS__ = { stop_media_autoplay: false };
    initMediaAutoplay();

    // Offscreen scroll pauses ONLY muted looping GIF without srcObject, then resumes when visible.
    reportIntersection(gif.video, true);
    reportIntersection(gif.video, false);
    if (!gif.paused() || gif.pauses() !== 1)
      throw new Error(`offscreen gif pauses=${gif.pauses()}`);
    reportIntersection(gif.video, true);
    if (gif.paused() || gif.plays() !== 1)
      throw new Error(`onscreen gif resume plays=${gif.plays()}`);

    // Hidden window pauses onscreen GIF, leaves call video, regular video, and user-paused GIF untouched.
    setHidden(true);
    if (!gif.paused() || gif.pauses() !== 2) throw new Error(`hidden gif pauses=${gif.pauses()}`);
    if (callVideo.pauses() !== 0) throw new Error(`call video was paused (${callVideo.pauses()})`);
    if (regular.pauses() !== 0) throw new Error(`regular video was paused (${regular.pauses()})`);
    if (userPausedGif.pauses() !== 0) throw new Error("user-paused gif was re-paused");
    // The play event is queued and may arrive after a subsequent user pause.
    userPausedGif.video.dispatchEvent(new Event("play"));

    // Becoming visible resumes our auto-paused GIF only.
    setHidden(false);
    if (gif.paused() || gif.plays() !== 2)
      throw new Error(`visible gif resume plays=${gif.plays()}`);
    if (userPausedGif.plays() !== 0) throw new Error("user-paused gif was auto-resumed");

    // Offscreen GIF stays paused across hidden -> visible transitions.
    reportIntersection(gif.video, false);
    setHidden(true);
    setHidden(false);
    if (!gif.paused() || gif.plays() !== 2)
      throw new Error("offscreen gif resumed on visibilitychange");

    // Disconnecting a tracked GIF unobserves it cleanly.
    gif.video.remove();
    reportIntersection(gif.video, false);
    if (observed.has(gif.video)) throw new Error("detached gif stayed observed");

    // Turning Stop Media Autoplay from off -> on clears previously auto-paused videos
    // so they do not resume when scrolled back into view.
    const clearedOnToggle = makeMockVideo({ muted: true, loop: true, paused: false, top: 10 });
    reportIntersection(clearedOnToggle.video, true);
    reportIntersection(clearedOnToggle.video, false);
    if (!clearedOnToggle.paused()) throw new Error("expected offscreen pause before toggle");
    settings(true);
    if (regular.pauses() !== 1) throw new Error(`turning it on paused ${regular.pauses()}`);
    settings(true);
    if (regular.pauses() !== 1) throw new Error("an unrelated change paused playing media");
    reportIntersection(clearedOnToggle.video, true);
    if (!clearedOnToggle.paused() || clearedOnToggle.plays() !== 0) {
      throw new Error("video auto-paused before enabling Stop Media Autoplay wrongly resumed");
    }

    // With Stop Media Autoplay enabled, a user-started muted looping video that is
    // later auto-paused offscreen/hidden resumes via the unpatched prototype play()
    // even after the activation grace window has expired.
    let manualPaused = true;
    const origProtoPlay = HTMLMediaElement.prototype.play;
    const manualGif = document.createElement("video");
    manualGif.muted = true;
    manualGif.loop = true;
    manualGif.style.cssText = "position:fixed;left:10px;top:10px;width:120px;height:120px;";
    Object.defineProperty(manualGif, "paused", { get: () => manualPaused });
    manualGif.pause = () => {
      manualPaused = true;
    };
    document.body.append(manualGif);

    // Simulate user starting playback via a manual play event while Stop Media Autoplay is on
    // (after activation grace has expired: patched play() would suppress any call).
    manualPaused = false;
    manualGif.dispatchEvent(new Event("play"));
    reportIntersection(manualGif, true);
    reportIntersection(manualGif, false);
    if (!manualPaused) throw new Error("manual gif was not paused offscreen");

    // Verify patched play() IS currently suppressing non-activated calls (grace expired),
    // while our resume path bypasses patched play() and invokes originalPlay.call(video).
    let suppressedCalled = false;
    const probeVideo = document.createElement("video");
    probeVideo.pause = () => {
      suppressedCalled = true;
    };
    void origProtoPlay.call(probeVideo);
    if (!suppressedCalled) throw new Error("expected Stop Media Autoplay to suppress probe play");

    // Scroll manualGif back into view: resume must NOT call pause() again (would happen if
    // patched play() suppressed it) and must succeed via originalPlay.call(manualGif).
    let manualPausesOnResume = 0;
    manualGif.pause = () => {
      manualPausesOnResume += 1;
      manualPaused = true;
    };
    reportIntersection(manualGif, true);
    if (manualPausesOnResume !== 0) {
      throw new Error("patched play() suppressed resume of user-started gif");
    }
    result.textContent = "PASS";
  } catch (error) {
    result.textContent = String(error);
  }
}
