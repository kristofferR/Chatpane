import { expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "esbuild";
import type { initComposerFocus } from "../features/composer-focus";
import type { initDownloadAnchors, registerAddedNodeSweep } from "../features/download-anchors";
import type { initListRowMarks } from "../features/list-row-marks";
import type { initMessageMarks } from "../features/message-marks";
import type { initScheduledSend } from "../features/scheduled-send";
import type { initSettingsButton } from "../features/settings-button";
import type { initSystemEmoji } from "../features/system-emoji";
import type { initThemeMarks } from "../features/theme-marks";
import type { initViewerControls } from "../features/viewer-controls";
import type { connectedRoots } from "./dom-roots";

const chromium =
  (Bun.env.CHROME_BIN && Bun.which(Bun.env.CHROME_BIN)) ||
  Bun.which("google-chrome") ||
  Bun.which("chromium");

test.skipIf(!chromium)(
  "chat churn avoids document sweeps while header and dialog replacements still work",
  async () => {
    await runBrowserHarness(
      "dom-performance",
      `
        import { initSettingsButton } from "../features/settings-button";
        import { initViewerControls } from "../features/viewer-controls";
        import { connectedRoots } from "./dom-roots";
        (${runFixtures.toString()})(initSettingsButton, initViewerControls, connectedRoots);
      `,
      "/messages",
      '<main role="main"><div id="chat"></div></main>',
    );
  },
  60_000,
);

async function runFixtures(
  settings: typeof initSettingsButton,
  viewerControls: typeof initViewerControls,
  roots: typeof connectedRoots,
) {
  const result = document.getElementById("result")!;
  const chat = document.getElementById("chat")!;
  const settle = () => new Promise((resolve) => setTimeout(resolve, 100));
  const assert = (name: string, condition: boolean) => {
    if (!condition) throw new Error(name);
  };
  const header = () => {
    const element = document.createElement("header");
    element.innerHTML = `<div><button style="width:40px;height:40px"><svg><path d="M2.25 10a1.75 1.75 0 1 1 3.5 0"></path></svg></button></div><div>Compose</div>`;
    document.body.prepend(element);
    return element;
  };
  const gear = () => document.querySelector("[data-chatpane-settings-button]");
  const marked = (element: Element) => element.hasAttribute("data-chatpane-media-viewer");
  try {
    let currentHeader = header();
    settings();
    viewerControls();
    await settle();
    assert("initial settings placement", !!gear() && currentHeader.contains(gear()));

    let documentSweeps = 0;
    const query = document.querySelectorAll.bind(document);
    Object.defineProperty(document, "querySelectorAll", {
      value: (selector: string) => {
        documentSweeps += 1;
        return query(selector);
      },
    });
    for (let index = 0; index < 20; index += 1) {
      chat.innerHTML = `<article><span>Message ${index}</span><img></article>`;
      chat.style.opacity = index % 2 ? "1" : "0.9";
      chat.querySelector("img")!.dispatchEvent(new Event("load"));
      await settle();
    }
    assert(`unrelated chat updates caused ${documentSweeps} document sweeps`, documentSweeps === 0);

    const oldGear = gear();
    currentHeader.remove();
    currentHeader = header();
    await settle();
    assert("header replacement", gear() !== oldGear && currentHeader.contains(gear()));
    const slot = gear()!.parentElement!;
    currentHeader.append(slot);
    await settle();
    assert("displaced gear repaired", currentHeader.firstElementChild === slot);
    const hiddenHeader = currentHeader;
    hiddenHeader.hidden = true;
    currentHeader = header();
    await settle();
    assert("hidden header replaced without detaching", currentHeader.contains(gear()));
    hiddenHeader.remove();
    const replacementHeader = header();
    replacementHeader.querySelector("path")!.setAttribute("d", "M0 0");
    await settle();
    currentHeader
      .querySelector("button:not([data-chatpane-settings-button]) path")!
      .setAttribute("d", "M0 0");
    replacementHeader.querySelector("path")!.setAttribute("d", "M2.25 10a1.75 1.75 0 1 1 3.5 0");
    await settle();
    assert("recycled overflow icon", replacementHeader.contains(gear()));
    currentHeader.remove();
    currentHeader = replacementHeader;
    currentHeader.hidden = true;
    await settle();
    currentHeader.hidden = false;
    gear()!.parentElement!.remove();
    await settle();
    assert("gear restored after revealing a recycled header", currentHeader.contains(gear()));

    const wrapper = document.createElement("section");
    const dialog = document.createElement("div");
    dialog.style.cssText = "position:fixed;inset:0";
    dialog.innerHTML = '<video controls style="width:80vw;height:80vh"></video>';
    wrapper.append(dialog);
    chat.append(wrapper);
    await settle();
    dialog.setAttribute("role", "dialog");
    await settle();
    assert("role added after insertion", marked(dialog));
    wrapper.hidden = true;
    await settle();
    assert("ancestor hidden", !marked(dialog));
    wrapper.hidden = false;
    await settle();
    assert("ancestor restored", marked(dialog));
    dialog.querySelector("video")!.remove();
    await settle();
    assert("media removed", !marked(dialog));
    dialog.innerHTML = '<video controls style="width:80vw;height:80vh"></video>';
    await settle();
    assert("media inserted", marked(dialog));
    wrapper.remove();
    await settle();
    assert("detached dialog cleaned up", !marked(dialog));
    chat.append(wrapper);
    await settle();
    assert("nested dialog discovered on reinsertion", marked(dialog));
    wrapper.style.cssText = "position:absolute;top:0;left:0";
    dialog.style.cssText = "width:100vw;height:100vh";
    await settle();
    assert("dialog in a positioned ancestor", marked(dialog));
    const spacer = document.createElement("div");
    spacer.style.height = "60vh";
    wrapper.prepend(spacer);
    await settle();
    assert("sibling insertion repositions dialog without resizing", !marked(dialog));
    spacer.remove();
    await settle();
    assert("sibling removal restores dialog position", marked(dialog));

    const nested = dialog.querySelector("video")!;
    const detached = document.createElement("div");
    const batch = roots(new Set([nested, detached, dialog, wrapper, currentHeader]));
    assert("nested and detached roots excluded", batch.length === 2);
    assert("independent trees retained", batch.includes(wrapper) && batch.includes(currentHeader));
    currentHeader.append(nested);
    const moved = roots(new Set([dialog, nested]));
    assert("moved descendant scanned at its current location", moved.length === 2);

    result.textContent = "PASS";
  } catch (error) {
    result.textContent = String(error);
  }
}

test.skipIf(!chromium)(
  "only distant older chat photos remain lazy after React commits",
  async () => {
    await runBrowserHarness(
      "chat-photos",
      `
        import { initEmojiImageLoading } from "../features/emoji-images";
        initEmojiImageLoading();
        (${checkPhotoLoading.toString()})();
      `,
      "/messages/t/1/",
      '<main role="main"><div role="log" style="height:500px;overflow:auto"><div role="dialog"></div><div style="height:8000px"></div></div></main>',
      null,
    );
  },
  60_000,
);

async function checkPhotoLoading() {
  const result = document.getElementById("result")!;
  const log = document.querySelector('[role="log"]')!;
  const fibers = new WeakMap<Element, { stateNode: Element }>();
  const reactDOM = {
    __DOM_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE: {
      Events: [(node: Element) => fibers.get(node)],
    },
  };
  Object.assign(window, { require: (name: string) => (name === "ReactDOM" ? reactDOM : null) });
  const photo = (name: string, side = 250, loading?: "eager" | "lazy") => {
    const image = document.createElement("img");
    fibers.set(image, { stateNode: image });
    if (loading) image.loading = loading;
    image.style.cssText = `display:block;width:${side}px;height:${side}px`;
    image.setAttribute("src", `${location.origin}/chat-photos/${name}.svg`);
    return image;
  };
  const far = photo("far");
  if (far.loading !== "lazy") throw Error("detached photo missed");
  const near = photo("near");
  const avatar = photo("avatar", 32);
  const eager = photo("eager", 250, "eager");
  const orphan = photo("orphan");
  const dialog = photo("dialog");
  const preload = new Image();
  preload.src = `${location.origin}/preload`;
  if (preload.hasAttribute("loading")) throw Error("preload deferred");
  document.querySelector('[role="dialog"]')!.append(dialog);
  log.prepend(far, avatar, eager);
  log.append(near);
  far.src = far.getAttribute("src")!;
  log.scrollTop = log.scrollHeight;
  try {
    await new Promise<void>((resolve) => queueMicrotask(resolve));
    const check = (label: string, condition: boolean) => {
      if (!condition) {
        result.textContent = label;
        throw Error(label);
      }
    };
    check("older photo eager", far.loading === "lazy");
    check("page override lost", eager.loading === "eager");
    for (const image of [near, avatar, dialog, orphan]) {
      check(image.src, !image.hasAttribute("loading"));
    }
    const loaded = (image: HTMLImageElement) =>
      new Promise<void>((resolve, reject) => {
        if (image.complete) return resolve();
        image.onload = () => resolve();
        image.onerror = () => reject(Error(`failed to load ${image.src}`));
      });
    await loaded(near);
    check("current photo failed to load", near.complete && near.naturalWidth === 250);
    const initialRequests: string[] = await fetch("/chat-photos/requests").then((response) =>
      response.json(),
    );
    check(
      "current photo never requested on open",
      initialRequests.includes("/chat-photos/near.svg"),
    );
    check(
      "older photo requested before scrolling",
      !initialRequests.includes("/chat-photos/far.svg"),
    );
    log.scrollTop = 0;
    await loaded(far);
    check("older photo failed to load after scrolling", far.complete && far.naturalWidth === 250);
    const scrolledRequests: string[] = await fetch("/chat-photos/requests").then((response) =>
      response.json(),
    );
    check("current photo never requested", scrolledRequests.includes("/chat-photos/near.svg"));
    check("older photo never requested", scrolledRequests.includes("/chat-photos/far.svg"));
    far.src = `blob:${location.origin}/replacement`;
    check("recycled photo still deferred", !far.hasAttribute("loading"));
    result.textContent = "PASS";
  } catch (error) {
    result.textContent = String(error);
  }
}

// A viewer ResizeObserver can scan for dialogs after a later animation frame.
// Measure emoji sweeps in a document with only the emoji observer installed.
test.skipIf(!chromium)(
  "system emoji repairs cloned and moved sprites without global scans on additions",
  async () => {
    await runBrowserHarness(
      "system-emoji",
      `
        import { initSystemEmoji } from "../features/system-emoji";
        (${runEmojiFixture.toString()})(initSystemEmoji);
      `,
      "/messages",
      "",
    );
  },
  60_000,
);

async function runEmojiFixture(systemEmoji: typeof initSystemEmoji) {
  const result = document.getElementById("result")!;
  const settle = () => new Promise((resolve) => setTimeout(resolve, 100));
  const assert = (name: string, condition: boolean) => {
    if (!condition) throw new Error(name);
  };
  try {
    let documentSweeps = 0;
    const query = document.querySelectorAll.bind(document);
    Object.defineProperty(document, "querySelectorAll", {
      value: (selector: string) => {
        documentSweeps += 1;
        return query(selector);
      },
    });
    // System emoji: a new sprite gets its glyph without a document-wide
    // sweep, and placing the glyph does not trigger another pass.
    const glyphs = "[data-chatpane-system-emoji-glyph]";
    const sprite = '<span><img alt="😀" src="/images/emoji/1f600.png"></span>';
    const emojiBox = document.createElement("div");
    emojiBox.innerHTML = sprite;
    document.body.append(emojiBox);
    (window as unknown as { __CHATPANE_SETTINGS__: object }).__CHATPANE_SETTINGS__ = {
      system_emoji: true,
    };
    systemEmoji();
    await settle();
    assert("existing sprite glyph", emojiBox.querySelectorAll(glyphs).length === 1);
    documentSweeps = 0;
    emojiBox.insertAdjacentHTML("beforeend", sprite);
    await settle();
    assert("new sprite glyph", emojiBox.querySelectorAll(glyphs).length === 2);
    const clone = emojiBox.firstElementChild!.cloneNode(true) as Element;
    emojiBox.append(clone);
    await settle();
    assert("cloned sprites keep one glyph", clone.querySelectorAll(glyphs).length === 1);
    assert("cloning needs no global sweep", documentSweeps === 0);
    clone.remove();
    await settle();
    clone.querySelector("img")!.remove();
    documentSweeps = 0;
    emojiBox.append(clone);
    await settle();
    assert("detached sprite removal leaves no glyph", !clone.querySelector(glyphs));
    const firstSprite = emojiBox.querySelector("img")!;
    firstSprite.after(" text");
    await settle();
    assert(
      "emoji stays before inserted text",
      firstSprite.nextSibling === emojiBox.querySelector(glyphs),
    );
    assert(`added sprites and text caused ${documentSweeps} document sweeps`, documentSweeps === 0);
    emojiBox.querySelector("img")!.remove();
    await settle();
    assert("removed sprite loses its glyph", emojiBox.querySelectorAll(glyphs).length === 1);
    const remaining = emojiBox.querySelector("img")!;
    emojiBox.prepend(remaining.parentElement!);
    remaining.removeAttribute("alt");
    await settle();
    assert(
      "moved sprite without a label loses its glyph",
      !emojiBox.querySelector(glyphs) && !remaining.hasAttribute("data-chatpane-emoji-sprite"),
    );
    result.textContent = "PASS";
  } catch (error) {
    result.textContent = String(error);
  }
}

async function runBrowserHarness(
  name: string,
  entryContents: string,
  path: string,
  bodyHtml: string,
  virtualTimeBudget: number | null = 12000,
) {
  const directory = await mkdtemp(join(tmpdir(), `chatpane-${name}-`));
  try {
    const bundle = await build({
      stdin: { contents: entryContents, resolveDir: import.meta.dir },
      bundle: true,
      write: false,
    });
    const file = join(directory, "index.html");
    await writeFile(
      file,
      `<!doctype html><html><body>${bodyHtml}<pre id="result">RUNNING</pre>
        <script>
        globalThis.__CHATPANE_I18N__ = ${JSON.stringify(globalThis.__CHATPANE_I18N__)};
        window.requestAnimationFrame = callback => setTimeout(() => callback(performance.now()), 16);
        ${
          virtualTimeBudget === null
            ? `new MutationObserver(() => {
                fetch("/browser-result", { method: "POST", body: document.getElementById("result").textContent });
              }).observe(document.getElementById("result"), { childList: true });`
            : ""
        }
        ${bundle.outputFiles[0]!.text}
        </script></body></html>`,
    );
    const photoRequests: string[] = [];
    const completed = Promise.withResolvers<string>();
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: async (request) => {
        const path = new URL(request.url).pathname;
        if (path === "/browser-result") {
          completed.resolve(await request.text());
          return new Response(null, { status: 204 });
        }
        if (path === "/chat-photos/requests") return Response.json(photoRequests);
        if (path.startsWith("/chat-photos/") && path.endsWith(".svg")) {
          photoRequests.push(path);
          return new Response(
            '<svg xmlns="http://www.w3.org/2000/svg" width="250" height="250"><rect width="250" height="250" fill="blue"/></svg>',
            { headers: { "Content-Type": "image/svg+xml" } },
          );
        }
        return new Response(Bun.file(file));
      },
    });
    try {
      const process = Bun.spawn(
        [
          chromium!,
          "--headless",
          "--disable-gpu",
          "--no-sandbox",
          "--no-first-run",
          `--user-data-dir=${join(directory, "profile")}`,
          // DOM-dump mode bypasses native lazy loading. Photo assertions need
          // real rendering and report completion back to the fixture server.
          ...(virtualTimeBudget === null
            ? ["--blink-settings=lazyLoadEnabled=true"]
            : [`--virtual-time-budget=${virtualTimeBudget}`, "--dump-dom"]),
          new URL(path, server.url).href,
        ],
        { stdout: "pipe", stderr: "pipe", timeout: 30_000, killSignal: "SIGKILL" },
      );
      if (virtualTimeBudget === null) {
        try {
          const result = await Promise.race([
            completed.promise,
            process.exited.then((exit) => `browser exited (${exit}) before fixture completed`),
          ]);
          expect(result).toBe("PASS");
        } finally {
          process.kill();
          await process.exited;
        }
        return;
      }
      const [output, errors, exit] = await Promise.all([
        new Response(process.stdout).text(),
        new Response(process.stderr).text(),
        process.exited,
      ]);
      expect(exit, errors).toBe(0);
      expect(output.match(/<pre id="result">([^<]+)/)?.[1]).toBe("PASS");
    } finally {
      await server.stop(true);
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

test.skipIf(!chromium)(
  "Messenger-only observers stay off on login and checkpoint pages until Messenger mounts",
  async () => {
    await runBrowserHarness(
      "route-gate",
      `
        import { initComposerFocus } from "../features/composer-focus";
        import { initDownloadAnchors, registerAddedNodeSweep } from "../features/download-anchors";
        import { initListRowMarks } from "../features/list-row-marks";
        import { initMessageMarks } from "../features/message-marks";
        import { initScheduledSend } from "../features/scheduled-send";
        import { initSettingsButton } from "../features/settings-button";
        import { initSystemEmoji } from "../features/system-emoji";
        import { initThemeMarks } from "../features/theme-marks";
        import { initViewerControls } from "../features/viewer-controls";
        (${runRouteGateFixture.toString()})({
          initComposerFocus,
          initDownloadAnchors,
          initListRowMarks,
          initMessageMarks,
          initScheduledSend,
          initSettingsButton,
          initSystemEmoji,
          initThemeMarks,
          initViewerControls,
          registerAddedNodeSweep,
        });
      `,
      "/login.php",
      `<form><input name="email"><input name="pass" type="password"></form>`,
    );
  },
  60_000,
);

async function runRouteGateFixture(features: {
  initComposerFocus: typeof initComposerFocus;
  initDownloadAnchors: typeof initDownloadAnchors;
  initListRowMarks: typeof initListRowMarks;
  initMessageMarks: typeof initMessageMarks;
  initScheduledSend: typeof initScheduledSend;
  initSettingsButton: typeof initSettingsButton;
  initSystemEmoji: typeof initSystemEmoji;
  initThemeMarks: typeof initThemeMarks;
  initViewerControls: typeof initViewerControls;
  registerAddedNodeSweep: typeof registerAddedNodeSweep;
}) {
  const result = document.getElementById("result")!;
  const settle = () => new Promise((resolve) => setTimeout(resolve, 120));
  const assert = (name: string, condition: boolean) => {
    if (!condition) throw new Error(name);
  };
  try {
    let observeCalls = 0;
    const realObserve = MutationObserver.prototype.observe;
    MutationObserver.prototype.observe = function (target, options) {
      observeCalls += 1;
      return realObserve.call(this, target, options);
    };
    (window as unknown as { __CHATPANE_SETTINGS__: object }).__CHATPANE_SETTINGS__ = {
      system_emoji: true,
    };
    (window as unknown as { chatpaneVerifyResult: () => Promise<boolean> }).chatpaneVerifyResult =
      async () => false;
    (window as unknown as { chatpaneScheduledSend: () => Promise<object> }).chatpaneScheduledSend =
      async () => ({ items: [], claimed: null, saved: null, error: null, can_deliver: false });
    // The native macOS window outlives the previous page's open viewer.
    Object.defineProperty(navigator, "platform", { value: "MacIntel" });
    window.__CHATPANE_TITLE_BAR__ = {
      inset: 0,
      controls: null,
      minimize: true,
      maximize: true,
      maximized: false,
    };
    const viewerReports: boolean[] = [];
    Object.assign(window, {
      chatpaneMediaViewer: async (open: boolean) => viewerReports.push(open),
    });

    features.initComposerFocus();
    features.initSettingsButton();
    features.initDownloadAnchors();
    features.registerAddedNodeSweep(() => {});
    features.initScheduledSend();
    features.initThemeMarks();
    features.initMessageMarks();
    features.initListRowMarks();
    features.initSystemEmoji();
    features.initViewerControls();
    await settle();
    assert(`login page started ${observeCalls} observers`, observeCalls === 0);
    assert("login clears the last page's native viewer state", viewerReports.at(-1) === false);

    // Checkpoint stays gated off even when the auth cookie exists.
    // biome-ignore lint/suspicious/noDocumentCookie: simulate auth cookie in isolated harness.
    document.cookie = "c_user=123; path=/";
    history.pushState(null, "", "/checkpoint/123/");
    await settle();
    assert(`checkpoint page started ${observeCalls} observers`, observeCalls === 0);

    // Transition to Messenger: observers start cleanly and features activate.
    document.querySelector("form")!.remove();
    const header = document.createElement("header");
    header.innerHTML =
      '<div><button style="width:40px;height:40px"><svg><path d="M2.25 10a1.75 1.75 0 1 1 3.5 0"></path></svg></button></div><div>Compose</div>';
    const dl = document.createElement("a");
    dl.setAttribute("download", "photo.jpg");
    dl.setAttribute("target", "_blank");
    dl.href = "https://example.com/photo.jpg";
    const main = document.createElement("main");
    main.setAttribute("role", "main");
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    dialog.style.cssText = "position:fixed;inset:0";
    dialog.innerHTML = '<video controls style="width:80vw;height:80vh"></video>';
    document.body.prepend(header, dl, main, dialog);

    history.pushState(null, "", "/messages/t/1/");
    await settle();
    assert("Messenger observers started on navigation", observeCalls > 0);
    assert(
      "settings gear mounted after Messenger navigation",
      !!header.querySelector("[data-chatpane-settings-button]"),
    );
    assert(
      "download anchor target stripped after Messenger navigation",
      !dl.hasAttribute("target"),
    );
    assert(
      "media viewer marked after Messenger navigation",
      dialog.hasAttribute("data-chatpane-media-viewer"),
    );
    assert("viewer reported after Messenger navigation", viewerReports.at(-1) === true);
    result.textContent = "PASS";
  } catch (error) {
    result.textContent = String(error);
  }
}

test.skipIf(!chromium)(
  "direct /messenger_media/attachment/ loads run viewer controls and download sweeps on facebook.com",
  async () => {
    const directory = await mkdtemp(join(tmpdir(), "chatpane-messenger-media-"));
    try {
      const bundle = await build({
        stdin: {
          contents: `
            import { initDownloadAnchors } from "../features/download-anchors";
            import { initViewerControls } from "../features/viewer-controls";
            globalThis.__chatpaneTestLocation = {
              hostname: "www.facebook.com",
              pathname: "/messenger_media/attachment/",
              href: "https://www.facebook.com/messenger_media/attachment/?attachment_id=1",
            };
            (${runMessengerMediaFixture.toString()})(initViewerControls, initDownloadAnchors);
          `,
          resolveDir: import.meta.dir,
        },
        bundle: true,
        write: false,
        define: {
          location: "globalThis.__chatpaneTestLocation",
        },
      });
      const file = join(directory, "index.html");
      await writeFile(
        file,
        `<!doctype html><html><body>
          <div role="dialog" id="viewer" style="position:fixed;inset:0">
            <video controls style="width:80vw;height:80vh"></video>
            <a id="dl" download="clip.mp4" target="_blank" href="https://example.com/clip.mp4">Download</a>
          </div>
          <pre id="result">RUNNING</pre>
          <script>
          globalThis.__CHATPANE_I18N__ = ${JSON.stringify(globalThis.__CHATPANE_I18N__)};
          window.requestAnimationFrame = callback => setTimeout(() => callback(performance.now()), 16);
          ${bundle.outputFiles[0]!.text}
          </script></body></html>`,
      );
      const server = Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        fetch: () => new Response(Bun.file(file)),
      });
      try {
        const process = Bun.spawn(
          [
            chromium!,
            "--headless",
            "--disable-gpu",
            "--no-sandbox",
            "--no-first-run",
            `--user-data-dir=${join(directory, "profile")}`,
            "--virtual-time-budget=10000",
            "--dump-dom",
            new URL("/messenger_media/attachment/", server.url).href,
          ],
          { stdout: "pipe", stderr: "pipe", timeout: 30_000, killSignal: "SIGKILL" },
        );
        const [output, errors, exit] = await Promise.all([
          new Response(process.stdout).text(),
          new Response(process.stderr).text(),
          process.exited,
        ]);
        expect(exit, errors).toBe(0);
        expect(output.match(/<pre id="result">([^<]+)/)?.[1]).toBe("PASS");
      } finally {
        await server.stop(true);
      }
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  },
  60_000,
);

async function runMessengerMediaFixture(
  viewerControls: typeof initViewerControls,
  downloadAnchors: typeof initDownloadAnchors,
) {
  const result = document.getElementById("result")!;
  const viewer = document.getElementById("viewer")!;
  const dl = document.getElementById("dl")!;
  const settle = () => new Promise((resolve) => setTimeout(resolve, 120));
  const assert = (name: string, condition: boolean) => {
    if (!condition) throw new Error(name);
  };
  try {
    // biome-ignore lint/suspicious/noDocumentCookie: simulate auth cookie in isolated harness.
    document.cookie = "c_user=123; path=/";
    (window as unknown as { chatpaneVerifyResult: () => Promise<boolean> }).chatpaneVerifyResult =
      async () => false;
    viewerControls();
    downloadAnchors();
    await settle();
    assert(
      "viewer marked on /messenger_media/attachment/",
      viewer.hasAttribute("data-chatpane-media-viewer"),
    );
    assert("download target stripped on /messenger_media/attachment/", !dl.hasAttribute("target"));
    result.textContent = "PASS";
  } catch (error) {
    result.textContent = String(error);
  }
}

test.skipIf(!chromium)(
  "scheduled-send skips layout reads on nonempty typing and decouples delivery polling",
  async () => {
    await runBrowserHarness(
      "scheduled-send-rects",
      `
        import { initScheduledSend } from "../features/scheduled-send";
        (${runScheduledSendRectsFixture.toString()})(initScheduledSend);
      `,
      "/messages/t/456/",
      `<style>
        button,[role=button]{width:32px;height:32px}
        [contenteditable]{width:250px;min-height:30px}
        .row{display:flex}
        img{width:100px;height:70px}
        .parent-staged{display:none}
        #composer-parent.has-media .parent-staged{display:block}
      </style>
      <main role="main">
        <div role="log" data-thread-id="456"></div>
        <div id="composer-parent">
          <div role="region" id="region">
            <div class="row">
              <div contenteditable="true" role="textbox" id="composer"></div>
              <div id="emoji-wrapper"><div role="button"><svg width="20" height="20" viewBox="0 0 20 20"><path fill="rgb(0, 237, 136)" d="M10 0a10 10 0 1 0 0 20 10 10 0 0 0 0-20"/></svg></div></div>
            </div>
            <button><img alt="" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'/%3E"></button>
            <img class="parent-staged" alt="">
          </div>
        </div>
      </main>`,
      18000,
    );
  },
  60_000,
);

async function runScheduledSendRectsFixture(init: typeof initScheduledSend) {
  const result = document.getElementById("result")!;
  const box = document.getElementById("composer")!;
  const settle = (ms = 120) => new Promise((resolve) => setTimeout(resolve, ms));
  const assert = (name: string, condition: boolean) => {
    if (!condition) throw new Error(name);
  };
  const clock = () => document.querySelector<HTMLButtonElement>("[data-chatpane-schedule]");
  try {
    // biome-ignore lint/suspicious/noDocumentCookie: simulate auth cookie in isolated harness.
    document.cookie = "c_user=123; path=/";
    let listCalls = 0;
    window.__CHATPANE_SCHEDULED_SEND_AVAILABLE__ = true;
    const bridge = window as unknown as {
      chatpaneScheduledSend: (req: { op: string }) => Promise<object>;
    };
    bridge.chatpaneScheduledSend = async (req) => {
      if (req.op === "list") {
        listCalls += 1;
        if (listCalls === 1) throw new Error("transient startup failure");
      }
      return { items: [], claimed: null, saved: null, error: null, can_deliver: false };
    };

    init();
    await settle();
    assert("empty composer has no clock", !clock());

    box.textContent = "Draft 1";
    await settle();
    assert("initial text mounts clock", !!clock());

    let rectReads = 0;
    let textReads = 0;
    const innerText = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "innerText")!;
    Object.defineProperty(HTMLElement.prototype, "innerText", {
      ...innerText,
      get() {
        textReads++;
        return innerText.get!.call(this);
      },
    });
    const realRect = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = function () {
      rectReads += 1;
      return realRect.call(this);
    };

    try {
      for (const next of ["Draft 2", "Draft 3", "Draft 4", "Draft 5"]) {
        box.textContent = next;
        box.dispatchEvent(new InputEvent("input", { bubbles: true }));
        await settle();
      }
      // In-place Text node edits (with or without an input event) must also skip layout reads.
      (box.firstChild as Text).data = "Draft 6";
      await settle();
      (box.firstChild as Text).data = "Draft 7";
      box.dispatchEvent(new InputEvent("input", { bubbles: true }));
      await settle();
    } finally {
      Object.defineProperty(HTMLElement.prototype, "innerText", innerText);
    }
    assert(`nonempty text edits triggered ${textReads} innerText reads`, textReads === 0);
    assert(
      `nonempty text edits triggered ${rectReads} getBoundingClientRect calls`,
      rectReads === 0,
    );

    // Clearing a draft by editing its text node without an input event hides the clock.
    (box.firstChild as Text).data = "   ";
    await settle();
    assert("characterData clear without input hides clock", !clock());

    // Attachment insertion inside the composer still hides the clock.
    box.textContent = "Caption";
    await settle();
    assert("clock remounted for text", !!clock());
    const img = document.createElement("img");
    box.append(img);
    await settle();
    assert("attachment hides clock", !clock());
    img.remove();
    await settle();
    assert("removing attachment restores clock", !!clock());

    // Revealing an already-mounted attachment via style hides the clock, and hiding restores it.
    const staged = document.createElement("img");
    staged.style.display = "none";
    document.getElementById("region")!.append(staged);
    await settle();
    assert("hidden attachment keeps clock visible", !!clock());
    staged.style.display = "block";
    await settle();
    assert("revealing mounted attachment via style hides clock", !clock());
    staged.style.display = "none";
    await settle();
    assert("re-hiding mounted attachment restores clock", !!clock());
    staged.remove();
    await settle();

    // Toggling a class on the region's parent that reveals an attachment hides the clock.
    const parent = document.getElementById("composer-parent")!;
    parent.classList.add("has-media");
    await settle();
    assert("parent class revealing attachment hides clock", !clock());
    parent.classList.remove("has-media");
    await settle();
    assert("removing parent class restores clock", !!clock());

    // Hiding and re-showing the composer region keeps observing and restores the clock.
    const region = document.getElementById("region") as HTMLElement;
    region.hidden = true;
    await settle();
    assert("hiding region removes clock", !clock());
    region.hidden = false;
    await settle();
    assert("re-showing region restores clock", !!clock());
    region.style.display = "none";
    await settle();
    assert("display:none on region removes clock", !clock());
    region.style.display = "";
    await settle();
    assert("clearing display:none on region restores clock", !!clock());

    // A failed startup list retries once. An empty queue should then stay idle.
    await settle(5_500);
    assert(`failed startup list retried (${listCalls} calls)`, listCalls >= 2);
    const settledCalls = listCalls;
    rectReads = 0;
    await settle(5_500);
    assert(`steady delivery poll triggered ${rectReads} rect reads`, rectReads === 0);
    assert("empty queue stopped polling", listCalls === settledCalls);
    Element.prototype.getBoundingClientRect = realRect;

    const changeAccount = (id: string) => {
      // biome-ignore lint/suspicious/noDocumentCookie: Switch accounts without remounting the editor.
      document.cookie = `c_user=${id}; path=/`;
    };
    changeAccount("456");
    box.dispatchEvent(new InputEvent("input", { bubbles: true }));
    await settle();
    assert("input checks ownership on a mounted clock", listCalls === settledCalls + 1);
    changeAccount("789");
    (box.firstChild as Text).data = "Edited draft";
    await settle();
    assert("a text-only change also checks ownership", listCalls === settledCalls + 2);
    changeAccount("123");
    Object.defineProperty(document, "hidden", { value: true, configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
    await settle();
    assert("hiding refreshes a changed account", listCalls === settledCalls + 3);
    Reflect.deleteProperty(document, "hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    await settle();

    const emojiPath = document.querySelector("#emoji-wrapper path")!;
    emojiPath.setAttribute("fill", "rgb(255, 0, 0)");
    await settle();
    assert("clock follows a reused icon's fill", clock()?.style.color === "rgb(255, 0, 0)");
    clock()!.remove();
    await settle();
    assert("clock restored after React removes it", !!clock());

    const calls = listCalls;
    bridge.chatpaneScheduledSend = async (req) => {
      if (req.op === "list" && ++listCalls === calls + 1) throw new Error("failed open");
      const items =
        req.op === "cancel"
          ? []
          : [{ id: "1", due: Date.now(), status: "scheduled", text: "Saved" }];
      return { items, can_deliver: false };
    };
    clock()!.click();
    clock()!.click();
    await settle();
    assert("rapid clicks share a pending list request", listCalls === calls + 1);
    clock()!.click();
    await settle();
    assert(
      "panel can reopen after a failed request",
      !!document.querySelector(".chatpane-schedule-panel"),
    );
    parent.remove();
    await settle();
    assert(
      "removing an ancestor closes the detached composer's panel",
      !document.querySelector(".chatpane-schedule-panel"),
    );
    box.textContent = "";
    document.querySelector("main")!.append(parent);
    await settle();
    clock()!.click();
    await settle();
    document
      .querySelector<HTMLButtonElement>(".chatpane-schedule-item-actions button:last-child")!
      .click();
    await settle();
    assert(
      "cancelling the last item with no draft removes clock and panel",
      !clock() && !document.querySelector(".chatpane-schedule-panel"),
    );

    result.textContent = "PASS";
  } catch (error) {
    result.textContent = String(error);
  }
}

test.skipIf(!chromium)(
  "composer-focus catches composers revealed by attribute changes late in the 3s window without rAF polling",
  async () => {
    await runBrowserHarness(
      "composer-focus-attr",
      `
        import { initComposerFocus } from "../features/composer-focus";
        (${runComposerFocusFixture.toString()})(initComposerFocus);
      `,
      "/messages/t/1/",
      `<style>
        a{display:inline-block;width:120px;height:30px}
        [contenteditable]{width:240px;height:32px}
      </style>
      <nav role="navigation">
        <a id="link-2" href="/messages/t/2/">Chat 2</a>
        <a id="link-3" href="/messages/t/3/">Chat 3</a>
        <a id="link-4" href="/messages/t/4/">Chat 4</a>
        <a id="link-5" href="/messages/t/5/">Chat 5</a>
      </nav>
      <div id="shell-host">
        <div id="app-shell">
          <main role="main">
            <h2 id="heading" tabindex="-1">Conversation</h2>
            <div role="log" id="log-1"></div>
            <div id="composer-wrap"><div id="composer" contenteditable="true" role="textbox" hidden></div></div>
          </main>
        </div>
      </div>`,
      20000,
    );
  },
  60_000,
);

async function runComposerFocusFixture(init: typeof initComposerFocus) {
  const result = document.getElementById("result")!;
  const main = document.querySelector('[role="main"]')!;
  const link2 = document.getElementById("link-2") as HTMLAnchorElement;
  const link3 = document.getElementById("link-3") as HTMLAnchorElement;
  const link4 = document.getElementById("link-4") as HTMLAnchorElement;
  const link5 = document.getElementById("link-5") as HTMLAnchorElement;
  const shellHost = document.getElementById("shell-host")!;
  const wrap = document.getElementById("composer-wrap") as HTMLElement;
  const composer = document.getElementById("composer") as HTMLElement;
  const heading = document.getElementById("heading") as HTMLElement;
  const settle = (ms = 120) => new Promise((resolve) => setTimeout(resolve, ms));
  const assert = (name: string, condition: boolean) => {
    if (!condition) throw new Error(name);
  };
  try {
    let rafCount = 0;
    const baseRaf = window.requestAnimationFrame;
    window.requestAnimationFrame = (cb) => {
      rafCount += 1;
      return baseRaf(cb);
    };
    init();

    // Case 1: composer revealed via removing `hidden` at 1.9 s.
    link2.addEventListener("click", (event) => {
      event.preventDefault();
      link2.focus();
      history.pushState(null, "", "/messages/t/2/");
      main.querySelector('[role="log"]')?.remove();
      const nextLog = document.createElement("div");
      nextLog.setAttribute("role", "log");
      main.prepend(nextLog);
    });
    rafCount = 0;
    link2.click();
    await settle(1_900);
    assert(`waiting 1.9s ran only ${rafCount} rAFs (no per-frame polling)`, rafCount < 15);
    assert("hidden composer not focused yet", document.activeElement !== composer);
    composer.hidden = false;
    await settle(120);
    assert("composer focused after hidden removed at 1.9s", document.activeElement === composer);

    // Case 2: ancestor wrapper revealed via style.display at 1.9 s + heading steal recovery.
    wrap.style.display = "none";
    link3.addEventListener("click", (event) => {
      event.preventDefault();
      link3.focus();
      history.pushState(null, "", "/messages/t/3/");
      main.querySelector('[role="log"]')?.remove();
      const nextLog = document.createElement("div");
      nextLog.setAttribute("role", "log");
      main.prepend(nextLog);
    });
    rafCount = 0;
    link3.click();
    await settle(1_900);
    assert(`ancestor wait 1.9s ran only ${rafCount} rAFs`, rafCount < 15);
    wrap.style.display = "block";
    await settle(120);
    assert(
      "composer focused after ancestor style revealed at 1.9s",
      document.activeElement === composer,
    );

    // Messenger moving focus to heading during the settle window returns focus to composer.
    heading.focus();
    await settle(120);
    assert("focus returned from heading to composer", document.activeElement === composer);

    // Case 3: composer mounted with `inert` (non-zero rect) becomes focusable at 1.9 s.
    composer.blur();
    composer.inert = true;
    link4.addEventListener("click", (event) => {
      event.preventDefault();
      link4.focus();
      history.pushState(null, "", "/messages/t/4/");
      main.querySelector('[role="log"]')?.remove();
      const nextLog = document.createElement("div");
      nextLog.setAttribute("role", "log");
      main.prepend(nextLog);
    });
    rafCount = 0;
    link4.click();
    await settle(1_900);
    assert(`inert wait 1.9s ran only ${rafCount} rAFs`, rafCount < 15);
    assert("inert composer not focused yet", document.activeElement !== composer);
    composer.inert = false;
    await settle(120);
    assert("composer focused after inert removed at 1.9s", document.activeElement === composer);

    // Case 4 (S6): navigating Back during the settle window must not steal
    // focus from the destination thread's heading.
    history.back();
    await settle(80);
    assert("Back left thread 4", location.pathname === "/messages/t/3/");
    heading.focus();
    await settle(120);
    assert(
      "Back during settle leaves destination heading focused",
      document.activeElement === heading,
    );

    // Case 5 (S3): replacing a wrapper ancestor above <main> at 1.9 s still
    // focuses the replacement composer without per-frame rAF polling.
    link5.addEventListener("click", (event) => {
      event.preventDefault();
      link5.focus();
      history.pushState(null, "", "/messages/t/5/");
    });
    rafCount = 0;
    link5.click();
    await settle(1_900);
    assert(`wrapper-replacement wait 1.9s ran only ${rafCount} rAFs`, rafCount < 15);
    const nextShell = document.createElement("div");
    nextShell.id = "app-shell-2";
    nextShell.innerHTML =
      '<main role="main"><h2 tabindex="-1">Chat 5</h2><div role="log"></div><div id="composer-5" contenteditable="true" role="textbox"></div></main>';
    shellHost.replaceChildren(nextShell);
    await settle(120);
    assert(
      "composer focused after replacing ancestor above <main> at 1.9s",
      document.activeElement === document.getElementById("composer-5"),
    );
    const old = document.getElementById("composer-5")!;
    const replacement = old.cloneNode() as HTMLElement;
    old.remove();
    await settle();
    nextShell.querySelector("main")!.append(replacement);
    await settle();
    assert(
      "replacement focused across a gap during settle",
      document.activeElement === replacement,
    );
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
    replacement.replaceWith(old);
    await settle();
    assert("Tab cancels editor replacement recovery", document.activeElement !== old);

    result.textContent = "PASS";
  } catch (error) {
    result.textContent = String(error);
  }
}
