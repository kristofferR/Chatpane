import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const chromium =
  (Bun.env.CHROME_BIN && Bun.which(Bun.env.CHROME_BIN)) ||
  Bun.which("google-chrome") ||
  Bun.which("chromium");

async function runInBrowser(fixture: (initBadge: () => void) => Promise<void>) {
  const directory = await mkdtemp(join(tmpdir(), "chatpane-unread-test-"));
  let server: ReturnType<typeof Bun.serve> | undefined;
  try {
    const entry = fileURLToPath(new URL("../features/unread-badge.ts", import.meta.url));
    const bundle = await build({
      stdin: {
        contents: `import { initUnreadBadge } from ${JSON.stringify(entry)}; (${fixture.toString()})(initUnreadBadge);`,
        resolveDir: import.meta.dir,
      },
      bundle: true,
      write: false,
    });
    server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: () =>
        new Response(
          `<!doctype html><html><head><style>a, span { display: block; } span { font-weight: 400; } span.unread { font-weight: 600; }</style></head><body><pre id="result">RUNNING</pre><script>${bundle.outputFiles[0]!.text}</script></body></html>`,
          { headers: { "Content-Type": "text/html" } },
        ),
    });
    const process = Bun.spawn(
      [
        chromium!,
        "--headless",
        "--disable-gpu",
        "--no-sandbox",
        "--no-first-run",
        `--user-data-dir=${join(directory, "profile")}`,
        "--virtual-time-budget=1000",
        "--dump-dom",
        `${server.url}messages`,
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
    server?.stop(true);
    await rm(directory, { recursive: true, force: true });
  }
}

test.skipIf(!chromium)(
  "title-only conversations do not freeze Dock and tray updates",
  () => runInBrowser(runFixtures),
  60_000,
);

test.skipIf(!chromium)(
  "finite DB mute expires while idle and updates the badge without steady polling",
  () => runInBrowser(runFiniteMuteFixture),
  60_000,
);

async function runFixtures(initBadge: () => void) {
  const result = document.getElementById("result")!;
  const assert = (name: string, condition: boolean) => {
    if (!condition) throw new Error(name);
  };
  let now = 1_000;
  Date.now = () => now;
  let nextTimerId = 1;
  const timeouts = new Map<number, { due: number; run: () => void }>();
  const intervals = new Map<number, { every: number; next: number; run: () => void }>();
  window.setTimeout = ((run: () => void, delay = 0) => {
    const id = nextTimerId++;
    timeouts.set(id, { due: now + Math.max(0, delay), run });
    return id;
  }) as typeof window.setTimeout;
  window.clearTimeout = ((id?: number) => {
    if (typeof id === "number") timeouts.delete(id);
  }) as typeof window.clearTimeout;
  window.setInterval = ((run: () => void, delay = 0) => {
    const id = nextTimerId++;
    const every = Math.max(1, delay);
    intervals.set(id, { every, next: now + every, run });
    return id;
  }) as typeof window.setInterval;
  window.clearInterval = ((id?: number) => {
    if (typeof id === "number") intervals.delete(id);
  }) as typeof window.clearInterval;

  const flushMicrotasks = async () => {
    for (let i = 0; i < 6; i++) await Promise.resolve();
  };
  const advanceTo = async (target: number) => {
    await flushMicrotasks();
    while (true) {
      let nextDue = target + 1;
      let nextKind: "timeout" | "interval" | null = null;
      let nextId = -1;
      for (const [id, entry] of timeouts) {
        if (entry.due <= target && entry.due < nextDue) {
          nextDue = entry.due;
          nextKind = "timeout";
          nextId = id;
        }
      }
      for (const [id, entry] of intervals) {
        if (entry.next <= target && entry.next < nextDue) {
          nextDue = entry.next;
          nextKind = "interval";
          nextId = id;
        }
      }
      if (!nextKind) break;
      now = nextDue;
      if (nextKind === "timeout") {
        const entry = timeouts.get(nextId);
        timeouts.delete(nextId);
        entry?.run();
      } else {
        const entry = intervals.get(nextId);
        if (entry) {
          entry.next = now + entry.every;
          entry.run();
        }
      }
      await flushMicrotasks();
    }
    now = target;
  };

  const calls: { command: string; args?: Record<string, unknown> }[] = [];
  Object.defineProperty(navigator, "platform", { value: "MacIntel", configurable: true });
  // biome-ignore lint/suspicious/noDocumentCookie: exercise account-scoped persisted muted-unread storage.
  document.cookie = "c_user=12345; path=/";
  window.__CHATPANE_SETTINGS__ = {
    badge_mode: "conversations",
    unread_badge: true,
    ignore_muted_conversations: true,
  };
  window.__TAURI_INTERNALS__ = {
    invoke: async (command, args) => {
      calls.push({ command, args });
    },
  } as typeof window.__TAURI_INTERNALS__;
  const grid = document.createElement("div");
  grid.setAttribute("role", "grid");
  grid.innerHTML = `<a href="/messages/t/1"><span class="unread">Unread chat</span><span class="unread">Preview</span></a><a href="/messages/t/2"><span>Empty chat</span><span id="preview">Preview</span></a>`;
  document.body.append(grid);
  const badge = () =>
    calls.filter((call) => call.command === "plugin:window|set_badge_label").at(-1);
  const tray = () =>
    calls
      .filter(
        (call) => call.command === "plugin:event|emit" && call.args?.event === "chatpane:unread",
      )
      .at(-1);
  try {
    initBadge();
    assert(
      "initial count reaches Dock and tray",
      badge()?.args?.value === "1" && tray()?.args?.payload === 1,
    );
    assert(
      "themes get the count",
      document.documentElement.getAttribute("data-chatpane-unread") === "1",
    );
    // Let the initial 1.5s and 4s startup re-checks run; afterward an idle settled list has 0 timers.
    await advanceTo(6_000);
    assert(
      "idle settled badge runs zero periodic intervals or timers",
      intervals.size === 0 && timeouts.size === 0,
    );

    grid.style.cssText = "height:24px;overflow:auto";
    grid.scrollTop = 30;
    grid.querySelectorAll("a")[1]!.querySelector("span")!.className = "unread";
    await flushMicrotasks();
    document.title = "(2) Messenger";
    await advanceTo(6_200);
    assert(
      "coalesced title change keeps its follow-up",
      [...timeouts.values()].some((t) => t.due === 6_920),
    );
    await advanceTo(7_000);
    assert("scrolled list retains the baseline", badge()?.args?.value === "1");
    grid.scrollTop = 0;
    grid.dispatchEvent(new Event("scroll"));
    await advanceTo(7_200);
    assert(
      "returning to the top without row mutations refreshes the baseline",
      badge()?.args?.value === "2",
    );
    grid.style.cssText = "";
    grid.querySelectorAll("a")[1]!.querySelector("span")!.className = "";
    await advanceTo(7_400);

    for (const span of grid.querySelectorAll<HTMLElement>("span")) span.className = "";
    document.getElementById("preview")!.remove();
    await advanceTo(8_000);
    await advanceTo(17_000);
    assert("partial hydration retains the count", badge()?.args?.value === "1");
    await advanceTo(28_000);
    assert(
      "settled title-only row clears both badges",
      badge()?.args?.value === null && tray()?.args?.payload === 0,
    );
    assert(
      "themes lose the count at 0",
      !document.documentElement.hasAttribute("data-chatpane-unread"),
    );
    assert("after settling, idle badge returns to zero timers", timeouts.size === 0);

    const badgeCallsBeforePlaceholder = calls.filter(
      (call) => call.command === "plugin:window|set_badge_label",
    ).length;
    grid.querySelector("a")!.innerHTML = "";
    await advanceTo(150_000);
    assert(
      "nameless placeholder cannot publish read state",
      calls.filter((call) => call.command === "plugin:window|set_badge_label").length ===
        badgeCallsBeforePlaceholder,
    );

    grid.querySelector("a")!.innerHTML =
      `<span class="unread">Unread chat</span><span class="unread">New preview</span>`;
    await advanceTo(175_000);
    assert(
      "a later unread updates both badges",
      badge()?.args?.value === "1" && tray()?.args?.payload === 1,
    );

    const emptyChat = grid.querySelectorAll("a")[1]!;
    emptyChat.insertAdjacentHTML(
      "beforeend",
      '<span><img alt="(Y)" src="/images/emoji.php/thumbs-up.png" width="16" height="16"></span>',
    );
    for (const span of grid.querySelectorAll<HTMLElement>("span")) span.className = "";
    await advanceTo(176_000);
    assert(
      "a thumbs-up preview allows an immediate badge clear",
      badge()?.args?.value === null && tray()?.args?.payload === 0,
    );

    for (const span of emptyChat.querySelectorAll<HTMLElement>("span")) span.className = "unread";
    await advanceTo(177_000);
    assert(
      "an unread thumbs-up preview updates both badges immediately",
      badge()?.args?.value === "1" && tray()?.args?.payload === 1,
    );

    window.__CHATPANE_SETTINGS__!.badge_mode = "dot";
    document.title = "(1) Messenger";
    window.dispatchEvent(new Event("chatpane:settings"));
    assert(
      "themes get the dot, not the count, in dot mode",
      document.documentElement.getAttribute("data-chatpane-unread") === "•",
    );

    // S4: Disabled badge clears a persisted muted unread on an idle grid over 20s, then stops.
    window.__CHATPANE_SETTINGS__!.badge_mode = "messages";
    // Add a muted icon onto thread 2 while it is unread, so knownMutedUnreads persists "2".
    emptyChat.insertAdjacentHTML(
      "beforeend",
      '<svg aria-hidden="true" viewBox="0 0 16 16" style="position:absolute;right:16px;width:16px;height:16px"><path d="M2.5 6c0-.322 1 1 2 2"></path></svg>',
    );
    emptyChat.style.position = "relative";
    await advanceTo(178_000);
    assert(
      "muted unread persisted before disabling badge",
      JSON.parse(
        localStorage.getItem("__chatpane_muted_unreads__:12345") || '{"ids":[]}',
      ).ids.includes("2"),
    );
    window.__CHATPANE_SETTINGS__!.unread_badge = false;
    window.dispatchEvent(new Event("chatpane:settings"));
    await advanceTo(179_000);
    // Mark thread 2 read and let the grid go completely idle.
    for (const span of emptyChat.querySelectorAll<HTMLElement>("span")) span.className = "";
    await advanceTo(180_000);
    assert(
      "disabled badge arms bounded confirmation timer while muted clear is pending",
      timeouts.size > 0,
    );
    await advanceTo(205_000);
    assert(
      "disabled badge cleared persisted muted unread after 20s confirmation window",
      JSON.parse(localStorage.getItem("__chatpane_muted_unreads__:12345") || '{"ids":[]}').ids
        .length === 0,
    );
    assert(
      "disabled badge returns to zero timers once muted clear settles",
      intervals.size === 0 && timeouts.size === 0,
    );

    // S4: Unmounting a row while mute-icon absence is pending must run zero timer wakeups.
    window.__CHATPANE_SETTINGS__!.unread_badge = true;
    window.__CHATPANE_SETTINGS__!.badge_mode = "conversations";
    window.dispatchEvent(new Event("chatpane:settings"));
    await advanceTo(206_000);
    // Remove thread 2's muted icon (arms a 1.05s mute-absence confirmation timer),
    // then immediately unmount thread 2 before the 1.05s timer fires.
    emptyChat.querySelector("svg")!.remove();
    await advanceTo(206_200);
    assert(
      "removing muted icon arms absence confirmation timer while row is mounted",
      timeouts.size > 0,
    );
    emptyChat.remove();
    await advanceTo(206_400);
    assert(
      "unmounting row with pending mute absence clears all timers immediately",
      intervals.size === 0 && timeouts.size === 0,
    );
    let wakeupsWhileUnmounted = 0;
    const origAdvanceTimer = window.setTimeout;
    window.setTimeout = ((run: () => void, delay = 0) => {
      wakeupsWhileUnmounted++;
      return origAdvanceTimer(run, delay);
    }) as typeof window.setTimeout;
    await advanceTo(230_000);
    window.setTimeout = origAdvanceTimer;
    assert(
      "zero timer wakeups over 23s after pending row unmounts",
      wakeupsWhileUnmounted === 0 && intervals.size === 0 && timeouts.size === 0,
    );

    result.textContent = "PASS";
  } catch (error) {
    result.textContent = `FAIL: ${error instanceof Error ? error.message : String(error)}`;
  }
}

async function runFiniteMuteFixture(initBadge: () => void) {
  const result = document.getElementById("result")!;
  const assert = (name: string, condition: boolean) => {
    if (!condition) throw new Error(name);
  };
  let now = 1_000;
  Date.now = () => now;
  let nextTimerId = 1;
  const timeouts = new Map<number, { due: number; run: () => void }>();
  const intervals = new Map<number, { every: number; next: number; run: () => void }>();
  window.setTimeout = ((run: () => void, delay = 0) => {
    const id = nextTimerId++;
    timeouts.set(id, { due: now + Math.max(0, delay), run });
    return id;
  }) as typeof window.setTimeout;
  window.clearTimeout = ((id?: number) => {
    if (typeof id === "number") timeouts.delete(id);
  }) as typeof window.clearTimeout;
  window.setInterval = ((run: () => void, delay = 0) => {
    const id = nextTimerId++;
    const every = Math.max(1, delay);
    intervals.set(id, { every, next: now + every, run });
    return id;
  }) as typeof window.setInterval;
  window.clearInterval = ((id?: number) => {
    if (typeof id === "number") intervals.delete(id);
  }) as typeof window.clearInterval;

  const flushMicrotasks = async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve();
  };
  const advanceTo = async (target: number) => {
    await flushMicrotasks();
    while (true) {
      let nextDue = target + 1;
      let nextKind: "timeout" | "interval" | null = null;
      let nextId = -1;
      for (const [id, entry] of timeouts) {
        if (entry.due <= target && entry.due < nextDue) {
          nextDue = entry.due;
          nextKind = "timeout";
          nextId = id;
        }
      }
      for (const [id, entry] of intervals) {
        if (entry.next <= target && entry.next < nextDue) {
          nextDue = entry.next;
          nextKind = "interval";
          nextId = id;
        }
      }
      if (!nextKind) break;
      now = nextDue;
      if (nextKind === "timeout") {
        const entry = timeouts.get(nextId);
        timeouts.delete(nextId);
        entry?.run();
      } else {
        const entry = intervals.get(nextId);
        if (entry) {
          entry.next = now + entry.every;
          entry.run();
        }
      }
      await flushMicrotasks();
    }
    now = target;
  };

  let dbReads = 0;
  let blockSecondRead: Promise<void> | undefined;
  const threads: Record<string, { unread: boolean; muteExpireTimeMs: number }> = {
    "1": { unread: true, muteExpireTimeMs: 11_000 },
    "2": { unread: true, muteExpireTimeMs: -1 },
  };
  const modules: Record<string, unknown> = {
    LSDatabaseSingleton: {
      LSDatabaseSingleton: Promise.resolve({
        tables: {
          threads: {
            get: async (key: unknown) => {
              dbReads++;
              if (key === "2" && blockSecondRead) await blockSecondRead;
              return threads[String(key)];
            },
          },
        },
      }),
    },
    I64: { of_string: (value: string) => value, to_string: (value: unknown) => String(value) },
    MWPIsThreadUnread: {
      isThreadUnreadForViewer: (thread: { unread?: unknown }) => thread.unread,
    },
  };
  (window as unknown as { require?: (name: string) => unknown }).require = (name: string) =>
    modules[name];

  const calls: { command: string; args?: Record<string, unknown> }[] = [];
  Object.defineProperty(navigator, "platform", { value: "MacIntel", configurable: true });
  // biome-ignore lint/suspicious/noDocumentCookie: exercise account-scoped badge DB mute expiry.
  document.cookie = "c_user=99999; path=/";
  window.__CHATPANE_SETTINGS__ = {
    badge_mode: "conversations",
    unread_badge: true,
    ignore_muted_conversations: true,
  };
  window.__TAURI_INTERNALS__ = {
    invoke: async (command, args) => {
      calls.push({ command, args });
    },
  } as typeof window.__TAURI_INTERNALS__;
  const grid = document.createElement("div");
  grid.setAttribute("role", "grid");
  grid.innerHTML = `<a href="/messages/t/1"><span class="unread">Timed mute</span><span class="unread">Preview</span></a><a href="/messages/t/2"><span class="unread">Forever mute</span><span class="unread">Preview</span></a>`;
  document.body.append(grid);
  const badge = () =>
    calls.filter((call) => call.command === "plugin:window|set_badge_label").at(-1);
  const tray = () =>
    calls
      .filter(
        (call) => call.command === "plugin:event|emit" && call.args?.event === "chatpane:unread",
      )
      .at(-1);

  try {
    initBadge();
    await advanceTo(6_000);
    assert(
      "both muted unread chats stay excluded before expiry",
      badge()?.args?.value === null && tray()?.args?.payload === 0,
    );
    assert(
      "single one-shot timeout armed for the finite mute expiry, zero intervals",
      intervals.size === 0 && timeouts.size === 1 && [...timeouts.values()][0]!.due === 11_050,
    );

    const dbReadsAtIdle = dbReads;
    await advanceTo(10_500);
    assert("zero DB reads while waiting for finite mute expiry", dbReads === dbReadsAtIdle);
    assert("still excluded just before mute expires", badge()?.args?.value === null);

    await advanceTo(11_100);
    assert(
      "expired finite mute updates Dock and tray immediately while idle",
      badge()?.args?.value === "1" && tray()?.args?.payload === 1,
    );
    assert("DB mute state refreshed upon expiry", dbReads > dbReadsAtIdle);

    // Once knownMutedUnreads confirms thread 1 is no longer muted, forever-muted
    // thread 2 leaves zero idle timers behind.
    await advanceTo(35_000);
    assert(
      "after finite mute settles, forever-muted thread runs zero idle timers",
      intervals.size === 0 && timeouts.size === 0,
    );

    // The first thread changes after its state was read, while the second
    // read is still pending. Neither the title nor the mounted set changes.
    let release!: () => void;
    blockSecondRead = new Promise<void>((resolve) => {
      release = resolve;
    });
    const before = dbReads;
    window.dispatchEvent(new Event("focus"));
    await flushMicrotasks();
    assert("second read is pending", dbReads === before + 2);
    threads["1"]!.unread = false;
    grid.querySelector("span")!.className = "";
    await advanceTo(35_200);
    blockSecondRead = undefined;
    release();
    await flushMicrotasks();
    await flushMicrotasks();
    await advanceTo(36_000);
    assert(
      "one queued read catches the change without polling",
      dbReads === before + 4 && tray()?.args?.payload === 0 && timeouts.size === 0,
    );

    // The DB still shows unmuted at the first repaint after a mute click.
    threads["1"]!.unread = true;
    window.dispatchEvent(
      new CustomEvent("chatpane:thread-mute", { detail: { id: "1", muted: true } }),
    );
    await advanceTo(37_000);
    threads["1"]!.muteExpireTimeMs = 45_000;
    await advanceTo(42_000);
    assert(
      "mute action stays held until its database duration is known",
      tray()?.args?.payload === 0,
    );
    await advanceTo(46_000);
    assert(
      "late database mute duration still expires on an idle list",
      tray()?.args?.payload === 1,
    );

    result.textContent = "PASS";
  } catch (error) {
    result.textContent = `FAIL: ${error instanceof Error ? error.message : String(error)}`;
  }
}
