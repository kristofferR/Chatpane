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
  "chat-list rows carry their chat's unread count and last activity",
  async () => {
    const directory = await mkdtemp(join(tmpdir(), "chatpane-list-row-marks-"));
    const bundle = await build({
      stdin: {
        contents: `
          import { initListRowMarks } from "../features/list-row-marks";
          (${runFixture.toString()})(initListRowMarks);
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

async function runFixture(initListRowMarks: () => void) {
  const result = document.getElementById("result")!;
  // The chat list's shape, from Messenger: a row per chat, its link deep inside.
  const row = (id: string) =>
    `<div role="row" id="row-${id}"><div role="gridcell"><div><div><div><a role="link" href="/t/${id}/"><span>chat</span></a></div></div></div></div></div>`;
  document.body.insertAdjacentHTML(
    "afterbegin",
    `<div role="navigation" data-chatpane-list><div role="grid">${row("1")}${row("2")}${row("3")}${row("9")}</div></div>`,
  );
  const root = document.documentElement;
  const minute = 60_000;
  const now = Date.now();
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  yesterday.setHours(12, 0, 0, 0);
  const threads: Record<string, { unread: boolean; activity: number; readUpTo: number }> = {
    "1": { unread: true, activity: now - minute, readUpTo: now - 10 * minute },
    "2": { unread: false, activity: yesterday.getTime(), readUpTo: now },
    "3": { unread: true, activity: now - 10 * 86_400_000, readUpTo: now - 20 * 86_400_000 },
  };
  const messages: Record<string, { senderId: string; timestampMs: number }[]> = {
    "1": [
      { senderId: "2", timestampMs: now - minute },
      { senderId: "2", timestampMs: now - 2 * minute },
      { senderId: "2", timestampMs: now - 20 * minute },
    ],
  };
  const asked: Record<string, number> = {};
  let threadChanged: ((key: unknown, change: { value?: { threadKey?: string } }) => void) | null =
    null;
  const modules: Record<string, unknown> = {
    LSDatabaseSingleton: {
      LSDatabaseSingleton: Promise.resolve({
        tables: {
          threads: {
            subscribe: (onChange: typeof threadChanged) => {
              threadChanged = onChange;
              return () => {
                threadChanged = null;
              };
            },
            get: async (id: string) => {
              asked[id] = (asked[id] ?? 0) + 1;
              return (
                threads[id] && {
                  unread: threads[id].unread,
                  lastActivityTimestampMs: threads[id].activity,
                  lastReadWatermarkTimestampMs: threads[id].readUpTo,
                  threadKey: id,
                }
              );
            },
          },
          messages: {},
        },
      }),
    },
    I64: { of_string: (value: string) => value },
    MWPIsThreadUnread: { isThreadUnreadForViewer: (thread: { unread: boolean }) => thread.unread },
    ReQL: {
      fromTableDescending: () => ({ getKeyRange: (key: string) => ({ take: () => key }) }),
      toArrayAsync: async (key: string) => messages[key] ?? [],
    },
  };
  (window as unknown as { require: (name: string) => unknown }).require = (name) => {
    if (name in modules) return modules[name];
    throw new Error(`no module ${name}`);
  };
  const count = (id: string) =>
    document.getElementById(`row-${id}`)!.getAttribute("data-chatpane-unread-count");
  const time = (id: string) =>
    document.getElementById(`row-${id}`)!.style.getPropertyValue("--chatpane-row-time") || null;
  const assert = (name: string, actual: unknown, expected: unknown) => {
    if (actual !== expected)
      throw new Error(`${name}: ${String(actual)}, expected ${String(expected)}`);
  };
  window.addEventListener("error", (event) => {
    result.textContent = `ERROR: ${event.message}`;
  });
  window.requestAnimationFrame = (callback) =>
    window.setTimeout(() => callback(performance.now()), 16);
  const settle = () => new Promise((resolve) => setTimeout(resolve, 400));
  try {
    initListRowMarks();
    await settle();
    assert("no theme uses the marks", count("1"), null);

    root.setAttribute("data-chatpane-theme-hooks", "");
    await settle();
    assert("1: two unread from others", count("1"), "2");
    assert("2: read", count("2"), null);
    assert("3: unread, nothing to count", count("3"), "•");
    assert("2: yesterday", time("2"), '"Yesterday"');
    // A chat Messenger doesn't hold: no marks, and asked once, not again and again.
    await settle();
    assert("9: no marks", count("9"), null);
    assert("9: asked once", asked["9"], 1);
    // Early after midnight "a minute ago" is yesterday: then the time is no time of day.
    if (new Date(now - minute).getDate() === new Date(now).getDate())
      assert("1: a time today", /^"\d{1,2}[:.]\d{2}/.test(time("1") ?? ""), true);

    // A new message changes the row: it is read again.
    messages["1"]!.unshift({ senderId: "2", timestampMs: now });
    document.querySelector("#row-1 span")!.textContent = "new";
    await settle();
    assert("1: three", count("1"), "3");

    // Read on another device: only the row's styling changes. Messenger's notice reads it again.
    threads["1"]!.unread = false;
    threadChanged!(["1"], { value: { threadKey: "1" } });
    await settle();
    assert("1: read elsewhere", count("1"), null);

    // Facebook reuses a row for another chat: the marks follow the link.
    document.querySelector("#row-3 a")!.setAttribute("href", "/t/2/");
    await settle();
    assert("reused row: the other chat's", count("3"), null);
    assert("reused row: its time", time("3"), '"Yesterday"');

    // Another theme: every mark goes.
    root.removeAttribute("data-chatpane-theme-hooks");
    await settle();
    assert(
      "all marks gone",
      document.querySelectorAll("[data-chatpane-unread-count], [style*='--chatpane-row-time']")
        .length,
      0,
    );
    assert("notices stopped", threadChanged, null);
    result.textContent = "PASS";
  } catch (error) {
    result.textContent = `FAIL: ${error instanceof Error ? error.message : String(error)}`;
  }
}
