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
          "--virtual-time-budget=50000",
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
  let intervals = 0;
  const nativeSetInterval = window.setInterval.bind(window);
  window.setInterval = ((...args: Parameters<typeof nativeSetInterval>) => {
    intervals++;
    return nativeSetInterval(...args);
  }) as typeof window.setInterval;
  try {
    initMessageMarks();
    await frames();
    assert("no theme uses the marks", attr("a", "data-chatpane-sender"), null);
    assert("no timer without the marks", intervals, 0);

    root.setAttribute("data-chatpane-theme-hooks", "");
    await frames();
    assert("one timer with the marks", intervals, 1);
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

    // Hovering a message adds and removes its toolbar: no pass over the rows.
    const hoverLog = document.querySelector('[role="log"]')!;
    let passes = 0;
    const rows = hoverLog.querySelectorAll.bind(hoverLog);
    Object.defineProperty(hoverLog, "querySelectorAll", {
      configurable: true,
      value: (selector: string) => {
        passes++;
        return rows(selector);
      },
    });
    const toolbar = document.createElement("div");
    toolbar.setAttribute("role", "toolbar");
    toolbar.innerHTML = '<div role="button"><img src="data:," alt=""></div>';
    document.getElementById("b")!.append(toolbar);
    await frames();
    toolbar.remove();
    await frames();
    assert("hover toolbar: no pass", passes, 0);
    document.getElementById("b")!.append(document.createElement("span"));
    await frames();
    assert("other row changes: a pass", passes > 0, true);
    Reflect.deleteProperty(hoverLog, "querySelectorAll");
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

    // Messenger's database, faked: thread rows, participants, the account's
    // privacy settings and messages, and its change notices.
    const types: Record<string, number> = { "5": 15, "6": 16, "8": 15 };
    const minute = (n: number) => Date.UTC(2026, 11, 3, 9, n);
    const messages = [
      { messageId: "m3", senderId: "1", timestampMs: minute(3), sendStatusV2: 2 },
      { messageId: "m2", senderId: "1", timestampMs: minute(2), sendStatusV2: 2 },
      { messageId: "m1", senderId: "2", timestampMs: minute(1), sendStatusV2: 2 },
    ];
    for (let i = 0; i < 997; i++) messages.push({ ...messages[2]!, messageId: `old${i}` });
    const limits: number[] = [];
    const members = [
      { contactId: "1", readWatermarkTimestampMs: minute(3), deliveredWatermarkTimestampMs: 0 },
      {
        contactId: "2",
        readWatermarkTimestampMs: minute(2),
        deliveredWatermarkTimestampMs: minute(3),
      },
    ];
    let account = 2;
    let notify: (() => void) | null = null;
    let privacyChanged: (() => void) | null = null;
    let messageChanged: (() => void) | null = null;
    const tables = {
      threads: {
        get: async (id: string) =>
          id in types ? { threadType: types[id], readReceiptsDisabledV2: 0 } : null,
        index: () => null,
      },
      contacts: { get: async () => null },
      messages: {
        name: "messages",
        subscribe: (onChange: () => void) => {
          messageChanged = onChange;
          return () => {};
        },
      },
      participants: {
        name: "participants",
        subscribe: (onChange: () => void) => {
          notify = onChange;
          return () => {
            notify = null;
          };
        },
      },
      messaging_privacy_settings: {
        name: "privacy",
        subscribe: (onChange: () => void) => {
          privacyChanged = onChange;
          return () => {};
        },
      },
    };
    const query = (table: { name: string }) => ({
      getKeyRange: (key: string) => ({
        table: table.name,
        key,
        take: (limit: number) => {
          if (key === "8") limits.push(limit);
          return { table: table.name, key, limit };
        },
      }),
    });
    const modules: Record<string, unknown> = {
      LSDatabaseSingleton: { LSDatabaseSingleton: Promise.resolve({ tables }) },
      I64: { of_string: (value: string) => value },
      ReQL: {
        fromTableDescending: query,
        fromTableAscending: query,
        toArrayAsync: async ({
          table,
          key,
          limit,
        }: {
          table: string;
          key: string;
          limit?: number;
        }) =>
          table === "privacy"
            ? [{ readReceiptsDisabled: account }]
            : key !== "8"
              ? []
              : table === "participants"
                ? members
                : messages.slice(0, limit),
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

    // A chat's kind: a one-to-one chat, then a group.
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

    // Times and receipts, in a chat whose messages the database holds.
    Object.defineProperty(document, "cookie", { get: () => "c_user=1" });
    history.replaceState(null, "", "/t/8/");
    document.querySelector('[role="log"]')!.innerHTML =
      message("m1", heading + text) +
      message("m2", heading + text + ownColumn) +
      message("m3", text);
    await new Promise((resolve) => setTimeout(resolve, 600));
    const time = (id: string) =>
      getComputedStyle(document.querySelector(`#${id} [dir="auto"]`)!).getPropertyValue(
        "--chatpane-time",
      );
    assert("a time string", /^"\d{1,2}[:.]\d{2}/.test(style("m1", "--chatpane-time") ?? ""), true);
    assert("the bubble inherits it", time("m1").trim(), style("m1", "--chatpane-time"));
    assert("m2: read", attr("m2", "data-chatpane-receipt"), "read");
    assert("m3: delivered", attr("m3", "data-chatpane-receipt"), "delivered");
    assert("m1: theirs has none", attr("m1", "data-chatpane-receipt"), null);
    // Your newest message spells it out (the fixture has no translations).
    assert("m3: label", style("m3", "--chatpane-receipt-label"), '"page.receipt.delivered"');
    assert("m2: no label", style("m2", "--chatpane-receipt-label"), null);
    assert("recent log reads a short slice", limits.join(","), "120");
    document
      .querySelector('[role="log"]')!
      .insertAdjacentHTML("afterbegin", message("old900", heading + text));
    await frames();
    await frames();
    assert(
      "older row gets a time without waiting for retries",
      !!style("old900", "--chatpane-time"),
      true,
    );
    assert("read the full window on a miss", limits.at(-1), 1000);
    document.getElementById("old900")!.remove();
    messageChanged!();
    await frames();
    await frames();
    assert("recent viewport releases the deep window", limits.at(-1), 120);
    messages.splice(903, 1); // The database aged out old900 while it was offscreen.
    document
      .querySelector('[role="log"]')!
      .insertAdjacentHTML("afterbegin", message("old900", heading + text));
    await frames();
    await frames();
    assert("a remounted older message is refreshed", limits.at(-1), 1000);
    assert("an aged-out row keeps its cached time", !!style("old900", "--chatpane-time"), true);
    document.getElementById("old900")!.remove();
    // A receipt arrives: Messenger's notice reads the chat again.
    members[1]!.readWatermarkTimestampMs = minute(3);
    notify!();
    await new Promise((resolve) => setTimeout(resolve, 400));
    assert("m3: read", attr("m3", "data-chatpane-receipt"), "read");
    // Read receipts off for the account: no one's read state shows, at once.
    account = 1;
    privacyChanged!();
    await new Promise((resolve) => setTimeout(resolve, 400));
    assert("m3: off", attr("m3", "data-chatpane-receipt"), "delivered");
    // A message unsent in place keeps its id: Messenger's notice reads it again.
    (messages[0] as { isUnsent?: boolean }).isUnsent = true;
    messageChanged!();
    await frames();
    await frames();
    assert("m3: unsent, no receipt", attr("m3", "data-chatpane-receipt"), null);
    // Facebook reuses a row for a message the database doesn't hold.
    document.getElementById("m1")!.setAttribute("data-message-id", "m9");
    await frames();
    assert("recycled row: no time", style("m1", "--chatpane-time"), null);
    // Exhaust retries, then hydrate while offscreen without a database notice.
    await new Promise((resolve) => setTimeout(resolve, 10000));
    const recycled = document.getElementById("m1")!;
    recycled.remove();
    await frames();
    messages.push({ ...messages[2]!, messageId: "m9" });
    document.querySelector('[role="log"]')!.prepend(recycled);
    await frames();
    await frames();
    assert("remount retries an exhausted row", !!style("m1", "--chatpane-time"), true);
    recycled.setAttribute("data-message-id", "m10");
    await new Promise((resolve) => setTimeout(resolve, 10500));
    const log = document.querySelector('[role="log"]')!;
    const parent = log.parentElement!;
    log.remove();
    await new Promise((resolve) => setTimeout(resolve, 1100));
    messages.unshift({ ...messages[2]!, messageId: "m10" });
    parent.append(log);
    await new Promise((resolve) => setTimeout(resolve, 1300));
    assert("log remount retries an exhausted row", !!style("m1", "--chatpane-time"), true);
    root.removeAttribute("data-chatpane-theme-hooks");
    await frames();
    assert("receipts gone with the theme", attr("m3", "data-chatpane-receipt"), null);
    assert("notices stopped", notify, null);
    result.textContent = "PASS";
  } catch (error) {
    result.textContent = `FAIL: ${error instanceof Error ? error.message : String(error)}`;
  }
}
