import { expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import type { closeMenu, pngBlob, runNativeAction, showNativeContextMenu } from "./context-menu";

const chromium =
  (Bun.env.CHROME_BIN && Bun.which(Bun.env.CHROME_BIN)) ||
  Bun.which("google-chrome") ||
  Bun.which("chromium");

test.skipIf(!chromium)(
  "context-menu cleans up native handlers without an open-menu timer and zeroes pngBlob canvas",
  async () => {
    const directory = await mkdtemp(join(tmpdir(), "chatpane-context-menu-"));
    try {
      const bundle = await build({
        stdin: {
          contents: `
            import { closeMenu, pngBlob, runNativeAction, showNativeContextMenu } from "./context-menu";
            (${exerciseContextMenu.toString()})(showNativeContextMenu, runNativeAction, closeMenu, pngBlob);
          `,
          resolveDir: import.meta.dir,
        },
        bundle: true,
        write: false,
      });
      const file = join(directory, "index.html");
      await writeFile(
        file,
        `<!doctype html><html><body><pre id="result">RUNNING</pre>
          <script>
          window.__CHATPANE_I18N__ = ${JSON.stringify(globalThis.__CHATPANE_I18N__)};
          window.__lastNativeItems = [];
          window.chatpaneShowContextMenu = (items) => {
            window.__lastNativeItems = items;
            const pending = window.__nextNativeShow;
            window.__nextNativeShow = null;
            return pending ?? Promise.resolve();
          };
          window.chatpaneVerifyResult = async () => true;
          // Track scheduled timeouts so we verify opening a native menu arms no expiry timer.
          window.__scheduledTimeouts = [];
          const origSetTimeout = window.setTimeout.bind(window);
          window.setTimeout = (fn, ms, ...args) => {
            window.__scheduledTimeouts.push(ms);
            return origSetTimeout(fn, ms, ...args);
          };
          ${bundle.outputFiles[0]!.text}
          </script></body></html>`,
      );
      const child = Bun.spawn(
        [
          chromium!,
          "--headless",
          "--disable-gpu",
          "--no-sandbox",
          "--no-first-run",
          `--user-data-dir=${join(directory, "profile")}`,
          "--virtual-time-budget=10000",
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

async function exerciseContextMenu(
  show: typeof showNativeContextMenu,
  run: typeof runNativeAction,
  close: typeof closeMenu,
  toPng: typeof pngBlob,
) {
  const result = document.getElementById("result")!;
  const assert = (cond: unknown, msg: string) => {
    if (!cond) throw new Error(msg);
  };
  const win = window as unknown as {
    __lastNativeItems: Array<{ action: string }>;
    __scheduledTimeouts: number[];
    __nextNativeShow: Promise<void> | null;
  };
  try {
    // 1. Opening a native menu arms no expiry timer while the menu is open.
    win.__scheduledTimeouts.length = 0;
    let runs = 0;
    await show([["shared.context.copy_link_address", () => (runs += 1)]], null);
    assert(
      win.__scheduledTimeouts.length === 0,
      `native menu must not expire on a timer, saw ${JSON.stringify(win.__scheduledTimeouts)}`,
    );

    // 2. Concurrent duplicate selections execute the handler only once.
    const firstAction = win.__lastNativeItems[0]!.action;
    const ev = () =>
      new CustomEvent("chatpane:context-action", {
        detail: { action: firstAction, signature: "ok" },
      });
    await Promise.all([run(ev()), run(ev())]);
    assert(runs === 1, "active native action runs exactly once across concurrent dispatches");

    // 3. Opening a replacement menu invalidates the previous menu's handlers.
    await show([["shared.context.copy_link_address", () => (runs += 1)]], null);
    const staleAction = win.__lastNativeItems[0]!.action;
    await show([["shared.context.copy_link_address", () => (runs += 10)]], null);
    await run(
      new CustomEvent("chatpane:context-action", {
        detail: { action: staleAction, signature: "ok" },
      }),
    );
    assert(runs === 1, "replacement menu clears previous nativeActionHandlers");

    // 4. Hiding the document clears native action handlers.
    const hiddenAction = win.__lastNativeItems[0]!.action;
    const verifying = run(
      new CustomEvent("chatpane:context-action", {
        detail: { action: hiddenAction, signature: "ok" },
      }),
    );
    Object.defineProperty(document, "hidden", { value: true, configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
    Object.defineProperty(document, "hidden", { value: false, configurable: true });
    await verifying;
    assert(runs === 1, "hiding during verification cancels the pending action");
    await run(
      new CustomEvent("chatpane:context-action", {
        detail: { action: hiddenAction, signature: "ok" },
      }),
    );
    assert(runs === 1, "visibilitychange(hidden) clears nativeActionHandlers");

    // 5. A late rejection from a replaced menu neither clears the newer menu's
    // handlers nor rejects (which would make the caller render a fallback).
    let rejectStale!: (error: Error) => void;
    win.__nextNativeShow = new Promise<void>((_, reject) => {
      rejectStale = reject;
    });
    const stale = show([["shared.context.copy_link_address", () => (runs += 100)]], null);
    await show([["shared.context.copy_link_address", () => (runs += 1)]], null);
    const currentAction = win.__lastNativeItems[0]!.action;
    rejectStale(new Error("stale native menu failed"));
    const staleOutcome = await stale.then(
      () => "resolved",
      () => "rejected",
    );
    assert(staleOutcome === "resolved", "stale native menu rejection must not trigger fallback");
    await run(
      new CustomEvent("chatpane:context-action", {
        detail: { action: currentAction, signature: "ok" },
      }),
    );
    assert(runs === 2, "stale rejection keeps the replacement menu's handlers");

    // 6. Opening an in-page menu (which calls closeMenu) also invalidates a
    // pending native request so its late rejection neither runs handlers nor
    // triggers fallback over the newer in-page menu.
    let rejectBeforeInPage!: (error: Error) => void;
    win.__nextNativeShow = new Promise<void>((_, reject) => {
      rejectBeforeInPage = reject;
    });
    const nativeBeforeInPage = show(
      [["shared.context.copy_link_address", () => (runs += 100)]],
      null,
    );
    const nativeBeforeInPageAction = win.__lastNativeItems[0]!.action;
    close();
    rejectBeforeInPage(new Error("native menu superseded by in-page menu"));
    const supersededOutcome = await nativeBeforeInPage.then(
      () => "resolved",
      () => "rejected",
    );
    assert(
      supersededOutcome === "resolved",
      "native menu superseded by in-page menu must not trigger fallback",
    );
    await run(
      new CustomEvent("chatpane:context-action", {
        detail: { action: nativeBeforeInPageAction, signature: "ok" },
      }),
    );
    assert(runs === 2, "in-page closeMenu clears previous native menu handlers");

    // 7. A rejection from the current menu still propagates to the caller.
    win.__nextNativeShow = Promise.reject(new Error("current native menu failed"));
    const currentOutcome = await show(
      [["shared.context.copy_link_address", () => (runs += 1)]],
      null,
    ).then(
      () => "resolved",
      () => "rejected",
    );
    assert(currentOutcome === "rejected", "current native menu rejection reaches the fallback");

    // 7. pngBlob zeroes canvas width/height inside toBlob callback.
    const canvases: HTMLCanvasElement[] = [];
    const origCreate = document.createElement.bind(document);
    document.createElement = ((tag: string, options?: ElementCreationOptions) => {
      const node = origCreate(tag, options);
      if (tag === "canvas") canvases.push(node as HTMLCanvasElement);
      return node;
    }) as typeof document.createElement;
    const bytes = Uint8Array.from(
      atob(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
      ),
      (c) => c.charCodeAt(0),
    );
    const png = await toPng(new Blob([bytes], { type: "image/png" }));
    assert(png.size > 0 && png.type === "image/png", "pngBlob returns a PNG blob");
    assert(canvases.length === 1, "created one scratch canvas");
    assert(
      canvases[0]!.width === 0 && canvases[0]!.height === 0,
      "pngBlob zeroes canvas dimensions to release backing store",
    );

    result.textContent = "PASS";
  } catch (error) {
    result.textContent = String(error);
  }
}
