import { expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import type { ChatListCache } from "./chat-list-cache";

const chromium =
  (Bun.env.CHROME_BIN && Bun.which(Bun.env.CHROME_BIN)) ||
  Bun.which("google-chrome") ||
  Bun.which("chromium");

test.skipIf(!chromium)(
  "shared chat-list cache reuses row scrapes, invalidates per row, and re-attaches on grid replacement",
  async () => {
    const directory = await mkdtemp(join(tmpdir(), "chatpane-chat-list-cache-"));
    try {
      const bundle = await build({
        stdin: {
          contents: `
            import { ChatListCache } from "./chat-list-cache";
            (${runFixtures.toString()})(ChatListCache);
          `,
          resolveDir: import.meta.dir,
        },
        bundle: true,
        write: false,
      });
      const file = join(directory, "index.html");
      await writeFile(
        file,
        `<!doctype html><html><head><style>
          a, span { display: block; }
          .unread { font-weight: 600; }
        </style></head><body><pre id="result">RUNNING</pre>
        <script>${bundle.outputFiles[0]!.text}</script></body></html>`,
      );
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
          pathToFileURL(file).href,
        ],
        { stdout: "pipe", stderr: "pipe", timeout: 30_000, killSignal: "SIGKILL" },
      );
      const [output, errors, exit] = await Promise.all([
        new Response(process.stdout).text(),
        new Response(process.stderr).text(),
        process.exited,
      ]);
      expect(exit, errors).toBe(0);
      expect(output.match(/<pre id="result">([^<]+)/)?.[1], output).toBe("PASS");
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  },
  60_000,
);

async function runFixtures(CacheCtor: typeof ChatListCache) {
  const result = document.getElementById("result")!;
  const assert = (name: string, condition: boolean) => {
    if (!condition) throw new Error(name);
  };
  const flushMicrotasks = async () => {
    for (let index = 0; index < 4; index++) await Promise.resolve();
  };
  try {
    const shell = document.createElement("div");
    shell.innerHTML = `
      <div id="nav-slot">
        <div role="navigation">
          <div id="grid-wrap">
            <div role="grid">
              <div role="row" id="row-1">
                <a href="/messages/t/1/">
                  <span class="unread">Alice</span>
                  <span class="unread" id="preview-1">Hello there</span>
                </a>
              </div>
              <div role="row" id="row-2">
                <a href="/messages/t/2/">
                  <span>Bob</span>
                  <span id="preview-2">Old message</span>
                </a>
              </div>
            </div>
          </div>
        </div>
      </div>
      <div role="main"><div id="messages"></div></div>`;
    document.body.append(shell);

    const cache = new CacheCtor({
      root: document,
      documentElement: document.documentElement,
      isContentPath: () => true,
      windowTarget: window,
    });

    assert(
      "nav grid sets data-chatpane-grid on documentElement",
      document.documentElement.hasAttribute("data-chatpane-grid"),
    );

    const row1 = document.getElementById("row-1")!;
    const row2 = document.getElementById("row-2")!;
    const qsaCounts = new WeakMap<Element, number>();
    const nativeQsa = Element.prototype.querySelectorAll;
    Element.prototype.querySelectorAll = function (this: Element, selector: string) {
      if (selector === "span" && (this === row1 || this === row2)) {
        qsaCounts.set(this, (qsaCounts.get(this) ?? 0) + 1);
      }
      return nativeQsa.call(this, selector);
    };

    try {
      // S1: Multiple consumers reading the shared snapshot scrape each row once.
      const snap1 = cache.snapshot();
      const snap2 = cache.snapshot();
      assert("snapshot lists both rows", snap1.rows.length === 2 && snap2.rows.length === 2);
      const r1First = snap1.rows[0]!.scrape();
      const r1Second = snap2.rows[0]!.scrape();
      const r2First = snap1.rows[1]!.scrape();
      const r2Second = snap2.rows[1]!.scrape();
      assert("cached scrape object is reused across consumers", r1First === r1Second);
      assert("row 2 cached scrape is reused across consumers", r2First === r2Second);
      assert(
        "display name captured in single pass",
        r1First.name === "Alice" && r2First.name === "Bob",
      );
      assert("unread status captured", r1First.unread === true && r2First.unread === false);
      assert(
        "each row scraped only once across two consumers",
        qsaCounts.get(row1) === 1 && qsaCounts.get(row2) === 1,
      );

      // S1: Mutating row 1 invalidates only row 1; untouched row 2 stays cached.
      const events: Array<{
        changedKeys: Set<string>;
        mutatedRows: Set<string>;
        gridReplaced: boolean;
        gridAttached: boolean;
      }> = [];
      cache.subscribe((change) => events.push(change));

      document.getElementById("preview-1")!.textContent = "Updated preview";
      await flushMicrotasks();
      const snap3 = cache.snapshot();
      assert("row list array reused on text-only mutation", snap3.rows === snap1.rows);
      const r1Updated = snap3.rows[0]!.scrape();
      const r2StillCached = snap3.rows[1]!.scrape();
      assert(
        "mutated row re-scraped once while untouched row stayed cached",
        qsaCounts.get(row1) === 2 && qsaCounts.get(row2) === 1 && r2StillCached === r2First,
      );
      assert(
        "updated text reflected immediately",
        r1Updated.candidates.some((c) => c.text === "Updated preview"),
      );
      assert(
        "subscriber received changed key for mutated row only",
        events.length === 1 && events[0]!.changedKeys.has("1") && !events[0]!.changedKeys.has("2"),
      );

      // S1: Inline style font-weight changes invalidate only that row and flip unread.
      const row1QsaBeforeStyle = qsaCounts.get(row1)!;
      const preview2 = document.getElementById("preview-2") as HTMLElement;
      preview2.style.fontWeight = "700";
      await flushMicrotasks();
      const snapAfterStyle = cache.snapshot();
      assert(
        "inline style font-weight marks row 2 unread without re-scraping row 1",
        snapAfterStyle.rows[1]!.scrape().unread === true &&
          qsaCounts.get(row2) === 2 &&
          qsaCounts.get(row1) === row1QsaBeforeStyle &&
          snapAfterStyle.rows[0]!.scrape() === r1Updated,
      );
      assert(
        "inline style mutation notified subscribers for row 2",
        events.at(-1)!.changedKeys.has("2"),
      );

      row2.setAttribute("style", "position: relative");
      row2.insertAdjacentHTML(
        "beforeend",
        '<svg aria-hidden="true" viewBox="0 0 16 16" style="position:absolute;right:16px;width:16px;height:16px"><path d="M2.5 6c0-.322 1 1 2 2"></path></svg>',
      );
      const muted = () => cache.snapshot().rows[1]!.hasMutedIcon();
      const svg = row2.querySelector("svg")!;
      assert("mute icon detected", muted());
      svg.setAttribute("viewBox", "0 0 24 24");
      assert("reused SVG viewport invalidates mute", !muted());
      svg.setAttribute("viewBox", "0 0 16 16");
      assert("restored viewport restores mute", muted());
      svg.querySelector("path")!.setAttribute("d", "M0 0");
      assert("reused SVG path invalidates mute", !muted());
      await flushMicrotasks();

      const beforeResize = events.length;
      window.dispatchEvent(new Event("resize"));
      window.dispatchEvent(new Event("resize"));
      await flushMicrotasks();
      assert(
        "resize coalesces without reporting message activity",
        events.length === beforeResize + 1 &&
          !events.at(-1)!.changedKeys.size &&
          !events.at(-1)!.mutatedRows.size,
      );

      // Chat-pane churn in [role="main"] must never wake the chat-list observers.
      const eventsBeforeChurn = events.length;
      const messages = document.getElementById("messages")!;
      for (let i = 0; i < 10; i++) {
        const msg = document.createElement("div");
        msg.setAttribute("role", "article");
        msg.textContent = `Message ${i}`;
        messages.append(msg);
      }
      await flushMicrotasks();
      assert(
        "main chat churn triggers zero cache notifications",
        events.length === eventsBeforeChurn,
      );

      const group = document.createElement("div");
      const grid = row2.parentElement!;
      grid.append(group);
      group.append(row2);
      await flushMicrotasks();
      cache.snapshot().rows[1]!.scrape();
      group.remove();
      await flushMicrotasks();
      preview2.textContent = "Changed offscreen";
      grid.append(group);
      await flushMicrotasks();
      assert(
        "recycled group invalidates rows changed while detached",
        cache
          .snapshot()
          .rows[1]!.scrape()
          .candidates.some((c) => c.text === "Changed offscreen"),
      );

      const linkWrapper = document.createElement("div");
      const threadLink = row2.querySelector("a")!;
      threadLink.replaceWith(linkWrapper);
      linkWrapper.append(threadLink);
      assert("wrapping a thread link keeps it visible", cache.snapshot().rows.length === 2);
      linkWrapper.style.display = "none";
      assert("hiding the link wrapper removes the row", cache.snapshot().rows.length === 1);
      linkWrapper.style.display = "";
      assert("showing the link wrapper restores the row", cache.snapshot().rows.length === 2);

      // S3: Replacing the grid via a parent React replacement re-attaches immediately.
      const gridWrap = document.getElementById("grid-wrap")!;
      gridWrap.style.display = "none";
      assert("hiding the pane invalidates visible rows", cache.snapshot().rows.length === 0);
      gridWrap.style.display = "";
      assert("showing the pane restores visible rows", cache.snapshot().rows.length === 2);
      const nav = gridWrap.parentElement!;
      const replacementWrap = document.createElement("div");
      replacementWrap.innerHTML = `
        <div role="grid" id="grid-2">
          <div role="row" id="row-3">
            <a href="/messages/t/3/">
              <span>Carol</span>
              <span id="preview-3">Fresh grid</span>
            </a>
          </div>
        </div>`;
      nav.replaceChild(replacementWrap, gridWrap);
      await flushMicrotasks();
      assert(
        "parent replacement notified subscribers immediately",
        events.some((e) => e.gridReplaced && e.gridAttached),
      );
      assert(
        "data-chatpane-grid remains set on replacement grid",
        document.documentElement.hasAttribute("data-chatpane-grid"),
      );
      const snap4 = cache.snapshot();
      assert(
        "snapshot reads rows from the replacement grid",
        snap4.rows.length === 1 &&
          snap4.rows[0]!.id === "3" &&
          snap4.rows[0]!.scrape().name === "Carol",
      );

      // Verify the observer is live on the replacement grid without polling.
      const eventsBeforeNewGridMutation = events.length;
      document.getElementById("preview-3")!.textContent = "Live on replaced grid";
      await flushMicrotasks();
      assert(
        "mutations on the replacement grid fire immediately",
        events.length === eventsBeforeNewGridMutation + 1 && events.at(-1)!.changedKeys.has("3"),
      );

      const otherWrap = document.createElement("div");
      nav.append(otherWrap);
      otherWrap.append(replacementWrap.firstElementChild!);
      await flushMicrotasks();
      const beforeReplace = events.length;
      otherWrap.replaceChildren(otherWrap.firstElementChild!.cloneNode(true));
      await flushMicrotasks();
      assert(
        "replacing a moved grid notifies without a snapshot or poll",
        events.length > beforeReplace && events.at(-1)!.gridReplaced,
      );

      // Removing [role="navigation"] clears data-chatpane-grid; remounting restores it.
      const navSlot = document.getElementById("nav-slot")!;
      navSlot.replaceChildren();
      await flushMicrotasks();
      assert(
        "removing nav clears data-chatpane-grid immediately",
        !document.documentElement.hasAttribute("data-chatpane-grid"),
      );
      navSlot.innerHTML = `<div role="navigation" id="nav-final"><div role="grid" id="grid-final"><div role="row"><a href="/messages/t/4/"><span>Dan</span><span>Back</span></a></div></div></div>`;
      await flushMicrotasks();
      assert(
        "remounting nav restores data-chatpane-grid and attaches immediately",
        document.documentElement.hasAttribute("data-chatpane-grid") &&
          cache.snapshot().rows[0]?.id === "4",
      );

      // S3: Removing role="grid" or role="navigation" in place updates data-chatpane-grid immediately.
      const finalGrid = document.getElementById("grid-final")!;
      finalGrid.removeAttribute("role");
      await flushMicrotasks();
      assert(
        "removing role=grid in place clears data-chatpane-grid immediately",
        !document.documentElement.hasAttribute("data-chatpane-grid") &&
          cache.snapshot().navGridAttached === false,
      );
      finalGrid.setAttribute("role", "grid");
      await flushMicrotasks();
      assert(
        "restoring role=grid in place sets data-chatpane-grid immediately",
        document.documentElement.hasAttribute("data-chatpane-grid") &&
          cache.snapshot().navGridAttached === true,
      );
      // S3: With an unrelated preceding navigation landmark, removing role="grid"
      // falls back without losing track of restoring role="grid" on the chat grid.
      const unrelatedNav = document.createElement("div");
      unrelatedNav.setAttribute("role", "navigation");
      unrelatedNav.id = "unrelated-nav";
      unrelatedNav.innerHTML = '<a href="/messages/t/5/" hidden style="display:none">Hidden</a>';
      navSlot.parentElement!.insertBefore(unrelatedNav, navSlot);
      finalGrid.removeAttribute("role");
      await flushMicrotasks();
      assert(
        "preceding unrelated nav does not leave data-chatpane-grid stuck on",
        !document.documentElement.hasAttribute("data-chatpane-grid") &&
          cache.snapshot().navGridAttached === false &&
          cache.snapshot().rows[0]?.id === "4",
      );
      finalGrid.setAttribute("role", "grid");
      await flushMicrotasks();
      assert(
        "restoring role=grid behind an unrelated preceding nav restores data-chatpane-grid",
        document.documentElement.hasAttribute("data-chatpane-grid") &&
          cache.snapshot().navGridAttached === true,
      );
      unrelatedNav.remove();

      const finalNav = document.getElementById("nav-final")!;
      finalNav.removeAttribute("role");
      await flushMicrotasks();
      assert(
        "removing role=navigation in place clears data-chatpane-grid immediately",
        !document.documentElement.hasAttribute("data-chatpane-grid") &&
          cache.snapshot().navGridAttached === false,
      );
    } finally {
      Element.prototype.querySelectorAll = nativeQsa;
      cache.dispose();
    }

    result.textContent = "PASS";
  } catch (error) {
    result.textContent = `FAIL: ${error instanceof Error ? error.message : String(error)}`;
  }
}
