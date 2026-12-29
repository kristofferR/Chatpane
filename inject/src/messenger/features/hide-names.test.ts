import { test } from "bun:test";
import { chromium, runBrowserHarness } from "../../../browser-harness";
import type { initHideNames } from "./hide-names";

test.skipIf(!chromium)(
  "hide-names prunes detached highlight ranges, cleans up on stop, and caches rects before sorting",
  () =>
    runBrowserHarness(
      "hide-names",
      `import { initHideNames } from "../features/hide-names";
       (${exerciseHideNames.toString()})(initHideNames);`,
      "/messages",
      '<div role="grid" id="list" style="width:320px;"></div>',
    ),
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
    const indicator = document.createElement("div");
    indicator.id = "chatpane-scroll-indicator";
    document.documentElement.append(indicator);

    const rectCalls = new Map<Element, number>();
    const nativeRect = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = function (this: Element) {
      rectCalls.set(this, (rectCalls.get(this) ?? 0) + 1);
      return nativeRect.call(this);
    };
    await settle();

    const maxPerSpan = Math.max(...spans.map((span) => rectCalls.get(span) ?? 0));
    rectCalls.clear();
    indicator.style.transform = "translate(10px, 30px)";
    await settle();
    Element.prototype.getBoundingClientRect = nativeRect;
    assert(!rectCalls.size, "moving the scroll indicator does not scan private text");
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

    list.insertAdjacentHTML(
      "afterend",
      `
      <nav role="navigation"><input id="search" type="search" aria-controls="results"></nav>
      <div id="results" role="listbox"><div role="option">
        <div dir="auto"><div role="img" id="face" style="width:40px;height:40px"></div></div>
        <div dir="auto" id="person"><strong>Ki</strong>m</div>
        <span dir="auto" id="preview">matched text<img width="20" height="20" id="emoji"></span>
      </div></div>
      <div role="listbox"><div role="option"><span dir="auto" id="unrelated">Other</span></div></div>
      <div data-chatpane-chat-row><div></div><div>
        <input type="search">
        <div role="button">
          <img width="32" height="32" id="sender-picture">
          <h3><span dir="auto" id="sender">Kim</span></h3>
          <div dir="auto" id="match">Agenda: budget review</div>
        </div>
        <div role="button" aria-expanded="false"><h3 dir="auto" id="control">Options</h3></div>
      </div></div>`,
    );
    await settle();
    const marked = (id: string, kind = "identity") =>
      document.getElementById(id)!.hasAttribute(`data-chatpane-private-${kind}`);
    assert(marked("person") && marked("sender"), "both search result names hidden");
    assert(marked("face", "avatar") && marked("sender-picture", "avatar"), "result faces hidden");
    assert(!marked("emoji", "avatar"), "matching text keeps its emoji");
    assert(!marked("match", "prefix"), "a colon in the match is ordinary message text");
    for (const id of ["preview", "match", "control", "search", "unrelated"]) {
      assert(!marked(id), `left ${id} readable`);
    }
    document.getElementById("search")!.removeAttribute("aria-controls");
    document.querySelector("[data-chatpane-chat-row] input")!.remove();
    await settle();
    assert(!marked("person") && !marked("sender"), "reused elements lose search marks");
    result.textContent = "PASS";
  } catch (error) {
    result.textContent = String(error);
  }
}

test.skipIf(!chromium)(
  "profile links hide a formatted name and its picture independently without stacking filters",
  async () => {
    const css = await Bun.file(
      new URL("../../../../src-tauri/inject/messenger.css", import.meta.url),
    ).text();
    await runBrowserHarness(
      "profile",
      `import { initHideNames } from "../features/hide-names";
       (${exerciseProfile.toString()})(initHideNames);`,
      "/messages",
      `<style>${css}</style><main role="main">
        <a href="/profile.php?id=123"><img width="32" height="32" id="avatar">
          <bdi id="name">Kim <em id="part">Example</em></bdi>
        </a>
        <a href="/person/" id="plain"><span id="label">Name</span></a>
      </main>`,
    );
  },
  60_000,
);

async function exerciseProfile(start: typeof initHideNames) {
  const result = document.getElementById("result")!;
  const filters = (id: string) => {
    let count = 0;
    for (let el = document.getElementById(id); el; el = el.parentElement) {
      if (getComputedStyle(el).filter.includes("blur(")) count++;
    }
    return count;
  };
  try {
    start();
    for (const [names, avatars] of [
      [true, false],
      [false, true],
      [true, true],
      [false, false],
    ] as const) {
      window.__CHATPANE_SETTINGS__ = { hide_names: names, hide_avatars: avatars };
      window.dispatchEvent(new Event("chatpane:settings"));
      await new Promise((resolve) => setTimeout(resolve, 240));
      for (const id of ["name", "part", "plain", "label", "avatar"]) {
        if (filters(id) !== Number(id === "avatar" ? avatars : names))
          throw new Error(`${id} has ${filters(id)} blurs with names=${names} avatars=${avatars}`);
      }
    }
    result.textContent = "PASS";
  } catch (error) {
    result.textContent = String(error);
  }
}
