import { expect, mock, test } from "bun:test";
import { runInNewContext } from "node:vm";
import { build } from "esbuild";

test("gallery scrolling wakes a paused media restore and throttles active renewals", async () => {
  const bundle = await build({
    stdin: {
      contents: `import { initFacebookModuleInterception } from "../features/facebook-modules";
        initFacebookModuleInterception();`,
      resolveDir: import.meta.dir,
    },
    bundle: true,
    write: false,
  });
  class Pane {
    constructor(readonly details: boolean) {}
    closest(selector: string) {
      return this.details && selector.includes("complementary") ? this : null;
    }
  }
  let now = 0;
  const arm = mock((pause: () => void, _ms: number) => pause);
  const window = {
    __d: (_name: string, _deps: string[], factory: () => unknown) => factory(),
    setTimeout: arm,
    clearTimeout: mock((_pause: () => void) => {}),
  };
  type Scroll = (event: { target: Pane; isTrusted: boolean }) => void;
  let scroll!: Scroll;
  runInNewContext(bundle.outputFiles[0]!.text, {
    window,
    document: {
      addEventListener(type: string, listener: Scroll) {
        if (type === "scroll") scroll = listener;
      },
    },
    HTMLMediaElement: class {},
    Element: Pane,
    navigator: { platform: "Linux" },
    performance: { now: () => now },
    setTimeout,
    clearTimeout,
  });

  const startMedia = mock(() => {});
  const startSearch = mock(() => {});
  const restore = (startSyncingLoop: () => void) => ({
    setKeepWhileLoop_FOR_TESTING_ONLY() {},
    setIsStarted() {},
    startSyncingLoop,
  });
  const media = restore(startMedia);
  const search = restore(startSearch);
  window.__d("MAWFTSRestoreSync", [], () => ({
    getMediaRestoreSync: () => media,
    getFTSRestoreSync: () => search,
  }));

  const gallery = { target: new Pane(true), isTrusted: true };
  scroll({ ...gallery, target: new Pane(false) });
  scroll({ ...gallery, isTrusted: false });
  expect(arm).not.toHaveBeenCalled();
  scroll(gallery);
  scroll(gallery);
  expect(arm).toHaveBeenCalledTimes(1);
  expect(arm.mock.calls[0]![1]).toBe(300_000);
  now += 10_000;
  scroll(gallery);
  expect(arm).toHaveBeenCalledTimes(2);
  expect(window.clearTimeout).toHaveBeenCalledWith(arm.mock.calls[0]![0]);
  expect(startMedia).toHaveBeenCalledTimes(1);
  now += 300_000;
  arm.mock.calls[1]![0]();
  scroll(gallery);
  expect(startMedia).toHaveBeenCalledTimes(2);
  expect(startSearch).not.toHaveBeenCalled();
});
