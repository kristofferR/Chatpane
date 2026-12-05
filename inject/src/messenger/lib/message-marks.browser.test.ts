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
  "message marks follow the chat's structure, the gate and Hide Names & Avatars",
  async () => {
    const directory = await mkdtemp(join(tmpdir(), "chatpane-message-marks-"));
    const bundle = await build({
      stdin: {
        contents: `
          import { initMessageMarks } from "../features/message-marks";
          (${runFixture.toString()})(initMessageMarks);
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
          "--virtual-time-budget=10000",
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

async function runFixture(initMessageMarks: () => void) {
  const result = document.getElementById("result")!;
  // Messenger's shapes, from the live page: a message row per message, a
  // heading over each run, the sender's picture by the run's last message,
  // your read-receipt column, a date between messages, reaction pills.
  const message = (id: string, inner: string) =>
    `<div data-scope="messages_table" data-message-id="${id}" id="${id}">${inner}</div>`;
  const text =
    '<div role="presentation"><div role="presentation"><div dir="auto">text</div></div></div>';
  const heading = '<div role="presentation"><h4>heading</h4></div>';
  const picture =
    '<div role="presentation"><div role="button"><img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" alt="Bo Berg" style="border-radius: 50%"></div></div>';
  const ownColumn =
    '<div><div role="presentation"><div role="presentation"><div role="none"></div></div></div></div>';
  const pill =
    '<div><div role="button"><span><div role="none"><div><div><span><img alt="r"></span></div></div></div></span></div></div>';
  // A text bubble with pills, as Messenger nests them (a one-to-one chat).
  const reacted =
    '<div role="presentation"><div><div role="presentation"><div role="presentation" id="k-bubble-box">' +
    '<div role="presentation"><div><span><div role="none"><div><div role="presentation"><div dir="auto">text</div></div></div></div></span></div></div>' +
    '<div role="presentation" id="k-reactions-box"><div><div role="none"><div role="none">' +
    pill.slice(5, -6) +
    "</div></div></div></div></div></div></div></div>";
  document.body.insertAdjacentHTML(
    "afterbegin",
    `<div role="main"><div role="log">
      ${message("a", heading + text)}
      ${message("b", text + picture)}
      <div data-scope="messages_table" id="date"><div data-scope="date_break">Today</div></div>
      ${message("c", heading + text + ownColumn)}
      ${message("d", text + pill)}
      ${message("k", reacted)}
    </div></div>`,
  );
  const root = document.documentElement;
  const attr = (id: string, name: string) => document.getElementById(id)!.getAttribute(name);
  const style = (id: string, name: string) =>
    document.getElementById(id)!.style.getPropertyValue(name) || null;
  const assert = (name: string, actual: unknown, expected: unknown) => {
    if (actual !== expected)
      throw new Error(`${name}: ${String(actual)}, expected ${String(expected)}`);
  };
  window.addEventListener("error", (event) => {
    result.textContent = `ERROR: ${event.message}`;
  });
  // Headless virtual time runs timers but no animation frames, which the
  // marks wait for: a timer stands in for each frame.
  window.requestAnimationFrame = (callback) =>
    window.setTimeout(() => callback(performance.now()), 16);
  const frames = () => new Promise((resolve) => setTimeout(resolve, 100));
  try {
    initMessageMarks();
    await frames();
    assert("no theme uses the marks", attr("a", "data-chatpane-sender"), null);

    root.setAttribute("data-chatpane-theme-hooks", "");
    await frames();
    assert("a: theirs", attr("a", "data-chatpane-sender"), "them");
    assert("a: starts a run", attr("a", "data-chatpane-run-start"), "");
    assert("a: named from the picture", attr("a", "data-chatpane-sender-name"), "Bo Berg");
    assert(
      "a: picture",
      style("a", "--chatpane-sender-picture"),
      'url("data:image/gif;base64,R0lGODlhAQABAAAAACw=")',
    );
    assert("a: name string", style("a", "--chatpane-sender-name"), '"Bo Berg"');
    assert("b: repeats", attr("b", "data-chatpane-sender-repeat"), "");
    assert("b: no run mark", attr("b", "data-chatpane-run-start"), null);
    assert("a: doesn't end the run", attr("a", "data-chatpane-run-end"), null);
    assert("b: ends the run before the date", attr("b", "data-chatpane-run-end"), "");
    assert("date", attr("date", "data-chatpane-date"), "");
    assert("date: no sender", attr("date", "data-chatpane-sender"), null);
    assert("c: yours", attr("c", "data-chatpane-sender"), "me");
    assert("c: starts a run after the date", attr("c", "data-chatpane-run-start"), "");
    assert("c: no picture of yours", style("c", "--chatpane-sender-picture"), null);
    assert("d: reactions", attr("d", "data-chatpane-reactions"), "");
    assert("d: yours too", attr("d", "data-chatpane-sender"), "me");
    const box = (id: string, name: string) => document.getElementById(id)!.hasAttribute(name);
    assert("k: bubble box", box("k-bubble-box", "data-chatpane-bubble-box"), true);
    assert("k: reactions box", box("k-reactions-box", "data-chatpane-reactions-box"), true);
    assert(
      "k: one of each",
      document.querySelectorAll("[data-chatpane-bubble-box], [data-chatpane-reactions-box]").length,
      2,
    );
    // The reaction goes: so do the boxes.
    document.querySelector("#k-reactions-box img")!.remove();
    await frames();
    assert("k: no reactions", attr("k", "data-chatpane-reactions"), null);
    assert("k: boxes gone", box("k-bubble-box", "data-chatpane-bubble-box"), false);

    // Hide Names & Avatars: a theme can't show what they blur.
    root.setAttribute("data-chatpane-hide-names", "");
    await frames();
    assert("hidden name", attr("a", "data-chatpane-sender-name"), null);
    assert("hidden name string", style("a", "--chatpane-sender-name"), null);
    assert(
      "picture still there",
      style("a", "--chatpane-sender-picture"),
      'url("data:image/gif;base64,R0lGODlhAQABAAAAACw=")',
    );
    root.setAttribute("data-chatpane-hide-avatars", "");
    await frames();
    assert("hidden picture", style("a", "--chatpane-sender-picture"), null);
    root.removeAttribute("data-chatpane-hide-names");
    root.removeAttribute("data-chatpane-hide-avatars");
    await frames();
    assert("name back", attr("a", "data-chatpane-sender-name"), "Bo Berg");

    // New messages are marked as they arrive.
    document
      .querySelector('[role="log"]')!
      .insertAdjacentHTML("beforeend", message("e", heading + text));
    await frames();
    assert("e: new run", attr("e", "data-chatpane-run-start"), "");
    assert("e: the newest ends its run", attr("e", "data-chatpane-run-end"), "");
    assert("k: ends its run before e's", attr("k", "data-chatpane-run-end"), "");
    assert("d: k follows in its run", attr("d", "data-chatpane-run-end"), null);
    // A message that joins the run moves its end.
    document.querySelector('[role="log"]')!.insertAdjacentHTML("beforeend", message("g", text));
    await frames();
    assert("e: no longer the end", attr("e", "data-chatpane-run-end"), null);
    assert("g: the new end", attr("g", "data-chatpane-run-end"), "");

    // Facebook changes a row in place: a new sender picture renames the run.
    document.querySelector("#b img")!.setAttribute("alt", "Bo Bergen");
    await frames();
    assert("renamed in place", attr("a", "data-chatpane-sender-name"), "Bo Bergen");

    // Another chat: a new log. The old one, taken out and put back, keeps no marks.
    const oldLog = document.querySelector('[role="log"]')!;
    const main = document.querySelector('[role="main"]')!;
    oldLog.remove();
    main.insertAdjacentHTML(
      "beforeend",
      `<div role="log">${message("f", heading + text + picture)}</div>`,
    );
    await new Promise((resolve) => setTimeout(resolve, 1_100));
    document.body.append(oldLog);
    assert("new chat marked", attr("f", "data-chatpane-run-start"), "");
    assert(
      "old chat cleared",
      oldLog.querySelectorAll("[data-chatpane-sender], [data-chatpane-sender-name]").length,
      0,
    );

    // Another theme while the open log is out of the page: put back, it has no marks.
    // Hide Names while the open log is out of the page: put back, it shows no name.
    const outLog = document.querySelector('[role="main"] [role="log"]')!;
    assert("named before", attr("f", "data-chatpane-sender-name"), "Bo Berg");
    outLog.remove();
    root.setAttribute("data-chatpane-hide-names", "");
    await new Promise((resolve) => setTimeout(resolve, 0));
    main.append(outLog);
    assert("hidden while out", attr("f", "data-chatpane-sender-name"), null);
    root.removeAttribute("data-chatpane-hide-names");
    await frames();
    const openLog = document.querySelector('[role="main"] [role="log"]')!;
    assert("open chat marked", attr("f", "data-chatpane-sender"), "them");
    openLog.remove();
    root.removeAttribute("data-chatpane-theme-hooks");
    await frames();
    main.append(openLog);
    assert("detached log cleared", attr("f", "data-chatpane-sender"), null);
    root.setAttribute("data-chatpane-theme-hooks", "");
    await new Promise((resolve) => setTimeout(resolve, 1_100));
    assert("marked again", attr("f", "data-chatpane-sender"), "them");

    // Another theme: every mark goes.
    root.removeAttribute("data-chatpane-theme-hooks");
    await frames();
    assert(
      "all marks gone",
      document.querySelectorAll(
        "[data-chatpane-sender], [data-chatpane-date], [data-chatpane-reactions], [style*='--chatpane-sender']",
      ).length,
      0,
    );

    // A chat's kind, from Messenger's database: a one-to-one chat, then a group.
    const types: Record<string, number> = { "5": 15, "6": 16 };
    const modules: Record<string, unknown> = {
      LSDatabaseSingleton: {
        LSDatabaseSingleton: Promise.resolve({
          tables: {
            threads: {
              get: async (id: string) => (id in types ? { threadType: types[id] } : null),
              index: () => null,
            },
            contacts: { get: async () => null },
            messages: {},
          },
        }),
      },
      I64: { of_string: (value: string) => value },
      ReQL: {
        fromTableDescending: () => ({ getKeyRange: () => ({ take: () => ({}) }) }),
        toArrayAsync: async () => [],
      },
      LSMessagingThreadTypeUtil: {
        isOneToOne: (type: number) => type === 15,
        isGroup: (type: number) => type === 16,
      },
    };
    (window as unknown as { require: (name: string) => unknown }).require = (name) => {
      if (name in modules) return modules[name];
      throw new Error(`no module ${name}`);
    };
    const kind = () => root.getAttribute("data-chatpane-chat-kind");
    history.replaceState(null, "", "/t/5/");
    root.setAttribute("data-chatpane-theme-hooks", "");
    await new Promise((resolve) => setTimeout(resolve, 1_100));
    assert("one-to-one", kind(), "direct");
    history.replaceState(null, "", "/t/6/");
    document.querySelector('[role="log"]')!.insertAdjacentHTML("beforeend", message("h", text));
    await frames();
    assert("a group", kind(), "group");
    // A chat Messenger hasn't stored: no kind rather than the last one's.
    history.replaceState(null, "", "/t/7/");
    document.querySelector('[role="log"]')!.insertAdjacentHTML("beforeend", message("i", text));
    await frames();
    assert("unknown kind", kind(), null);
    // Stored a moment later: asked again, and the kind follows.
    types["7"] = 15;
    await new Promise((resolve) => setTimeout(resolve, 3_300));
    assert("kind once stored", kind(), "direct");
    history.replaceState(null, "", "/t/6/");
    document.querySelector('[role="log"]')!.insertAdjacentHTML("beforeend", message("j", text));
    await frames();
    assert("group again", kind(), "group");
    root.removeAttribute("data-chatpane-theme-hooks");
    await frames();
    assert("kind gone with the theme", kind(), null);
    root.setAttribute("data-chatpane-theme-hooks", "");
    await frames();
    assert("kind back with the theme", kind(), "group");
    root.removeAttribute("data-chatpane-theme-hooks");
    await frames();
    result.textContent = "PASS";
  } catch (error) {
    result.textContent = `FAIL: ${error instanceof Error ? error.message : String(error)}`;
  }
}
