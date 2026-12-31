import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "esbuild";

const chromium =
  (Bun.env.CHROME_BIN && Bun.which(Bun.env.CHROME_BIN)) ||
  Bun.which("google-chrome") ||
  Bun.which("chromium");

test.skipIf(!chromium)(
  "late bubble classes and pane drag termination work in a real DOM",
  async () => {
    const directory = await mkdtemp(join(tmpdir(), "chatpane-pane-gradient-"));
    const bundle = await build({
      stdin: {
        contents: `
          import { initChatGradient } from "../features/chat-gradient";
          import { initPaneResize } from "../features/pane-resize";
          (${runFixtures.toString()})(initChatGradient, initPaneResize);
        `,
        resolveDir: import.meta.dir,
      },
      bundle: true,
      write: false,
    });
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: () =>
        new Response(
          `<!doctype html><html><body><pre id="result">RUNNING</pre>
          <script>${bundle.outputFiles[0]!.text}</script></body></html>`,
          {
            headers: { "Content-Type": "text/html" },
          },
        ),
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
          new URL("/messages", server.url).href,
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
      await rm(directory, { recursive: true, force: true });
    }
  },
  60_000,
);

async function runFixtures(gradient: () => void, panes: () => void) {
  const result = document.getElementById("result")!;
  const assert = (name: string, condition: boolean) => {
    if (!condition) throw new Error(name);
  };
  const settle = () => new Promise((resolve) => setTimeout(resolve, 1100));
  try {
    const host = document.createElement("div");
    host.innerHTML = `<nav role="navigation" style="width:240px"></nav>
      <main role="main"><div style="display:flex;flex-direction:row;width:1000px">
        <div style="width:700px;--chat-outgoing-message-background-gradient:linear-gradient(red, blue)">
          <div role="log"><div style="height:400px;overflow-y:auto"><div data-scope="messages_table"></div></div></div>
        </div><aside style="min-width:300px"></aside>
      </div></main>`;
    document.body.append(host);
    const sheet = document.createElement("style");
    sheet.textContent =
      ".early { background-color:var(--chat-outgoing-message-bubble-background-color) }";
    document.head.append(sheet);
    let saves = 0;
    Object.assign(window, {
      __CHATPANE_SETTINGS__: { pane_widths: { list: 330, details: null } },
      __TAURI_INTERNALS__: {
        invoke: async (_command: string, args: { event: string }) => {
          if (args.event === "chatpane:pane-widths") saves++;
        },
      },
    });
    gradient();
    panes();
    const nav = host.querySelector<HTMLElement>('[role="navigation"]')!;
    const assertStoredWidth = (width: number, detailsReserve = 300) => {
      const style = getComputedStyle(nav);
      assert("stored flex basis", style.flexBasis === `${width}px`);
      const cap = host.getBoundingClientRect().width - 360 - detailsReserve;
      assert(
        "stored width respects cap",
        Math.abs(Number.parseFloat(style.width) - Math.min(width, cap)) < 1,
      );
    };
    // A stored width holds from the first paint, before the list is marked.
    assertStoredWidth(330, 0);
    host.append(nav);
    assertStoredWidth(330, 0);
    host.prepend(nav);
    await settle();
    assertStoredWidth(330, 300);
    const css = document.getElementById("chatpane-chat-gradient")!;
    assert("initial bubble class", css.textContent!.includes(".early"));
    if (CSS.supports("animation-timeline", "view()")) {
      assert(
        "scrollport height tracked for view() pixel offsets",
        document.documentElement.style.getPropertyValue("--chatpane-grad-h") === "400px",
      );
    }
    sheet.sheet!.insertRule(
      ".late { background-color:var(--chat-outgoing-message-bubble-background-color) }",
    );
    sheet.sheet!.insertRule(".fb-narrow-hidden { position: absolute; }");
    await settle();
    assert("late bubble class", css.textContent!.includes(".late"));

    assert("unpositioned pane gets relative", getComputedStyle(nav).position === "relative");
    nav.classList.add("fb-narrow-hidden");
    assert(
      "competing position class wins in narrow mode",
      getComputedStyle(nav).position === "absolute",
    );
    nav.classList.remove("fb-narrow-hidden");

    const edge = host.querySelector<HTMLElement>('.chatpane-pane-edge[data-pane="list"]')!;
    edge.setPointerCapture = () => {
      throw new DOMException("capture unavailable", "NotFoundError");
    };
    for (const terminal of ["pointerup", "pointercancel", "lostpointercapture"]) {
      const before = saves;
      const pointerId = 7;
      edge.dispatchEvent(new PointerEvent("pointerdown", { pointerId, button: 0, clientX: 240 }));
      edge.dispatchEvent(new PointerEvent("pointermove", { pointerId, clientX: 270 }));
      document.body.dispatchEvent(new PointerEvent("pointerup", { pointerId: 8, bubbles: true }));
      assert("another pointer cannot end drag", edge.classList.contains("dragging"));
      const target = terminal === "lostpointercapture" ? edge : document.body;
      target.dispatchEvent(new PointerEvent(terminal, { pointerId, bubbles: true }));
      assert(
        "drag marker cleared",
        !document.documentElement.hasAttribute("data-chatpane-resizing"),
      );
      assert("edge marker cleared", !edge.classList.contains("dragging"));
      // Messenger's own inline width comes back once the drag's sizing goes.
      assert("original inline width restored", edge.parentElement!.style.width === "240px");
      assertStoredWidth(window.__CHATPANE_SETTINGS__!.pane_widths!.list!);
      const saved = saves;
      assert("changed width saved once", saved === before + 1);
      edge.dispatchEvent(new PointerEvent("lostpointercapture", { pointerId }));
      document.body.dispatchEvent(new PointerEvent("pointerup", { pointerId, bubbles: true }));
      assert("duplicate termination does not save twice", saves === saved);
    }

    // Narrow windows show the list alone, filling the window, with the chat hidden.
    const main = host.querySelector('[role="main"]')!;
    for (const listFirst of [true, false]) {
      if (listFirst) host.prepend(nav);
      else host.append(nav);
      assertStoredWidth(window.__CHATPANE_SETTINGS__!.pane_widths!.list!);
      main.setAttribute("aria-hidden", "true");
      assert("list shown alone keeps its own width", getComputedStyle(nav).width === "240px");
      assert("list shown alone has no edge", getComputedStyle(edge).display === "none");
      main.removeAttribute("aria-hidden");
    }
    // Narrow chat-only view hides the list itself; neither width nor edge applies.
    nav.setAttribute("aria-hidden", "true");
    assert("hidden list keeps its own width", getComputedStyle(nav).width === "240px");
    assert("hidden list has no edge", getComputedStyle(edge).display === "none");
    nav.removeAttribute("aria-hidden");

    // S5: A [role="log"] that mounts late inside an already-sized [role="main"]
    // still attaches the details resize handle (without resizing [role="main"]).
    main.innerHTML = `<div style="width:1000px;height:400px">Loading thread...</div>`;
    await new Promise((resolve) => setTimeout(resolve, 150));
    assert(
      "details edge absent while log is unmounted",
      !main.querySelector('.chatpane-pane-edge[data-pane="details"]'),
    );
    main.innerHTML = `<div style="display:flex;flex-direction:row;width:1000px;height:400px">
      <div style="width:700px"><div role="log"></div></div>
      <aside id="late-details" style="min-width:300px"></aside>
    </div>`;
    await new Promise((resolve) => setTimeout(resolve, 150));
    const lateDetails = document.getElementById("late-details")!;
    assert(
      "late-mounted log attaches details resize handle",
      lateDetails.querySelector('.chatpane-pane-edge[data-pane="details"]') !== null,
    );
    const log = main.querySelector('[role="log"]')!;
    log.removeAttribute("role");
    await new Promise((resolve) => setTimeout(resolve, 150));
    assert(
      "removing the log role detaches the details handle",
      !lateDetails.querySelector(".chatpane-pane-edge"),
    );
    log.setAttribute("role", "log");
    await new Promise((resolve) => setTimeout(resolve, 150));
    assert(
      "restoring the log role reattaches the details handle",
      !!lateDetails.querySelector(".chatpane-pane-edge"),
    );

    // Let the previous gradient tick switch to its idle timeout.
    await settle();
    lateDetails.style.setProperty(
      "--chat-outgoing-message-background-gradient",
      "linear-gradient(red, blue)",
    );
    history.pushState({}, "", "/messages/t/42/");
    await new Promise((resolve) => setTimeout(resolve, 1300));
    sheet.sheet!.insertRule(
      ".resumed { background-color:var(--chat-outgoing-message-bubble-background-color) }",
    );
    await settle();
    assert(
      "gradient chat resumes the one-second cadence after idle",
      css.textContent!.includes(".resumed"),
    );

    result.textContent = "PASS";
  } catch (error) {
    result.textContent = `FAIL: ${String(error)}`;
  }
}

test.skipIf(!chromium)(
  "chat gradient view() varies position by bubble height without breaking scroll containers",
  async () => {
    const directory = await mkdtemp(join(tmpdir(), "chatpane-gradient-view-"));
    const bundle = await build({
      stdin: {
        contents: `
          import {
            chatGradientCss,
            collectBubbleClasses,
            collectOverflowHiddenClasses,
          } from "./chat-gradient";
          (${runGradientViewFixture.toString()})(
            chatGradientCss,
            collectBubbleClasses,
            collectOverflowHiddenClasses,
          );
        `,
        resolveDir: import.meta.dir,
      },
      bundle: true,
      write: false,
    });
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: () =>
        new Response(
          `<!doctype html><html><body><pre id="result">RUNNING</pre>
          <script>${bundle.outputFiles[0]!.text}</script></body></html>`,
          {
            headers: { "Content-Type": "text/html" },
          },
        ),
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
          "--virtual-time-budget=4000",
          "--dump-dom",
          new URL("/messages", server.url).href,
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
      await rm(directory, { recursive: true, force: true });
    }
  },
  60_000,
);

function runGradientViewFixture(
  buildCss: (
    bubbles: readonly string[],
    overflowX: readonly string[],
    overflowY: readonly string[],
  ) => string,
  collectBubbles: (rules: ArrayLike<unknown>, into: Set<string>) => void,
  collectHidden: (
    rules: ArrayLike<unknown>,
    into: { readonly x: Set<string>; readonly y: Set<string> },
  ) => void,
) {
  const result = document.getElementById("result")!;
  const assert = (name: string, condition: boolean) => {
    if (!condition) throw new Error(name);
  };
  try {
    document.documentElement.setAttribute("data-chatpane-chats", "");
    const sheet = document.createElement("style");
    sheet.textContent = `
      .bubble-bg { background-color: var(--chat-outgoing-message-bubble-background-color); }
      .ox-hidden { overflow-x: hidden; }
      .oy-hidden { overflow-y: hidden; }
      .oy-auto { overflow-y: auto; }
    `;
    document.head.append(sheet);
    const bubbles = new Set<string>();
    const hidden = { x: new Set<string>(), y: new Set<string>() };
    collectBubbles(sheet.sheet!.cssRules, bubbles);
    collectHidden(sheet.sheet!.cssRules, hidden);
    const injected = document.createElement("style");
    injected.textContent = buildCss([...bubbles], [...hidden.x], [...hidden.y]);
    document.head.append(injected);

    const main = document.createElement("main");
    main.setAttribute("role", "main");
    main.innerHTML = `<div style="--chat-outgoing-message-background-gradient: linear-gradient(#aa00ff, #0070f6); --chatpane-grad-h: 400px;">
      <div role="log"><div id="grad-scroller" style="height:400px;overflow-y:auto;">
        <div style="height:100px;"></div>
        <div data-scope="messages_table">
          <div id="tall-wrap" class="ox-hidden oy-hidden">
            <div id="tall-bubble" class="bubble-bg" style="height:180px;">Tall bubble</div>
          </div>
          <div id="short-wrap" class="ox-hidden oy-hidden">
            <div id="short-bubble" class="bubble-bg" style="height:36px;">Short bubble</div>
          </div>
          <div id="oversized-wrap" class="ox-hidden oy-hidden">
            <div id="oversized-bubble" class="bubble-bg" style="height:800px;">Oversized bubble</div>
          </div>
          <div id="non-bubble-hidden" class="ox-hidden oy-hidden" style="height:24px;">
            <div>Incoming or media</div>
          </div>
          <div id="ox-only-ancestor" class="ox-hidden" style="height:40px;">
            <div class="bubble-bg" style="height:160px;">Single-axis hidden ancestor</div>
          </div>
        </div>
        <div style="height:400px;"></div>
      </div></div>
    </div>`;
    document.body.append(main);

    let tries = 0;
    const verify = () => {
      try {
        const tall = document.getElementById("tall-bubble")!;
        const anim = tall.getAnimations()[0];
        if (
          CSS.supports("animation-timeline", "view()") &&
          (!anim || anim.pending || anim.timeline?.currentTime == null) &&
          ++tries < 60
        ) {
          setTimeout(verify, 50);
          return;
        }
        const tallWrap = getComputedStyle(document.getElementById("tall-wrap")!);
        assert(
          "outgoing bubble wrapper with hidden on both axes switches to clip",
          tallWrap.overflowX === "clip" && tallWrap.overflowY === "clip",
        );
        const nonBubble = getComputedStyle(document.getElementById("non-bubble-hidden")!);
        assert(
          "non-bubble overflow:hidden elements stay untouched",
          nonBubble.overflowX === "hidden" && nonBubble.overflowY === "hidden",
        );
        const oxOnly = document.getElementById("ox-only-ancestor")!;
        oxOnly.scrollTop = 40;
        assert(
          "outgoing bubble ancestor with only overflow-x:hidden stays vertically scrollable",
          oxOnly.scrollTop > 0 && getComputedStyle(oxOnly).overflowY === "auto",
        );
        if (CSS.supports("animation-timeline", "view()")) {
          const short = document.getElementById("short-bubble")!;
          const oversized = document.getElementById("oversized-bubble")!;
          const tallPosY = Number.parseFloat(getComputedStyle(tall).backgroundPositionY);
          const shortPosY = Number.parseFloat(getComputedStyle(short).backgroundPositionY);
          const oversizedPosY = Number.parseFloat(getComputedStyle(oversized).backgroundPositionY);
          const tallBottomSample = tall.offsetHeight - tallPosY;
          const shortTopSample = -shortPosY;
          const shortBottomSample = short.offsetHeight - shortPosY;
          const oversizedTopSample = -oversizedPosY;
          assert(
            `adjacent bubbles of different heights align continuously (${tallPosY}px vs ${shortPosY}px vs ${oversizedPosY}px)`,
            tallPosY !== shortPosY &&
              Math.abs(tallBottomSample - shortTopSample) < 1 &&
              Math.abs(shortBottomSample - oversizedTopSample) < 1 &&
              Math.abs(tallPosY + 100) < 1 &&
              Math.abs(shortPosY + 280) < 1 &&
              Math.abs(oversizedPosY + 316) < 1,
          );
        }
        result.textContent = "PASS";
      } catch (error) {
        result.textContent = `FAIL: ${String(error)}`;
      }
    };
    verify();
  } catch (error) {
    result.textContent = `FAIL: ${String(error)}`;
  }
}

test.skipIf(!chromium)(
  "sidebar resize works at mid-size windows and adapts to side-by-side vs overlay details",
  async () => {
    const directory = await mkdtemp(join(tmpdir(), "chatpane-pane-sizes-"));
    const bundle = await build({
      stdin: {
        contents: `
          import { initPaneResize } from "../features/pane-resize";
          (${runPaneWindowSizeFixture.toString()})(initPaneResize);
        `,
        resolveDir: import.meta.dir,
      },
      bundle: true,
      write: false,
    });
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: () =>
        new Response(
          `<!doctype html><html><body style="margin:0"><pre id="result">RUNNING</pre>
          <script>${bundle.outputFiles[0]!.text}</script></body></html>`,
          {
            headers: { "Content-Type": "text/html" },
          },
        ),
    });
    try {
      const process = Bun.spawn(
        [
          chromium!,
          "--headless",
          "--disable-gpu",
          "--no-sandbox",
          "--no-first-run",
          "--window-size=1200,700",
          `--user-data-dir=${join(directory, "profile")}`,
          "--virtual-time-budget=10000",
          "--dump-dom",
          new URL("/messages", server.url).href,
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
      await rm(directory, { recursive: true, force: true });
    }
  },
  60_000,
);

async function runPaneWindowSizeFixture(panes: () => void) {
  const result = document.getElementById("result")!;
  const assert = (name: string, condition: boolean) => {
    if (!condition) throw new Error(name);
  };
  const wait = (ms = 200) => new Promise((resolve) => setTimeout(resolve, ms));
  const flushFrame = () => wait(30);
  // Headless Chromium with --virtual-time-budget does not pump compositor rAF ticks.
  window.requestAnimationFrame = (cb) => window.setTimeout(() => cb(performance.now()), 16);
  window.cancelAnimationFrame = (id) => window.clearTimeout(id);
  try {
    Object.assign(window, {
      __CHATPANE_SETTINGS__: { pane_widths: { list: null, details: 320 } },
      __TAURI_INTERNALS__: {
        invoke: async () => {},
      },
    });
    // Mirror Messenger's outer flex row (16px right padding) and 300px nav minimum.
    const shell = document.createElement("div");
    shell.style.cssText =
      "display:flex;flex-direction:row;box-sizing:border-box;width:839px;height:600px;padding-right:16px;";
    shell.innerHTML = `
      <nav role="navigation" style="flex:0 1 auto;width:300px;min-width:300px;"></nav>
      <main role="main" style="flex:1 1 0;min-width:0;display:flex;">
        <div id="row" style="display:flex;flex-direction:row;flex:1 1 0;min-width:0;padding:0 8px;box-sizing:border-box;">
          <div id="chat" style="flex:2 1 0;min-width:300px;" aria-hidden="false">
            <div role="log" style="height:500px;"></div>
          </div>
        </div>
      </main>`;
    document.body.append(shell);
    panes();
    await wait(250);

    const nav = shell.querySelector<HTMLElement>('[role="navigation"]')!;
    const row = document.getElementById("row")!;
    const chat = document.getElementById("chat")!;
    const listEdge = nav.querySelector<HTMLElement>('.chatpane-pane-edge[data-pane="list"]')!;
    assert("list edge attached at 839px", listEdge !== null);
    listEdge.setPointerCapture = () => {};

    // 1. At 839px with details closed, dragging right must actually widen the sidebar
    //    past 300px (previously clamped to calc(100% - 660px) = 163px <= min-width 300px).
    listEdge.dispatchEvent(
      new PointerEvent("pointerdown", { pointerId: 1, button: 0, clientX: 300 }),
    );
    listEdge.dispatchEvent(new PointerEvent("pointermove", { pointerId: 1, clientX: 433 }));
    await flushFrame();
    assert(
      `live drag widens sidebar at 839px (got ${nav.getBoundingClientRect().width})`,
      Math.abs(nav.getBoundingClientRect().width - 433) < 1,
    );
    document.body.dispatchEvent(new PointerEvent("pointerup", { pointerId: 1, bubbles: true }));
    assert(
      `stored 433px width holds at 839px after release (got ${nav.getBoundingClientRect().width})`,
      Math.abs(nav.getBoundingClientRect().width - 433) < 1,
    );

    // 2. Open side-by-side details at 1000px: list yields to calc(100% - 660px) = 324px
    //    so chat + details fit without overflowing the shell.
    shell.style.width = "1000px";
    const details = document.createElement("aside");
    details.style.cssText = "flex:1 1 300px;min-width:300px;";
    row.append(details);
    await wait(250);
    assert(
      "details reserve activates for side-by-side details",
      document.documentElement.style.getPropertyValue("--chatpane-details-reserve") === "300px",
    );
    assert(
      `list yields to 324px when side-by-side details opens at 1000px (got ${nav.getBoundingClientRect().width})`,
      Math.abs(nav.getBoundingClientRect().width - 324) < 1,
    );
    assert(
      "details resize edge attaches when side-by-side",
      details.querySelector('.chatpane-pane-edge[data-pane="details"]') !== null,
    );
    assert("no horizontal overflow at 1000px", shell.scrollWidth <= shell.clientWidth);
    shell.style.width = "1160px";
    await wait(50);
    assert(
      `stored details width applies when side-by-side at 1160px (got ${details.getBoundingClientRect().width})`,
      Math.abs(details.getBoundingClientRect().width - 320) < 1,
    );

    // 3. Narrow to 839px with details in full-width overlay mode (chat aria-hidden="true"):
    //    list reclaims its 433px width, details fills main (not pinned to stored 320px),
    //    details edge is detached, and dragging the list still works against the overlay.
    shell.style.width = "839px";
    chat.setAttribute("aria-hidden", "true");
    chat.style.cssText = "position:absolute;width:300px;min-width:0;visibility:hidden;";
    details.style.cssText = "flex:1 1 300px;min-width:300px;max-width:100%;";
    await wait(250);
    assert(
      "details reserve clears in overlay mode",
      document.documentElement.style.getPropertyValue("--chatpane-details-reserve") === "",
    );
    assert(
      `list keeps 433px in overlay mode at 839px (got ${nav.getBoundingClientRect().width})`,
      Math.abs(nav.getBoundingClientRect().width - 433) < 1,
    );
    assert(
      `overlay details fills main instead of stored 320px (got ${details.getBoundingClientRect().width})`,
      details.getBoundingClientRect().width > 360,
    );
    assert(
      "details resize edge detaches in overlay mode",
      details.querySelector('.chatpane-pane-edge[data-pane="details"]') === null,
    );
    // Drag list narrower then wider again while overlay is open (not blocked by hidden 300px chat).
    listEdge.dispatchEvent(
      new PointerEvent("pointerdown", { pointerId: 2, button: 0, clientX: 433 }),
    );
    listEdge.dispatchEvent(new PointerEvent("pointermove", { pointerId: 2, clientX: 340 }));
    await flushFrame();
    assert(
      `list shrinks cleanly in overlay mode (got ${nav.getBoundingClientRect().width})`,
      Math.abs(nav.getBoundingClientRect().width - 340) < 1,
    );
    listEdge.dispatchEvent(new PointerEvent("pointermove", { pointerId: 2, clientX: 410 }));
    await flushFrame();
    assert(
      `list widens cleanly in overlay mode (got ${nav.getBoundingClientRect().width})`,
      Math.abs(nav.getBoundingClientRect().width - 410) < 1,
    );
    document.body.dispatchEvent(new PointerEvent("pointerup", { pointerId: 2, bubbles: true }));

    // 4. Close details at 1000px: reserve stays cleared and list keeps its width.
    shell.style.width = "1000px";
    chat.setAttribute("aria-hidden", "false");
    chat.style.cssText = "flex:2 1 0;min-width:300px;";
    details.remove();
    await wait(250);
    assert(
      `list holds 410px after closing details (got ${nav.getBoundingClientRect().width})`,
      Math.abs(nav.getBoundingClientRect().width - 410) < 1,
    );

    result.textContent = "PASS";
  } catch (error) {
    result.textContent = `FAIL: ${String(error)}`;
  }
}
