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
    const assertStoredWidth = (width: number) => {
      const style = getComputedStyle(nav);
      assert("stored flex basis", style.flexBasis === `${width}px`);
      const cap = host.getBoundingClientRect().width - 660;
      assert(
        "stored width respects cap",
        Math.abs(Number.parseFloat(style.width) - Math.min(width, cap)) < 1,
      );
    };
    // A stored width holds from the first paint, before the list is marked.
    assertStoredWidth(330);
    host.append(nav);
    assertStoredWidth(330);
    host.prepend(nav);
    await settle();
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
