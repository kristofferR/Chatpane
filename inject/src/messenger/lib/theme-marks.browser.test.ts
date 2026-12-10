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
  "theme marks follow Messenger's structure and only run while a theme uses them",
  async () => {
    const directory = await mkdtemp(join(tmpdir(), "chatpane-theme-marks-"));
    const bundle = await build({
      stdin: {
        contents: `
          import { initThemeMarks } from "../features/theme-marks";
          (${runFixture.toString()})(initThemeMarks);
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
          { headers: { "Content-Type": "text/html" } },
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
          "--virtual-time-budget=5000",
          "--dump-dom",
          server.url.href,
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

async function runFixture(initThemeMarks: () => void) {
  const result = document.getElementById("result")!;
  // An icon button: its path's start is what the marks read.
  const icon = (path: string, extra = "") =>
    `<div role="button" ${extra}><svg viewBox="0 0 16 16"><path d="${path}"></path></svg></div>`;
  const PLUS = "M8 .5a7.5 7.5 0 1 0 0 15 7.5 7.5 0 0 0 0-15zM8.75 4.5";
  const CANCEL = "M8 .5a7.5 7.5 0 1 0 0 15 7.5 7.5 0 0 0 0-15zm2.78 4.72a.75";
  const LIKE = "M16,9.1c0-0.8-0.3-1.1-0.6-1.3";
  const SEND = "M16.6915026,12.4744748 L3.50612381";
  const composer = (tools: string, tail: string, extra = "") => `
    <div role="region" id="composer">
      <h3>heading</h3>
      ${tools}
      <div id="field"><div role="textbox" contenteditable="true" id="textbox"></div>${icon("M210.5,405 C209.121,405", 'id="emoji"')}</div>
      <span id="tail">${tail}</span>
      ${extra}
    </div>`;
  const TOOLS = `<div id="tools">${icon(PLUS, 'id="plus"')}${icon("M7 4.25a1.25 1.25 0 1 1-2.5 0", 'id="attach"')}${icon("M8.305 1h-.61c-1.368", 'id="sticker"')}${icon("M7.695 1h.61c1.367", 'id="gif"')}</div>`;

  document.body.insertAdjacentHTML(
    "afterbegin",
    `<div id="app">
      <div role="navigation" id="list">
        <div id="list-header"><div><div><h1><a href="/messages/t/">Chats</a></h1>
          ${icon("M2.25 10a1.75 1.75 0 1 1 3.5 0", 'id="list-menu" aria-haspopup="menu"')}
          <a href="/messages/new/" id="new">new</a></div></div></div>
        <label><input type="search"></label>
        <div role="grid"><div role="row"><a role="link" href="/messages/t/1/">a chat</a></div></div>
      </div>
      <div role="main" id="main">
        <div id="header" style="display:flex">
          <div role="button" id="back">back</div>
          ${icon("M4.776 1.111a1.728 1.728 0 0 0-2.5", 'id="audio"')}
          ${icon("M6.304 2h-.108c-1.133 0-2.058", 'id="video"')}
          ${icon("M18,10 C16.6195,10 15.5,11.119", 'id="info" aria-expanded="false"')}
        </div>
        <div id="chat"><div role="log" id="log"><div>a message</div></div>
          <div id="composer-host"><div id="bar"><div><div id="reply-text">
            <div id="reply-title"><h3>title</h3></div><div id="reply-quote">quote</div>
          </div></div></div>${composer(TOOLS, icon(LIKE, 'id="like"'))}</div>
        </div>
      </div>
    </div>`,
  );
  const ui = (id: string) => document.getElementById(id)?.getAttribute("data-chatpane-ui") ?? null;
  const assert = (name: string, actual: unknown, expected: unknown) => {
    if (actual !== expected)
      throw new Error(`${name}: ${String(actual)}, expected ${String(expected)}`);
  };
  const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
  // Headless virtual time runs timers but not always animation frames, which
  // the marks wait for after typing: a timer stands in for each frame.
  window.requestAnimationFrame = (callback) =>
    window.setTimeout(() => callback(performance.now()), 16);
  const frame = () => new Promise((resolve) => setTimeout(resolve, 50));
  let intervals = 0;
  let listChanges = 0;
  const nativeSetInterval = window.setInterval.bind(window);
  window.setInterval = ((...args: Parameters<typeof nativeSetInterval>) => {
    intervals++;
    return nativeSetInterval(...args);
  }) as typeof window.setInterval;
  document.addEventListener("chatpane:theme-list-changed", () => listChanges++);
  try {
    initThemeMarks();
    await tick();
    assert(
      "no theme uses the marks: nothing marked",
      document.querySelectorAll("[data-chatpane-ui]").length,
      0,
    );
    assert("no theme uses the marks: no timer", intervals, 0);

    document.documentElement.setAttribute("data-chatpane-theme-hooks", "");
    await tick();
    assert("marks on: one timer", intervals, 1);
    assert("marked list announced", listChanges, 1);
    assert("list", document.getElementById("list")!.hasAttribute("data-chatpane-list"), true);
    assert("list-header", ui("list-header"), "list-header");
    assert("list-menu", ui("list-menu"), "list-menu");
    assert("chat-header", ui("header"), "chat-header");
    assert("info", ui("info"), "info");
    assert("audio-call", ui("audio"), "audio-call");
    assert("video-call", ui("video"), "video-call");
    assert("back", ui("back"), null);
    assert("composer", ui("composer"), "composer");
    assert("composer-bar", ui("bar"), "composer-bar");
    assert("reply-text", ui("reply-text"), "reply-text");
    assert("reply-title", ui("reply-title"), "reply-title");
    assert("reply-quote", ui("reply-quote"), "reply-quote");
    assert("composer-field", ui("field"), "composer-field");
    assert("composer-tools", ui("tools"), "composer-tools");
    assert("more-actions", ui("plus"), "more-actions");
    assert("attach", ui("attach"), "attach");
    assert("sticker", ui("sticker"), "sticker");
    assert("gif", ui("gif"), "gif");
    assert("emoji", ui("emoji"), "emoji");
    assert("like", ui("like"), "like");

    // Typing turns like into send.
    document.getElementById("like")!.querySelector("path")!.setAttribute("d", SEND);
    document.getElementById("textbox")!.dispatchEvent(new InputEvent("input", { bubbles: true }));
    await frame();
    assert("send after typing", ui("like"), "send");

    // Facebook replaces the call buttons: the new ones get the marks.
    document
      .getElementById("audio")!
      .insertAdjacentHTML("beforebegin", icon("M4.776 1.111a1.728 1.728 0 0 0-2.5", 'id="audio2"'));
    document.getElementById("audio")!.remove();
    document.getElementById("main")!.click();
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert("replaced audio-call", ui("audio2"), "audio-call");

    // A theme that hides a call button keeps it marked, pass after pass.
    const hide = document.createElement("style");
    hide.textContent = '[data-chatpane-ui="video-call"] { display: none !important; }';
    document.head.append(hide);
    for (let pass = 0; pass < 2; pass++) {
      document.getElementById("main")!.click();
      await new Promise((resolve) => setTimeout(resolve, 100));
      assert("hidden video-call", ui("video"), "video-call");
    }
    hide.remove();

    // A new chat has no messages yet, and still a message box.
    const log = document.getElementById("log")!;
    log.remove();
    document.getElementById("main")!.click();
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert("composer without messages", ui("composer"), "composer");
    assert("tools without messages", ui("tools"), "composer-tools");
    document.getElementById("chat")!.prepend(log);

    // Recording a voice clip: a bar with stop and the timer, send, and cancel.
    const host = document.getElementById("composer-host")!;
    host.innerHTML = composer(
      `<div id="record-bar"><div role="button" id="stop"><svg><rect width="8" height="8"></rect></svg></div><div role="slider"></div><div role="timer">0:03</div></div>`,
      icon(SEND, 'id="send"'),
      `<div>${icon(CANCEL, 'id="cancel"')}</div>`,
    );
    document.getElementById("main")!.click();
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert("record-bar", ui("record-bar"), "record-bar");
    assert("record-stop", ui("stop"), "record-stop");
    assert("record-cancel", ui("cancel"), "record-cancel");
    assert("send while recording", ui("send"), "send");

    // Editing a message: the box has no region of its own; the nearest
    // region holds the whole chat.
    host.innerHTML = "";
    const chat = document.getElementById("chat")!;
    chat.setAttribute("role", "region");
    chat.insertAdjacentHTML(
      "beforeend",
      `<div id="edit"><div id="edit-bar">Edit ${icon("M1 1l6 6", 'id="edit-cancel"')}</div>
        <div id="edit-box"><div id="edit-row"><div id="edit-field">
          <div role="textbox" contenteditable="true">text</div>${icon("M210.5,405 C209.121", 'id="edit-emoji"')}
        </div></div>${icon("M2 8l4 4 8-8", 'id="edit-done"')}</div></div>`,
    );
    document.getElementById("main")!.click();
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert("edit-composer", ui("edit"), "edit-composer");
    assert("edit-bar", ui("edit-bar"), "edit-bar");
    assert("edit-box", ui("edit-box"), "edit-box");
    assert("edit-field", ui("edit-field"), "edit-field");
    assert("edit-cancel", ui("edit-cancel"), "edit-cancel");
    assert("edit-emoji", ui("edit-emoji"), "edit-emoji");
    assert("edit-done", ui("edit-done"), "edit-done");
    // The message box's marks went with it.
    assert(
      "no stale composer marks",
      document.querySelectorAll(
        '[data-chatpane-ui^="record"], [data-chatpane-ui^="compo"], [data-chatpane-ui^="reply"]',
      ).length,
      0,
    );

    // The reaction picker, opened outside the chat.
    document.body.insertAdjacentHTML(
      "beforeend",
      `<div role="menu" id="reactions"><div role="menuitemradio"><img alt="👍"></div>${icon("M1 8h14", 'id="more-emojis"')}</div>`,
    );
    document.body.click();
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert("reactions", ui("reactions"), "reactions");
    assert("more-emojis", ui("more-emojis"), "more-emojis");

    // Another theme: every mark goes.
    document.documentElement.removeAttribute("data-chatpane-theme-hooks");
    await tick();
    assert(
      "all marks gone",
      document.querySelectorAll("[data-chatpane-ui], [data-chatpane-list]").length,
      0,
    );
    assert("unmarked list announced", listChanges, 2);
    result.textContent = "PASS";
  } catch (error) {
    result.textContent = `FAIL: ${error instanceof Error ? error.message : String(error)}`;
  }
}
