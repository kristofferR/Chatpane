import { expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import type { BackdropStatus, Settings, SettingsChange, ThemeInfo } from "./native-types";

const chromium =
  (Bun.env.CHROME_BIN && Bun.which(Bun.env.CHROME_BIN)) ||
  Bun.which("google-chrome") ||
  Bun.which("chromium");

test.skipIf(!chromium).each(["MacIntel", "Win32", "Linux x86_64"])(
  "Settings renders and queues typed edits on %s",
  async (platform) => {
    const directory = await mkdtemp(join(tmpdir(), "chatpane-settings-"));
    try {
      const bundles = await Promise.all(
        ["early", "index"].map((name) =>
          build({
            entryPoints: [join(import.meta.dir, `${name}.ts`)],
            bundle: true,
            write: false,
          }),
        ),
      );
      let html = await Bun.file(new URL("../../../dist/settings.html", import.meta.url)).text();
      html = html.replace(
        '<script src="settings-early.js"></script>',
        `<script>(${installBridge.toString()})(${JSON.stringify(platform)}, ${JSON.stringify(globalThis.__CHATPANE_I18N__)});</script>
        <script>${bundles[0]!.outputFiles[0]!.text}</script>`,
      );
      html = html.replace(
        '<script src="settings.js"></script>',
        `<pre id="result">RUNNING</pre><script>${bundles[1]!.outputFiles[0]!.text}</script>
        <script>(${exerciseSettings.toString()})();</script>`,
      );
      const file = join(directory, "settings.html");
      await writeFile(file, html);
      const child = Bun.spawn(
        [
          chromium!,
          "--headless",
          "--disable-gpu",
          "--no-sandbox",
          "--no-first-run",
          `--user-data-dir=${join(directory, "profile")}`,
          "--virtual-time-budget=10000",
          "--dump-dom",
          pathToFileURL(file).href,
        ],
        { stdout: "pipe", stderr: "pipe", timeout: 30_000, killSignal: "SIGKILL" },
      );
      const [output, errors, exit] = await Promise.all([
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
        child.exited,
      ]);
      expect(exit, errors).toBe(0);
      expect(output.match(/<pre id="result">([^<]+)/)?.[1], errors).toBe("PASS");
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  },
  60_000,
);

interface Fixture {
  current: Partial<Settings>;
  changes: SettingsChange[];
  calls: string[];
  callsSupported: boolean;
  callSupportFailures: number;
  failNext: boolean;
  /** Lets native replies through, once the first frame has been checked. */
  release: () => void;
  themes: ThemeInfo[];
  /** Finishes a catalog theme's download. */
  download: () => void;
  /** Changes what the system can show behind a translucent window, and says so. */
  backdrop: (status: BackdropStatus) => void;
}

declare global {
  interface Window {
    settingsFixture: Fixture;
  }
}

function installBridge(platform: string, strings: typeof globalThis.__CHATPANE_I18N__) {
  Object.defineProperty(navigator, "platform", { value: platform });
  // Settings does not enable WebRTC, even when the Messenger view supports calls.
  Object.defineProperty(window, "RTCPeerConnection", { value: undefined });
  // The OS's injected data arrives before either Settings bundle.
  globalThis.__CHATPANE_I18N__ = strings;
  window.__CHATPANE_TITLE_BAR__ = {
    inset: 28,
    controls: platform === "MacIntel" ? null : platform === "Win32" ? "windows" : "linux",
    minimize: false,
    maximize: false,
    maximized: false,
  };
  let release = () => {};
  const replies = new Promise<void>((resolve) => {
    release = resolve;
  });
  const fixture: Fixture = {
    current: { theme: "system", app_icon: "color-light", hide_names_avatars: true },
    changes: [],
    calls: [],
    callsSupported: true,
    callSupportFailures: 0,
    failNext: false,
    release,
    themes: [],
    download: () => {},
    backdrop: () => {},
  };
  const theme = (id: string, name: string, fields: Partial<ThemeInfo> = {}): ThemeInfo => ({
    id,
    name,
    author: null,
    mode: null,
    preview: null,
    translucent: false,
    source: { kind: "catalog", id: "chatpane", name: "Chatpane", added: false },
    downloaded: false,
    available: true,
    description: null,
    bytes: null,
    palette: null,
    ...fields,
  });
  fixture.themes = [
    theme("default", "Default", { source: { kind: "builtIn" }, downloaded: true }),
    theme("frost", "Frost", { source: { kind: "builtIn" }, downloaded: true, translucent: true }),
    theme("chatpane:teams", "Teams", { author: "toanbku" }),
    theme("chatpane:fjord", "Fjord", { translucent: true, mode: "dark" }),
    theme("chatpane:ember", "Ember", { description: "Warm coals" }),
  ];
  window.settingsFixture = fixture;
  window.__CHATPANE_SETTINGS_BOOT__ = {
    settings: structuredClone(fixture.current) as Settings,
    capabilities: {
      snap: false,
      autostart: true,
      automaticUpdateChecks: true,
      multiInstance: true,
      debug: false,
    },
    version: "3.1.0",
    install_mode: { kind: "built-in", buttonLabel: null, instructions: null },
    discovered_update: null,
    // Windows 11 offers a choice of effects; this Linux runs X11.
    backdrop: {
      unavailable: platform === "Linux x86_64" ? "x11" : null,
      effects: platform === "Win32" ? ["mica", "mica_alt", "acrylic"] : [],
      active: false,
    },
  };
  let backdrop = window.__CHATPANE_SETTINGS_BOOT__.backdrop;
  const callbacks: ((message: unknown) => void)[] = [];
  window.__TAURI_INTERNALS__ = {
    transformCallback<T>(callback: (response: T) => void) {
      return callbacks.push(callback as (message: unknown) => void) - 1;
    },
    invoke: async (command, args) => {
      fixture.calls.push(command);
      await replies;
      switch (command) {
        case "plugin:event|listen": {
          const handler = callbacks[args?.handler as number]!;
          if (args?.event === "chatpane:backdrop") {
            fixture.backdrop = (status) => {
              backdrop = status;
              handler({ event: args.event, id: 1, payload: null });
            };
          }
          return 1;
        }
        case "backdrop_status":
          return structuredClone(backdrop);
        case "get_settings":
          return structuredClone(fixture.current);
        case "autostart_status":
          return "off";
        case "update_install_mode":
          return { kind: "built-in" };
        case "messenger_account":
          return { activeStatus: true, dndUntil: 0, readReceipts: true };
        case "messenger_supports_calls":
          if (fixture.callSupportFailures > 0) {
            fixture.callSupportFailures--;
            throw new Error("Messenger is still loading");
          }
          return fixture.callsSupported;
        case "messenger_profile":
          return { name: "Ada Lovelace", picture: "data:image/png;base64,iVBORw0KGgo=" };
        case "list_themes":
        case "refresh_theme_catalogs":
          return structuredClone(fixture.themes);
        case "list_theme_sources":
          return [
            { id: "chatpane", name: "Chatpane", added: false },
            ...(fixture.themes.some((theme) => theme.id.startsWith("aiko-themes:"))
              ? [{ id: "aiko-themes", name: "aiko/themes", added: true }]
              : []),
          ];
        case "inspect_theme_link":
          return {
            kind: "collection",
            source: "aiko/themes",
            count: 1,
            themes: [theme("link:moss", "Moss")],
          };
        case "add_theme_link": {
          const source = {
            kind: "catalog",
            id: "aiko-themes",
            name: "aiko/themes",
            added: true,
          } as const;
          fixture.themes.push(theme("aiko-themes:moss", "Moss", { source }));
          return { kind: "collection", id: "aiko-themes", name: "aiko/themes" };
        }
        case "choose_catalog_theme": {
          await new Promise<void>((resolve) => {
            fixture.download = resolve;
          });
          const chosen = fixture.themes.find((theme) => theme.id === args?.id)!;
          chosen.downloaded = true;
          fixture.current.color_theme = chosen.id;
          return { settings: structuredClone(fixture.current), notice: null };
        }
        case "notification_sounds":
        case "list_fonts":
          return [];
        case "reset_settings":
          fixture.current = {};
          return {};
        case "update_setting": {
          const change = args?.change as SettingsChange;
          fixture.changes.push(change);
          await new Promise((resolve) => setTimeout(resolve, 50));
          if (fixture.failNext) {
            fixture.failNext = false;
            throw new Error("fixture save failed");
          }
          if (change.key === "app_icon_dark_mode") {
            fixture.current.app_icon_dark = change.value
              ? fixture.current.app_icon?.replace("-light", "-dark")
              : "";
          } else Object.assign(fixture.current, { [change.key]: change.value });
          return structuredClone(fixture.current);
        }
        default:
          return null;
      }
    },
  };
}

async function exerciseSettings() {
  const result = document.getElementById("result")!;
  const fixture = window.settingsFixture;
  const settle = () => new Promise((resolve) => setTimeout(resolve, 200));
  const assert = (condition: unknown, message: string) => {
    if (!condition) throw new Error(message);
  };
  const tab = (name: string) => document.getElementById(`tab-${name}`)!.click();
  const toggle = (label: string) => {
    const row = [...document.querySelectorAll("label.row")].find(
      (row) => row.querySelector(".label")?.textContent === label,
    );
    const input = row?.querySelector<HTMLInputElement>('input[type="checkbox"]');
    if (!input) throw new Error(`Missing setting: ${label}`);
    input.click();
  };
  try {
    // The first frame comes from the boot data, before any native reply.
    assert(document.getElementById("rows")!.children.length > 0, "first frame is complete");
    assert(document.getElementById("version")!.textContent!.includes("3.1.0"), "version");
    assert(!(document.getElementById("check") as HTMLButtonElement).disabled, "update button");
    fixture.release();
    await settle();
    assert(document.title === "Chatpane Settings", "early localization");
    assert(document.querySelectorAll('[role="tab"]').length === 6, "all tabs render");
    // Messenger's own account settings load on any tab that shows one, and
    // say where they live.
    tab("notifications");
    await settle();
    const callPreferences = () =>
      document.getElementById("rows")!.textContent!.includes("Calls While Muted") &&
      document.getElementById("rows")!.textContent!.includes("Open Window on Incoming Calls");
    assert(callPreferences(), "call preferences use Messenger's engine, not Settings' WebRTC");
    fixture.callsSupported = false;
    window.dispatchEvent(new Event("focus"));
    await settle();
    assert(!callPreferences(), "call preferences hide when Messenger cannot call");
    fixture.callsSupported = true;
    fixture.callSupportFailures = 1;
    window.dispatchEvent(new Event("focus"));
    await settle();
    assert(!callPreferences(), "a failed support probe keeps the previous state");
    await new Promise((resolve) => setTimeout(resolve, 1000));
    assert(callPreferences(), "call support retries after Messenger loads without refocusing");
    const dnd = [...document.querySelectorAll("label.row")].find(
      (row) => row.querySelector(".label")?.firstChild?.textContent === "Do Not Disturb",
    );
    assert(
      dnd?.querySelector("select")?.disabled === false,
      "Do Not Disturb loads on Notifications",
    );
    assert(
      dnd?.querySelector(".sync-chip")?.getAttribute("title")?.includes("Facebook account"),
      "the sync chip explains itself",
    );
    // Refocusing reads the account again, but must not swap out a control
    // the focusing click is still pressing.
    const mute = dnd!.previousElementSibling;
    window.dispatchEvent(new Event("focus"));
    assert(mute?.isConnected, "refocusing keeps the rows in place");
    await settle();
    assert(mute?.isConnected, "an unchanged account doesn't redraw");
    // A tab drawn during that read keeps its rows usable.
    window.dispatchEvent(new Event("focus"));
    tab("account");
    await settle();
    const activeStatus = [...document.querySelectorAll("label.row")].find(
      (row) => row.querySelector(".label")?.firstChild?.textContent === "Active Status",
    );
    assert(
      activeStatus?.querySelector("input")?.disabled === false,
      "rows drawn during a re-read stay usable",
    );
    for (const name of ["appearance", "account", "window", "advanced"]) {
      tab(name);
      await settle();
      assert(
        document.getElementById(`tab-${name}`)?.getAttribute("aria-selected") === "true",
        name,
      );
      assert(document.getElementById("rows")!.children.length > 0, `${name} has controls`);
    }
    // Account opens with the signed-in account, and Log Out asks native to confirm.
    tab("account");
    await settle();
    const profile = document.querySelector(".profile")!;
    assert(profile.querySelector(".name")?.textContent === "Ada Lovelace", "profile name");
    assert(
      profile.querySelector<HTMLImageElement>("img.avatar")?.src.startsWith("data:image/png"),
      "profile picture",
    );
    fixture.calls.length = 0;
    profile.querySelector("button")!.click();
    await settle();
    assert(fixture.calls.join() === "log_out", "Log Out asks native");

    // Picking Messenger's message sound copies it before saving the choice.
    tab("notifications");
    await settle();
    const messageSound = document.getElementById("message-sound") as HTMLSelectElement;
    fixture.calls.length = 0;
    messageSound.value = JSON.stringify("messenger");
    messageSound.dispatchEvent(new Event("change"));
    await settle();
    assert(fixture.calls.join() === "copy_messenger_sound,update_setting", "copies, then saves");
    assert(fixture.current.notification_sound_choice === "messenger", "Messenger is the choice");

    const platform = navigator.platform;
    assert(
      Boolean(document.getElementById("window-controls")) === (platform !== "MacIntel"),
      "native window control placement",
    );

    // A menu change after the page read its snapshot must survive an unrelated edit.
    fixture.current.always_on_top = true;
    tab("general");
    fixture.calls.length = 0;
    toggle("Spell check");
    await settle();
    assert(
      fixture.current.always_on_top && fixture.current.spellcheck,
      "preserves the latest native state",
    );
    assert(fixture.calls.join() === "update_setting", "one atomic command, no snapshot read/write");

    // Saving errors remain visible, and the queue still accepts later edits.
    fixture.failNext = true;
    toggle("Spell check");
    await settle();
    assert(document.getElementById("status")!.textContent === "fixture save failed", "save error");
    toggle("Spell check");
    await settle();
    assert(fixture.current.spellcheck === false, "save queue recovers after rejection");

    tab("appearance");
    const zoomRow = [...document.querySelectorAll("label.row")].find(
      (row) => row.querySelector(".label")?.textContent === "Page zoom",
    );
    const zoom = zoomRow!.querySelector("select")!;
    zoom.value = "120";
    zoom.dispatchEvent(new Event("change"));
    await settle();
    assert(fixture.current.zoom === 120, "numeric settings keep numeric wire values");

    tab("notifications");
    const sound = document.querySelector<HTMLSelectElement>('select[aria-label="Message sound"]')!;
    sound.value = JSON.stringify("off");
    sound.dispatchEvent(new Event("change"));
    await settle();
    assert(
      fixture.current.notification_sound_choice === "off",
      "sound selection keeps its wire variant",
    );

    // The tab shows your themes and a card for the rest of the catalog.
    tab("appearance");
    await settle();
    const browseCard = document.querySelector<HTMLButtonElement>(".theme-browse")!;
    assert(browseCard.textContent!.includes("3"), "the Browse card counts the catalog");
    assert(document.querySelectorAll("#rows .theme-tile").length === 2, "only your themes");
    browseCard.click();
    await settle();
    const sheet = document.querySelector<HTMLDialogElement>("dialog.sheet")!;
    const search = sheet.querySelector<HTMLInputElement>("input[type=search]")!;
    assert(sheet.open && document.activeElement === search, "the sheet opens on its search");
    const names = () =>
      [...sheet.querySelectorAll(".theme-card .name")].map((n) => n.firstChild!.textContent);
    const emberBefore = sheet.querySelector('[data-theme-id="chatpane:ember"]');
    const allChip = sheet.querySelector<HTMLButtonElement>('[data-focus="chip:all"]')!;
    search.value = "c";
    search.dispatchEvent(new Event("input"));
    search.value = "coals";
    search.dispatchEvent(new Event("input"));
    assert(names().length === 3, "search debounces rapid input");
    await settle();
    assert(names().join() === "Ember", "search reads descriptions");
    assert(
      allChip.isConnected && allChip.textContent?.endsWith("1"),
      "search updates the same filter button",
    );
    assert(
      sheet.querySelector('[data-theme-id="chatpane:ember"]') === emberBefore,
      "unchanged theme card is reused across search",
    );
    search.value = "";
    search.dispatchEvent(new Event("input"));
    await settle();
    assert(
      sheet.querySelector('.chip[aria-pressed="true"]')?.textContent?.endsWith("3"),
      "filter chips count",
    );
    // The arrow keys move between cards, and Tab reaches the card's expand button.
    const cards = [...sheet.querySelectorAll<HTMLButtonElement>(".theme-card")];
    cards[0]!.focus();
    cards[0]!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    assert(document.activeElement === cards[1], "arrow keys move between cards");
    const expand = cards[1]!.parentElement!.querySelector<HTMLButtonElement>(".expand")!;
    assert(expand.tabIndex === 0 && cards[0]!.tabIndex === -1, "one Tab stop per grid");
    expand.click();
    await settle();
    const expanded = document.querySelector<HTMLDialogElement>("dialog.expanded")!;
    assert(expanded.textContent!.includes("Translucent design"), "the expanded preview");
    expanded.querySelector<HTMLButtonElement>(".dialog-close")!.click();
    await settle();
    assert(document.activeElement === expand, "focus returns to the expand button");
    // Choosing a catalog theme downloads it first, then selects it.
    fixture.calls.length = 0;
    cards[2]!.click();
    await settle();
    assert(
      sheet
        .querySelector('[data-focus="card:chatpane:ember"]')
        ?.textContent?.includes("Downloading"),
      "the card says it is downloading",
    );
    sheet.querySelector<HTMLButtonElement>('[data-focus="card:chatpane:teams"]')!.click();
    sheet.querySelector<HTMLButtonElement>('[data-focus="card:chatpane:ember"]')!.click();
    fixture.download();
    await settle();
    fixture.download();
    await settle();
    assert(fixture.calls[0] === "choose_catalog_theme", "the store downloads the theme");
    assert(
      fixture.calls.filter((call) => call === "choose_catalog_theme").length === 2,
      "reselecting a queued theme reuses its download",
    );
    assert(fixture.current.color_theme === "chatpane:ember", "the last catalog choice wins");
    assert(
      sheet.querySelector('[data-focus="card:chatpane:ember"]')?.getAttribute("aria-checked") ===
        "true",
      "the downloaded theme is selected",
    );
    sheet.querySelector<HTMLButtonElement>(".dialog-close")!.click();
    await settle();
    assert(
      document.activeElement === document.querySelector('[data-focus="browse"]'),
      "focus returns to the Browse card",
    );
    assert(document.querySelectorAll("#rows .theme-tile").length === 4, "downloaded joins the tab");

    // A built-in choice between two clicks on a downloading theme also keeps user order.
    document.querySelector<HTMLButtonElement>('[data-focus="browse"]')!.click();
    document.querySelector<HTMLButtonElement>('[data-focus="card:chatpane:fjord"]')!.click();
    await settle();
    document.querySelector<HTMLButtonElement>("dialog.sheet .dialog-close")!.click();
    document.querySelector<HTMLButtonElement>('[data-focus="card:default"]')!.click();
    document.querySelector<HTMLButtonElement>('[data-focus="browse"]')!.click();
    document.querySelector<HTMLButtonElement>('[data-focus="card:chatpane:fjord"]')!.click();
    fixture.download();
    await settle();
    assert(fixture.current.color_theme === "chatpane:fjord", "the last choice beats a built-in");
    assert(
      fixture.calls.filter((call) => call === "choose_catalog_theme").length === 3,
      "reselecting after a built-in choice also reuses its download",
    );
    document.querySelector<HTMLButtonElement>("dialog.sheet .dialog-close")!.click();
    await settle();
    // Back to Ember, a theme without a translucent design, for the switch below.
    document.querySelector<HTMLButtonElement>('#rows [data-focus="card:chatpane:ember"]')!.click();
    await settle();
    fixture.download();
    await settle();
    assert(fixture.current.color_theme === "chatpane:ember", "Ember is chosen again");

    // A link shows what it holds before it is added; a collection then opens
    // in the sheet.
    document.querySelector<HTMLButtonElement>(".theme-add")!.click();
    await settle();
    const adding = document.querySelector<HTMLDialogElement>("dialog.add-dialog")!;
    const link = adding.querySelector<HTMLInputElement>("input")!;
    assert(document.activeElement === link, "the dialog opens on its link field");
    link.value = "https://github.com/aiko/themes";
    link.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await settle();
    assert(adding.textContent!.includes("Theme collection"), "the dialog says what it found");
    // Editing the link drops what was found for the old one.
    const addButton = adding.querySelector<HTMLButtonElement>(".add-foot .action")!;
    link.value = "https://github.com/aiko/other";
    link.dispatchEvent(new Event("input"));
    assert(addButton.disabled && !adding.textContent!.includes("Theme collection"), "stale find");
    link.value = "https://github.com/aiko/themes";
    link.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await settle();
    fixture.calls.length = 0;
    addButton.click();
    await settle();
    assert(fixture.calls.includes("add_theme_link"), "adding goes through native");
    const opened = document.querySelector<HTMLDialogElement>("dialog.sheet");
    assert(
      opened?.querySelector(".sources-button")?.textContent === "aiko/themes" &&
        opened.querySelector(".theme-card .name")?.firstChild?.textContent === "Moss",
      "the sheet shows the new collection's themes",
    );
    opened!.querySelector<HTMLButtonElement>(".dialog-close")!.click();
    await settle();

    fixture.current.app_icon = "mono-light";
    document.querySelector<HTMLInputElement>(".icon-switch input")!.click();
    await settle();
    assert(fixture.changes.at(-1)?.key === "app_icon_dark_mode", "native icon derivation request");
    assert(fixture.current.app_icon_dark === "mono-dark", "derives from latest native icon");

    // The Translucent window switch applies to themes with a translucent
    // design, and says why it can't.
    const translucent = () =>
      [...document.querySelectorAll("label.row")].find(
        (row) => row.querySelector(".label")?.textContent === "Translucent window",
      )!;
    const translucentSwitch = () => translucent().querySelector("input")!;
    if (platform === "Linux x86_64") {
      assert(
        translucentSwitch().disabled && translucent().textContent!.includes("X11"),
        "an X11 session can't blur",
      );
      fixture.backdrop({ unavailable: null, effects: [], active: false });
      await settle();
    }
    assert(
      translucentSwitch().disabled &&
        translucent().textContent!.includes("Ember has no translucent design") &&
        translucent().querySelector(".hint .translucent-mark[aria-label='Translucent']"),
      "a theme without a translucent design disables the switch",
    );
    document.querySelector<HTMLButtonElement>('[data-focus="card:frost"]')!.click();
    await settle();
    assert(
      !translucentSwitch().disabled && !translucentSwitch().checked,
      "a translucent theme enables the switch",
    );
    translucentSwitch().click();
    await settle();
    assert(
      JSON.stringify(fixture.changes.at(-1)) ===
        JSON.stringify({ key: "translucent_window", value: true }),
      "the switch saves a boolean",
    );
    const effect = document.querySelector<HTMLSelectElement>('select[data-focus="effect"]');
    assert(!!effect === (platform === "Win32"), "only Windows 11 offers a choice of effect");
    if (effect) {
      assert(!effect.disabled && effect.options.length === 3, "the effects to pick from");
      effect.value = "acrylic";
      effect.dispatchEvent(new Event("change"));
      await settle();
      assert(fixture.current.window_effect === "acrylic", "the effect saves its wire value");
    }
    // The system's state follows changes while Settings is open.
    fixture.backdrop({
      unavailable: platform === "Linux x86_64" ? "no_blur" : "transparency_off",
      effects: [],
      active: false,
    });
    await settle();
    const reasons: Record<string, string> = {
      MacIntel: "Reduce transparency",
      Win32: "Transparency effects",
    };
    const reason = reasons[platform];
    assert(
      translucentSwitch().disabled &&
        !translucentSwitch().checked &&
        fixture.current.translucent_window &&
        translucent().textContent!.includes(reason ?? "can't blur what is behind"),
      "an unavailable system disables the switch and keeps the setting",
    );

    // A reset clicked after an edit must execute after that queued edit.
    tab("general");
    fixture.calls.length = 0;
    toggle("Spell check");
    document.getElementById("reset")!.click();
    await settle();
    assert(fixture.calls.join() === "update_setting,reset_settings", "reset preserves user order");
    assert(Object.keys(fixture.current).length === 0, "reset is the final saved state");
    result.textContent = "PASS";
  } catch (error) {
    result.textContent = String(error);
  }
}

test.skipIf(!chromium)(
  "Settings bounds preview Blob URLs with LRU eviction, per-mode invalidation, observer safety, and unload revocation",
  async () => {
    const directory = await mkdtemp(join(tmpdir(), "chatpane-settings-cache-"));
    try {
      const bundles = await Promise.all(
        ["early", "index"].map((name) =>
          build({
            entryPoints: [join(import.meta.dir, `${name}.ts`)],
            bundle: true,
            write: false,
          }),
        ),
      );
      let html = await Bun.file(new URL("../../../dist/settings.html", import.meta.url)).text();
      html = html.replace(
        '<script src="settings-early.js"></script>',
        `<script>(${installCacheBridge.toString()})(${JSON.stringify(globalThis.__CHATPANE_I18N__)});</script>
        <script>${bundles[0]!.outputFiles[0]!.text}</script>`,
      );
      html = html.replace(
        '<script src="settings.js"></script>',
        `<pre id="result">RUNNING</pre><script>${bundles[1]!.outputFiles[0]!.text}</script>
        <script>(${exerciseSettingsCache.toString()})();</script>`,
      );
      const file = join(directory, "settings.html");
      await writeFile(file, html);
      const child = Bun.spawn(
        [
          chromium!,
          "--headless",
          "--disable-gpu",
          "--no-sandbox",
          "--no-first-run",
          `--user-data-dir=${join(directory, "profile")}`,
          "--virtual-time-budget=10000",
          "--dump-dom",
          pathToFileURL(file).href,
        ],
        { stdout: "pipe", stderr: "pipe", timeout: 30_000, killSignal: "SIGKILL" },
      );
      const [output, errors, exit] = await Promise.all([
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
        child.exited,
      ]);
      expect(exit, errors).toBe(0);
      expect(output.match(/<pre id="result">([^<]+)/)?.[1], errors).toBe("PASS");
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  },
  60_000,
);

function installCacheBridge(strings: typeof globalThis.__CHATPANE_I18N__) {
  globalThis.__CHATPANE_I18N__ = strings;
  window.__CHATPANE_TITLE_BAR__ = {
    inset: 28,
    controls: "linux",
    minimize: false,
    maximize: false,
    maximized: false,
  };

  // Deliver scroll transitions without depending on headless viewport size.
  const observed = new Set<Element>();
  let observerCallback: IntersectionObserverCallback | null = null;
  class SpyIntersectionObserver {
    constructor(cb: IntersectionObserverCallback) {
      observerCallback = cb;
    }
    observe(target: Element) {
      observed.add(target);
      queueMicrotask(() => {
        if (!observed.has(target)) return;
        observerCallback?.(
          [{ isIntersecting: true, target } as IntersectionObserverEntry],
          this as unknown as IntersectionObserver,
        );
      });
    }
    unobserve(target: Element) {
      observed.delete(target);
    }
    disconnect() {
      observed.clear();
    }
  }
  Object.defineProperty(window, "IntersectionObserver", {
    value: SpyIntersectionObserver,
    configurable: true,
  });

  const created: string[] = [];
  const revoked: string[] = [];
  const nativeCreate = URL.createObjectURL.bind(URL);
  const nativeRevoke = URL.revokeObjectURL.bind(URL);
  URL.createObjectURL = (obj: Blob | MediaSource) => {
    const url = nativeCreate(obj);
    created.push(url);
    return url;
  };
  URL.revokeObjectURL = (url: string) => {
    revoked.push(url);
    return nativeRevoke(url);
  };

  const current: Partial<Settings> = {
    theme: "light",
    app_icon: "color-light",
    recover_unsent_messages: true,
  };
  const themes: ThemeInfo[] = [
    {
      id: "default",
      name: "Default",
      author: null,
      mode: null,
      preview: null,
      translucent: false,
      source: { kind: "builtIn" },
      downloaded: true,
      available: true,
      description: null,
      bytes: null,
      palette: null,
    },
    ...Array.from({ length: 28 }, (_, index) => ({
      id: `chatpane:theme-${index}`,
      name: `Theme ${index}`,
      author: null,
      mode: null,
      preview: null,
      translucent: false,
      source: { kind: "catalog", id: "chatpane", name: "Chatpane", added: false } as const,
      downloaded: false,
      available: true,
      description: null,
      bytes: null,
      palette: null,
    })),
  ];
  // 1x1 transparent PNG data URL.
  const pngDataUrl =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
  let holdCount = false;
  let releaseCount: ((n: number) => void) | undefined;
  const previewCalls: Array<{ id: unknown; dark: unknown }> = [];
  let holdPreviews = false;
  let holdIds = new Set(["chatpane:dark-only", "chatpane:dual"]);
  const heldPreviews = new Map<string, Array<(value: string | null) => void>>();

  (window as unknown as { cacheStats: unknown }).cacheStats = {
    created,
    revoked,
    observed,
    previewCalls,
    intersect: (target: Element, isIntersecting: boolean) => {
      observerCallback?.(
        [{ isIntersecting, target } as IntersectionObserverEntry],
        {} as IntersectionObserver,
      );
    },
    setThemes: (next: ThemeInfo[]) => {
      themes.splice(0, themes.length, ...next);
    },
    setHoldPreviews: (hold: boolean, ids?: string[]) => {
      holdPreviews = hold;
      if (ids) holdIds = new Set(ids);
    },
    releasePreview: (key: string) => {
      const queue = heldPreviews.get(key);
      const resolve = queue?.shift();
      if (resolve) resolve(pngDataUrl);
      return Boolean(resolve);
    },
    holdUnsentCount: () => {
      holdCount = true;
    },
    releaseUnsentCount: (n: number) => {
      if (!releaseCount) return false;
      releaseCount(n);
      return true;
    },
  };
  window.__CHATPANE_SETTINGS_BOOT__ = {
    settings: structuredClone(current) as Settings,
    capabilities: {
      snap: false,
      autostart: true,
      automaticUpdateChecks: true,
      multiInstance: true,
      debug: false,
    },
    version: "3.4.1",
    install_mode: { kind: "built-in", buttonLabel: null, instructions: null },
    discovered_update: null,
    backdrop: { unavailable: null, effects: [], active: false },
  };
  window.__TAURI_INTERNALS__ = {
    transformCallback: () => 0,
    invoke: async (command, args) => {
      switch (command) {
        case "plugin:event|listen":
          return 1;
        case "backdrop_status":
          return { unavailable: null, effects: [], active: false };
        case "get_settings":
          return structuredClone(current);
        case "autostart_status":
          return "off";
        case "update_install_mode":
          return { kind: "built-in" };
        case "messenger_account":
          return { activeStatus: true, dndUntil: 0, readReceipts: true };
        case "messenger_profile":
          return { name: "Ada Lovelace", picture: null };
        case "list_themes":
        case "refresh_theme_catalogs":
          return structuredClone(themes);
        case "list_theme_sources":
          return [{ id: "chatpane", name: "Chatpane", added: false }];
        case "catalog_theme_preview": {
          previewCalls.push({ id: args?.id, dark: args?.dark });
          const id = String(args?.id ?? "");
          if (!holdPreviews || !holdIds.has(id)) {
            return pngDataUrl;
          }
          const key = `${args?.dark ? "dark" : "light"}:${id}`;
          return await new Promise<string | null>((resolve) => {
            const queue = heldPreviews.get(key) ?? [];
            queue.push(resolve);
            heldPreviews.set(key, queue);
          });
        }
        case "list_fonts":
          return [];
        case "unsent_messages_count":
          if (!holdCount) return 3;
          return new Promise<number>((resolve) => {
            releaseCount = resolve;
          });
        case "update_setting": {
          const change = args?.change as SettingsChange;
          Object.assign(current, { [change.key]: change.value });
          return structuredClone(current);
        }
        default:
          return null;
      }
    },
  };
}

async function exerciseSettingsCache() {
  const result = document.getElementById("result")!;
  const stats = (
    window as unknown as {
      cacheStats: {
        created: string[];
        revoked: string[];
        observed: Set<Element>;
        previewCalls: Array<{ id: unknown; dark: unknown }>;
        intersect: (target: Element, isIntersecting: boolean) => void;
        setThemes: (next: ThemeInfo[]) => void;
        setHoldPreviews: (hold: boolean, ids?: string[]) => void;
        releasePreview: (key: string) => boolean;
        holdUnsentCount: () => void;
        releaseUnsentCount: (n: number) => boolean;
      };
    }
  ).cacheStats;
  const settle = (ms = 250) => new Promise((resolve) => setTimeout(resolve, ms));
  const assert = (condition: unknown, message: string) => {
    if (!condition) throw new Error(message);
  };
  try {
    await settle();
    document.getElementById("tab-appearance")!.click();
    await settle();

    // Open Browse sheet with 28 catalog themes: LRU cap is 24, so 4 Blob URLs are evicted & revoked.
    document.querySelector<HTMLButtonElement>(".theme-browse")!.click();
    await settle(400);
    assert(
      stats.created.length === 28,
      `expected 28 Blob URLs created, got ${stats.created.length}`,
    );
    assert(
      stats.created.every((url) => url.startsWith("blob:")),
      "previews are stored as revocable Blob URLs",
    );
    assert(
      stats.revoked.length === 4,
      `expected 4 oldest Blob URLs revoked on LRU eviction, got ${stats.revoked.length}`,
    );
    assert(
      stats.revoked[0] === stats.created[0] && stats.revoked[3] === stats.created[3],
      "oldest entries were evicted first",
    );
    const card = document.querySelector(
      'dialog.sheet [data-theme-id="chatpane:theme-27"] .preview',
    )!;
    assert(stats.observed.has(card) && card.querySelector(".shot"), "loaded card remains observed");
    const callsBeforeMissing = stats.previewCalls.length;
    stats.intersect(card, false);
    assert(
      !card.querySelector(".shot") && card.querySelector(".mini"),
      "offscreen card drops its image",
    );
    stats.intersect(card, true);
    assert(card.querySelector(".shot"), "returning card restores cached image");
    document.querySelector<HTMLButtonElement>("dialog.sheet .dialog-close")!.click();
    assert(!stats.observed.has(card), "closed sheet releases its observers");
    stats.intersect(card, true);
    await settle(50);
    assert(
      stats.previewCalls.length === callsBeforeMissing,
      "cache hit and stale observer delivery require no new preview",
    );
    await settle();

    // Switching light -> dark revokes the remaining 24 light-mode Blob URLs.
    const setMode = (label: "Light" | "Dark") => {
      const radio = [...document.querySelectorAll<HTMLButtonElement>('[role="radio"]')].find(
        (btn) => btn.textContent === label,
      )!;
      radio.click();
    };
    setMode("Dark");
    await settle();
    assert(
      stats.revoked.length === 28,
      `expected all 28 light Blob URLs revoked after theme switch, got ${stats.revoked.length}`,
    );

    // Re-open Browse in dark mode, then fire pagehide to verify unload cleanup.
    document.querySelector<HTMLButtonElement>(".theme-browse")!.click();
    await settle(400);
    assert(stats.created.length === 56, `expected 56 total Blob URLs, got ${stats.created.length}`);
    assert(
      stats.revoked.length === 32,
      `expected 32 revoked before unload, got ${stats.revoked.length}`,
    );
    window.dispatchEvent(new Event("pagehide"));
    assert(
      stats.revoked.length === 56,
      `expected all 56 Blob URLs revoked on pagehide, got ${stats.revoked.length}`,
    );
    document.querySelector<HTMLButtonElement>("dialog.sheet .dialog-close")!.click();
    window.dispatchEvent(new Event("pageshow"));
    await settle();

    // S3 regression: clearing "light" must not invalidate an in-flight "dark" request,
    // and rapid light -> dark -> light requeues a live invalidated light preview cleanly.
    setMode("Light");
    await settle();
    stats.setThemes([
      {
        id: "default",
        name: "Default",
        author: null,
        mode: null,
        preview: null,
        translucent: false,
        source: { kind: "builtIn" },
        downloaded: true,
        available: true,
        description: null,
        bytes: null,
        palette: null,
      },
      {
        id: "chatpane:dark-only",
        name: "Dark Only",
        author: null,
        mode: "dark",
        preview: null,
        translucent: false,
        source: { kind: "catalog", id: "chatpane", name: "Chatpane", added: false },
        downloaded: false,
        available: true,
        description: null,
        bytes: null,
        palette: null,
      },
      {
        id: "chatpane:dual",
        name: "Dual",
        author: null,
        mode: null,
        preview: null,
        translucent: false,
        source: { kind: "catalog", id: "chatpane", name: "Chatpane", added: false },
        downloaded: false,
        available: true,
        description: null,
        bytes: null,
        palette: null,
      },
    ]);
    stats.setHoldPreviews(true);
    document.querySelector<HTMLButtonElement>(".theme-browse")!.click();
    await settle(150);

    // Both dark:chatpane:dark-only and light:chatpane:dual are in flight now.
    // Switch Light -> Dark (clears "light" only!), then release dark:chatpane:dark-only.
    // Note: clicking the Dark segmented button behind the modal dialog directly calls its click handler.
    setMode("Dark");
    await settle(150);
    assert(
      stats.releasePreview("dark:chatpane:dark-only"),
      "dark-only preview was in flight across light->dark switch",
    );
    await settle(150);
    const darkOnlyShot = document.querySelector(
      'dialog.sheet [data-theme-id="chatpane:dark-only"] img.shot',
    );
    assert(Boolean(darkOnlyShot), "clearing light mode kept in-flight dark preview alive");

    // Switch back Dark -> Light while the original light:chatpane:dual request is still pending.
    setMode("Light");
    await settle(150);
    // Resolving the first (invalidated) light:chatpane:dual response should requeue a fresh request.
    assert(
      stats.releasePreview("light:chatpane:dual"),
      "first light:chatpane:dual promise resolved",
    );
    await settle(150);
    assert(
      stats.releasePreview("light:chatpane:dual"),
      "invalidated live light:chatpane:dual preview was requeued",
    );
    await settle(150);
    const dualShot = document.querySelector(
      'dialog.sheet [data-theme-id="chatpane:dual"] img.shot',
    );
    assert(Boolean(dualShot), "requeued light preview rendered its screenshot");
    stats.setHoldPreviews(false);
    document.querySelector<HTMLButtonElement>("dialog.sheet .dialog-close")!.click();
    await settle();

    // S3 regression: clearing "light" keeps a queued (not yet in-flight) light
    // preview that is still on screen: an expanded preview keeps its own mode
    // and is not redrawn when the page switches to Dark.
    const catalogTheme = (id: string, mode: "light" | "dark" | null): ThemeInfo => ({
      id,
      name: id,
      author: null,
      mode,
      preview: null,
      translucent: false,
      source: { kind: "catalog", id: "chatpane", name: "Chatpane", added: false },
      downloaded: false,
      available: true,
      description: null,
      bytes: null,
      palette: null,
    });
    // Settle previews still held from the step above, freeing their slots.
    for (const key of ["dark:chatpane:dark-only", "dark:chatpane:dual", "light:chatpane:dual"]) {
      while (stats.releasePreview(key)) await settle(20);
    }
    await settle(50);
    const fillers = ["chatpane:fill-1", "chatpane:fill-2", "chatpane:fill-3"];
    stats.setThemes([
      ...fillers.map((id) => catalogTheme(id, "dark")),
      catalogTheme("chatpane:dual-2", null),
    ]);
    stats.setHoldPreviews(true, [...fillers, "chatpane:dual-2"]);
    document.querySelector<HTMLButtonElement>(".theme-browse")!.click();
    await settle(150);
    // The three dark fillers fill every loading slot; light:dual-2 waits in the queue.
    assert(
      !stats.previewCalls.some((call) => call.id === "chatpane:dual-2"),
      "dual-2 preview is queued behind the in-flight fillers",
    );
    document
      .querySelector<HTMLButtonElement>('dialog.sheet [data-theme-id="chatpane:dual-2"] .expand')!
      .click();
    await settle(50);
    setMode("Dark");
    await settle(150);
    for (const id of fillers) {
      assert(stats.releasePreview(`dark:${id}`), `${id} preview was in flight`);
    }
    await settle(150);
    assert(
      stats.releasePreview("light:chatpane:dual-2"),
      "queued light preview shown in the expanded dialog survived clearing light mode",
    );
    await settle(150);
    assert(
      document.querySelector("dialog.expanded img.shot"),
      "expanded light preview rendered its screenshot",
    );
    while (stats.releasePreview("dark:chatpane:dual-2")) await settle(20);
    stats.setHoldPreviews(false);
    document.querySelector<HTMLButtonElement>("dialog.expanded .dialog-close")!.click();
    await settle(50);
    document.querySelector<HTMLButtonElement>("dialog.sheet .dialog-close")!.click();
    await settle();

    // Leaving Account tab releases unsentKeptRowShown so detached rows are not mutated.
    document.getElementById("tab-account")!.click();
    await settle();
    const unsentRow = [...document.querySelectorAll(".row")].find(
      (row) => row.querySelector(".label")?.textContent === "Kept messages",
    )!;
    const hintBeforeLeave = unsentRow.querySelector(".hint")!.textContent;
    stats.holdUnsentCount();
    window.dispatchEvent(new Event("focus"));
    document.getElementById("tab-general")!.click();
    await settle();
    assert(!unsentRow.isConnected, "account row detached after leaving Account tab");
    assert(stats.releaseUnsentCount(99), "count request started while Account was active");
    await settle();
    assert(
      unsentRow.querySelector(".hint")!.textContent === hintBeforeLeave,
      "a late count does not mutate the detached Account row",
    );

    result.textContent = "PASS";
  } catch (error) {
    result.textContent = String(error);
  }
}
