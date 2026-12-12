import { expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import type { initHideNames } from "./hide-names";

const chromium =
  (Bun.env.CHROME_BIN && Bun.which(Bun.env.CHROME_BIN)) ||
  Bun.which("google-chrome") ||
  Bun.which("chromium");

test.skipIf(!chromium)(
  "hide-names prunes detached highlight ranges, cleans up on stop, and caches rects before sorting",
  async () => {
    const directory = await mkdtemp(join(tmpdir(), "chatpane-hide-names-"));
    try {
      const bundle = await build({
        stdin: {
          contents: `
            import { initHideNames } from "./hide-names";
            (${exerciseHideNames.toString()})(initHideNames);
          `,
          resolveDir: import.meta.dir,
        },
        bundle: true,
        write: false,
      });
      const file = join(directory, "index.html");
      await writeFile(
        file,
        `<!doctype html><html><body>
          <div role="grid" id="list" style="width:320px;"></div>
          <pre id="result">RUNNING</pre>
          <script>
          window.requestAnimationFrame = cb => setTimeout(() => cb(performance.now()), 16);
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

async function exerciseHideNames(startHideNames: typeof initHideNames) {
  const result = document.getElementById("result")!;
  const list = document.getElementById("list")!;
  const settle = (ms = 220) => new Promise((resolve) => setTimeout(resolve, ms));
  const assert = (cond: unknown, msg: string) => {
    if (!cond) throw new Error(msg);
  };

  try {
    // Build a conversation row with a name line and a "Kim: hello" preview line.
    const row = document.createElement("a");
    row.href = "/messages/t/12345/";
    row.style.cssText = "display:block;width:300px;padding-left:64px;box-sizing:border-box;";
    row.innerHTML =
      '<div style="height:20px;line-height:20px;"><span>Weekend Trip</span></div>' +
      '<div style="height:20px;line-height:20px;margin-top:10px;"><span>Kim: brought snacks</span></div>';
    list.append(row);

    window.__CHATPANE_SETTINGS__ = { hide_names: true, hide_avatars: true };
    startHideNames();
    await settle();

    assert(
      row.querySelector("span")?.hasAttribute("data-chatpane-private-identity"),
      "conversation title marked private",
    );
    const highlights = globalThis.CSS?.highlights;
    assert(highlights?.has("chatpane-private-identity"), "preview sender highlighted");

    // Removing the row must prune its detached/collapsed Range from CSS.highlights promptly.
    row.remove();
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert(
      !highlights?.has("chatpane-private-identity"),
      "detached range pruned from CSS.highlights upon row disconnect",
    );

    // Count getBoundingClientRect calls per element on a row with 20 text surfaces
    // to verify sorting uses cached rects instead of O(N log N) forced layouts.
    const bigRow = document.createElement("a");
    bigRow.href = "/messages/t/99999/";
    bigRow.style.cssText = "display:block;width:300px;padding-left:64px;box-sizing:border-box;";
    const spans: HTMLElement[] = [];
    for (let i = 0; i < 20; i += 1) {
      const span = document.createElement("span");
      span.style.cssText = "display:inline-block;height:18px;line-height:18px;";
      span.textContent = `Name ${i}`;
      bigRow.append(span);
      spans.push(span);
    }
    list.append(bigRow);

    const rectCalls = new Map<Element, number>();
    const nativeRect = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = function (this: Element) {
      rectCalls.set(this, (rectCalls.get(this) ?? 0) + 1);
      return nativeRect.call(this);
    };
    await settle();
    Element.prototype.getBoundingClientRect = nativeRect;

    const maxPerSpan = Math.max(...spans.map((span) => rectCalls.get(span) ?? 0));
    // With cached rects each span is measured once in textSurfaces (not O(N log N) during sort).
    assert(
      maxPerSpan <= 2,
      `expected cached getBoundingClientRect per span (<=2), saw ${maxPerSpan}`,
    );

    // A refresh can span disabling and re-enabling privacy. The second scan
    // needs the result even if it matches the cache from before the toggle.
    let release: (() => void) | undefined;
    let reads = 0;
    const modules: Record<string, unknown> = {
      LSDatabaseSingleton: {
        LSDatabaseSingleton: {
          tables: {
            threads: { get: () => ({ threadType: "group" }) },
          },
        },
      },
      I64: { of_string: String },
      LSMessagingThreadTypeUtil: { isGroup: () => true },
      ReQL: {
        fromTableAscending: () => ({ getKeyRange: () => ({}) }),
        leftJoin: () => ({ take: () => ({}) }),
        toArrayAsync: async () => {
          if (++reads === 2)
            await new Promise<void>((resolve) => {
              release = resolve;
            });
          return [[{}, { name: "Kim" }]];
        },
      },
    };
    Object.assign(window, { require: (name: string) => modules[name] });
    row.href = "/messages/t/54321/";
    const preview = row.querySelectorAll("span")[1]!;
    preview.textContent = "Kim sent a photo";
    list.replaceChildren(row);
    await settle(400);
    assert(highlights.has("chatpane-private-identity"), "participant name highlighted");
    preview.textContent = "Kim sent a video";
    await settle();
    assert(release, "participant refresh started");

    // Disabling Hide Names & Avatars stops observing and removes all markers.
    window.__CHATPANE_SETTINGS__ = { hide_names: false, hide_avatars: false };
    window.dispatchEvent(new Event("chatpane:settings"));
    assert(
      document.querySelectorAll("[data-chatpane-private-identity]").length === 0,
      "stop() clears all markers",
    );

    window.__CHATPANE_SETTINGS__ = { hide_names: true, hide_avatars: true };
    window.dispatchEvent(new Event("chatpane:settings"));
    await settle();
    assert(!highlights.has("chatpane-private-identity"), "re-enable scan awaits the refresh");
    release!();
    await settle();
    assert(highlights.has("chatpane-private-identity"), "refresh restores the missing highlight");
    result.textContent = "PASS";
  } catch (error) {
    result.textContent = String(error);
  }
}
