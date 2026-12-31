/*
 * GENERATED FILE — DO NOT EDIT.
 * Source: inject/src/messenger/ (bundled by inject/build.ts via `bun run build:inject`).
 */
"use strict";
(() => {
  var __defProp = Object.defineProperty;
  var __defNormalProp = (obj, key, value) => key in obj ? __defProp(obj, key, { enumerable: true, configurable: true, writable: true, value }) : obj[key] = value;
  var __publicField = (obj, key, value) => __defNormalProp(obj, typeof key !== "symbol" ? key + "" : key, value);

  // inject/src/native-timers.ts
  var page = window;
  var setTimeout = page.setTimeout.bind(page);
  var clearTimeout = page.clearTimeout.bind(page);
  var setInterval = page.setInterval.bind(page);
  var clearInterval = page.clearInterval.bind(page);

  // inject/src/i18n.ts
  var ENGLISH = { lang: "en", dir: "ltr", strings: {} };
  function current() {
    return globalThis.__CHATPANE_I18N__ ?? ENGLISH;
  }
  function language() {
    const { lang, dir } = current();
    return { lang, dir };
  }
  function formatLocale() {
    const { lang } = current();
    if (lang.includes("-")) return lang;
    return globalThis.navigator?.languages?.find((tag) => tag.split("-")[0] === lang) ?? lang;
  }
  function timeOfDayFormat(locale, hourCycle) {
    const twelveHour = hourCycle === void 0 ? new Intl.DateTimeFormat(locale, { hour: "numeric" }).resolvedOptions().hour12 : hourCycle === "h12";
    return new Intl.DateTimeFormat(locale, {
      hour: twelveHour ? "numeric" : "2-digit",
      minute: "2-digit",
      hourCycle: twelveHour ? "h12" : "h23"
    });
  }
  var clock;
  function timeOfDay(ms) {
    const offset = (/* @__PURE__ */ new Date()).getTimezoneOffset();
    if (clock?.offset !== offset)
      clock = { format: timeOfDayFormat(formatLocale(), current().hourCycle), offset };
    return clock.format.format(ms);
  }
  function fill(text2, vars) {
    if (!vars) return text2;
    const locale = formatLocale();
    return text2.replace(/\{(\w+)\}/g, (match, name) => {
      const value = vars[name];
      if (value === void 0) return match;
      return typeof value === "number" ? value.toLocaleString(locale) : value;
    });
  }
  function text(key, vars) {
    return fill(current().strings[key] ?? key, vars);
  }
  var pluralRules = /* @__PURE__ */ new Map();
  function plural(key, count, vars) {
    const { lang, strings } = current();
    let rules = pluralRules.get(lang);
    if (!rules) {
      rules = new Intl.PluralRules(lang);
      pluralRules.set(lang, rules);
    }
    const form = strings[`${key}#${rules.select(count)}`] ?? strings[`${key}#other`] ?? key;
    return fill(form, { count, ...vars });
  }
  var t = text;
  var tn = plural;

  // inject/src/messenger/lib/downloads.ts
  var filenameFromUrl = (u, base) => {
    try {
      const p = new URL(u, base).pathname.split("/").pop();
      return p?.includes(".") ? decodeURIComponent(p) : "";
    } catch {
      return "";
    }
  };
  function dataUrlBlob(src) {
    const match = /^data:([^,]*?)(;base64)?,(.*)$/s.exec(src);
    if (!match) return null;
    const [, params = "", base64, data = ""] = match;
    const type = params.split(";")[0] || "text/plain";
    try {
      if (!base64) return new Blob([decodeURIComponent(data)], { type });
      const binary = atob(data);
      const bytes = new Uint8Array(binary.length);
      for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
      return new Blob([bytes], { type });
    } catch {
      return null;
    }
  }
  var GENERIC_DOWNLOAD_STEMS = /* @__PURE__ */ new Set(["download", "image", "video"]);
  var splitDownloadName = (name) => {
    const file = String(name || "").trim().split(/[\\/]/).pop() || "";
    const dot = file.lastIndexOf(".");
    if (dot > 0 && dot < file.length - 1) {
      return { stem: file.slice(0, dot), ext: file.slice(dot) };
    }
    return { stem: file, ext: "" };
  };
  var friendlyDownloadName = (name) => {
    const { stem, ext } = splitDownloadName(name);
    if (!stem || GENERIC_DOWNLOAD_STEMS.has(stem.toLowerCase())) {
      return `Messenger${ext}`;
    }
    return name;
  };
  var downloadRevealLabel = (userAgent) => /Mac/i.test(userAgent) ? t("page.download.show_in_finder") : t("page.download.show_in_folder");
  var isDownloadCancellation = (error) => error instanceof Error && error.message === "download cancelled";
  var DOWNLOAD_ACCESS_DENIED = "download folder access denied";
  var isDownloadAccessDenied = (error) => error instanceof Error && error.message === DOWNLOAD_ACCESS_DENIED;
  var downloadAccessDeniedToast = (platform) => platform === "macos" ? {
    message: t("page.download.access_denied_macos"),
    action: { label: t("page.download.open_privacy_settings"), kind: "open-download-privacy" }
  } : { message: t("page.download.access_denied") };

  // inject/src/messenger/lib/links.ts
  var INTERNAL_HOSTS = [
    "facebook.com",
    "messenger.com",
    "fbcdn.net",
    "fbsbx.com",
    "meta.com",
    "oculus.com"
  ];
  var AUTH_HOSTS = ["accounts.google.com", "login.microsoftonline.com", "appleid.apple.com"];
  var FACEBOOK_TRACKING_PARAMS = /* @__PURE__ */ new Set([
    "fbclid",
    "mibextid",
    "fb_action_ids",
    "fb_action_types",
    "fb_ref",
    "fb_source"
  ]);
  function isAuth(u) {
    const host = u.hostname.toLowerCase();
    return AUTH_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
  }
  function facebookRedirectTarget(url) {
    const host = url.hostname.toLowerCase().replace(/^www\./, "");
    const isRedirect = (host === "l.facebook.com" || host === "lm.facebook.com" || host === "facebook.com") && url.pathname === "/l.php";
    if (!isRedirect) return null;
    const target = url.searchParams.get("u");
    if (!target) return null;
    try {
      return /^https?:$/.test(new URL(target).protocol) ? target : null;
    } catch {
      return null;
    }
  }
  function trackingKey(rawPair) {
    const rawKey = rawPair.split("=", 1)[0] ?? "";
    try {
      return decodeURIComponent(rawKey.replace(/\+/g, " ")).toLowerCase();
    } catch {
      return null;
    }
  }
  function stripRawFacebookParams(href) {
    const hashAt = href.indexOf("#");
    const beforeHash = hashAt < 0 ? href : href.slice(0, hashAt);
    const hash = hashAt < 0 ? "" : href.slice(hashAt);
    const queryAt = beforeHash.indexOf("?");
    if (queryAt < 0) return { href, removed: false };
    const prefix = beforeHash.slice(0, queryAt);
    const pairs2 = beforeHash.slice(queryAt + 1).split("&");
    const kept = pairs2.filter((pair) => {
      const key = trackingKey(pair);
      return !key || !FACEBOOK_TRACKING_PARAMS.has(key);
    });
    if (kept.length === pairs2.length) return { href, removed: false };
    return {
      href: `${prefix}${kept.length ? `?${kept.join("&")}` : ""}${hash}`,
      removed: true
    };
  }
  function stripFacebookTracking(href, base) {
    let url;
    try {
      url = new URL(href, base);
    } catch {
      return href;
    }
    if (!/^https?:$/.test(url.protocol)) return href;
    const seen = /* @__PURE__ */ new Set();
    let unwrapped = false;
    for (let depth = 0; depth < 4; depth++) {
      const target = facebookRedirectTarget(url);
      if (!target || seen.has(target)) break;
      seen.add(target);
      url = new URL(target);
      unwrapped = true;
    }
    const cleaned = stripRawFacebookParams(url.href);
    return unwrapped || cleaned.removed ? cleaned.href : href;
  }
  var FACEBOOK_APP_PATH_RE = /^\/(messages|messenger_media|t|login(\.php)?|checkpoint|two_step_verification|two_factor|recover|reg|r\.php)(\/|$)/;
  function classifyHref(href, base) {
    try {
      const u = new URL(href, base);
      if (u.protocol === "mailto:" || u.protocol === "tel:") return { external: true };
      if (!/^https?:$/.test(u.protocol)) return { external: false };
      if (isAuth(u)) return { external: false };
      const host = u.hostname.replace(/^www\./, "");
      const tracking = host === "l.facebook.com" || host === "lm.facebook.com" || host === "facebook.com" && u.pathname === "/l.php";
      const internal = INTERNAL_HOSTS.some((s) => host === s || host.endsWith(`.${s}`));
      const isFacebook = host === "facebook.com" || host.endsWith(".facebook.com");
      const inApp = isFacebook ? FACEBOOK_APP_PATH_RE.test(u.pathname) : internal;
      return { external: tracking || !inApp };
    } catch {
      return { external: false };
    }
  }

  // inject/src/messenger/bridge.ts
  var invoke = (cmd, args) => window.__TAURI_INTERNALS__?.invoke(cmd, args);
  var toast = (msg, action2, options) => window.__chatpaneToast ? window.__chatpaneToast(msg, action2, options) : console.log("[chatpane]", msg);
  var diag = /* @__PURE__ */ (() => {
    const RATE_MS = 6e4;
    const lastSent = /* @__PURE__ */ new Map();
    return (key, msg) => {
      try {
        const now = Date.now();
        if (now - (lastSent.get(key) || 0) < RATE_MS) return;
        lastSent.set(key, now);
        try {
          if (localStorage.__chatpane_debug === "1") console.warn(`[chatpane] ${key}: ${msg}`);
        } catch (_) {
        }
        invoke("plugin:event|emit", {
          event: "chatpane:diag",
          payload: { key: String(key), msg: String(msg) }
        })?.catch?.(() => {
        });
      } catch (_) {
      }
    };
  })();
  var cleanSharedUrl = (url) => window.__CHATPANE_SETTINGS__?.strip_link_tracking === false ? url : stripFacebookTracking(url, location.href);
  var openUrl = (url) => invoke("plugin:opener|open_url", { url: cleanSharedUrl(url), with: null })?.catch?.(
    () => diag("ipc.open-url", "opener invoke failed")
  );
  var toastDownloadSaved = (url) => toast(
    window.__CHATPANE_SETTINGS__?.download_behavior === "ask" ? t("page.download.saved") : t("page.download.saved_to_downloads"),
    {
      label: downloadRevealLabel(navigator.userAgent),
      kind: "reveal-download",
      url
    }
  );
  var toastDownloadFailure = (error, message) => {
    if (isDownloadCancellation(error) || isDownloadAccessDenied(error)) return;
    toast(message ?? t("page.download.failed"));
  };
  var toastDownloadAccessDenied = () => {
    const { message, action: action2 } = downloadAccessDeniedToast(chatpaneMediaPlatform);
    toast(message, action2, { warning: true });
  };

  // inject/src/messenger/lib/calls.ts
  function engineSupportsCalls(engine) {
    const sender = engine.RTCRtpSender?.prototype;
    if (typeof engine.RTCPeerConnection !== "function" || !sender) return false;
    const scriptTransform = "transform" in sender && typeof engine.RTCRtpScriptTransform === "function";
    const encodedStreams = typeof sender.createEncodedStreams === "function";
    return scriptTransform || encodedStreams;
  }
  var GATE_MODULE = "gkx";
  var CALL_ENCRYPTION_GATE = "16078";
  function openCallEncryptionGate(exports, heard) {
    const gate = exports.default;
    if (typeof gate !== "function") return false;
    let told = false;
    exports.default = new Proxy(gate, {
      apply(target, thisArg, args) {
        if (args[0] !== CALL_ENCRYPTION_GATE) return Reflect.apply(target, thisArg, args);
        if (heard && !told) {
          told = true;
          let own = "unknown";
          try {
            own = Reflect.apply(target, thisArg, args) === true ? "open" : "closed";
          } catch (_) {
          }
          heard(own);
        }
        return true;
      }
    });
    return true;
  }

  // inject/src/messenger/lib/facebook-loader.ts
  function pageRequire() {
    const load = window.require;
    return typeof load === "function" ? load : null;
  }
  function defaultExport(module) {
    if (module && typeof module === "object" && "default" in module) {
      return module.default;
    }
    return module;
  }
  function loadFacebookModules(load, names, timeoutMs = 1e4, signal) {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(signal.reason);
      let bootloader;
      try {
        bootloader = load?.("Bootloader");
      } catch (_) {
      }
      if (!load || typeof bootloader?.loadModules !== "function") {
        reject(new Error("Messenger's module loader is unavailable"));
        return;
      }
      let settled = false;
      const finish = () => {
        if (settled) return false;
        settled = true;
        clearTimeout(timer2);
        signal?.removeEventListener("abort", abort);
        return true;
      };
      const abort = () => {
        if (finish()) reject(signal?.reason);
      };
      const timer2 = setTimeout(() => {
        if (finish()) reject(new Error(`Messenger did not load ${names.join(", ")}`));
      }, timeoutMs);
      if (signal?.aborted) return abort();
      signal?.addEventListener("abort", abort);
      try {
        bootloader.loadModules(
          names,
          () => {
            if (!finish()) return;
            try {
              resolve(names.map((name) => load(name)));
            } catch (error) {
              reject(error);
            }
          },
          "chatpane"
        );
      } catch (error) {
        if (finish()) reject(error);
      }
    });
  }

  // inject/src/messenger/lib/threads.ts
  function threadIdFromHref(href) {
    const m = (href || "").match(/\/t\/(\d+)/);
    return m ? m[1] : null;
  }
  function threadPathId(href) {
    const m = String(href || "").match(/^\/t\/(\d+)\/?$/);
    return m ? m[1] : null;
  }
  function accountId(cookie) {
    return (cookie || "").match(/(?:^|;\s*)c_user=(\d{1,32})(?:;|$)/)?.[1] ?? null;
  }
  function accountScopedStorageKey(baseKey, cookie) {
    const account4 = accountId(cookie);
    return account4 ? `${baseKey}:${account4}` : null;
  }
  function isMessengerContentPath(pathname) {
    const path = String(pathname || "");
    return path === "/messages" || path.startsWith("/messages/") || threadPathId(path) !== null;
  }
  var SEPARATOR_RE = /^[·•.,\s]+$/;

  // inject/src/messenger/lib/log-out.ts
  async function logOutOfFacebook({ load, cookie, post }) {
    if (!accountId(cookie())) return;
    const [environment, relay, query, dtsg, route] = await loadFacebookModules(load, [
      "CometRelayEnvironment",
      "relay-runtime",
      "CometLogoutHandlerQuery.graphql",
      "DTSG",
      "XLogoutControllerRouteBuilder"
    ]);
    const data = await relay.fetchQuery(defaultExport(environment), query, {}, { fetchPolicy: "network-only" }).toPromise();
    const hash = data?.viewer?.logout_hash;
    if (typeof hash !== "string" || !hash) throw new Error(t("page.account.no_logout_token"));
    const body = new URLSearchParams({ h: hash, ref: "mb" });
    const token = dtsg.getToken?.();
    if (typeof token === "string" && token) body.set("fb_dtsg", token);
    const built = defaultExport(route).buildURL?.({
      button_location: "settings",
      button_name: "logout"
    });
    const url = typeof built === "string" && built.startsWith("/logout.php") ? built : "/logout.php";
    await post(url, body).catch(() => {
    });
    if (accountId(cookie())) throw new Error(t("page.account.session_not_ended"));
    try {
      const [monster, serviceWorker] = await loadFacebookModules(
        load,
        ["WebStorageMonster", "ServiceWorkerLoginAndLogout"],
        3e3
      );
      const whitelist = Array.isArray(data?.logout_whitelist) ? data.logout_whitelist : [];
      defaultExport(monster).cleanOnLogout?.(
        whitelist
      );
      defaultExport(serviceWorker).logout?.();
    } catch (_) {
    }
  }

  // inject/src/messenger/lib/messenger-dnd.ts
  var muteUntilSeconds = null;
  function setMessengerDndUntil(seconds) {
    muteUntilSeconds = seconds;
  }
  function messengerDndKnown() {
    return muteUntilSeconds !== null;
  }
  function messengerDndActive(nowMs = Date.now()) {
    const until = muteUntilSeconds;
    if (until === null) return false;
    return until < 0 || until * 1e3 > nowMs;
  }
  function muteUntilFromDatabase(raw, i64ToString) {
    let text2 = raw;
    if (typeof raw === "number") return Number.isFinite(raw) ? Math.trunc(raw) : null;
    if (typeof raw === "bigint") text2 = raw.toString();
    else if (typeof raw !== "string" && raw != null && i64ToString) text2 = i64ToString(raw);
    if (typeof text2 !== "string" || !/^-?\d+$/.test(text2)) return null;
    const seconds = Number(text2);
    return Number.isSafeInteger(seconds) ? seconds : null;
  }
  async function readMessengerDndUntil(account4, load, timeoutMs = 750) {
    if (!/^\d+$/.test(account4) || typeof load !== "function") return null;
    let timer2;
    const read = async () => {
      const singleton = load("LSDatabaseSingleton");
      const db = await singleton.LSDatabaseSingleton;
      const i64 = load("I64");
      const table = db?.tables?.notification_settings;
      if (typeof table?.get !== "function" || typeof i64?.of_string !== "function") return null;
      const row = await table.get(i64.of_string(account4));
      if (!row || typeof row !== "object") return 0;
      return muteUntilFromDatabase(
        row.globalMuteUntil,
        i64.to_string?.bind(i64)
      );
    };
    try {
      return await Promise.race([
        read().catch(() => null),
        new Promise((resolve) => {
          timer2 = setTimeout(() => resolve(null), timeoutMs);
        })
      ]);
    } finally {
      clearTimeout(timer2);
    }
  }

  // inject/src/messenger/lib/messenger-account.ts
  var flag = (value) => typeof value === "boolean" ? value : null;
  function stateFromViewer(viewer, resolveActiveStatus, dndUntil, readReceipts) {
    if (!viewer) return { activeStatus: null, dndUntil, readReceipts };
    const active = resolveActiveStatus(
      flag(viewer.chat_visibility),
      flag(viewer.chat_visibility_on_messenger),
      flag(viewer.chat_visibility_on_facebook)
    );
    return {
      activeStatus: flag(active),
      dndUntil,
      readReceipts
    };
  }
  var READ_RECEIPTS_DEFAULT = 0;
  var READ_RECEIPTS_DISABLED = 1;
  var READ_RECEIPTS_ENABLED = 2;
  function readReceiptsOn(row, pageDefault) {
    if (row) return (row.setting ?? READ_RECEIPTS_DEFAULT) !== READ_RECEIPTS_DISABLED;
    return typeof pageDefault === "number" ? pageDefault !== READ_RECEIPTS_DISABLED : null;
  }
  function dndUntilFor(minutes, nowMs) {
    if (minutes === 0 || minutes === -1) return minutes;
    return Math.floor(nowMs / 1e3) + minutes * 60;
  }
  async function loadPreferencesCode(load) {
    const loadRoot = async (entrypoint) => {
      const root = defaultExport(entrypoint).root;
      if (typeof root?.load !== "function") throw new Error(t("page.account.preferences_changed"));
      await root.load();
    };
    const [dialog] = await loadFacebookModules(load, ["MWInboxSettingsDialog.entrypoint"]);
    await loadRoot(dialog);
    const [presence] = await loadFacebookModules(load, ["MWInboxSettingsPresenceDialog.entrypoint"]);
    await loadRoot(presence);
  }
  async function readMessengerAccount(load, account4) {
    await loadPreferencesCode(load);
    const [environment, relay, query, resolve] = await loadFacebookModules(load, [
      "CometRelayEnvironment",
      "relay-runtime",
      "useCometHomeChatSettingsQuery.graphql",
      "resolveActiveStatus"
    ]);
    const data = await relay.fetchQuery(defaultExport(environment), query, {}, { fetchPolicy: "network-only" }).toPromise();
    if (!data?.viewer) throw new Error(t("page.account.no_settings"));
    const dndUntil = await readMessengerDndUntil(account4, load, 3e3);
    return stateFromViewer(
      data.viewer,
      defaultExport(resolve),
      dndUntil,
      await readReadReceipts(load, account4)
    );
  }
  async function readReadReceipts(load, account4, timeoutMs = 3e3) {
    let timer2;
    try {
      return await Promise.race([
        read().catch(() => null),
        new Promise((resolve) => {
          timer2 = setTimeout(() => resolve(null), timeoutMs);
        })
      ]);
    } finally {
      clearTimeout(timer2);
    }
    async function read() {
      const [i64, database2, intEnum] = await loadFacebookModules(load, [
        "I64",
        "LSDatabaseSingleton",
        "LSIntEnum"
      ]);
      const db = await database2.LSDatabaseSingleton;
      const table = db.tables?.messaging_privacy_settings;
      const row = typeof table?.get === "function" ? await table.get(i64.of_string(account4)) : null;
      let pageDefault = null;
      try {
        pageDefault = load?.("MessengerWebPrivacySettings")?.read_receipts_disabled;
      } catch {
      }
      return readReceiptsOn(
        row && typeof row === "object" ? {
          setting: row.readReceiptsDisabled == null ? null : intEnum.toNumber(row.readReceiptsDisabled)
        } : null,
        pageDefault
      );
    }
  }
  async function setReadReceipts(load, on2) {
    await loadFacebookModules(load, ["MWInboxSettingsMenu.react"]);
    const [database2, factory, intEnum, update] = await loadFacebookModules(load, [
      "LSDatabaseSingleton",
      "LSFactory",
      "LSIntEnum",
      "LSOptimisticallyUpdateMessagingPrivacySettingsStoredProcedure"
    ]);
    const db = await database2.LSDatabaseSingleton;
    const makeFactory = defaultExport(factory);
    const run2 = defaultExport(update);
    const value = intEnum.ofNumber(on2 ? READ_RECEIPTS_ENABLED : READ_RECEIPTS_DISABLED);
    await db.runInTransaction(
      (tx) => run2(makeFactory(tx), { readReceiptsDisabled: value }),
      "readwrite"
    );
  }
  async function changeMessengerAccount(load, account4, change) {
    await loadPreferencesCode(load);
    if (change.setting === "activeStatus") {
      await setActiveStatus(load, change.value);
    } else if (change.setting === "readReceipts") {
      await setReadReceipts(load, change.value);
    } else {
      await setDoNotDisturb(load, account4, change.value);
    }
    for (let attempt = 0; ; attempt++) {
      const state3 = await readMessengerAccount(load, account4);
      if (applied(state3, change)) return state3;
      if (attempt === 3) throw new Error(t("page.account.not_applied"));
      await new Promise((resolve) => setTimeout(resolve, 1e3));
    }
  }
  function applied(state3, change) {
    switch (change.setting) {
      case "activeStatus":
        return state3.activeStatus === change.value;
      case "readReceipts":
        return state3.readReceipts === change.value;
      case "doNotDisturb": {
        if (change.value <= 0) return state3.dndUntil === change.value;
        const expected = dndUntilFor(change.value, Date.now());
        return state3.dndUntil !== null && Math.abs(state3.dndUntil - expected) <= 120;
      }
    }
  }
  async function setDoNotDisturb(load, account4, minutes) {
    const [i64, serverTime, database2, factory, writer, update] = await loadFacebookModules(load, [
      "I64",
      "ServerTime",
      "LSDatabaseSingleton",
      "LSFactory",
      "MessengerNotificationsWriter",
      "LSOptimisticallyUpdateGlobalMuteUntilStoredProcedure"
    ]);
    const seconds = dndUntilFor(minutes, serverTime.getMillis());
    const until = seconds === 0 ? i64.zero : seconds < 0 ? i64.neg_one : i64.of_float(seconds);
    const db = await database2.LSDatabaseSingleton;
    const makeFactory = defaultExport(factory);
    const run2 = defaultExport(update);
    await db.runInTransaction((tx) => run2(makeFactory(tx), { globalMuteUntil: until }), "readwrite");
    writer.updateMute(account4, seconds === 0 ? 0 : i64.to_float(until));
  }
  async function setActiveStatus(load, on2) {
    const [environment, relay, mutation, report2, database2, gkx, qex] = await loadFacebookModules(
      load,
      [
        "CometRelayEnvironment",
        "CometRelay",
        "UpdatePresenceSettingsMutation.graphql",
        "MWPReportActiveSetting",
        "LSDatabaseSingleton",
        "gkx",
        "qex"
      ]
    );
    const messenger = defaultExport(gkx)("23433");
    const experiments = defaultExport(qex);
    const withPlatform = experiments._(messenger ? "998" : "5461") !== false;
    const input = on2 ? { online_policy: "BLOCKLIST", web_allowlist: null, web_blocklist: null, web_visibility: true } : { online_policy: "ALLOWLIST", web_allowlist: [], web_visibility: false };
    if (withPlatform) input.platform = messenger ? "MESSENGER" : "FACEBOOK";
    const saved = new Promise(
      (resolve, reject) => (
        // CometRelay's commit adds the actor and mutation ids Facebook requires.
        relay.commitMutation(
          defaultExport(environment),
          {
            mutation,
            variables: { input },
            onCompleted: (_response, errors) => errors?.length ? reject(new Error(errors[0]?.message || t("page.account.refused"))) : resolve(),
            onError: reject
          }
        )
      )
    );
    const reported = withPlatform ? Promise.resolve() : new Promise(
      (resolve, reject) => report2.reportActiveSetting(
        database2.LSDatabaseSingleton,
        on2,
        resolve,
        reject
      )
    );
    await Promise.all([saved, reported]);
  }

  // inject/src/messenger/lib/messenger-db.ts
  function isInboxThread(thread2, types) {
    return types.isMessengerOrE2EEInbox(thread2.folderName) === true && (thread2.isHidden !== true || types.isArmadilloSecure(thread2.threadType) === true);
  }
  async function readMessengerDatabase(load, read, timeoutMs = 750) {
    if (typeof load !== "function") return null;
    const run2 = async () => {
      const singleton = load("LSDatabaseSingleton");
      const db = await singleton.LSDatabaseSingleton;
      const i64 = load("I64");
      if (typeof db?.tables?.threads?.get !== "function" || typeof i64?.of_string !== "function") {
        throw new Error("Messenger database APIs changed");
      }
      return read({ db, i64, load });
    };
    let timer2;
    try {
      return await Promise.race([
        run2().catch(() => null),
        new Promise((resolve) => {
          timer2 = setTimeout(() => resolve(null), timeoutMs);
        })
      ]);
    } finally {
      clearTimeout(timer2);
    }
  }

  // inject/src/messenger/lib/messenger-profile.ts
  var VAULTED = /\d{10}##\d{10}/;
  function nameOf(value) {
    if (typeof value !== "string") return null;
    const name = value.trim();
    return name && !VAULTED.test(name) ? name : null;
  }
  async function readMessengerProfile(load, account4, toPicture) {
    const contact = await readMessengerDatabase(
      load,
      ({ db, i64 }) => db.tables.contacts.get(i64.of_string(account4)),
      3e3
    );
    const row = contact && typeof contact === "object" ? contact : null;
    let name = null;
    try {
      name = nameOf(load?.("CurrentUser")?.getName?.());
    } catch {
    }
    name ?? (name = nameOf(row?.name));
    let url;
    try {
      const pictureOf = defaultExport(load?.("getLSMediaContactProfilePictureUrl"));
      if (row && typeof pictureOf === "function") url = pictureOf(row);
    } catch {
    }
    const picture = typeof url === "string" && url.startsWith("https://") ? await toPicture(url) : "";
    return { name, picture: picture || null };
  }

  // inject/src/messenger/lib/messenger-sounds.ts
  function playsMessageSound(state3) {
    return state3.focused && !state3.globallyMuted && !state3.oldNews;
  }
  var MAX_SECONDS = 10;
  function encodeWav(channels, sampleRate) {
    const count = channels.length;
    const frames = channels[0]?.length ?? 0;
    const dataBytes = frames * count * 2;
    const view = new DataView(new ArrayBuffer(44 + dataBytes));
    const ascii = (offset2, text2) => {
      for (let i = 0; i < text2.length; i++) view.setUint8(offset2 + i, text2.charCodeAt(i));
    };
    ascii(0, "RIFF");
    view.setUint32(4, 36 + dataBytes, true);
    ascii(8, "WAVE");
    ascii(12, "fmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, count, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * count * 2, true);
    view.setUint16(32, count * 2, true);
    view.setUint16(34, 16, true);
    ascii(36, "data");
    view.setUint32(40, dataBytes, true);
    let offset = 44;
    for (let frame = 0; frame < frames; frame++) {
      for (const channel of channels) {
        const sample = Math.max(-1, Math.min(1, channel[frame] ?? 0));
        view.setInt16(offset, sample < 0 ? sample * 32768 : sample * 32767, true);
        offset += 2;
      }
    }
    return new Uint8Array(view.buffer);
  }
  function dataUrl(bytes, type) {
    let binary = "";
    for (let i = 0; i < bytes.length; i += 32768) {
      binary += String.fromCharCode(...bytes.subarray(i, i + 32768));
    }
    return `data:${type};base64,${btoa(binary)}`;
  }
  async function decodeAudio(data) {
    const Context = window.OfflineAudioContext;
    if (typeof Context !== "function") throw new Error("no Web Audio");
    return new Context(2, 1, 44100).decodeAudioData(data);
  }
  async function messengerSoundWav(load, fetchAudio = (url) => fetch(url), decode = decodeAudio) {
    let config;
    try {
      config = defaultExport(load?.("MWChatConfig"));
    } catch {
    }
    const urls = [config?.soundNotifMp3Url, config?.soundNotifOggUrl].filter(
      (url) => typeof url === "string" && url.startsWith("https://")
    );
    for (const url of urls) {
      try {
        const response = await fetchAudio(url);
        if (!response.ok) continue;
        const audio = await decode(await response.arrayBuffer());
        const frames = Math.min(audio.length, audio.sampleRate * MAX_SECONDS);
        const channels = Array.from(
          { length: Math.min(audio.numberOfChannels, 2) },
          (_, i) => audio.getChannelData(i).subarray(0, frames)
        );
        if (!frames || !channels.length) continue;
        return dataUrl(encodeWav(channels, audio.sampleRate), "audio/wav");
      } catch {
      }
    }
    throw new Error(t("page.sound.unavailable"));
  }

  // inject/src/messenger/lib/notification-images.ts
  function notificationPhotoText(title, body, hasThumbnail, photo) {
    if (hasThumbnail && (photo || !body.trim())) {
      return { title: t("page.notification.sent_image", { name: title }), body: "" };
    }
    return { title, body };
  }
  async function readSinglePhoto(load, threadId, messageId) {
    const photo = await readMessengerDatabase(load, async ({ db, i64, load: load2 }) => {
      const q = load2("ReQL");
      const { unwrapIntEnum } = load2("LSIntEnum");
      const types = load2("MessagingAttachmentType");
      const attachments = db.tables.attachments;
      const rows = await q.toArrayAsync(
        q.fromTableAscending(attachments).getKeyRange(i64.of_string(threadId), messageId)
      );
      if (!Array.isArray(rows) || rows.length !== 1) return false;
      const kind = unwrapIntEnum(rows[0].attachmentType);
      return kind === types.IMAGE || kind === types.EPHEMERAL_IMAGE;
    });
    return photo === true;
  }
  function notificationThumbnailSize(width2, height) {
    if (!Number.isFinite(width2) || !Number.isFinite(height) || width2 <= 0 || height <= 0) return null;
    const scale = Math.min(1, 256 / Math.max(width2, height));
    return {
      width: Math.max(1, Math.round(width2 * scale)),
      height: Math.max(1, Math.round(height * scale))
    };
  }
  function notificationThumbnail(source, timeoutMs = 2500) {
    if (!source || timeoutMs <= 0) return Promise.resolve("");
    return new Promise((resolve) => {
      const image = new Image();
      image.crossOrigin = "anonymous";
      let settled = false;
      const finish = (result) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer2);
        image.onload = null;
        image.onerror = null;
        image.removeAttribute("src");
        resolve(result);
      };
      const timer2 = setTimeout(() => finish(""), Math.min(timeoutMs, 2500));
      image.onerror = () => finish("");
      image.onload = () => {
        let canvas = null;
        try {
          const size = notificationThumbnailSize(image.naturalWidth, image.naturalHeight);
          if (!size) return finish("");
          canvas = document.createElement("canvas");
          canvas.width = size.width;
          canvas.height = size.height;
          const context3 = canvas.getContext("2d");
          if (!context3) return finish("");
          context3.drawImage(image, 0, 0, size.width, size.height);
          finish(canvas.toDataURL("image/png"));
        } catch {
          finish("");
        } finally {
          if (canvas) {
            canvas.width = 0;
            canvas.height = 0;
          }
        }
      };
      image.src = source;
    });
  }

  // inject/src/messenger/features/account-requests.ts
  function initAccountRequests() {
    if (!window.__TAURI_INTERNALS__) return;
    const signedIn = () => {
      const account4 = accountId(document.cookie);
      if (!account4) throw new Error(t("page.account.log_in_first"));
      return account4;
    };
    const actions = {
      "call-support": async () => engineSupportsCalls(window),
      // Log Out (Ref #356): Facebook's own logout, so the session ends there too.
      "log-out": () => logOutOfFacebook({
        load: pageRequire(),
        cookie: () => document.cookie,
        post: (url, body) => fetch(url, { method: "POST", body, credentials: "include" })
      }).then(() => null),
      read: () => readMessengerAccount(pageRequire(), signedIn()),
      profile: () => readMessengerProfile(pageRequire(), signedIn(), notificationThumbnail),
      "set-active-status": (value) => changeMessengerAccount(pageRequire(), signedIn(), {
        setting: "activeStatus",
        value: value === true
      }),
      "message-sound": () => messengerSoundWav(pageRequire()),
      "set-read-receipts": (value) => changeMessengerAccount(pageRequire(), signedIn(), {
        setting: "readReceipts",
        value: value === true
      }),
      "set-dnd": async (value) => {
        const state3 = await changeMessengerAccount(pageRequire(), signedIn(), {
          setting: "doNotDisturb",
          value: Number(value)
        });
        setMessengerDndUntil(state3.dndUntil);
        return state3;
      }
    };
    const reply = (request3, payload) => invoke("plugin:event|emit", {
      event: "chatpane:account-result",
      payload: { request: request3, ...payload }
    });
    window.__chatpaneAccount = (request3, action2, value) => {
      const run2 = actions[action2];
      (run2 ? Promise.resolve().then(() => run2(value)) : Promise.reject(new Error("Unknown request"))).then((state3) => reply(request3, { ok: true, state: state3 })).catch((error) => {
        const message = error instanceof Error ? error.message : String(error);
        diag(`account.${action2}`, message.slice(0, 200));
        return reply(request3, { ok: false, error: message });
      });
    };
  }

  // inject/src/messenger/lib/auto-refresh.ts
  function nativeRealtimeStatus(status, transportConfirmed, silentRecoveryFailed, workerMutationPending) {
    if (status === "ok" && !transportConfirmed) return "pending";
    if ((status === "stale" || status === "never") && (!silentRecoveryFailed || workerMutationPending))
      return "managed";
    return status;
  }
  var PowerStateTracker = class {
    constructor(documentCreatedAt) {
      __publicField(this, "documentCreatedAt", documentCreatedAt);
      __publicField(this, "previous");
    }
    update(snapshot) {
      const previous = this.previous;
      this.previous = snapshot;
      return !snapshot.sleeping && (previous ? previous.sleeping || previous.resume_generation !== snapshot.resume_generation : (snapshot.last_resume_at_ms ?? 0) > this.documentCreatedAt);
    }
  };
  var canReplacePendingRefresh = (pending, next) => {
    if (pending === "rate-limit-manual") return false;
    return next === "rate-limit-manual" || pending !== "manual" || next === "manual";
  };

  // inject/src/messenger/lib/facebook-error-dialog.ts
  var RELOAD_ERROR_CODE = 1357004;
  function isReloadException(dialog) {
    try {
      const facebookRequire = window.require;
      const component = facebookRequire?.("FDSCometExceptionDialogImpl.react");
      if (typeof component !== "function") return false;
      const reactDOM = facebookRequire?.("ReactDOM");
      const events = reactDOM?.__DOM_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE?.Events;
      if (!Array.isArray(events) || typeof events[0] !== "function") return false;
      let fiber = events[0](dialog);
      if (!fiber || typeof fiber !== "object" || !("stateNode" in fiber) || fiber.stateNode !== dialog) {
        return false;
      }
      for (let depth = 0; fiber && typeof fiber === "object" && depth < 80; depth++) {
        const node = fiber;
        if (node.type === component) {
          const props = node.memoizedProps;
          return !!props && typeof props === "object" && "errorCode" in props && props.errorCode === RELOAD_ERROR_CODE;
        }
        fiber = node.return;
      }
    } catch (_) {
    }
    return false;
  }
  function hasFacebookReloadDialog() {
    for (const dialog of document.querySelectorAll(
      '[role="dialog"], [role="alertdialog"]'
    )) {
      const rect = dialog.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0 || rect.bottom <= 0 || rect.right <= 0 || rect.top >= innerHeight || rect.left >= innerWidth) {
        continue;
      }
      let hidden = false;
      let left = Math.max(rect.left, 0);
      let right = Math.min(rect.right, innerWidth);
      let top = Math.max(rect.top, 0);
      let bottom = Math.min(rect.bottom, innerHeight);
      const position = getComputedStyle(dialog).position;
      let containingBlock;
      if (position === "absolute") {
        containingBlock = dialog.offsetParent;
      } else if (position === "fixed") {
        containingBlock = null;
        for (let ancestor = dialog.parentElement; ancestor; ancestor = ancestor.parentElement) {
          const style = getComputedStyle(ancestor);
          if (style.transform !== "none" || style.perspective !== "none" || style.filter !== "none" || !!style.backdropFilter && style.backdropFilter !== "none" || /\b(transform|perspective|filter|backdrop-filter)\b/.test(style.willChange) || /\b(layout|paint|strict|content)\b/.test(style.contain)) {
            containingBlock = ancestor;
            break;
          }
        }
      }
      let clipsPositionedDialog = containingBlock === void 0;
      for (let el = dialog; el; el = el.parentElement) {
        const style = getComputedStyle(el);
        if (el.getAttribute("aria-hidden") === "true" || style.display === "none" || style.visibility === "hidden" || style.visibility === "collapse" || style.contentVisibility === "hidden" || Number(style.opacity) === 0) {
          hidden = true;
          break;
        }
        if (el === containingBlock) clipsPositionedDialog = true;
        if (el !== dialog && clipsPositionedDialog) {
          const bounds = el.getBoundingClientRect();
          if (style.overflowX !== "visible") {
            left = Math.max(left, bounds.left);
            right = Math.min(right, bounds.right);
          }
          if (style.overflowY !== "visible") {
            top = Math.max(top, bounds.top);
            bottom = Math.min(bottom, bounds.bottom);
          }
          if (left >= right || top >= bottom) {
            hidden = true;
            break;
          }
        }
      }
      if (!hidden && isReloadException(dialog)) return true;
    }
    return false;
  }

  // inject/src/messenger/lib/realtime-health.ts
  var REALTIME_CONNECT_GRACE_MS = 15e3;
  var REALTIME_SILENCE_MS = 9e4;
  var REALTIME_NEVER_CONNECTED_MS = 9e4;
  var REALTIME_CORROBORATION_MS = 3e4;
  var REALTIME_UNOBSERVED_MS = 6e4;
  var REALTIME_UNOBSERVED_SETTLE_MS = 15e3;
  function looksLikeFacebookErrorPage(doc) {
    return doc.hasBackLink && doc.hasIconImage && doc.elementCount < 100;
  }
  var elapsed = (now, since) => Math.max(0, now - since);
  var ConsecutiveFailureThreshold = class {
    constructor(limit) {
      __publicField(this, "limit", limit);
      __publicField(this, "failures", 0);
    }
    succeeded() {
      this.failures = 0;
    }
    failed() {
      this.failures += 1;
      return this.failures >= this.limit;
    }
  };
  var WorkerConnectionWatchdog = class {
    constructor(previouslyConnected = false) {
      __publicField(this, "previouslyConnected", previouslyConnected);
      __publicField(this, "everConnected", false);
      __publicField(this, "disconnectedAt", null);
    }
    observe(connected, now, backendReady = false) {
      if (connected === true) {
        this.everConnected = true;
        this.disconnectedAt = null;
        return false;
      }
      const grace = this.everConnected ? REALTIME_CONNECT_GRACE_MS : REALTIME_NEVER_CONNECTED_MS;
      if (connected === void 0) {
        if (this.disconnectedAt === null) return false;
        this.disconnectedAt = Math.min(this.disconnectedAt, now);
        return elapsed(now, this.disconnectedAt) >= grace;
      }
      if (!this.everConnected && !this.previouslyConnected && !backendReady) {
        this.disconnectedAt = null;
        return false;
      }
      this.disconnectedAt = Math.min(this.disconnectedAt ?? now, now);
      return elapsed(now, this.disconnectedAt) >= grace;
    }
  };
  var RealtimeRecoveryTracker = class {
    constructor(startedAt) {
      __publicField(this, "startedAt", startedAt);
      __publicField(this, "staleSources", /* @__PURE__ */ new Set());
      __publicField(this, "lastHealthyAt", /* @__PURE__ */ new Map());
      __publicField(this, "everHealthy", false);
    }
    healthy(source, at = Date.now()) {
      this.everHealthy = true;
      this.lastHealthyAt.set(source, at);
      this.staleSources.delete(source);
    }
    stale(source) {
      this.staleSources.add(source);
    }
    /**
     * Withdraw a source's verdict without claiming health — it can no longer
     * observe the transport at all (e.g. the page owns no realtime socket). An
     * unobservable source must not keep asserting the staleness it reported
     * while it could still see something.
     */
    withdraw(source) {
      this.staleSources.delete(source);
    }
    /**
     * A healthy encrypted worker can replace page-owned sockets. Page MQTT
     * cannot replace the encrypted worker or vouch for its failed bridge.
     */
    needsRecovery(now = Date.now()) {
      if (this.staleSources.has("worker-connection") || this.staleSources.has("worker")) return true;
      for (const [source, at] of this.lastHealthyAt) {
        if (at > now) this.lastHealthyAt.set(source, now);
      }
      if (this.staleSources.size === 0) return this.unobserved(now);
      for (const [source, at] of this.lastHealthyAt) {
        if (this.staleSources.has(source)) continue;
        if (elapsed(now, at) <= REALTIME_CORROBORATION_MS) return false;
      }
      return true;
    }
    /**
     * A transport that was healthy but that no source has been able to confirm
     * for [[REALTIME_UNOBSERVED_MS]]. Not knowing is not the same as being fine,
     * so this still warrants recovery. A page that never connected at all is
     * excluded — [[status]] already reports that as "never".
     *
     * Callers must rebase future-dated reports first (see [[needsRecovery]]).
     */
    unobserved(now) {
      if (!this.everHealthy) return false;
      let lastConfirmedAt = null;
      for (const at of this.lastHealthyAt.values()) {
        if (lastConfirmedAt === null || at > lastConfirmedAt) lastConfirmedAt = at;
      }
      if (lastConfirmedAt === null) return false;
      return elapsed(now, lastConfirmedAt) >= REALTIME_UNOBSERVED_MS;
    }
    // "pending" (fresh page, transport still unproven) deliberately differs from
    // "ok": the native side pauses its bad-transport timer on both, but only a
    // proven-healthy "ok" resets its escalation counters.
    status(now) {
      if (this.needsRecovery(now)) return "stale";
      if (this.everHealthy) return "ok";
      return elapsed(now, this.startedAt) >= REALTIME_NEVER_CONNECTED_MS ? "never" : "pending";
    }
  };
  function isMessengerRealtimeUrl(raw, base) {
    let url;
    try {
      url = new URL(raw, base);
    } catch (_) {
      return false;
    }
    if (url.protocol !== "wss:" && url.protocol !== "ws:") return false;
    const host = url.hostname.toLowerCase();
    return host === "edge-chat.facebook.com" || host.endsWith(".edge-chat.facebook.com") || host === "gateway.facebook.com" || host.endsWith(".gateway.facebook.com") || host === "gateway.messenger.com";
  }
  var RealtimeHealthWatchdog = class {
    constructor() {
      __publicField(this, "sockets", /* @__PURE__ */ new Map());
      __publicField(this, "everOpened", false);
      __publicField(this, "recoveryStartedAt", null);
    }
    created(socket, now) {
      if (this.everOpened && !this.hasOpenSocket()) this.recoveryStartedAt ?? (this.recoveryStartedAt = now);
      this.sockets.set(socket, { state: "connecting", since: now, lastInboundAt: now });
    }
    opened(socket, now) {
      if (!this.sockets.has(socket)) return;
      this.everOpened = true;
      this.recoveryStartedAt = null;
      this.sockets.set(socket, { state: "open", since: now, lastInboundAt: now });
    }
    received(socket, now) {
      const state3 = this.sockets.get(socket);
      if (state3?.state !== "open") return;
      state3.lastInboundAt = now;
    }
    closed(socket, now) {
      this.sockets.delete(socket);
      if (this.everOpened && !this.hasOpenSocket()) this.recoveryStartedAt ?? (this.recoveryStartedAt = now);
    }
    hasOpenSocket() {
      return [...this.sockets.values()].some((state3) => state3.state === "open");
    }
    health(now) {
      const states = [...this.sockets.values()];
      const open = states.filter((state3) => state3.state === "open");
      if (open.length) {
        const freshestInbound = Math.max(...open.map((state3) => state3.lastInboundAt));
        return elapsed(now, freshestInbound) >= REALTIME_SILENCE_MS ? "stale" : "healthy";
      }
      const connecting = states.filter((state3) => state3.state === "connecting");
      if (!this.everOpened) return "starting";
      if (this.recoveryStartedAt !== null && elapsed(now, this.recoveryStartedAt) < REALTIME_CONNECT_GRACE_MS) {
        return "recovering";
      }
      if (connecting.length) return "stale";
      this.recoveryStartedAt = null;
      return "starting";
    }
  };

  // inject/src/messenger/lib/render-health.ts
  var FRAME_TIMEOUT_MS = 15e3;
  var RenderHealthProbe = class {
    constructor(requestFrame, cancelFrame, now) {
      __publicField(this, "requestFrame", requestFrame);
      __publicField(this, "cancelFrame", cancelFrame);
      __publicField(this, "now", now);
      __publicField(this, "request");
      __publicField(this, "lastSample");
      __publicField(this, "hasFrame", false);
    }
    reset() {
      if (this.request) this.cancelFrame(this.request.handle);
      this.request = void 0;
      this.lastSample = void 0;
      this.hasFrame = false;
    }
    sample(visible) {
      const now = this.now();
      if (!visible || this.lastSample !== void 0 && now - this.lastSample > FRAME_TIMEOUT_MS) {
        this.reset();
      }
      if (!visible) return { state: "pending", wait_ms: 0 };
      this.lastSample = now;
      if (!this.request) {
        const request3 = {
          since: now,
          handle: this.requestFrame(() => {
            if (this.request !== request3) return;
            this.request = void 0;
            this.hasFrame = true;
          })
        };
        this.request = request3;
      }
      const wait_ms = Math.max(0, Math.round(now - this.request.since));
      return {
        state: wait_ms >= FRAME_TIMEOUT_MS ? "stalled" : this.hasFrame ? "ok" : "pending",
        wait_ms
      };
    }
  };

  // inject/src/messenger/lib/emoji.ts
  var EMOJI_SOURCE_RE = /(?:emoji|emoji\.php|\/images\/emoji)/i;
  var SYSTEM_EMOJI_GLYPH_ATTR = "data-chatpane-system-emoji-glyph";
  var EMOJI_TEXT_RE = /[\p{Emoji_Presentation}\p{Extended_Pictographic}\u{FE0F}]/u;
  var LABEL_TEXT_RE = /[\p{Letter}\p{Number}]/u;
  var KEYCAP_RE = /[#*0-9]️?⃣/gu;
  function emojiGlyph(value) {
    const text2 = String(value || "").trim();
    if (/^\(y\)$/i.test(text2)) return "👍";
    if (!text2 || text2.length > 24 || !EMOJI_TEXT_RE.test(text2)) return "";
    if (LABEL_TEXT_RE.test(text2.replace(KEYCAP_RE, ""))) return "";
    return text2;
  }
  function isReactionMenuShape(children) {
    if (children.length < 6 || children.length > 9) return false;
    const addButton = children.at(-1);
    return addButton?.glyphs === 0 && addButton.role === "button" && children.slice(0, -1).every((child) => child.glyphs === 1);
  }

  // inject/src/messenger/lib/conversation-row.ts
  function conversationNodeText(node) {
    return nodeText(node);
  }
  function nodeText(node, cache, mode = "preview") {
    if (!node) return "";
    if (node.nodeType === 3) return node.nodeValue || "";
    if (node.nodeType !== 1) return "";
    const cached = cache?.get(node);
    if (cached !== void 0) return cached;
    if (node.getAttribute?.(SYSTEM_EMOJI_GLYPH_ATTR) != null) {
      cache?.set(node, "");
      return "";
    }
    if ((node.tagName || "").toUpperCase() === "IMG") {
      const source = node.getAttribute?.("src") || "";
      const result2 = mode === "name" || !source || EMOJI_SOURCE_RE.test(source) ? emojiGlyph(node.getAttribute?.("alt")) : "";
      cache?.set(node, result2);
      return result2;
    }
    let text2 = "";
    const children = node.childNodes;
    if (children) {
      for (let index = 0; index < children.length; index++) {
        const child = children[index];
        if (child) text2 += nodeText(child, cache, mode);
      }
    }
    const result = text2 || (mode === "preview" ? emojiGlyph(node.getAttribute?.("aria-label")) : "");
    cache?.set(node, result);
    return result;
  }
  function chatNameFromSpan(span) {
    const text2 = nodeText(span, void 0, "name").replace(/\s+/g, " ").trim();
    return text2 && !SEPARATOR_RE.test(text2) ? [...text2].slice(0, 60).join("") : "";
  }
  function hasPlainNodeText(node, cache) {
    if (node.nodeType === 3) return !!node.nodeValue && node.nodeValue.trim().length > 0;
    if (node.nodeType !== 1) return false;
    const cached = cache?.get(node);
    if (cached !== void 0) return cached;
    const children = node.childNodes;
    let found = false;
    if (children) {
      for (let index = 0; index < children.length; index++) {
        const child = children[index];
        if (child && hasPlainNodeText(child, cache)) {
          found = true;
          break;
        }
      }
    }
    cache?.set(node, found);
    return found;
  }
  function hasCandidateTextChild(node) {
    return candidateTextChild(node);
  }
  function candidateTextChild(node, plainTextCache) {
    const children = node.childNodes;
    if (!children) return false;
    for (let index = 0; index < children.length; index++) {
      const child = children[index];
      if (child?.nodeType !== 1) continue;
      if (child.getAttribute?.(SYSTEM_EMOJI_GLYPH_ATTR) != null) continue;
      if (hasPlainNodeText(child, plainTextCache)) return true;
    }
    return false;
  }
  var ROW_BODY_LIMIT = 240;
  function conversationTextParts(candidates, canonicalBody) {
    const values = [];
    const eligible = candidates.filter(
      ({ text: text2, width: width2, height, ariaHidden, inAbbreviation, hasTextChild }) => !ariaHidden && !inAbbreviation && !hasTextChild && width2 > 1 && height > 1 && text2.trim().length > 0
    );
    const textNodes = new Set(eligible.map(({ node }) => node).filter(Boolean));
    for (const candidate of eligible.filter(({ node }) => {
      for (let parent = node?.parentNode; parent; parent = parent.parentNode) {
        if (textNodes.has(parent)) return false;
      }
      return true;
    }).sort((left, right) => left.y - right.y || left.x - right.x)) {
      const text2 = candidate.text.replace(/\s+/g, " ").trim();
      if (!text2) continue;
      const last = values[values.length - 1];
      if (last && Math.abs(last.y - candidate.y) < 1) {
        if (last.text.includes(text2)) continue;
        if (text2.includes(last.text)) {
          values[values.length - 1] = { text: text2, y: candidate.y };
          continue;
        }
      }
      values.push({ text: text2, y: candidate.y });
    }
    const body = values[1]?.text || "";
    return {
      title: (values[0]?.text || "Messenger").slice(0, 80),
      body: (canonicalBody ? canonicalBody(body) : body).slice(0, ROW_BODY_LIMIT)
    };
  }
  function isUnreadConversationText(fontWeight, text2) {
    const weight = typeof fontWeight === "number" ? fontWeight : Number.parseInt(fontWeight, 10) || 0;
    return weight >= 600 && text2.trim().length > 1;
  }
  function scrapeConversationRow(row) {
    const spans = row.querySelectorAll("span");
    const textCache = /* @__PURE__ */ new Map();
    const plainTextCache = /* @__PURE__ */ new Map();
    const candidates = [];
    let unread = false;
    let name = "";
    for (let index = 0; index < spans.length; index++) {
      const span = spans[index];
      const text2 = nodeText(span, textCache);
      const trimmed = text2.trim();
      const trimmedLength = trimmed.length;
      if (!name) name = chatNameFromSpan(span);
      if (!unread && trimmedLength > 1 && isUnreadConversationText(getComputedStyle(span).fontWeight, text2)) {
        unread = true;
      }
      if (trimmedLength === 0 || span.getAttribute("aria-hidden") === "true" || span.closest("abbr") !== null || candidateTextChild(span, plainTextCache)) {
        continue;
      }
      const rect = span.getBoundingClientRect();
      if (rect.width <= 1 || rect.height <= 1) continue;
      candidates.push({
        node: span,
        text: text2,
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
        ariaHidden: false,
        inAbbreviation: false,
        hasTextChild: false
      });
    }
    return { candidates, unread, name };
  }

  // inject/src/messenger/lib/react-fiber.ts
  function fiberOf(node, load) {
    try {
      const reactDOM = load?.("ReactDOM");
      const events = reactDOM?.__DOM_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE?.Events;
      if (!Array.isArray(events) || typeof events[0] !== "function") return null;
      const fiber = events[0](node);
      if (!fiber || typeof fiber !== "object") return null;
      return fiber.stateNode === node ? fiber : null;
    } catch {
      return null;
    }
  }
  function* ancestors(fiber, limit = 60) {
    for (let depth = 0; fiber && depth < limit; depth++) {
      yield fiber;
      fiber = fiber.return ?? null;
    }
  }
  function renders(fiber, component) {
    if (component == null) return false;
    if (fiber.type === component || fiber.elementType === component) return true;
    if (typeof component !== "object") return false;
    const inner = component;
    return inner.type != null && fiber.type === inner.type || inner.render != null && fiber.type === inner.render;
  }
  function renderDepth(node, component, load, limit = 60) {
    if (component == null) return null;
    let depth = 0;
    for (const fiber of ancestors(fiberOf(node, load), limit)) {
      if (renders(fiber, component)) return depth;
      depth++;
    }
    return null;
  }
  var isRenderedBy = (node, component, load, limit = 60) => renderDepth(node, component, load, limit) !== null;
  function moduleExport(load, name, member) {
    try {
      const value = load?.(name);
      if (value == null) return void 0;
      if (member) return value[member];
      return typeof value === "object" && "default" in value ? value.default : value;
    } catch {
      return void 0;
    }
  }
  var propsOf = (fiber) => fiber.memoizedProps && typeof fiber.memoizedProps === "object" ? fiber.memoizedProps : {};

  // inject/src/messenger/features/conversation-actions.ts
  function isShown(el) {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }
  function firstShown(sel, root) {
    for (const el of (root || document).querySelectorAll(sel)) if (isShown(el)) return el;
    return null;
  }
  function componentButton(components, root) {
    const load = pageRequire();
    const rendered = components.map((ref) => typeof ref === "string" ? moduleExport(load, ref) : moduleExport(load, ...ref)).filter((c) => c != null);
    if (!rendered.length) return null;
    let best = null;
    let bestDepth = Number.POSITIVE_INFINITY;
    for (const el of root.querySelectorAll('[role="button"], button')) {
      for (const component of rendered) {
        const depth = renderDepth(el, component, load);
        if (depth !== null && depth < bestDepth && isShown(el)) {
          best = el;
          bestDepth = depth;
        }
      }
    }
    return best;
  }
  function chatRowName(el) {
    const row = el.closest('[role="row"]') || el;
    for (const span of row.querySelectorAll("span")) {
      const name = chatNameFromSpan(span);
      if (name) return name;
    }
    return "";
  }
  function chatRows() {
    const seen = /* @__PURE__ */ new Set();
    const out = [];
    for (const a of document.querySelectorAll(
      '[role="grid"] a[href*="/t/"], [role="navigation"] a[href*="/t/"]'
    )) {
      const href = a.getAttribute("href");
      if (!href || seen.has(href) || !threadIdFromHref(href)) continue;
      const r = a.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      seen.add(href);
      out.push(a);
    }
    return out;
  }
  function stepConversation(delta) {
    const rows = chatRows();
    if (!rows.length) return;
    const m = location.pathname.match(/\/t\/([^/]+)/);
    const idx = m ? rows.findIndex((a) => (a.getAttribute("href") || "").includes(`/t/${m[1]}`)) : -1;
    const nextIdx = idx === -1 ? delta > 0 ? 0 : rows.length - 1 : (idx + delta + rows.length) % rows.length;
    rows[nextIdx]?.click();
  }
  function focusChatSearch() {
    const input = firstShown('[role="navigation"] input[type="search"]') || firstShown('input[type="search"]');
    if (input) {
      input.focus();
      input.select();
    }
    return !!input;
  }
  function focusComposer() {
    const box = firstShown('[role="main"] [contenteditable="true"][role="textbox"]') || firstShown('[contenteditable="true"][data-lexical-editor="true"]');
    box?.focus();
    return !!box;
  }
  function searchInConvoButton() {
    const load = pageRequire();
    const glass = moduleExport(load, "FBNucleusMagnifyingGlassFilled16Icon.react");
    const quickActions = moduleExport(load, "MWInboxInfoQuickActions.react");
    if (glass == null || quickActions == null) return null;
    for (const el of document.querySelectorAll('[role="button"][aria-label]')) {
      if (!isShown(el)) continue;
      let searchIcon = false;
      for (const fiber of ancestors(fiberOf(el, load), 40)) {
        searchIcon || (searchIcon = propsOf(fiber).icon === glass);
        if (searchIcon && renders(fiber, quickActions)) return el;
      }
    }
    return null;
  }
  function searchInConversation() {
    window.__chatpaneWakeSearchIndex?.();
    const btn = searchInConvoButton();
    if (btn) {
      btn.click();
      return true;
    }
    if (typeof window.__chatpaneToggleInfo !== "function" || !window.__chatpaneToggleInfo())
      return false;
    let tries = 0;
    const timer2 = setInterval(() => {
      const b = searchInConvoButton();
      if (b) {
        clearInterval(timer2);
        b.click();
      } else if (++tries >= 40) {
        clearInterval(timer2);
      }
    }, 50);
    return true;
  }
  function clickComposerButton(components) {
    const root = document.querySelector('[role="main"]');
    const btn = root && componentButton(components, root);
    btn?.click();
    return !!btn;
  }
  var EMOJI_BUTTONS = ["MWV2ComposerEmojiButton.react", "MWXComposerEmojiButton.react"];
  var openEmojiPicker = () => clickComposerButton(EMOJI_BUTTONS);
  var openGifPicker = () => clickComposerButton(["MWV2ComposerGifButton.react", "MWXComposerGifButton.react"]);
  var attachFiles = () => clickComposerButton(["MWV2ComposerFileButton.react", "MWXComposerAddFileButton.react"]);
  function newConversation() {
    const link = firstShown('a[href*="/messages/new"]');
    if (link) {
      link.click();
      return true;
    }
    location.assign("/messages/new/");
    return true;
  }

  // inject/src/messenger/lib/scheduled-composer.ts
  var COMPOSER_SELECTOR = '[role="main"] [contenteditable="true"][role="textbox"]';
  var findComposer = () => firstShown(COMPOSER_SELECTOR);
  var hasComposerText = (box) => (box.textContent ?? "").trim().length > 0;
  var composerText = (box) => box.innerText.replace(/\r\n/g, "\n");
  function composerRegion(box) {
    return box.closest('[role="region"], form');
  }
  function hasComposerMedia(box) {
    const region = composerRegion(box);
    if (!region) return true;
    if (box.querySelector('img, video, [contenteditable="false"]')) return true;
    for (const input of region.querySelectorAll('input[type="file"]')) {
      if (input.files?.length) return true;
    }
    for (const media of region.querySelectorAll('img, video, [role="progressbar"]')) {
      if (!isShown(media)) continue;
      const control = media.closest('button, [role="button"]');
      const bounds = control?.getBoundingClientRect();
      if (media.tagName === "IMG" && control && bounds && bounds.width <= 48 && bounds.height <= 48 && !control.closest('[contenteditable="true"]'))
        continue;
      return true;
    }
    return !!componentButton(
      [
        "MWV2ComposerMediaStagingItem.react",
        ["MWXComposerAttachmentPreview.react", "MWXComposerFileAttachmentPreview"],
        ["MWXComposerAttachmentPreview.react", "MWXComposerImageAttachmentPreview"],
        ["MWXComposerAttachmentPreview.react", "MWXComposerVideoAttachmentPreview"]
      ],
      region
    );
  }
  function hasComposerDraft() {
    for (const box of document.querySelectorAll('[contenteditable="true"]')) {
      if ((box.textContent || "").trim()) return true;
      if (box.matches(COMPOSER_SELECTOR) && hasComposerMedia(box)) return true;
    }
    return false;
  }
  function composerControls(box) {
    const region = composerRegion(box);
    const controls = /* @__PURE__ */ new Map();
    if (!region) return controls;
    for (const button of region.querySelectorAll('button, [role="button"]')) {
      if (button.hasAttribute("data-chatpane-schedule")) continue;
      controls.set(button, `${button.getAttribute("aria-label") ?? ""}
${button.innerHTML}`);
    }
    return controls;
  }
  var enabled = (button) => button.getAttribute("aria-disabled") !== "true" && !button.matches(":disabled");
  function findSendButton(box, before2) {
    const region = composerRegion(box);
    if (!region) return null;
    const send = componentButton(["MWV2ComposerSendButton.react"], region);
    if (send) return enabled(send) ? send : null;
    const changed = [];
    for (const button of region.querySelectorAll('button, [role="button"]')) {
      if (button.hasAttribute("data-chatpane-schedule") || !(box.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING) || !isShown(button) || !enabled(button))
        continue;
      if (before2.get(button) !== `${button.getAttribute("aria-label") ?? ""}
${button.innerHTML}`)
        changed.push(button);
    }
    return changed.length === 1 ? changed[0] ?? null : null;
  }
  function replaceComposerText(box, text2) {
    box.focus();
    const range = document.createRange();
    range.selectNodeContents(box);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    return document.execCommand(text2 ? "insertText" : "delete", false, text2);
  }

  // inject/src/messenger/lib/scheduled-send.ts
  var SEND_GRACE_MS = 12e4;
  var MAX_SCHEDULED_CHARS = 2e3;
  var SCHEDULE_POLL_DUE_RETRY_MS = 5e3;
  var SCHEDULE_POLL_MAX_SLEEP_MS = 6e4;
  function sendWindow(due, now) {
    if (now < due) return "early";
    return now <= due + SEND_GRACE_MS ? "due" : "missed";
  }
  function nextDueMessage(items, now) {
    return items.filter((item) => item.status === "scheduled" && sendWindow(item.due, now) === "due").sort((a, b) => a.due - b.due)[0];
  }
  function nextScheduledPollDelay(items, now, options) {
    if (!options.synced) {
      return Math.min(
        SCHEDULE_POLL_MAX_SLEEP_MS,
        Math.max(SCHEDULE_POLL_DUE_RETRY_MS, options.retryDelayMs ?? SCHEDULE_POLL_DUE_RETRY_MS)
      );
    }
    if (items.length === 0) return null;
    let soonest = null;
    const consider = (delay) => {
      const clamped = Math.min(SCHEDULE_POLL_MAX_SLEEP_MS, Math.max(50, delay));
      if (soonest === null || clamped < soonest) soonest = clamped;
    };
    for (const item of items) {
      if (item.status === "scheduled") {
        if (options.canDeliver === false) {
          const untilExpire = item.due + SEND_GRACE_MS + 1e3 - now;
          consider(untilExpire <= 0 ? SCHEDULE_POLL_DUE_RETRY_MS : untilExpire);
        } else if (now >= item.due) {
          consider(SCHEDULE_POLL_DUE_RETRY_MS);
        } else {
          consider(item.due - now);
        }
        continue;
      }
      if (item.status === "sending" || item.status === "draft") {
        const untilExpire = item.due + SEND_GRACE_MS + 1e3 - now;
        consider(untilExpire <= 0 ? SCHEDULE_POLL_DUE_RETRY_MS : Math.min(untilExpire, 15e3));
        continue;
      }
      if (!item.toast_seen && !options.hidden) {
        consider(SCHEDULE_POLL_DUE_RETRY_MS);
      }
    }
    return soonest;
  }
  function schedulePresets(now) {
    const evening = new Date(now);
    evening.setHours(18, 0, 0, 0);
    const tomorrow = new Date(now);
    tomorrow.setDate(tomorrow.getDate() + 1);
    tomorrow.setHours(9, 0, 0, 0);
    const presets = [
      { id: "soon", label: t("page.schedule.preset.in_15_minutes"), due: now + 15 * 6e4 },
      { id: "hour", label: t("page.schedule.preset.in_1_hour"), due: now + 60 * 6e4 }
    ];
    if (evening.getTime() > now)
      presets.push({
        id: "evening",
        label: t("page.schedule.preset.this_evening"),
        due: evening.getTime()
      });
    presets.push({
      id: "morning",
      label: t("page.schedule.preset.tomorrow_morning"),
      due: tomorrow.getTime()
    });
    return presets;
  }
  function localScheduleTime(date, time) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return null;
    const value = /* @__PURE__ */ new Date(`${date}T${time}:00`);
    const [year, month, day] = date.split("-").map(Number);
    const [hour, minute] = time.split(":").map(Number);
    if (value.getFullYear() !== year || value.getMonth() + 1 !== month || value.getDate() !== day || value.getHours() !== hour || value.getMinutes() !== minute)
      return null;
    return value.getTime();
  }
  function localDateValue(time) {
    const date = new Date(time);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  }
  function formatScheduleTime(time, now = Date.now(), locale = formatLocale()) {
    const midnight = (value) => new Date(value).setHours(0, 0, 0, 0);
    const days = Math.round((midnight(time) - midnight(now)) / 864e5);
    const twelveHour = new Intl.DateTimeFormat(locale, { hour: "numeric" }).resolvedOptions().hour12;
    return new Intl.DateTimeFormat(locale, {
      ...days === 0 ? {} : days > 0 && days < 7 ? { weekday: "short" } : { month: "short", day: "numeric" },
      hour: twelveHour ? "numeric" : "2-digit",
      minute: "2-digit"
    }).format(time);
  }
  function timeZoneLabel(now = Date.now()) {
    try {
      const name = new Intl.DateTimeFormat(formatLocale(), { timeZoneName: "longGeneric" }).formatToParts(now).find((part) => part.type === "timeZoneName")?.value;
      if (name) return name;
    } catch {
    }
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  }
  var composerBusy = false;
  var composerWaiters = [];
  var isComposerDeliveryActive = () => composerBusy;
  var setComposerBusy = (busy2) => {
    composerBusy = busy2;
    if (typeof window !== "undefined") window.dispatchEvent(new Event("chatpane:protection-change"));
  };
  async function runComposerDelivery(run2) {
    try {
      return await run2();
    } finally {
      const next = composerWaiters.shift();
      if (next) next();
      else setComposerBusy(false);
    }
  }
  function withComposerDelivery(run2) {
    if (composerBusy) return Promise.resolve(void 0);
    setComposerBusy(true);
    return runComposerDelivery(run2);
  }
  async function withComposerDeliveryWhenAvailable(run2) {
    if (composerBusy) await new Promise((resolve) => composerWaiters.push(resolve));
    else setComposerBusy(true);
    return runComposerDelivery(run2);
  }

  // inject/src/messenger/lib/worker-recovery.ts
  function record(value) {
    return value !== null && typeof value === "object" ? value : void 0;
  }
  function method(value, key) {
    const candidate = record(value)?.[key];
    return typeof candidate === "function" ? candidate : void 0;
  }
  var INSPECTION_TIMEOUT_MS = 8e3;
  var nativeSetTimeout = setTimeout.bind(globalThis);
  var nativeClearTimeout = clearTimeout.bind(globalThis);
  var nativeNow = performance.now.bind(performance);
  var InspectionTimeout = class extends Error {
  };
  async function inspect(read) {
    const startedAt = nativeNow();
    let timer2;
    try {
      const result = await Promise.race([
        read(),
        new Promise((_, reject) => {
          timer2 = nativeSetTimeout(() => reject(new InspectionTimeout()), INSPECTION_TIMEOUT_MS);
        })
      ]);
      if (nativeNow() - startedAt >= INSPECTION_TIMEOUT_MS) throw new InspectionTimeout();
      return result;
    } finally {
      nativeClearTimeout(timer2);
    }
  }
  function hasSoleMessengerWindow(value) {
    if (!Array.isArray(value) || value.some((label) => typeof label !== "string")) return false;
    const messenger = value.filter((label) => label === "main" || /^win-\d+$/.test(label));
    return messenger.length === 1 && value.every((label) => label === "settings" || messenger.includes(label));
  }
  var FacebookWorkerRecovery = class {
    constructor(load, accountScope, canRestartSharedWorker = async () => false) {
      __publicField(this, "load", load);
      __publicField(this, "accountScope", accountScope);
      __publicField(this, "canRestartSharedWorker", canRestartSharedWorker);
      __publicField(this, "replay");
      __publicField(this, "scope");
      __publicField(this, "setupStartedAt");
      __publicField(this, "recovering", false);
      __publicField(this, "wrapped", /* @__PURE__ */ new WeakSet());
      __publicField(this, "sharedBridgeRepair");
      __publicField(this, "lifecycleRestartUsedScope");
      __publicField(this, "lifecycle");
      __publicField(this, "pausedDedicatedSetup");
      __publicField(this, "currentPhase", "idle");
      __publicField(this, "lastPhase", "idle");
      /** Chatpane's own replayed setup, which can stay pending indefinitely. */
      __publicField(this, "ownSetup");
    }
    get phase() {
      return this.currentPhase;
    }
    /** The last phase the previous recovery attempt reached. */
    get previousPhase() {
      return this.lastPhase;
    }
    /**
     * Replay setup without holding the recovery guard across it: a hung setup
     * must still be rescuable by the guarded stalled-setup restarts. While it is
     * pending, `ownSetup` keeps every other path from starting a competing one.
     */
    startSetup(replay, reject) {
      const token = {};
      this.ownSetup = token;
      this.setupStartedAt = nativeNow();
      this.currentPhase = "setup";
      void (async () => replay())().catch((error) => {
        if (this.ownSetup === token) reject(error);
      }).finally(() => {
        if (this.ownSetup === token) this.ownSetup = void 0;
      });
      return "started";
    }
    observeLifecycleExports(value) {
      const exports = record(value);
      const register = method(exports, "setOnCloseForWorkerInstance");
      if (!exports || !register || this.wrapped.has(register)) return;
      const owner = this;
      const wrapped3 = new Proxy(register, {
        apply(target, receiver, args) {
          const result = Reflect.apply(target, receiver, args);
          try {
            const callback = args[0];
            owner.pausedDedicatedSetup = void 0;
            owner.lifecycle = result === void 0 && args.length === 1 && typeof callback === "function" && callback.length === 3 ? { callback, scope: owner.accountScope() } : void 0;
            owner.setupStartedAt = nativeNow();
          } catch (_) {
            owner.lifecycle = void 0;
          }
          return result;
        }
      });
      try {
        exports.setOnCloseForWorkerInstance = wrapped3;
        this.wrapped.add(wrapped3);
      } catch (_) {
      }
    }
    observeSetupExports(value) {
      const exports = record(value);
      const setup = method(exports, "getOrSetupWorker");
      if (!exports || !setup || this.wrapped.has(setup)) return;
      const owner = this;
      const wrapped3 = new Proxy(setup, {
        apply(target, receiver, args) {
          owner.replay = void 0;
          owner.scope = void 0;
          owner.setupStartedAt = void 0;
          owner.pausedDedicatedSetup = void 0;
          owner.ownSetup = void 0;
          if (record(args[0]) && [1, 2, 3, 5].every((index) => typeof args[index] === "function") && typeof args[4] === "string") {
            try {
              const retryArgs = [...args];
              retryArgs[4] = "bridgeRecovery";
              owner.scope = owner.accountScope();
              owner.setupStartedAt = nativeNow();
              owner.replay = () => Reflect.apply(target, receiver, retryArgs);
            } catch (_) {
              owner.scope = void 0;
              owner.setupStartedAt = void 0;
              owner.replay = void 0;
            }
          }
          return Reflect.apply(target, receiver, args);
        }
      });
      try {
        exports.getOrSetupWorker = wrapped3;
        this.wrapped.add(wrapped3);
      } catch (_) {
      }
    }
    /** A sustained verified connection starts a fresh escalation episode. */
    clearEscalation() {
      this.sharedBridgeRepair = void 0;
      this.lifecycleRestartUsedScope = void 0;
    }
    async recover(allowed = () => true, escalate = false) {
      if (this.recovering) return "busy";
      this.recovering = true;
      try {
        if (!allowed()) return "busy";
        let startingScope;
        try {
          startingScope = this.accountScope();
        } catch (_) {
          return "unsupported";
        }
        if (!startingScope) return "unsupported";
        if (this.sharedBridgeRepair?.scope !== startingScope) this.sharedBridgeRepair = void 0;
        if (this.lifecycleRestartUsedScope !== startingScope)
          this.lifecycleRestartUsedScope = void 0;
        const state3 = this.load("MAWWaitForBackendSetup");
        const settled = method(state3, "isBackendSetupSettled");
        const inProgress = method(state3, "isBackendSetupInProgress");
        const currentId = method(state3, "getCurrentWorkerID");
        const reset = method(state3, "resetBackendSetup");
        const reject = method(state3, "rejectBackendSetup");
        const successful = method(state3, "isBackendSetupSuccessful");
        const singleton = this.load("MAWWebWorkerSingleton");
        const health = method(singleton, "getWorkerHealthStatus");
        if (!settled || !inProgress || !currentId || !reset || !reject || !health) {
          return "unsupported";
        }
        const pendingSetup = inProgress.call(state3) === true || settled.call(state3) !== true;
        const paused = this.pausedDedicatedSetup;
        const canResumeDedicated = () => {
          if (!paused || this.pausedDedicatedSetup !== paused) return false;
          const setup2 = this.load("MAWSetupWorker");
          return paused.scope === startingScope && this.scope === startingScope && paused.replay === this.replay && paused.state === state3 && paused.setup === setup2 && currentId.call(state3) === "dedicated" && inProgress.call(state3) === false && settled.call(state3) === false && method(setup2, "waitForWorkerSetup")?.call(setup2) === null;
        };
        const resumingDedicated = canResumeDedicated();
        if (pendingSetup && !resumingDedicated && !escalate) return "busy";
        const currentConnectionState = () => record(this.load("WACommsConnectionState"))?.WACommsConnectionState;
        const connectionState = pendingSetup && !resumingDedicated ? currentConnectionState() : void 0;
        const connected = method(connectionState, "isConnected");
        const stillPendingAndDisconnected = () => inProgress.call(state3) === true && settled.call(state3) === false && currentConnectionState() === connectionState && connected?.call(connectionState) === false;
        const stalledSetup = pendingSetup && !resumingDedicated && escalate && !!this.replay && this.scope === startingScope && this.setupStartedAt !== void 0 && nativeNow() - this.setupStartedAt >= REALTIME_NEVER_CONNECTED_MS && stillPendingAndDisconnected();
        if (pendingSetup && !resumingDedicated && !stalledSetup) return "busy";
        if (this.ownSetup && !stalledSetup) return "busy";
        const initialId = currentId.call(state3);
        if (stalledSetup && (typeof initialId !== "string" || initialId.length === 0)) {
          return "busy";
        }
        const setup = initialId ? this.load("MAWSetupWorker") : void 0;
        const bridge = method(setup, "waitForWorkerSetup");
        const initialBridge = bridge?.call(setup);
        const replay = this.replay;
        const replayScope = this.scope;
        this.currentPhase = "worker-status";
        const status = record(await inspect(() => health.call(singleton)));
        if (!allowed() || startingScope !== this.accountScope() || this.replay !== replay || this.scope !== replayScope) {
          return "busy";
        }
        if (!status || ![
          "dedicated_not_exists",
          "dedicated_exists",
          "shared_not_exists",
          "shared_exists_not_connected",
          "shared_exists_and_connected"
        ].includes(String(status.tag))) {
          return "unsupported";
        }
        if (resumingDedicated && paused) {
          if (status.tag !== "dedicated_not_exists" || !canResumeDedicated()) return "busy";
          this.pausedDedicatedSetup = void 0;
          return this.startSetup(paused.replay, (error) => reject.call(state3, error));
        }
        if (stalledSetup) {
          if (!["shared_exists_and_connected", "dedicated_exists"].includes(String(status.tag)) || !stillPendingAndDisconnected()) {
            return "busy";
          }
        } else if (inProgress.call(state3) === true || settled.call(state3) !== true) return "busy";
        const id = currentId.call(state3);
        if (status.tag === "dedicated_exists") {
          const setupSuccessful = successful?.call(state3);
          if (typeof setupSuccessful !== "boolean") return "unsupported";
          if (!stalledSetup && id === "dedicated" && setupSuccessful) {
            return "reload";
          }
          if (id !== "dedicated" || initialId !== id || !initialBridge || typeof record(initialBridge)?.then !== "function" || bridge?.call(setup) !== initialBridge || !replay || replayScope !== startingScope) {
            return "unsupported";
          }
          if (stalledSetup) {
            const lifecycle = this.lifecycle;
            if (!lifecycle || lifecycle.scope !== startingScope || this.lifecycleRestartUsedScope === startingScope)
              return "busy";
            this.currentPhase = "bridge-readiness";
            const readyBridge = await inspect(() => initialBridge);
            if (!method(readyBridge, "close")) return "unsupported";
            if (!allowed() || startingScope !== this.accountScope() || this.lifecycle !== lifecycle || this.replay !== replay || this.scope !== replayScope || currentId.call(state3) !== id || bridge?.call(setup) !== initialBridge || !stillPendingAndDisconnected())
              return "busy";
            this.lifecycleRestartUsedScope = startingScope;
            this.ownSetup = void 0;
            this.currentPhase = "dedicated-termination";
            Reflect.apply(lifecycle.callback, void 0, [
              "chatpane-sync-recovery",
              id,
              "chatpane_recovery"
            ]);
            return "started";
          }
          const terminate = method(setup, "terminateDedicatedWorker");
          if (!terminate) return "unsupported";
          this.currentPhase = "dedicated-termination";
          const stopped = await terminate.call(setup, "bridgeRecovery");
          if (stopped !== true) return "unsupported";
          if (startingScope !== this.accountScope() || this.replay !== replay || this.scope !== replayScope) {
            return "busy";
          }
          if (bridge?.call(setup) != null || inProgress.call(state3) === true || settled.call(state3) === true) {
            return "busy";
          }
          if (!allowed()) {
            this.pausedDedicatedSetup = { scope: startingScope, replay, state: state3, setup };
            return "busy";
          }
          return this.startSetup(replay, (error) => reject.call(state3, error));
        }
        if (typeof id === "string" && id.length > 0) {
          if (status.tag === "dedicated_not_exists") return "unsupported";
          if (escalate && status.tag === "shared_exists_and_connected" && initialId === id && (stalledSetup || this.sharedBridgeRepair?.scope === startingScope && this.sharedBridgeRepair.id === id) && this.lifecycleRestartUsedScope !== startingScope && replay && replayScope === startingScope && initialBridge && typeof record(initialBridge)?.then === "function" && bridge?.call(setup) === initialBridge) {
            if (stalledSetup) {
              this.currentPhase = "bridge-readiness";
              const readyBridge = await inspect(() => initialBridge);
              if (!method(readyBridge, "close")) return "unsupported";
            }
            let soleWindow = false;
            try {
              this.currentPhase = "window-inventory";
              soleWindow = await inspect(() => this.canRestartSharedWorker()) === true;
            } catch (error) {
              if (error instanceof InspectionTimeout) throw error;
            }
            if (!allowed() || startingScope !== this.accountScope() || currentId.call(state3) !== id || this.replay !== replay || this.scope !== replayScope || bridge?.call(setup) !== initialBridge || (stalledSetup ? !stillPendingAndDisconnected() : inProgress.call(state3) === true || settled.call(state3) !== true)) {
              return "busy";
            }
            if (soleWindow) {
              const shutdown = method(setup, "killSharedWorker");
              if (!shutdown) return "unsupported";
              this.lifecycleRestartUsedScope = startingScope;
              this.ownSetup = void 0;
              this.currentPhase = "shared-shutdown";
              await shutdown.call(setup, false, "chatpane-sync-recovery");
              return "started";
            }
          }
          if (stalledSetup) return "busy";
          const recovery = this.load("MAWWorkerWatchdogRecovery");
          const callback = method(recovery, "getWorkerRecoveryForWatchdog")?.call(recovery);
          if (typeof callback !== "function") return "unsupported";
          this.currentPhase = "bridge-repair";
          Reflect.apply(callback, void 0, ["locks_based_recovery", id, "locks_based_recovery"]);
          this.sharedBridgeRepair = { scope: startingScope, id };
          return "started";
        }
        if (id != null || !["shared_not_exists", "dedicated_not_exists"].includes(String(status.tag)) || !replay || !replayScope || replayScope !== this.accountScope()) {
          return "unsupported";
        }
        try {
          reset.call(state3);
          if (this.replay !== replay || this.scope !== replayScope || inProgress.call(state3) === true || currentId.call(state3) != null) {
            return "busy";
          }
        } catch (error) {
          reject.call(state3, error);
          return "failed";
        }
        return this.startSetup(replay, (error) => reject.call(state3, error));
      } catch (error) {
        if (error instanceof InspectionTimeout) return "inspection-timeout";
        return "failed";
      } finally {
        this.lastPhase = this.currentPhase;
        this.currentPhase = "idle";
        this.recovering = false;
      }
    }
  };
  var SILENT_RECOVERY_EVENT = "chatpane:sync-recovery";
  var SILENT_RECOVERY_RETRY_EVENT = "chatpane:sync-recovery-retry";
  var SILENT_RECOVERY_RELOAD_EVENT = "chatpane:sync-recovery-reload";
  var SILENT_RECOVERY_TIMEOUT_MS = 3e4;
  var RETRY_DELAYS_MS = [0, 15e3, 6e4];
  var HEALTHY_RESET_MS = 6e4;
  var SilentRecoveryBudget = class {
    constructor() {
      __publicField(this, "attempts", 0);
      __publicField(this, "nextAt", 0);
      __publicField(this, "healthySince");
      __publicField(this, "activeUntil");
      __publicField(this, "networkRestorationUsed", false);
    }
    get exhausted() {
      return this.attempts >= RETRY_DELAYS_MS.length && this.activeUntil === void 0;
    }
    get attemptCount() {
      return this.attempts;
    }
    /** Resume with fresh observations, without refunding any attempted repair. */
    restartObservation(now) {
      this.healthySince = void 0;
      if (this.activeUntil !== void 0) this.activeUntil = now + SILENT_RECOVERY_TIMEOUT_MS;
    }
    observe(healthy, now) {
      if (healthy) {
        if (this.activeUntil !== void 0) this.finish(now);
        this.healthySince ?? (this.healthySince = now);
        if (now - this.healthySince >= HEALTHY_RESET_MS) this.reset();
      } else {
        this.healthySince = void 0;
        if (this.activeUntil !== void 0 && now >= this.activeUntil) this.finish(now);
      }
    }
    start(now) {
      if (this.activeUntil !== void 0 || this.exhausted || now < this.nextAt) return false;
      this.attempts++;
      this.activeUntil = now + SILENT_RECOVERY_TIMEOUT_MS;
      return true;
    }
    finish(now) {
      if (this.activeUntil === void 0) return;
      this.activeUntil = void 0;
      this.nextAt = now + (RETRY_DELAYS_MS[this.attempts] ?? 0);
    }
    cancel() {
      if (this.activeUntil === void 0) return;
      this.activeUntil = void 0;
      this.attempts--;
    }
    giveUp() {
      this.attempts = RETRY_DELAYS_MS.length;
      this.activeUntil = void 0;
    }
    /** A real offline-to-online transition earns one more try per unhealthy episode. */
    grantNetworkRestoration(now) {
      if (!this.exhausted || this.networkRestorationUsed) return false;
      this.networkRestorationUsed = true;
      this.attempts = RETRY_DELAYS_MS.length - 1;
      this.nextAt = now;
      return true;
    }
    reset() {
      this.attempts = 0;
      this.nextAt = 0;
      this.activeUntil = void 0;
      this.healthySince = void 0;
      this.networkRestorationUsed = false;
    }
  };

  // inject/src/messenger/lib/messenger-error-block.ts
  var ERROR_BLOCK_MODULE = "MWErrorBlock.react";
  var ErrorBlockTracker = class {
    constructor(onChange) {
      __publicField(this, "onChange", onChange);
      __publicField(this, "shown", /* @__PURE__ */ new Map());
    }
    mount(error) {
      const token = Symbol(error);
      this.shown.set(token, error);
      this.onChange(true, error);
      return () => {
        if (!this.shown.delete(token)) return;
        this.onChange(this.shown.size > 0, error);
      };
    }
    get isShown() {
      return this.shown.size > 0;
    }
  };
  function errorName(props) {
    const error = props?.error;
    const name = error?.name;
    return typeof name === "string" && /^[\w.:-]{1,80}$/.test(name) ? name : "unknown";
  }
  function trackedErrorBlock(original, react2, tracker3) {
    const tracked = (props) => {
      const React = react2();
      if (!React) return original(props);
      const name = errorName(props);
      React.useEffect(() => tracker3.mount(name), [name]);
      return React.createElement(original, props);
    };
    Object.defineProperty(tracked, "displayName", { value: "ChatpaneTrackedErrorBlock" });
    return tracked;
  }
  var wrappedComponents = /* @__PURE__ */ new WeakSet();
  function wrapErrorBlockFactory(factory, react2, tracker3) {
    const patch = (exports) => {
      if (!exports || typeof exports !== "object") return false;
      const record5 = exports;
      const component = record5.default;
      if (typeof component !== "function") return false;
      if (wrappedComponents.has(component)) return true;
      const tracked = trackedErrorBlock(component, react2, tracker3);
      wrappedComponents.add(tracked);
      record5.default = tracked;
      return true;
    };
    const wrapped3 = function(...args) {
      const result = Reflect.apply(factory, this, args);
      for (const candidate of [result, ...args.slice(-2)]) {
        try {
          if (patch(candidate)) break;
          const exports = candidate?.exports;
          if (candidate && typeof candidate === "object" && patch(exports)) break;
        } catch {
        }
      }
      return result;
    };
    try {
      Object.defineProperty(wrapped3, "length", { value: factory.length });
    } catch {
    }
    return wrapped3;
  }

  // inject/src/messenger/features/messenger-error-block.ts
  var ERROR_BLOCK_EVENT = "chatpane:messenger-error-block";
  var tracker = new ErrorBlockTracker((shown, error) => {
    diag("recover.error-block", `${shown ? "shown" : "gone"}: ${error}`);
    window.dispatchEvent(new CustomEvent(ERROR_BLOCK_EVENT));
  });
  var messengerErrorBlockShown = () => tracker.isShown;
  var react = () => {
    try {
      const load = window.require;
      const React = load?.("react");
      return typeof React?.createElement === "function" && typeof React.useEffect === "function" ? React : null;
    } catch {
      return null;
    }
  };
  function interceptErrorBlock(define) {
    return new Proxy(define, {
      apply(target, thisArg, args) {
        if (args[0] === ERROR_BLOCK_MODULE && typeof args[2] === "function") {
          args[2] = wrapErrorBlockFactory(args[2], react, tracker);
        }
        return Reflect.apply(target, thisArg, args);
      }
    });
  }

  // inject/src/messenger/lib/sync-health.ts
  var SYNC_REQUEST_TIMEOUT_MS = 3e4;
  var SYNC_WINDOW_MS = 18e4;
  var SYNC_FAILURE_FLOOR = 5;
  var STUCK_LOADING_SAMPLES = 3;
  var SampledPersistence = class {
    constructor(limit) {
      __publicField(this, "limit", limit);
      __publicField(this, "count", 0);
    }
    observe(present) {
      this.count = present ? this.count + 1 : 0;
    }
    persistent() {
      return this.count >= this.limit;
    }
  };
  function isMessengerSyncRequest(raw, base) {
    let url;
    try {
      url = new URL(raw, base);
    } catch (_) {
      return false;
    }
    if (url.protocol !== "https:" && url.protocol !== "http:") return false;
    const host = url.hostname.toLowerCase();
    const facebookHost = host === "facebook.com" || host.endsWith(".facebook.com") || host === "messenger.com" || host.endsWith(".messenger.com");
    return facebookHost && url.pathname.startsWith("/api/graphql");
  }
  function syncResponseSucceeded(status) {
    return status >= 200 && status < 400;
  }
  var SyncHealthTracker = class {
    constructor() {
      __publicField(this, "outstanding", /* @__PURE__ */ new Map());
      __publicField(this, "outcomes", []);
      __publicField(this, "nextId", 1);
    }
    started(now) {
      const id = this.nextId++;
      this.outstanding.set(id, now);
      return id;
    }
    // Outcomes only count while the request is still outstanding: a request
    // already swept as hung must not add a second outcome when it eventually
    // completes, however it completes.
    succeeded(id, now) {
      if (this.outstanding.delete(id)) this.outcomes.push({ at: now, ok: true });
    }
    failed(id, now) {
      if (this.outstanding.delete(id)) this.outcomes.push({ at: now, ok: false });
    }
    /** Generic GraphQL includes search and other unrelated operations. Only
     * promote HTTP 429 to session-wide backoff once failures corroborate it. */
    response(id, status, now, online) {
      if (!this.outstanding.has(id)) return false;
      if (syncResponseSucceeded(status)) this.succeeded(id, now);
      else if (online) this.failed(id, now);
      else this.abandoned(id);
      return online && status === 429 && this.degraded(now);
    }
    /** Forget a request without recording an outcome (e.g. it was aborted
     * locally or failed while offline — that says nothing about Facebook). */
    abandoned(id) {
      this.outstanding.delete(id);
    }
    /** Forget everything in flight (the machine went offline: whatever those
     * requests do next is about the local network, not Facebook). */
    abandonOutstanding() {
      this.outstanding.clear();
    }
    /** Count requests hung past the deadline as failures, each once. */
    sweep(now) {
      for (const [id, startedAt] of this.outstanding) {
        if (now - startedAt >= SYNC_REQUEST_TIMEOUT_MS) {
          this.outstanding.delete(id);
          this.outcomes.push({ at: now, ok: false });
        }
      }
      this.outcomes = this.outcomes.filter((outcome) => now - outcome.at < SYNC_WINDOW_MS);
    }
    counts(now) {
      let ok = 0;
      let bad = 0;
      for (const outcome of this.outcomes) {
        if (now - outcome.at >= SYNC_WINDOW_MS) continue;
        if (outcome.ok) ok += 1;
        else bad += 1;
      }
      return { ok, bad };
    }
    degraded(now) {
      const { ok, bad } = this.counts(now);
      return bad >= SYNC_FAILURE_FLOOR && bad > ok;
    }
    /** Content-free description of the current window for diagnostics. */
    summary(now) {
      const { ok, bad } = this.counts(now);
      return `${bad} failed / ${ok} ok in window`;
    }
  };
  function isMessengerSyncOperation(body, friendlyName) {
    const expected = "LSPlatformGraphQLLightspeedRequestQuery";
    if (friendlyName === expected) return true;
    try {
      if (body instanceof URLSearchParams || body instanceof FormData) {
        return body.get("fb_api_req_friendly_name") === expected;
      }
      if (typeof body === "string") {
        const name = body.match(/(?:^|&)fb_api_req_friendly_name=([^&]*)/)?.[1];
        return name !== void 0 && decodeURIComponent(name.replace(/\+/g, " ")) === expected;
      }
    } catch (_) {
    }
    return false;
  }

  // inject/src/messenger/lib/rate-limit.ts
  var RATE_LIMIT_CODE = 1675004;
  var RATE_LIMIT_BASE_MS = 15 * 6e4;
  var RATE_LIMIT_MAX_MS = 24 * 60 * 6e4;
  var EPISODE_RESET_MS = 24 * 60 * 6e4;
  function readRateLimitState(value, now) {
    if (!value || typeof value !== "object") return;
    const { until, detectedAt, attempts } = value;
    if (typeof until !== "number" || !Number.isFinite(until) || typeof detectedAt !== "number" || !Number.isFinite(detectedAt) || typeof attempts !== "number" || !Number.isInteger(attempts) || attempts < 1 || attempts > 3 || detectedAt > now || now - detectedAt > EPISODE_RESET_MS || until < detectedAt || until - detectedAt > RATE_LIMIT_MAX_MS)
      return;
    return { until, detectedAt, attempts };
  }
  function isFacebookRateLimitError(value) {
    if (!value || typeof value !== "object") return false;
    const error = value;
    return typeof error.messageFormat === "string" && error.messageFormat.startsWith("GraphQL operation responded with error %s:") && Array.isArray(error.messageParams) && (error.messageParams[0] === RATE_LIMIT_CODE || error.messageParams[0] === String(RATE_LIMIT_CODE));
  }
  function retryAfterMs(header, now) {
    if (!header?.trim()) return;
    const value = header.trim();
    const ms = /^\d+$/.test(value) ? Number(value) * 1e3 : Date.parse(value) - now;
    if (!Number.isFinite(ms) || ms <= 0) return;
    return Math.min(ms, RATE_LIMIT_MAX_MS);
  }
  function nextRateLimit(previous, now, retryMs) {
    const current2 = readRateLimitState(previous, now);
    if (current2 && current2.until > now) {
      if (retryMs && now + retryMs > current2.until) {
        return { ...current2, detectedAt: now, until: now + Math.min(retryMs, RATE_LIMIT_MAX_MS) };
      }
      return current2;
    }
    const attempts = Math.min(3, (current2?.attempts ?? 0) + 1);
    const delay = retryMs ?? RATE_LIMIT_BASE_MS * 2 ** (attempts - 1);
    return {
      detectedAt: now,
      until: now + Math.min(RATE_LIMIT_MAX_MS, Math.max(1e3, delay)),
      attempts
    };
  }
  var RetryAfterWindow = class {
    constructor() {
      __publicField(this, "samples", []);
    }
    observe(header, now) {
      this.samples = this.samples.filter(
        (sample) => now - sample.at < SYNC_WINDOW_MS && sample.until > now
      );
      const delay = retryAfterMs(header, now);
      if (delay !== void 0) this.samples.push({ at: now, until: now + delay });
      const until = this.samples.reduce((latest, sample) => Math.max(latest, sample.until), now);
      return until > now ? until - now : void 0;
    }
    clear() {
      this.samples = [];
    }
  };

  // inject/src/messenger/features/rate-limit.ts
  var RATE_LIMIT_RETRY_STATE_EVENT = "chatpane:rate-limit-retry-state";
  var RATE_LIMIT_RETRY_EVENT = "chatpane:rate-limit-retry";
  var RATE_LIMIT_EVENT = "chatpane:rate-limit-change";
  var RATE_LIMIT_STORAGE_KEY = "chatpane-rate-limit";
  var state;
  var storageKey = null;
  var rateLimitAccountScope = () => storageKey ?? "";
  function restore() {
    if (!storageKey) return;
    try {
      const stored = readRateLimitState(
        JSON.parse(localStorage.getItem(storageKey) || "null"),
        Date.now()
      );
      if (stored && (!state || stored.until > state.until)) state = stored;
      else if (!stored && rateLimitRemainingMs() <= 0) state = void 0;
    } catch (_) {
    }
  }
  function rateLimitRemainingMs(now = Date.now()) {
    return Math.max(0, (state?.until ?? 0) - now);
  }
  function reportRateLimit(source, retryMs) {
    restore();
    const next = nextRateLimit(state, Date.now(), retryMs);
    if (next.until === state?.until) return;
    state = next;
    try {
      if (storageKey) localStorage.setItem(storageKey, JSON.stringify(state));
    } catch (_) {
    }
    diag(
      "sync.rate-limit",
      `${source}: automatic recovery backing off until ${new Date(state.until).toISOString()} (attempt ${state.attempts})`
    );
    window.dispatchEvent(new Event(RATE_LIMIT_EVENT));
  }
  function hasRateLimitEpisode() {
    return state !== void 0;
  }
  function clearRateLimitOnRecovery() {
    restore();
    if (!state || rateLimitRemainingMs() > 0) return false;
    state = void 0;
    try {
      if (storageKey) localStorage.removeItem(storageKey);
    } catch (_) {
    }
    diag("sync.rate-limit-recovered", "requests recovered after cooldown; reset backoff episode");
    window.dispatchEvent(new CustomEvent(RATE_LIMIT_EVENT, { detail: "recovered-here" }));
    return true;
  }
  function retryRateLimitNow() {
    diag(
      "sync.rate-limit-manual",
      "user requested an extra recovery attempt; automatic cooldown unchanged"
    );
    window.dispatchEvent(new Event(RATE_LIMIT_RETRY_EVENT));
  }
  function initRateLimit() {
    const key = accountScopedStorageKey(RATE_LIMIT_STORAGE_KEY, document.cookie);
    if (key !== storageKey) state = void 0;
    storageKey = key;
    restore();
    window.addEventListener("storage", (event) => {
      if (!storageKey || event.key !== storageKey) return;
      restore();
      window.dispatchEvent(new Event(RATE_LIMIT_EVENT));
    });
    if (rateLimitRemainingMs() > 0) {
      diag("sync.rate-limit", `restored cooldown until ${new Date(state.until).toISOString()}`);
    }
  }

  // inject/src/messenger/lib/worker-state.ts
  var unsupportedSubscriptions = /* @__PURE__ */ new WeakSet();
  function observeWorkerConnection(state3, now = () => performance.now()) {
    if (!state3 || unsupportedSubscriptions.has(state3)) return;
    let listening = false;
    let disposed = false;
    let receivedAt;
    let resolve;
    const value = new Promise((complete) => {
      resolve = complete;
    });
    let unsubscribe;
    try {
      const subscribe2 = state3.onSet;
      if (typeof subscribe2 !== "function") return;
      unsubscribe = subscribe2.call(state3, (next) => {
        if (listening && receivedAt === void 0) {
          receivedAt = now();
          resolve?.(typeof next === "boolean" ? next : void 0);
        }
      });
    } catch (_) {
      unsupportedSubscriptions.add(state3);
      return;
    }
    if (typeof unsubscribe !== "function") {
      unsupportedSubscriptions.add(state3);
      return;
    }
    const stop = unsubscribe;
    return {
      value,
      get receivedAt() {
        return receivedAt;
      },
      start: () => {
        if (!disposed) listening = true;
      },
      dispose: () => {
        if (disposed) return;
        disposed = true;
        listening = false;
        resolve?.(void 0);
        try {
          stop();
        } catch (_) {
          unsupportedSubscriptions.add(state3);
        }
      }
    };
  }
  function isMissingWorkerStateRoute(error) {
    const message = error && typeof error === "object" && "message" in error ? error.message : error;
    return typeof message === "string" && message.includes("resendWorkerStateManagerValuesToMainThread is not defined for backend");
  }

  // inject/src/messenger/features/realtime-health.ts
  var WORKER_HEARTBEAT_TIMEOUT_MS = 8e3;
  var WORKER_FAILURE_LIMIT = 3;
  var ACCOUNT_KEY_TTL_MS = 6e4;
  var verifiedConnection = () => false;
  var scheduledSendConnectionReady = () => navigator.onLine && verifiedConnection();
  var facebookBridgeModule = () => {
    try {
      const facebookRequire = window.require;
      const module = facebookRequire?.("MAWBridgeSendAndReceive");
      return module && typeof module === "object" ? module : null;
    } catch (_) {
      return null;
    }
  };
  var workerConnectionState = () => {
    try {
      const facebookRequire = window.require;
      const module = facebookRequire?.("WACommsConnectionState");
      const state3 = module?.WACommsConnectionState;
      return state3 && typeof state3 === "object" ? state3 : void 0;
    } catch (_) {
      return void 0;
    }
  };
  var workerIsConnected = () => {
    try {
      const connected = workerConnectionState()?.isConnected?.();
      return typeof connected === "boolean" ? connected : void 0;
    } catch (_) {
      return void 0;
    }
  };
  var workerId = () => {
    try {
      const page2 = window;
      const state3 = page2.require?.("MAWWaitForBackendSetup");
      return state3?.getCurrentWorkerID?.();
    } catch (_) {
      return void 0;
    }
  };
  var workerSetupState = () => {
    try {
      const page2 = window;
      const state3 = page2.require?.("MAWWaitForBackendSetup");
      if (state3?.isBackendSetupSettled?.() !== true) {
        return state3?.isBackendSetupInProgress?.() === true ? "starting" : "unknown";
      }
      const successful = state3.isBackendSetupSuccessful?.();
      return successful === true ? "ready" : successful === false ? "failed" : "unknown";
    } catch (_) {
      return "unknown";
    }
  };
  function monitorRealtimeHealth(callbacks) {
    const nativeSetTimeout5 = setTimeout.bind(globalThis);
    const nativeClearTimeout5 = clearTimeout.bind(globalThis);
    const now = performance.now.bind(performance);
    let watchdog = new RealtimeHealthWatchdog();
    let socketAccountKey;
    const workerFailures = new ConsecutiveFailureThreshold(WORKER_FAILURE_LIMIT);
    const syncSocketAccount = (key) => {
      if (socketAccountKey === void 0) {
        socketAccountKey = key;
        return;
      }
      if (key === socketAccountKey) return;
      socketAccountKey = key;
      watchdog = new RealtimeHealthWatchdog();
      callbacks.onUnknown("socket");
    };
    let cachedAccountKey = null;
    let cachedAccountAt = Number.NEGATIVE_INFINITY;
    let cachedAccountHref = location.href;
    let cachedAccountWorkerId = workerId();
    let cachedAccountWorkerState = workerConnectionState();
    let accountDirty = true;
    const invalidateAccountKey = () => {
      accountDirty = true;
    };
    document.addEventListener?.("visibilitychange", invalidateAccountKey);
    window.addEventListener?.("popstate", invalidateAccountKey);
    window.addEventListener?.("hashchange", invalidateAccountKey);
    window.cookieStore?.addEventListener?.("change", invalidateAccountKey);
    const accountKey = (forceRefresh = false) => {
      const currentNow = now();
      const currentHref = location.href;
      const currentWorkerId = workerId();
      const currentWorkerState = workerConnectionState();
      const workerOrNavChanged = currentHref !== cachedAccountHref || currentWorkerId !== cachedAccountWorkerId || currentWorkerState !== cachedAccountWorkerState;
      const expired = !Number.isFinite(cachedAccountAt) || currentNow < cachedAccountAt || currentNow - cachedAccountAt >= ACCOUNT_KEY_TTL_MS;
      if (forceRefresh || accountDirty || cachedAccountKey === null || workerOrNavChanged || expired) {
        cachedAccountHref = currentHref;
        cachedAccountWorkerId = currentWorkerId;
        cachedAccountWorkerState = currentWorkerState;
        cachedAccountKey = accountScopedStorageKey("chatpane-worker-connected", document.cookie);
        cachedAccountAt = currentNow;
        accountDirty = false;
        syncSocketAccount(cachedAccountKey);
      }
      return cachedAccountKey;
    };
    const rememberedConnection = (key) => {
      try {
        return !!key && localStorage.getItem(key) === "1";
      } catch (_) {
        return false;
      }
    };
    let connectionKey = accountKey();
    let connectionWorkerId = workerId();
    let connectionState = workerConnectionState();
    let connectionRemembered = rememberedConnection(connectionKey);
    let workerConnection = new WorkerConnectionWatchdog(connectionRemembered);
    let workerProbePending = false;
    let workerDisconnected = false;
    let setupStartedAt;
    let verificationStartedAt;
    let verified;
    let stateRouteUnavailableFor;
    let probeIdentity;
    let workerExpected = connectionRemembered;
    let workerScope = {
      key: connectionKey,
      id: connectionWorkerId,
      state: connectionState,
      current: true
    };
    const hasCurrentAccountWorker = () => {
      const key = accountKey();
      if (key !== workerScope.key) {
        workerScope = { ...workerScope, key, current: false };
        workerExpected = rememberedConnection(key);
      }
      const id = workerId();
      const state3 = workerConnectionState();
      if (!workerScope.current) {
        workerScope.current = typeof id === "string" && id.length > 0 && id !== workerScope.id || state3 !== void 0 && state3 !== workerScope.state;
      }
      if (workerScope.current) {
        if (typeof id === "string" && id.length > 0) workerScope.id = id;
        if (state3 !== void 0) workerScope.state = state3;
      }
      return workerScope.current;
    };
    const expectsEncryptedWorker = () => {
      if (!hasCurrentAccountWorker()) return workerExpected;
      const id = workerId();
      workerExpected || (workerExpected = typeof id === "string" && id.length > 0 || workerConnectionState() !== void 0 || typeof facebookBridgeModule()?.sendAndReceive === "function" || workerSetupState() !== "unknown");
      return workerExpected;
    };
    const checkSockets = () => {
      const health = watchdog.health(Date.now());
      if (health === "healthy") callbacks.onHealthy("socket");
      else if (health === "stale") callbacks.onStale("socket");
      else if (health === "starting") callbacks.onUnknown("socket");
      return health;
    };
    const checkWorker = () => {
      const state3 = workerConnectionState();
      const account4 = accountKey();
      const id = workerId();
      if (!probeIdentity || probeIdentity.account !== account4 || probeIdentity.id !== id || probeIdentity.state !== state3) {
        const replaced = probeIdentity !== void 0;
        probeIdentity = { account: account4, id, state: state3 };
        workerFailures.succeeded();
        verified = void 0;
        stateRouteUnavailableFor = void 0;
        callbacks.onUnknown("worker");
        if (replaced) callbacks.onWorkerChanged?.();
      }
      if (!hasCurrentAccountWorker()) {
        verified = void 0;
        callbacks.onUnknown("worker");
        return;
      }
      if (workerProbePending) return;
      const bridge = facebookBridgeModule();
      if (typeof bridge?.sendAndReceive !== "function") {
        verified = void 0;
        callbacks.onUnknown("worker");
        return;
      }
      const sendAndReceive = bridge.sendAndReceive.bind(bridge);
      const stillCurrent = () => account4 === accountKey() && state3 === workerConnectionState() && id === workerId();
      const observation = stateRouteUnavailableFor?.() ? void 0 : observeWorkerConnection(state3, now);
      workerProbePending = true;
      let live = true;
      let timeout;
      const deadline = new Promise((_, reject) => {
        timeout = nativeSetTimeout5(
          () => reject(new Error("Messenger worker probe timed out")),
          WORKER_HEARTBEAT_TIMEOUT_MS
        );
      });
      const request3 = (route) => sendAndReceive("backend", route, void 0, {
        isLoggingDisabled: true,
        timeoutMs: WORKER_HEARTBEAT_TIMEOUT_MS
      });
      Promise.resolve().then(() => {
        observation?.start();
        const probe = observation ? Promise.all([request3("resendWorkerStateManagerValuesToMainThread"), observation.value]).then(([, connected]) => connected).catch((error) => {
          if (!live || !stillCurrent() || !isMissingWorkerStateRoute(error)) throw error;
          stateRouteUnavailableFor = stillCurrent;
          observation.dispose();
          return request3("getWorkerHeartbeat").then(() => void 0);
        }) : request3("getWorkerHeartbeat").then(() => void 0);
        return Promise.race([probe, deadline]);
      }).then((connected) => {
        verified = void 0;
        if (!stillCurrent()) {
          callbacks.onUnknown("worker");
          return;
        }
        workerFailures.succeeded();
        if (connected === true && account4 && typeof id === "string" && id.length > 0 && observation?.receivedAt !== void 0) {
          verified = { at: observation.receivedAt, stillCurrent };
        }
        if (connected === true) {
          callbacks.onHealthy("worker");
          checkConnection();
        } else callbacks.onUnknown("worker");
      }).catch(() => {
        verified = void 0;
        if (!stillCurrent()) callbacks.onUnknown("worker");
        else if (workerFailures.failed()) callbacks.onStale("worker");
      }).finally(() => {
        live = false;
        observation?.dispose();
        nativeClearTimeout5(timeout);
        workerProbePending = false;
      });
    };
    const checkConnection = () => {
      expectsEncryptedWorker();
      const currentAccountWorker = hasCurrentAccountWorker();
      const currentKey = accountKey();
      const currentWorkerId = workerId();
      const currentState = workerConnectionState();
      const stateChanged = currentState !== void 0 && currentState !== connectionState;
      const workerChanged = typeof currentWorkerId === "string" && currentWorkerId.length > 0 && currentWorkerId !== connectionWorkerId;
      if (currentKey !== connectionKey || workerChanged || stateChanged) {
        connectionKey = currentKey;
        connectionWorkerId = currentWorkerId;
        connectionState = currentState;
        connectionRemembered = rememberedConnection(connectionKey);
        workerConnection = new WorkerConnectionWatchdog(connectionRemembered);
        workerDisconnected = false;
        setupStartedAt = void 0;
        verificationStartedAt = void 0;
        verified = void 0;
        callbacks.onUnknown("worker-connection");
      }
      const connected = currentAccountWorker ? workerIsConnected() : void 0;
      const setup = currentAccountWorker ? workerSetupState() : "unknown";
      if (setup === "starting") setupStartedAt ?? (setupStartedAt = now());
      else if (setup === "ready" || setup === "failed") setupStartedAt = void 0;
      const setupStale = setupStartedAt !== void 0 && now() - setupStartedAt >= REALTIME_NEVER_CONNECTED_MS;
      const freshConnected = connected === true && verified?.stillCurrent() === true && now() - verified.at < REALTIME_CONNECT_GRACE_MS;
      if (freshConnected && connectionKey && !connectionRemembered) {
        const confirmedKey = accountKey(true);
        if (confirmedKey !== connectionKey || verified?.stillCurrent() !== true) {
          verified = void 0;
          callbacks.onUnknown("worker");
          callbacks.onUnknown("worker-connection");
          return;
        }
        try {
          localStorage.setItem(connectionKey, "1");
          connectionRemembered = true;
        } catch (_) {
        }
      }
      if (freshConnected) verificationStartedAt = void 0;
      else if (setup === "ready" || connectionRemembered) verificationStartedAt ?? (verificationStartedAt = now());
      const verificationStale = verificationStartedAt !== void 0 && now() - verificationStartedAt >= REALTIME_NEVER_CONNECTED_MS;
      const connectionStale = workerConnection.observe(
        connected === true && !freshConnected ? void 0 : connected,
        Date.now(),
        setup === "ready"
      );
      const disconnected = setup === "failed" || setupStale || connectionStale || verificationStale;
      if (disconnected !== workerDisconnected) {
        workerDisconnected = disconnected;
        if (disconnected) {
          diag(
            "sync.worker-disconnected",
            setup === "failed" ? "encrypted backend setup failed" : setupStale ? "encrypted backend setup did not settle" : verificationStale ? "encrypted connection could not be verified" : "encrypted-message connection stayed disconnected"
          );
        }
      }
      if (disconnected) callbacks.onStale("worker-connection");
      else callbacks.onUnknown("worker-connection");
    };
    const check = () => {
      checkConnection();
      checkSockets();
      checkWorker();
    };
    try {
      const NativeWebSocket = window.WebSocket;
      const WrappedWebSocket = new Proxy(NativeWebSocket, {
        construct(target, args, newTarget) {
          const socket = Reflect.construct(target, args, newTarget);
          const rawUrl = args[0];
          if (!isMessengerRealtimeUrl(String(rawUrl || ""), location.href)) return socket;
          accountKey(true);
          const socketWatchdog = watchdog;
          socketWatchdog.created(socket, Date.now());
          socket.addEventListener("open", () => {
            if (socketWatchdog !== watchdog) return;
            socketWatchdog.opened(socket, Date.now());
            callbacks.onHealthy("socket");
          });
          socket.addEventListener("message", () => {
            if (socketWatchdog !== watchdog) return;
            socketWatchdog.received(socket, Date.now());
            callbacks.onHealthy("socket");
          });
          const failed = () => {
            if (socketWatchdog !== watchdog) return;
            nativeSetTimeout5(() => {
              if (socketWatchdog === watchdog) checkSockets();
            }, 1e3);
          };
          socket.addEventListener("error", failed);
          socket.addEventListener("close", () => {
            socketWatchdog.closed(socket, Date.now());
            if (socketWatchdog !== watchdog) return;
            failed();
          });
          return socket;
        }
      });
      Object.defineProperty(window, "WebSocket", {
        value: WrappedWebSocket,
        writable: true,
        configurable: true
      });
    } catch (_) {
      diag("sync.monitor", "could not observe Messenger realtime WebSockets");
    }
    const workerHealthy = (revalidate = true) => {
      accountKey(revalidate);
      if (!verified) return false;
      if (!verified.stillCurrent()) {
        verified = void 0;
        callbacks.onUnknown("worker");
        callbacks.onUnknown("worker-connection");
        return false;
      }
      return now() - verified.at < REALTIME_CONNECT_GRACE_MS && workerIsConnected() === true && workerSetupState() === "ready";
    };
    verifiedConnection = workerHealthy;
    return {
      check,
      isVerifiedHealthy: verifiedConnection,
      isRecoveryHealthy: (revalidate) => workerHealthy(revalidate) || !expectsEncryptedWorker() && watchdog.health(Date.now()) === "healthy"
    };
  }

  // inject/src/messenger/lib/stuck-worker.ts
  var STUCK_WORKER_RELOAD_MS = 12e4;
  var STUCK_WORKER_MAX_MS = 6e5;
  var PROBE_INTERVAL_MS = 3e4;
  var PROBE_TIMEOUT_MS = 1e4;
  var SECOND_PROBE_URL = "https://m.facebook.com/favicon.ico";
  var nativeSetTimeout2 = setTimeout.bind(globalThis);
  var nativeClearTimeout2 = clearTimeout.bind(globalThis);
  async function probeFacebook(fetch2) {
    const controller = new AbortController();
    const timer2 = nativeSetTimeout2(() => controller.abort(), PROBE_TIMEOUT_MS);
    const request3 = (url, init) => fetch2(url, {
      cache: "no-store",
      credentials: "omit",
      redirect: "manual",
      ...init,
      signal: controller.signal
    });
    try {
      await Promise.any([
        request3("/favicon.ico", { method: "HEAD" }),
        // An opaque response proves reachability. Cross-origin no-cors
        // requests must follow redirects.
        request3(SECOND_PROBE_URL, { mode: "no-cors", redirect: "follow" })
      ]);
      return true;
    } catch (_) {
      return false;
    } finally {
      nativeClearTimeout2(timer2);
      controller.abort();
    }
  }
  var StuckWorkerReload = class {
    constructor(probe, now) {
      __publicField(this, "probe", probe);
      __publicField(this, "now", now);
      __publicField(this, "stuckSince");
      __publicField(this, "reachableSince");
      __publicField(this, "lastProbeAt");
      __publicField(this, "probing", false);
      __publicField(this, "episode", 0);
    }
    reset() {
      this.episode++;
      this.stuckSince = void 0;
      this.reachableSince = void 0;
      this.lastProbeAt = void 0;
    }
    /** Call while the worker stays stuck; returns why a reload is now due. */
    due() {
      const now = this.now();
      this.stuckSince ?? (this.stuckSince = now);
      if (!this.probing && (this.lastProbeAt === void 0 || now - this.lastProbeAt >= PROBE_INTERVAL_MS)) {
        this.probing = true;
        this.lastProbeAt = now;
        const episode = this.episode;
        void this.probe().catch(() => false).then((reachable) => {
          if (episode !== this.episode) return;
          if (reachable) this.reachableSince ?? (this.reachableSince = this.now());
          else this.reachableSince = void 0;
        }).finally(() => {
          this.probing = false;
        });
      }
      if (!this.probing && this.reachableSince !== void 0 && now - this.reachableSince >= STUCK_WORKER_RELOAD_MS) {
        return "reachable";
      }
      return now - this.stuckSince >= STUCK_WORKER_MAX_MS ? "timeout" : void 0;
    }
  };

  // inject/src/messenger/lib/worker-replacement.ts
  function record2(value) {
    return value !== null && typeof value === "object" ? value : void 0;
  }
  var DedicatedWorkerReplacement = class {
    constructor(load) {
      __publicField(this, "load", load);
      __publicField(this, "wrapped", /* @__PURE__ */ new WeakSet());
      __publicField(this, "current");
      /** Some worker in this document completed backend setup. */
      __publicField(this, "served", false);
      __publicField(this, "replacedWorker", false);
    }
    setupSucceeded() {
      try {
        const state3 = record2(this.load("MAWWaitForBackendSetup"));
        const successful = state3?.isBackendSetupSuccessful;
        return typeof successful === "function" && successful.call(state3) === true;
      } catch (_) {
        return false;
      }
    }
    observeLifecycleExports(value) {
      const exports = record2(value);
      const create = exports?.createWorkerIfNone;
      if (!exports || typeof create !== "function" || this.wrapped.has(create)) return;
      const owner = this;
      const wrapped3 = new Proxy(create, {
        apply(target, receiver, args) {
          const result = Reflect.apply(target, receiver, args);
          try {
            owner.created(result);
          } catch (_) {
          }
          return result;
        }
      });
      try {
        exports.createWorkerIfNone = wrapped3;
        this.wrapped.add(wrapped3);
      } catch (_) {
      }
    }
    created(result) {
      const creation = record2(result);
      if (!creation || typeof creation.then !== "function" || creation === this.current) return;
      if (this.current && !this.served && this.setupSucceeded()) this.served = true;
      this.current = creation;
      if (!this.served) return;
      creation.then(
        (value) => {
          if (record2(value)?.workerID === "dedicated") this.replacedWorker = true;
        },
        () => {
        }
      );
    }
    /**
     * Sample periodically. A worker serves the page once its backend setup
     * succeeds, so failed startup retries never count as a replacement.
     */
    replaced() {
      if (this.current && !this.served && this.setupSucceeded()) this.served = true;
      return this.replacedWorker;
    }
  };

  // inject/src/messenger/features/worker-recovery.ts
  var loadFacebookModule = (name) => {
    const page2 = window;
    return page2.require?.(name);
  };
  var workerReplacement = new DedicatedWorkerReplacement(loadFacebookModule);
  var workerRecovery = new FacebookWorkerRecovery(
    loadFacebookModule,
    () => accountScopedStorageKey("chatpane-worker-recovery", document.cookie) ?? void 0,
    async () => {
      if (window.__CHATPANE_SETTINGS__?.multi_instance !== false || typeof window.BroadcastChannel !== "function") {
        return false;
      }
      try {
        const windows = await invoke("plugin:window|get_all_windows");
        return window.__CHATPANE_SETTINGS__?.multi_instance === false && typeof window.BroadcastChannel === "function" && hasSoleMessengerWindow(windows);
      } catch (_) {
        return false;
      }
    }
  );

  // inject/src/messenger/features/silent-recovery.ts
  var NETWORK_RESTORATION_GRACE_MS = 15e3;
  function createSilentRecovery(options) {
    const budget = new SilentRecoveryBudget();
    const nativeSetTimeout5 = setTimeout.bind(window);
    const nativeClearTimeout5 = clearTimeout.bind(window);
    const now = performance.now.bind(performance);
    const nativeFetch = typeof window.fetch === "function" ? window.fetch.bind(window) : void 0;
    const stuckWorker = new StuckWorkerReload(
      async () => !!nativeFetch && await probeFacebook(nativeFetch),
      now
    );
    let stuckReloadRequested = false;
    const resetStuckWorker = () => {
      stuckWorker.reset();
      stuckReloadRequested = false;
      options.cancelReload();
    };
    const wallNow = Date.now.bind(Date);
    let lastTickAt = wallNow();
    let restartRunningDeadline;
    let running = false;
    let runningTimedOut = false;
    let failed = false;
    let manualRequested = false;
    let unhealthySince;
    let busySince;
    let unverifiedSince;
    let outageRequests = 0;
    const accountScope = () => accountScopedStorageKey("chatpane-worker-recovery", document.cookie);
    let scope = accountScope();
    let scopeEpoch = 0;
    let offlineObserved = !navigator.onLine;
    let networkRestoredAt;
    window.addEventListener("offline", () => {
      if (!navigator.onLine) {
        offlineObserved = true;
        networkRestoredAt = void 0;
      }
    });
    window.addEventListener("online", () => {
      if (!navigator.onLine || !offlineObserved) return;
      offlineObserved = false;
      networkRestoredAt = now();
    });
    const showFailure = (value) => {
      if (failed === value) return;
      failed = value;
      window.dispatchEvent(new CustomEvent(SILENT_RECOVERY_EVENT, { detail: value }));
    };
    const resetSettle = () => {
      unhealthySince = void 0;
      busySince = void 0;
      resetStuckWorker();
      budget.restartObservation(now());
      if (running && !runningTimedOut) restartRunningDeadline?.();
    };
    const tick = () => {
      lastTickAt = wallNow();
      const needed = options.needsRecovery();
      if (!needed && unverifiedSince === void 0 && budget.attemptCount === 0 && networkRestoredAt === void 0 && !manualRequested && !running && !failed)
        return;
      const currentScope = accountScope();
      if (currentScope !== scope) {
        scope = currentScope;
        scopeEpoch++;
        budget.reset();
        resetStuckWorker();
        workerRecovery.clearEscalation();
        manualRequested = false;
        unhealthySince = void 0;
        busySince = void 0;
        unverifiedSince = void 0;
        outageRequests = 0;
        networkRestoredAt = void 0;
        showFailure(false);
      }
      const healthy = options.isHealthy();
      if (needed) unverifiedSince ?? (unverifiedSince = now());
      if (healthy && !needed && unverifiedSince !== void 0) {
        diag(
          "sync.worker-recovered",
          `verified transport restored elapsed_ms=${Math.round(now() - unverifiedSince)} recovery_requests=${outageRequests}`
        );
        unverifiedSince = void 0;
        outageRequests = 0;
      }
      budget.observe(healthy, now());
      if (healthy && budget.attemptCount === 0) workerRecovery.clearEscalation();
      if (networkRestoredAt !== void 0) {
        if (healthy) networkRestoredAt = void 0;
        else if (now() - networkRestoredAt >= NETWORK_RESTORATION_GRACE_MS) {
          networkRestoredAt = void 0;
          if (budget.grantNetworkRestoration(now())) {
            diag("sync.network-restored", "network restored; allowing one more worker repair");
          }
        }
      }
      if (!needed) {
        manualRequested = false;
        unhealthySince = void 0;
        busySince = void 0;
        resetStuckWorker();
        showFailure(false);
        return;
      }
      if (networkRestoredAt !== void 0) {
        return;
      }
      unhealthySince ?? (unhealthySince = now());
      if (now() - unhealthySince < REALTIME_UNOBSERVED_SETTLE_MS) return;
      if (running && runningTimedOut) showFailure(true);
      if (budget.exhausted) showFailure(true);
      if (running || options.blocked(manualRequested) || !budget.start(now())) return;
      const manual = manualRequested;
      const launchEpoch = scopeEpoch;
      manualRequested = false;
      running = true;
      outageRequests++;
      runningTimedOut = false;
      let timeout;
      const expire = () => {
        const gap = wallNow() - lastTickAt;
        if (gap > REALTIME_UNOBSERVED_SETTLE_MS || gap < 0) {
          resetSettle();
          return;
        }
        runningTimedOut = true;
        if (launchEpoch !== scopeEpoch) {
          if (options.needsRecovery()) showFailure(true);
          return;
        }
        if (options.isHealthy()) return;
        budget.giveUp();
        showFailure(true);
        diag(
          "sync.worker-recovery-timeout",
          `worker recovery did not settle phase=${workerRecovery.phase}; preserving the page`
        );
      };
      restartRunningDeadline = () => {
        nativeClearTimeout5(timeout);
        timeout = nativeSetTimeout5(expire, SILENT_RECOVERY_TIMEOUT_MS);
      };
      restartRunningDeadline();
      void workerRecovery.recover(
        () => !runningTimedOut && !options.blocked(manual) && options.needsRecovery(),
        budget.attemptCount >= 2 || busySince !== void 0 && now() - busySince >= SILENT_RECOVERY_TIMEOUT_MS
      ).then((result) => {
        nativeClearTimeout5(timeout);
        restartRunningDeadline = void 0;
        running = false;
        runningTimedOut = false;
        if (launchEpoch !== scopeEpoch) {
          options.check();
          return;
        }
        if (result === "reload") {
          budget.cancel();
          outageRequests--;
          busySince = void 0;
          showFailure(false);
          const due = stuckWorker.due();
          if (due) {
            if (!stuckReloadRequested) {
              stuckReloadRequested = true;
              diag(
                "sync.worker-stuck",
                due === "reachable" ? "encrypted worker stayed disconnected while Facebook answered; reloading" : "encrypted worker stayed disconnected for 10 minutes; reloading"
              );
            }
            options.reload();
          }
        } else if (result === "busy") {
          budget.cancel();
          busySince ?? (busySince = now());
          if (now() - busySince >= SILENT_RECOVERY_TIMEOUT_MS) showFailure(true);
        } else {
          busySince = void 0;
          if (result === "started") {
            showFailure(false);
            diag(
              "sync.worker-recovery",
              `started Messenger worker recovery without navigation via=${workerRecovery.previousPhase}`
            );
          }
        }
        if (result === "unsupported" && !options.isHealthy()) {
          budget.giveUp();
          showFailure(true);
          diag(
            "sync.worker-recovery-unavailable",
            "no compatible worker recovery; preserving the page"
          );
        }
        if (result === "failed") {
          diag(
            "sync.worker-recovery-failed",
            "worker recovery attempt failed; retrying with backoff"
          );
        }
        if (result === "inspection-timeout") {
          diag(
            "sync.worker-inspection-timeout",
            "worker inspection timed out before mutation; retrying with backoff"
          );
        }
        options.check();
      }).catch(() => {
        nativeClearTimeout5(timeout);
        restartRunningDeadline = void 0;
        running = false;
        runningTimedOut = false;
        if (launchEpoch !== scopeEpoch) return;
        budget.giveUp();
        showFailure(true);
        diag("sync.worker-recovery-failed", "worker recovery failed; preserving the page");
      });
    };
    window.addEventListener(SILENT_RECOVERY_RETRY_EVENT, () => {
      if (running || options.blocked(true)) return;
      budget.reset();
      manualRequested = true;
      showFailure(false);
      tick();
    });
    return {
      tick,
      resetSettle
    };
  }

  // inject/src/messenger/lib/sync-processing.ts
  var STALL_MS = 12e4;
  var MAX_SAMPLE_GAP_MS = 15e3;
  var MAX_PENDING = 128;
  var SyncProcessingProgress = class {
    constructor(accountScope) {
      __publicField(this, "accountScope", accountScope);
      __publicField(this, "pending", /* @__PURE__ */ new Map());
      __publicField(this, "wrapped", /* @__PURE__ */ new WeakSet());
      __publicField(this, "activeMs", 0);
      __publicField(this, "lastSample");
      __publicField(this, "scope");
      __publicField(this, "epoch", 0);
      __publicField(this, "observed", false);
      __publicField(this, "completed", 0);
      __publicField(this, "failed", 0);
      __publicField(this, "omitted", 0);
    }
    syncScope() {
      const scope = this.accountScope();
      if (scope !== this.scope) {
        this.scope = scope;
        this.epoch++;
        this.pending.clear();
        this.completed = this.failed = this.omitted = 0;
        this.observed = false;
        this.lastSample = void 0;
        this.activeMs = 0;
      }
      return scope !== void 0;
    }
    observeLogger(value) {
      if (!value || typeof value !== "object") return;
      const exports = value;
      const keys = ["start", "endSuccess", "endFailure"];
      if (!keys.every((key) => {
        const descriptor = Object.getOwnPropertyDescriptor(exports, key);
        return descriptor?.writable === true && typeof descriptor.value === "function";
      })) {
        return;
      }
      for (const key of keys) {
        const original = exports[key];
        if (typeof original !== "function" || this.wrapped.has(original)) continue;
        const wrapper = new Proxy(original, {
          apply: (target, receiver, args) => {
            const result = Reflect.apply(target, receiver, args);
            try {
              if (this.syncScope()) this.record(key, args[0]);
            } catch (_) {
            }
            return result;
          }
        });
        try {
          exports[key] = wrapper;
          this.wrapped.add(wrapper);
        } catch (_) {
        }
      }
    }
    record(kind, instance) {
      if (typeof instance !== "number" || !Number.isSafeInteger(instance)) return;
      this.observed = true;
      if (kind === "start") {
        if (this.pending.has(instance)) return;
        if (this.pending.size >= MAX_PENDING) {
          this.omitted++;
          return;
        }
        this.pending.set(instance, this.activeMs);
      } else if (this.pending.delete(instance)) {
        if (kind === "endSuccess") this.completed++;
        else this.failed++;
      }
    }
    sample(at, active, verifyScope = true) {
      if (verifyScope || this.pending.size > 0) this.syncScope();
      const previous = this.lastSample;
      const delta = previous ? at - previous.at : 0;
      if (active && previous?.active && delta > 0 && delta <= MAX_SAMPLE_GAP_MS) {
        this.activeMs += delta;
      }
      this.lastSample = { at, active };
      let oldestActiveMs = 0;
      for (const startedAt of this.pending.values()) {
        oldestActiveMs = Math.max(oldestActiveMs, this.activeMs - startedAt);
      }
      return {
        epoch: this.epoch,
        observed: this.observed,
        pending: this.pending.size,
        completed: this.completed,
        failed: this.failed,
        omitted: this.omitted,
        oldestActiveMs: Math.round(oldestActiveMs),
        stalled: oldestActiveMs >= STALL_MS
      };
    }
  };

  // inject/src/messenger/features/sync-processing.ts
  var syncProcessing = new SyncProcessingProgress(
    () => accountScopedStorageKey("chatpane-sync-processing", document.cookie) ?? void 0
  );
  var syncProcessingStalled = false;
  var failures = 0;
  var epoch = 0;
  function sampleSyncProcessing(active, capture = false) {
    const snapshot = syncProcessing.sample(performance.now(), active, capture);
    if (snapshot.epoch !== epoch) {
      epoch = snapshot.epoch;
      failures = 0;
      syncProcessingStalled = false;
    }
    if (snapshot.failed > failures) {
      diag("sync.processing-failed", `failed=${snapshot.failed} pending=${snapshot.pending}`);
    }
    failures = snapshot.failed;
    if (snapshot.stalled !== syncProcessingStalled) {
      syncProcessingStalled = snapshot.stalled;
      diag(
        syncProcessingStalled ? "sync.processing-stalled" : "sync.processing-cleared",
        `pending=${snapshot.pending} active_ms=${snapshot.oldestActiveMs} omitted=${snapshot.omitted}`
      );
    }
    return snapshot;
  }

  // inject/src/messenger/features/auto-refresh.ts
  function initAutoRefresh() {
    const renderProbe = new RenderHealthProbe(
      window.requestAnimationFrame.bind(window),
      window.cancelAnimationFrame.bind(window),
      performance.now.bind(performance)
    );
    const documentEpochMs = Math.floor(performance.timeOrigin);
    const nativeSetTimeout5 = setTimeout.bind(window);
    const nativeNow2 = performance.now.bind(performance);
    let reloadRequestedAt;
    let unloadObserved = false;
    window.addEventListener("beforeunload", () => {
      unloadObserved = true;
    });
    window.addEventListener("visibilitychange", () => renderProbe.reset());
    window.addEventListener("pagehide", () => renderProbe.reset());
    const isMac4 = /mac/i.test(navigator.platform) || /mac/i.test(navigator.userAgent);
    let systemSleeping = isMac4;
    let pending = false;
    let pendingReason = "rate-limit";
    let timer2;
    const clearPending = () => {
      if (pending && pendingReason === "rate-limit-manual") {
        window.dispatchEvent(new CustomEvent(RATE_LIMIT_RETRY_STATE_EVENT, { detail: false }));
      }
      pending = false;
      clearTimeout(timer2);
      timer2 = void 0;
    };
    const heartbeatId = window.__CHATPANE_HEARTBEAT_ID__;
    try {
      delete window.__CHATPANE_HEARTBEAT_ID__;
    } catch (_) {
      window.__CHATPANE_HEARTBEAT_ID__ = void 0;
    }
    let lastHeartbeatProtection;
    const heartbeatProtection = () => isComposerDeliveryActive() || hasComposerDraft() || !!window.__chatpaneInCall;
    const realtimeRecovery = new RealtimeRecoveryTracker(Date.now());
    const onFacebookErrorPage = () => {
      try {
        if (hasFacebookReloadDialog() || messengerErrorBlockShown()) return true;
        const hasBackLink = !!document.getElementById("back");
        const hasIconImage = document.getElementById("icon") instanceof HTMLImageElement;
        return hasBackLink && hasIconImage && looksLikeFacebookErrorPage({
          hasBackLink,
          hasIconImage,
          elementCount: document.getElementsByTagName("*").length
        });
      } catch (_) {
        return false;
      }
    };
    const realtimeStatus = () => {
      if (systemSleeping || !navigator.onLine || rateLimitRemainingMs() > 0) return "pending";
      if (!isMessengerContentPath(location.pathname)) return "pending";
      if (onFacebookErrorPage()) return "error";
      return realtimeRecovery.status(Date.now());
    };
    const visibleOnScreen = (el) => {
      const rect = el.getBoundingClientRect();
      if (rect.width <= 1 || rect.height <= 1 || rect.bottom <= 0 || rect.right <= 0 || rect.top >= innerHeight || rect.left >= innerWidth) {
        return false;
      }
      for (let current2 = el; current2; current2 = current2.parentElement) {
        const style = getComputedStyle(current2);
        if (style.display === "none" || style.visibility === "hidden" || style.visibility === "collapse" || style.contentVisibility === "hidden" || Number(style.opacity) <= 0) {
          return false;
        }
      }
      return true;
    };
    const messengerContentPresent = () => {
      if (!isMessengerContentPath(location.pathname)) return true;
      for (const el of document.querySelectorAll('[role="main"], [role="navigation"]')) {
        if (visibleOnScreen(el)) return true;
      }
      const candidates = document.querySelectorAll(
        'a[href], button, input, textarea, [contenteditable="true"], [role="navigation"], [role="main"]'
      );
      for (const el of candidates) {
        if (visibleOnScreen(el)) return true;
      }
      return false;
    };
    let rateLimitRetryGrantUntil = 0;
    let silentRecoveryFailed = false;
    let recoveryHealthy = () => false;
    let lastReportHealthy = false;
    const realtimeReport = () => {
      const status = realtimeStatus();
      const workerMutationPending = workerRecovery.phase === "dedicated-termination" || workerRecovery.phase === "shared-shutdown";
      lastReportHealthy = status === "ok" && recoveryHealthy(!lastReportHealthy || silentRecoveryFailed);
      return nativeRealtimeStatus(
        status,
        lastReportHealthy,
        silentRecoveryFailed,
        workerMutationPending
      );
    };
    const emitHeartbeat = (requestRateLimitRetry = false, pingId) => {
      if (typeof heartbeatId !== "number") return;
      const protectedNow = heartbeatProtection();
      const contentPresent = messengerContentPresent();
      const visible = !document.hidden && !systemSleeping;
      lastHeartbeatProtection = protectedNow;
      invoke("plugin:event|emit", {
        event: "chatpane:webview-heartbeat",
        payload: {
          id: heartbeatId,
          ping_id: pingId,
          protected: protectedNow,
          content_present: contentPresent,
          render: {
            ...renderProbe.sample(
              visible && document.readyState === "complete" && contentPresent && isMessengerContentPath(location.pathname)
            ),
            document_epoch_ms: documentEpochMs,
            document_age_ms: Math.round(nativeNow2()),
            visible,
            focused: document.hasFocus(),
            content_page: isMessengerContentPath(location.pathname)
          },
          // Native supervision still owns unresponsive/blank/error pages. It
          // must not race a responsive page's non-navigating worker recovery,
          // but takes the transport back as a last resort once that fails.
          realtime: realtimeReport(),
          rate_limit_ms: rateLimitRemainingMs(),
          rate_limit_account: rateLimitAccountScope(),
          rate_limit_retry: requestRateLimitRetry
        }
      })?.catch?.(() => {
      });
    };
    const emitProtectionChange = () => {
      if (heartbeatProtection() !== lastHeartbeatProtection) emitHeartbeat();
    };
    window.addEventListener(
      "input",
      (event) => {
        const target = event.target;
        if (target instanceof Element && (target.closest('[contenteditable="true"]') || target instanceof HTMLInputElement && target.type === "file")) {
          emitProtectionChange();
        }
      },
      true
    );
    window.addEventListener("chatpane:protection-change", emitProtectionChange);
    window.addEventListener(ERROR_BLOCK_EVENT, () => emitHeartbeat());
    emitHeartbeat();
    const processingActive = () => !systemSleeping && !document.hidden && navigator.onLine && rateLimitRemainingMs() <= 0 && isMessengerContentPath(location.pathname);
    const captureRecovery = async () => {
      const processing = sampleSyncProcessing(processingActive(), true);
      const snapshot = `age=${Math.round(nativeNow2())} ready=${document.readyState} visible=${!document.hidden} focused=${document.hasFocus()} nodes=${document.getElementsByTagName("*").length} articles=${document.querySelectorAll('[role="article"]').length} protected=${heartbeatProtection()} realtime=${realtimeStatus()} processing=${JSON.stringify(processing)}`;
      await Promise.race([
        invoke("plugin:event|emit", {
          event: "chatpane:diag",
          payload: { key: "recovery.snapshot", msg: snapshot }
        })?.catch?.(() => {
        }),
        new Promise((resolve) => nativeSetTimeout5(resolve, 500))
      ]);
    };
    window.__chatpaneCaptureRecovery = captureRecovery;
    let capturingRecovery = false;
    const recoveryHeld = () => window.__CHATPANE_SETTINGS__?.hold_failures && pendingReason !== "rate-limit-manual" && pendingReason !== "manual";
    const cancelRecoveredStuckReload = () => {
      if (pendingReason === "worker-stuck" && realtimeStatus() === "ok" && recoveryHealthy()) {
        clearPending();
      }
    };
    const maybeReload = async () => {
      timer2 = void 0;
      cancelRecoveredStuckReload();
      if (!pending || capturingRecovery) return;
      if (recoveryHeld()) {
        diag("recovery.held", `automatic ${pendingReason} recovery paused for investigation`);
        return;
      }
      if (systemSleeping || rateLimitRemainingMs() > 0 && pendingReason !== "rate-limit-manual") {
        clearPending();
        return;
      }
      if (heartbeatProtection()) {
        timer2 = setTimeout(maybeReload, 8e3);
        return;
      }
      if (!navigator.onLine) {
        timer2 = setTimeout(maybeReload, 8e3);
        return;
      }
      if (pendingReason === "rate-limit" && Date.now() >= rateLimitRetryGrantUntil) {
        timer2 = setTimeout(maybeReload, 8e3);
        emitHeartbeat(true);
        return;
      }
      diag("sync.refresh", `reloading Messenger view after ${pendingReason}`);
      const capturedReason = pendingReason;
      capturingRecovery = true;
      try {
        await captureRecovery();
      } catch (_) {
        diag("recovery.snapshot-failed", "could not capture page state before recovery");
      } finally {
        capturingRecovery = false;
      }
      cancelRecoveredStuckReload();
      if (!pending || capturedReason !== pendingReason) return;
      if (recoveryHeld()) {
        diag("recovery.held", `automatic ${pendingReason} recovery paused for investigation`);
        return;
      }
      if (heartbeatProtection() || systemSleeping || !navigator.onLine || rateLimitRemainingMs() > 0 && pendingReason !== "rate-limit-manual") {
        clearPending();
        return;
      }
      pending = false;
      if (reloadRequestedAt === void 0) {
        reloadRequestedAt = nativeNow2();
        unloadObserved = false;
        nativeSetTimeout5(() => {
          diag(
            "sync.reload-unfinished",
            `same document alive ${Math.round(nativeNow2() - (reloadRequestedAt ?? 0))}ms after reload; beforeunload=${unloadObserved} ready=${document.readyState} visible=${!document.hidden}`
          );
          reloadRequestedAt = void 0;
        }, 15e3);
      }
      location.reload();
    };
    window.addEventListener("chatpane:settings", () => {
      if (pending && timer2 === void 0 && !recoveryHeld()) {
        timer2 = setTimeout(maybeReload, 0);
      }
    });
    window.__chatpaneRateLimitRetry = (expectedId, expires) => {
      if (expectedId !== heartbeatId || !Number.isFinite(expires) || expires <= Date.now()) return;
      if (!pending || pendingReason !== "rate-limit") return;
      rateLimitRetryGrantUntil = expires;
      clearTimeout(timer2);
      maybeReload();
    };
    const schedule2 = (delay, reason) => {
      if (systemSleeping || rateLimitRemainingMs() > 0 && reason !== "rate-limit-manual") return;
      if (!canReplacePendingRefresh(pending ? pendingReason : null, reason)) return;
      pending = true;
      pendingReason = reason;
      clearTimeout(timer2);
      timer2 = setTimeout(maybeReload, delay);
      if (reason === "rate-limit-manual") {
        window.dispatchEvent(new CustomEvent(RATE_LIMIT_RETRY_STATE_EVENT, { detail: true }));
      }
    };
    const realtime = monitorRealtimeHealth({
      onHealthy: (source) => {
        realtimeRecovery.healthy(source, Date.now());
      },
      onStale: (source) => {
        realtimeRecovery.stale(source);
      },
      onUnknown: (source) => {
        realtimeRecovery.withdraw(source);
      },
      onWorkerChanged: () => silentRecovery.resetSettle()
    });
    recoveryHealthy = realtime.isRecoveryHealthy;
    const silentRecovery = createSilentRecovery({
      blocked: (manual) => !manual && !!window.__CHATPANE_SETTINGS__?.hold_failures || systemSleeping || !navigator.onLine || heartbeatProtection() || rateLimitRemainingMs() > 0 || !isMessengerContentPath(location.pathname) || onFacebookErrorPage(),
      needsRecovery: () => ["stale", "never"].includes(realtimeStatus()),
      // Refresh the account before consulting potentially stale transport evidence.
      isHealthy: () => realtime.isRecoveryHealthy() && realtimeStatus() === "ok",
      check: () => realtime.check(),
      reload: () => {
        if (!pending) schedule2(0, "worker-stuck");
      },
      cancelReload: () => {
        if (pending && pendingReason === "worker-stuck") clearPending();
      }
    });
    const noteLifecycle = () => {
      sampleSyncProcessing(processingActive());
      if (!systemSleeping && navigator.onLine && rateLimitRemainingMs() <= 0) realtime.check();
    };
    let lastNativePingAt = Number.NEGATIVE_INFINITY;
    const NATIVE_PING_FRESH_MS = 4e3;
    const HIDDEN_NATIVE_PING_FRESH_MS = 25e3;
    const emitTimerHeartbeat = () => {
      const hiddenHealthy = document.hidden && !systemSleeping && rateLimitRemainingMs() <= 0 && !pending && !silentRecoveryFailed && realtimeStatus() === "ok";
      const freshWindow = hiddenHealthy ? HIDDEN_NATIVE_PING_FRESH_MS : NATIVE_PING_FRESH_MS;
      if (Date.now() - lastNativePingAt < freshWindow) return;
      emitHeartbeat();
    };
    window.__chatpaneHeartbeat = (expectedId, pingId) => {
      if (expectedId !== heartbeatId) return;
      lastNativePingAt = Date.now();
      noteLifecycle();
      emitHeartbeat(false, pingId);
    };
    window.addEventListener("focus", noteLifecycle);
    window.addEventListener("blur", noteLifecycle);
    document.addEventListener("visibilitychange", () => {
      noteLifecycle();
      if (!document.hidden) emitHeartbeat();
    });
    window.addEventListener("online", noteLifecycle);
    window.addEventListener("offline", noteLifecycle);
    const powerState = new PowerStateTracker(performance.timeOrigin);
    window.addEventListener("chatpane:power-state", (event) => {
      const snapshot = event.detail;
      if (!snapshot || typeof snapshot.sleeping !== "boolean" || !Number.isSafeInteger(snapshot.resume_generation)) {
        return;
      }
      const resumed = powerState.update(snapshot);
      systemSleeping = snapshot.sleeping;
      sampleSyncProcessing(processingActive());
      if (systemSleeping) {
        silentRecovery.resetSettle();
        clearPending();
      } else if (resumed) {
        silentRecovery.resetSettle();
        noteLifecycle();
      }
    });
    window.__chatpaneOnNotification = noteLifecycle;
    window.addEventListener(RATE_LIMIT_RETRY_EVENT, () => schedule2(1e3, "rate-limit-manual"));
    window.addEventListener(SILENT_RECOVERY_RELOAD_EVENT, () => schedule2(0, "manual"));
    window.__chatpaneReloadWhenIdle = () => schedule2(0, "manual");
    window.addEventListener(SILENT_RECOVERY_EVENT, (event) => {
      silentRecoveryFailed = event.detail === true;
      emitHeartbeat();
    });
    let waitingForRateLimit = rateLimitRemainingMs() > 0;
    window.addEventListener(RATE_LIMIT_EVENT, (event) => {
      if (!hasRateLimitEpisode()) {
        if (event.detail === "recovered-here") {
          waitingForRateLimit = false;
          if (pending && pendingReason === "rate-limit") clearPending();
        }
        emitHeartbeat();
        return;
      }
      if (rateLimitRemainingMs() <= 0) return;
      rateLimitRetryGrantUntil = 0;
      waitingForRateLimit = true;
      clearPending();
      emitHeartbeat();
    });
    let lastHealthTickAt = Date.now();
    let replacementReported = false;
    setInterval(() => {
      const tickAt = Date.now();
      if (!isMac4 && (tickAt - lastHealthTickAt > REALTIME_UNOBSERVED_SETTLE_MS || tickAt < lastHealthTickAt)) {
        silentRecovery.resetSettle();
      }
      lastHealthTickAt = tickAt;
      sampleSyncProcessing(processingActive());
      if (systemSleeping || rateLimitRemainingMs() > 0) {
        emitTimerHeartbeat();
        return;
      }
      if (waitingForRateLimit && !window.__CHATPANE_SETTINGS__?.hold_failures) {
        waitingForRateLimit = false;
        window.dispatchEvent(new Event(RATE_LIMIT_EVENT));
        diag(
          "sync.rate-limit",
          "cooldown ended; scheduling one recovery attempt (access not yet confirmed)"
        );
        schedule2(1e3, "rate-limit");
      }
      realtime.check();
      silentRecovery.tick();
      if (workerReplacement.replaced() && !pending) {
        if (!replacementReported) {
          replacementReported = true;
          diag("sync.worker-replaced", "encrypted worker was replaced in this page; reloading");
        }
        schedule2(0, "worker-replaced");
      }
      emitTimerHeartbeat();
    }, 5e3);
  }

  // inject/src/messenger/lib/chat-gradient.ts
  var GRADIENT_VAR = "--chat-outgoing-message-background-gradient";
  var GRADIENT_HEIGHT_VAR = "--chatpane-grad-h";
  var BUBBLE_COLOUR = /^var\(--chat-outgoing-message-bubble-background-color[,)]/;
  var SINGLE_CLASS = /^\.[\w-]+$/;
  function collectBubbleClasses(rules, into) {
    for (let index = 0; index < rules.length; index++) {
      const rule = rules[index];
      if (!rule) continue;
      if (rule.cssRules && !rule.selectorText) {
        collectBubbleClasses(rule.cssRules, into);
        continue;
      }
      const selector = rule.selectorText ?? "";
      if (!SINGLE_CLASS.test(selector)) continue;
      const colour = rule.style?.getPropertyValue("background-color").replace(/\s/g, "") ?? "";
      if (BUBBLE_COLOUR.test(colour)) into.add(selector);
    }
  }
  function collectOverflowHiddenClasses(rules, into) {
    for (let index = 0; index < rules.length; index++) {
      const rule = rules[index];
      if (!rule) continue;
      if (rule.cssRules && !rule.selectorText) {
        collectOverflowHiddenClasses(rule.cssRules, into);
        continue;
      }
      const selector = rule.selectorText ?? "";
      if (!SINGLE_CLASS.test(selector)) continue;
      if (rule.style?.getPropertyValue("overflow-x").trim() === "hidden") into.x.add(selector);
      if (rule.style?.getPropertyValue("overflow-y").trim() === "hidden") into.y.add(selector);
    }
  }
  function chatGradientCss(bubbleClasses, overflowHiddenX = [], overflowHiddenY = []) {
    if (!bubbleClasses.length) return "";
    const chat = `html[data-chatpane-chats] [role="main"] [style*="${GRADIENT_VAR}"]`;
    const bubbleSelector = `:is(${bubbleClasses.join(", ")})`;
    const bubbles = `${chat} ${bubbleSelector}`;
    const height = `var(${GRADIENT_HEIGHT_VAR}, 100vh)`;
    const clip = overflowHiddenX.length && overflowHiddenY.length ? `  ${chat} [role="log"] [data-scope="messages_table"] :is(${overflowHiddenX.join(", ")}):is(${overflowHiddenY.join(", ")}):has(${bubbleSelector}) {
    overflow: clip !important;
  }
` : "";
    return `${bubbles} {
  background-image: var(${GRADIENT_VAR}) !important;
  background-size: 100% ${height} !important;
  background-position: 0% 50%;
}
@supports (animation-timeline: view()) {
  @keyframes chatpane-bubble-gradient {
    from {
      background-position: 0 calc(-1 * ${height});
    }
    to {
      background-position: 0 ${height};
    }
  }
${clip}  ${bubbles} {
    animation: chatpane-bubble-gradient linear both !important;
    animation-timeline: view() !important;
    animation-range: cover 0px cover calc(2 * ${height}) !important;
  }
}
:where(${chat}:is([style*="background-image: linear-gradient"], [style*="background-image:linear-gradient"])) {
  background-image: none !important;
}
`;
  }

  // inject/src/messenger/lib/layout-watch.ts
  var SETTLE_MS = 120;
  var ROUTE_RENDER_MS = 1e3;
  var MOUNT_SETTLE_MS = 250;
  var UNMOUNTED_FALLBACK_MS = 1e4;
  var listeners = /* @__PURE__ */ new Set();
  var main = null;
  var timer;
  var mountObserver = null;
  var siblingObserver = null;
  var resizeObserver = null;
  var fallback;
  var started = false;
  function schedule(delay = SETTLE_MS) {
    if (timer !== void 0) return;
    timer = setTimeout(run, delay);
  }
  function run() {
    timer = void 0;
    track();
    for (const listener of listeners) {
      try {
        listener();
      } catch (_) {
      }
    }
  }
  function track() {
    const next = document.querySelector('[role="main"]');
    if (next !== main) {
      if (main) resizeObserver?.unobserve(main);
      siblingObserver?.disconnect();
      main = next;
      if (main) {
        resizeObserver ?? (resizeObserver = new ResizeObserver(() => schedule()));
        resizeObserver.observe(main);
        if (main.parentElement) {
          siblingObserver ?? (siblingObserver = new MutationObserver(() => schedule()));
          siblingObserver.observe(main.parentElement, { childList: true });
        }
      }
    }
    const waiting = !main?.isConnected && !document.hidden && isMessengerContentPath(location.pathname);
    if (waiting && !mountObserver) {
      mountObserver = new MutationObserver(() => schedule(MOUNT_SETTLE_MS));
      mountObserver.observe(document.body ?? document.documentElement, {
        childList: true,
        subtree: true
      });
      fallback = setInterval(() => schedule(), UNMOUNTED_FALLBACK_MS);
    } else if (!waiting && mountObserver) {
      mountObserver.disconnect();
      mountObserver = null;
      clearInterval(fallback);
      fallback = void 0;
    }
  }
  function start() {
    started = true;
    for (const method2 of ["pushState", "replaceState"]) {
      const original = history[method2];
      history[method2] = function(...args) {
        const result = original.apply(this, args);
        onRoute();
        return result;
      };
    }
    window.addEventListener("popstate", onRoute);
    window.addEventListener("resize", () => schedule(), { passive: true });
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) schedule(50);
      else track();
    });
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", () => schedule(), { once: true });
    }
    schedule();
  }
  function onRoute() {
    schedule();
    setTimeout(() => schedule(), ROUTE_RENDER_MS);
  }
  function onLayoutChange(listener) {
    listeners.add(listener);
    if (!started) start();
  }

  // inject/src/messenger/features/chat-gradient.ts
  var GRADIENT_CHAT_MS = 1e3;
  var DISCOVERY_FALLBACK_MS = 1e4;
  var SETTLED_TICKS = 5;
  var READY_ATTR = "data-chatpane-bubble-gradients";
  function findScrollport(gradientHost) {
    const log = gradientHost.querySelector('[role="log"]');
    if (!log) return null;
    const row = log.querySelector('[data-scope="messages_table"]');
    for (let el = row?.parentElement ?? null; el && el !== gradientHost; el = el.parentElement) {
      const oy = getComputedStyle(el).overflowY;
      if (oy === "auto" || oy === "scroll") return { el, resolved: true };
    }
    const logOy = getComputedStyle(log).overflowY;
    return { el: log, resolved: logOy === "auto" || logOy === "scroll" };
  }
  function initChatGradient() {
    const style = document.createElement("style");
    style.id = "chatpane-chat-gradient";
    const classes = /* @__PURE__ */ new Set();
    const overflowHidden = { x: /* @__PURE__ */ new Set(), y: /* @__PURE__ */ new Set() };
    const rulesRead = /* @__PURE__ */ new WeakMap();
    const supportsViewTimeline = typeof CSS !== "undefined" && typeof CSS.supports === "function" && CSS.supports("animation-timeline", "view()");
    const readSheets = () => {
      for (const sheet of document.styleSheets) {
        let rules;
        try {
          rules = sheet.cssRules;
        } catch (_) {
          continue;
        }
        if (rulesRead.get(sheet) === rules.length) continue;
        rulesRead.set(sheet, rules.length);
        collectBubbleClasses(rules, classes);
        collectOverflowHiddenClasses(rules, overflowHidden);
      }
    };
    let appliedBubbles = 0;
    let appliedOverflowX = 0;
    let appliedOverflowY = 0;
    let quietTicks = 0;
    let host = null;
    let observedScroller = null;
    let scrollerResolved = false;
    let appliedHeight = 0;
    const updateScrollportHeight = () => {
      if (!observedScroller?.isConnected) return;
      const height = observedScroller.clientHeight;
      if (height > 0 && height !== appliedHeight) {
        appliedHeight = height;
        document.documentElement.style.setProperty(GRADIENT_HEIGHT_VAR, `${height}px`);
      }
    };
    const scrollportObserver = supportsViewTimeline && typeof ResizeObserver === "function" ? new ResizeObserver(updateScrollportHeight) : null;
    const syncScrollport = () => {
      if (!supportsViewTimeline || !host) return;
      if (observedScroller?.isConnected && scrollerResolved && host.contains(observedScroller)) {
        return;
      }
      const found = findScrollport(host);
      if (!found) return;
      if (observedScroller !== found.el) {
        scrollportObserver?.disconnect();
        observedScroller = found.el;
        scrollportObserver?.observe(found.el);
      }
      scrollerResolved = found.resolved;
      updateScrollportHeight();
    };
    const gradientChatOpen = () => {
      if (!host?.isConnected || !host.getAttribute("style")?.includes(GRADIENT_VAR)) {
        host = document.querySelector(`[role="main"] [style*="${GRADIENT_VAR}"]`);
      }
      return host !== null;
    };
    const check = () => {
      if (document.hidden) return;
      if (!gradientChatOpen()) {
        quietTicks += 1;
        return;
      }
      syncScrollport();
      readSheets();
      if (!classes.size || classes.size === appliedBubbles && overflowHidden.x.size === appliedOverflowX && overflowHidden.y.size === appliedOverflowY) {
        quietTicks += 1;
        return;
      }
      appliedBubbles = classes.size;
      appliedOverflowX = overflowHidden.x.size;
      appliedOverflowY = overflowHidden.y.size;
      quietTicks = 0;
      style.textContent = chatGradientCss([...classes], [...overflowHidden.x], [...overflowHidden.y]);
      if (!style.isConnected) document.documentElement.append(style);
      document.documentElement.setAttribute(READY_ATTR, "");
    };
    let timer2;
    const stopTimer = () => {
      if (timer2 === void 0) return;
      clearTimeout(timer2);
      timer2 = void 0;
    };
    const needsScrollport = () => supportsViewTimeline && host !== null && (!observedScroller?.isConnected || !scrollerResolved || !host.contains(observedScroller));
    const scheduleNext = () => {
      if (document.hidden) return;
      if (quietTicks < SETTLED_TICKS) {
        timer2 = setTimeout(tick, GRADIENT_CHAT_MS);
      } else if (appliedBubbles === 0 || needsScrollport()) {
        timer2 = setTimeout(tick, DISCOVERY_FALLBACK_MS);
      }
    };
    const tick = () => {
      timer2 = void 0;
      check();
      scheduleNext();
    };
    const restartBurst = () => {
      stopTimer();
      if (document.hidden) return;
      quietTicks = 0;
      check();
      scheduleNext();
    };
    if (!document.hidden) {
      timer2 = setTimeout(tick, GRADIENT_CHAT_MS);
    }
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) {
        stopTimer();
        return;
      }
      if (appliedBubbles === 0 || needsScrollport() || quietTicks < SETTLED_TICKS) {
        restartBurst();
      }
    });
    onLayoutChange(() => {
      host = null;
      restartBurst();
    });
  }

  // inject/src/messenger/lib/composer-focus.ts
  var EXPLICIT_ACTION_HOLD_MS = 2e3;
  var explicitActionAt = Number.NEGATIVE_INFINITY;
  function noteExplicitAction(now = performance.now()) {
    explicitActionAt = now;
  }
  function explicitActionRecent(now = performance.now()) {
    return now - explicitActionAt < EXPLICIT_ACTION_HOLD_MS;
  }
  function shouldFocusComposerOnReturn(state3) {
    return state3.enabled && state3.threadOpen && !state3.dialogOpen && state3.focus !== "elsewhere";
  }

  // inject/src/messenger/lib/messenger-surface.ts
  var FACEBOOK_HOST_RE = /(^|\.)facebook\.com$/i;
  var MESSENGER_HOST_RE = /(^|\.)messenger\.com$/i;
  var MESSENGER_MEDIA_PATH_RE = /^\/messenger_media(?:\/|$)/;
  var AUTH_PATH_RE = /^\/(?:login(?:\.php)?|checkpoint|two_step_verification|two_factor|auth_platform|authentication|recover|confirmemail|device-based|reg|r\.php)(?:\/|$)/i;
  function isMessengerSurfacePath(pathname) {
    return isMessengerContentPath(pathname) || MESSENGER_MEDIA_PATH_RE.test(pathname);
  }
  function isAuthenticatedMessengerRoute(hostname, pathname, cookie) {
    if (FACEBOOK_HOST_RE.test(hostname)) {
      return accountId(cookie) !== null && isMessengerSurfacePath(pathname);
    }
    if (MESSENGER_HOST_RE.test(hostname)) {
      return accountId(cookie) !== null && (pathname === "/" || isMessengerSurfacePath(pathname)) && !AUTH_PATH_RE.test(pathname);
    }
    return !AUTH_PATH_RE.test(pathname);
  }
  function hasLoginForm() {
    return typeof document !== "undefined" && !!document.querySelector('input[name="email"]') && !!document.querySelector('input[name="pass"]');
  }
  function isMessengerSurfaceReady() {
    if (typeof location === "undefined" || typeof document === "undefined") return false;
    return isAuthenticatedMessengerRoute(location.hostname, location.pathname, document.cookie) && !hasLoginForm();
  }
  var routeListeners = /* @__PURE__ */ new Set();
  var historyPatched = false;
  function notifyRouteChange(kind) {
    for (const listener of [...routeListeners]) listener(kind);
  }
  function ensureHistoryPatched() {
    if (historyPatched || typeof history === "undefined" || typeof window === "undefined") return;
    historyPatched = true;
    const pushState = history.pushState.bind(history);
    history.pushState = (...args) => {
      pushState(...args);
      notifyRouteChange("push");
    };
    const replaceState = history.replaceState.bind(history);
    history.replaceState = (...args) => {
      replaceState(...args);
      notifyRouteChange("replace");
    };
    window.addEventListener("popstate", () => notifyRouteChange("popstate"));
  }
  function onRouteChange(listener) {
    ensureHistoryPatched();
    routeListeners.add(listener);
    return () => {
      routeListeners.delete(listener);
    };
  }
  var readyWaiters = [];
  var listeningForReady = false;
  var unsubReadyRoute = null;
  var formGoneObserver = null;
  function stopWaitingForReady() {
    listeningForReady = false;
    unsubReadyRoute?.();
    unsubReadyRoute = null;
    formGoneObserver?.disconnect();
    formGoneObserver = null;
    if (typeof document !== "undefined") {
      document.removeEventListener("DOMContentLoaded", checkMessengerReady);
      document.removeEventListener("visibilitychange", checkMessengerReady);
    }
    if (typeof window !== "undefined") {
      window.removeEventListener("load", checkMessengerReady);
      window.removeEventListener("pageshow", checkMessengerReady);
      window.removeEventListener("focus", checkMessengerReady);
      window.removeEventListener("chatpane:settings", checkMessengerReady);
    }
  }
  function checkMessengerReady() {
    if (!readyWaiters.length) {
      stopWaitingForReady();
      return;
    }
    if (!isAuthenticatedMessengerRoute(location.hostname, location.pathname, document.cookie)) {
      formGoneObserver?.disconnect();
      formGoneObserver = null;
      return;
    }
    if (hasLoginForm()) {
      if (!formGoneObserver && typeof MutationObserver !== "undefined") {
        formGoneObserver = new MutationObserver(checkMessengerReady);
        formGoneObserver.observe(document.documentElement, { childList: true, subtree: true });
      }
      return;
    }
    stopWaitingForReady();
    const callbacks = readyWaiters.splice(0);
    for (const run2 of callbacks) run2();
  }
  function whenMessengerReady(start2) {
    if (isMessengerSurfaceReady()) {
      start2();
      return;
    }
    readyWaiters.push(start2);
    if (listeningForReady) return;
    listeningForReady = true;
    unsubReadyRoute = onRouteChange(checkMessengerReady);
    if (typeof document !== "undefined") {
      if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", checkMessengerReady);
      }
      document.addEventListener("visibilitychange", checkMessengerReady);
    }
    if (typeof window !== "undefined") {
      window.addEventListener("load", checkMessengerReady);
      window.addEventListener("pageshow", checkMessengerReady);
      window.addEventListener("focus", checkMessengerReady);
      window.addEventListener("chatpane:settings", checkMessengerReady);
    }
    if (isAuthenticatedMessengerRoute(location.hostname, location.pathname, document.cookie)) {
      checkMessengerReady();
    }
  }

  // inject/src/messenger/features/composer-focus.ts
  var SETTLE_MS2 = 250;
  var OPEN_WAIT_MS = 3e3;
  var SETTLE_AFTER_OPEN_MS = 2500;
  var AFTER_LOAD_MS = 1e3;
  var COMPOSER_SELECTOR2 = '[role="main"] [contenteditable="true"][role="textbox"]';
  var PENDING_COMPOSER_SELECTOR = '[role="main"] [role="textbox"], [role="main"] [contenteditable]';
  var VISIBILITY_ATTRS = ["hidden", "aria-hidden", "style", "class", "inert"];
  var READINESS_ATTRS = ["role", "contenteditable"];
  function sameElements(a, b) {
    if (a.size !== b.size) return false;
    for (const el of a) if (!b.has(el)) return false;
    return true;
  }
  function isChatListRow(link) {
    return !!link.closest('[role="grid"], [role="navigation"]') && !!threadIdFromHref(link.getAttribute("href")) && isShown(link);
  }
  function currentFocus() {
    const active = document.activeElement;
    if (!active || active === document.body || active === document.documentElement) {
      return "nothing";
    }
    const link = active.closest("a");
    return link && isChatListRow(link) ? "chat-list" : "elsewhere";
  }
  function hasShownDialog() {
    for (const dialog of document.querySelectorAll('[role="dialog"]')) {
      if (isShown(dialog)) return true;
    }
    return false;
  }
  function returnState(focus = currentFocus()) {
    return {
      enabled: window.__CHATPANE_SETTINGS__?.focus_composer_on_return !== false,
      threadOpen: !!threadIdFromHref(location.pathname),
      dialogOpen: hasShownDialog(),
      focus
    };
  }
  function initComposerFocus() {
    whenMessengerReady(startComposerFocus);
  }
  function startComposerFocus() {
    let loadedAt = document.readyState === "complete" ? 0 : null;
    let stopActiveWatch = null;
    window.addEventListener(
      "load",
      () => {
        loadedAt = performance.now();
      },
      { once: true }
    );
    const settled = () => loadedAt !== null && performance.now() - loadedAt >= AFTER_LOAD_MS;
    window.addEventListener("focus", (event) => {
      if (event.target !== window) return;
      const path = location.pathname;
      setTimeout(() => {
        if (!settled() || explicitActionRecent() || location.pathname !== path) return;
        if (shouldFocusComposerOnReturn(returnState())) focusComposer();
      }, SETTLE_MS2);
    });
    document.addEventListener(
      "click",
      (event) => {
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey) return;
        const link = event.target?.closest?.("a[href]");
        if (!link || link.closest('[role="main"]')) return;
        const target = threadIdFromHref(link.getAttribute("href"));
        if (!target) return;
        stopActiveWatch?.();
        const startedAt = performance.now();
        let readyAt = null;
        const log = () => document.querySelector('[role="main"] [role="log"]');
        const staleLog = threadIdFromHref(location.pathname) === target ? null : log();
        let cancelled = false;
        let frame = 0;
        let waitTimer = 0;
        let settleTimer = 0;
        let observedRoot = null;
        let observer = null;
        let attrObserver = null;
        let observedAttrTargets = /* @__PURE__ */ new Set();
        let resizeObserver2 = null;
        let observedResizeTargets = /* @__PURE__ */ new Set();
        let unsubRoute = null;
        const cancel = (e) => {
          if (e instanceof KeyboardEvent && !/^(Tab|Arrow|Escape|Page|Home|End)/.test(e.key)) return;
          stop();
        };
        const scheduleCheck = () => {
          if (cancelled || frame) return;
          frame = requestAnimationFrame(check);
        };
        const onRoute2 = () => {
          if (cancelled) return;
          if (readyAt !== null && threadIdFromHref(location.pathname) !== target) {
            stop();
            return;
          }
          scheduleCheck();
        };
        const onFocusIn = () => {
          if (cancelled) return;
          if (readyAt !== null && composerFocused()) return;
          scheduleCheck();
        };
        const onFocusOut = (e) => {
          if (cancelled || readyAt === null) return;
          if (e.relatedTarget instanceof Element && e.relatedTarget.matches(COMPOSER_SELECTOR2))
            return;
          scheduleCheck();
        };
        const disconnectPendingWatch = () => {
          observer?.disconnect();
          observer = null;
          observedRoot = null;
          attrObserver?.disconnect();
          attrObserver = null;
          observedAttrTargets = /* @__PURE__ */ new Set();
          resizeObserver2?.disconnect();
          resizeObserver2 = null;
          observedResizeTargets = /* @__PURE__ */ new Set();
          if (waitTimer) {
            clearTimeout(waitTimer);
            waitTimer = 0;
          }
        };
        const stop = () => {
          if (cancelled) return;
          cancelled = true;
          removeEventListener("pointerdown", cancel, true);
          removeEventListener("keydown", cancel, true);
          document.removeEventListener("focusin", onFocusIn, true);
          document.removeEventListener("focusout", onFocusOut, true);
          unsubRoute?.();
          unsubRoute = null;
          disconnectPendingWatch();
          if (frame) {
            cancelAnimationFrame(frame);
            frame = 0;
          }
          if (settleTimer) {
            clearTimeout(settleTimer);
            settleTimer = 0;
          }
          if (stopActiveWatch === stop) stopActiveWatch = null;
        };
        stopActiveWatch = stop;
        const observePending = () => {
          const nextRoot = document.body ?? document.documentElement;
          if (nextRoot && nextRoot !== observedRoot) {
            observer?.disconnect();
            observedRoot = nextRoot;
            observer = new MutationObserver(scheduleCheck);
            observer.observe(nextRoot, {
              childList: true,
              subtree: true,
              attributes: true,
              attributeFilter: READINESS_ATTRS
            });
          }
          const main3 = document.querySelector('[role="main"]');
          const nextAttrTargets = /* @__PURE__ */ new Set();
          const addAncestors = (start2) => {
            for (let node = start2; node && node !== document.documentElement; node = node.parentElement) {
              nextAttrTargets.add(node);
              if (node === document.body) break;
            }
          };
          addAncestors(main3);
          addAncestors(log());
          const nextResizeTargets = /* @__PURE__ */ new Set();
          for (const candidate of document.querySelectorAll(PENDING_COMPOSER_SELECTOR)) {
            addAncestors(candidate);
            nextResizeTargets.add(candidate);
          }
          if (!sameElements(nextAttrTargets, observedAttrTargets)) {
            attrObserver?.disconnect();
            if (nextAttrTargets.size) {
              attrObserver ?? (attrObserver = new MutationObserver(scheduleCheck));
              for (const el of nextAttrTargets) {
                attrObserver.observe(el, {
                  attributes: true,
                  attributeFilter: VISIBILITY_ATTRS
                });
              }
            }
            observedAttrTargets = nextAttrTargets;
          }
          if (typeof ResizeObserver !== "undefined") {
            for (const el of observedResizeTargets) {
              if (!nextResizeTargets.has(el)) resizeObserver2?.unobserve(el);
            }
            if (nextResizeTargets.size) {
              resizeObserver2 ?? (resizeObserver2 = new ResizeObserver(scheduleCheck));
              for (const el of nextResizeTargets) {
                if (!observedResizeTargets.has(el)) resizeObserver2.observe(el);
              }
            }
            observedResizeTargets = nextResizeTargets;
          }
        };
        const watchFocusedEditor = () => {
          disconnectPendingWatch();
          const editor = document.activeElement;
          if (!editor) return;
          observer = new MutationObserver(() => {
            if (!editor.isConnected) scheduleCheck();
          });
          for (let parent = editor.parentElement; parent; parent = parent.parentElement) {
            observer.observe(parent, { childList: true });
          }
        };
        const check = () => {
          frame = 0;
          const now = performance.now();
          if (cancelled || explicitActionRecent()) return stop();
          if (readyAt === null) {
            if (now - startedAt > OPEN_WAIT_MS) return stop();
          } else if (now - readyAt >= SETTLE_AFTER_OPEN_MS) {
            return stop();
          }
          if (readyAt === null || !composerFocused()) observePending();
          const current2 = log();
          if (threadIdFromHref(location.pathname) !== target || !current2 || current2 === staleLog || !focusComposerReady()) {
            if (readyAt !== null && threadIdFromHref(location.pathname) !== target) return stop();
            return;
          }
          if (readyAt === null) {
            readyAt = now;
            settleTimer = setTimeout(stop, SETTLE_AFTER_OPEN_MS);
          }
          if (composerFocused()) {
            watchFocusedEditor();
            return;
          }
          const active = document.activeElement;
          const incidental = link.contains(active) || !!active?.matches(":is(h1, h2)");
          const focus = incidental ? "nothing" : currentFocus();
          const state3 = returnState(focus);
          if (shouldFocusComposerOnReturn(state3)) {
            focusComposer();
            if (composerFocused()) watchFocusedEditor();
          } else if (focus === "elsewhere") {
            stop();
          }
        };
        addEventListener("pointerdown", cancel, true);
        addEventListener("keydown", cancel, true);
        document.addEventListener("focusin", onFocusIn, true);
        document.addEventListener("focusout", onFocusOut, true);
        unsubRoute = onRouteChange(onRoute2);
        waitTimer = setTimeout(stop, OPEN_WAIT_MS);
        observePending();
        scheduleCheck();
      },
      true
    );
  }
  function composerFocused() {
    return !!document.activeElement?.matches(COMPOSER_SELECTOR2);
  }
  function focusComposerReady() {
    for (const el of document.querySelectorAll(COMPOSER_SELECTOR2)) {
      if (isShown(el) && !el.closest("[inert]")) return true;
    }
    return false;
  }

  // inject/src/messenger/lib/composer-keys.ts
  function shouldKeepEnterInComposer(state3) {
    if (state3.key !== "Enter") return false;
    if (state3.isComposing || state3.compositionActive || state3.keyCode === 229) return true;
    return state3.requireAccelerator && !state3.acceleratorPressed && !state3.shiftKey;
  }
  function replyParts(bar) {
    const title = bar?.querySelector("h3")?.parentElement;
    const text2 = title?.parentElement;
    return title && text2 && title !== bar && text2 !== bar ? { title, text: text2 } : null;
  }
  var VOICE_CLIP_CANCEL_ICON = "M8 .5a7.5 7.5 0 1 0 0 15 7.5 7.5 0 0 0 0-15zm2.78 4.72";
  var isVoiceClipCancelIcon = (path) => !!path?.startsWith(VOICE_CLIP_CANCEL_ICON);

  // inject/src/messenger/lib/emoji-images.ts
  var FACEBOOK_EMOJI_PATH = "/images/emoji.php/";
  var isFacebookEmojiImage = (value) => typeof value === "string" && value.includes(FACEBOOK_EMOJI_PATH);
  function shouldUseAsyncImageDecoding(value) {
    if (typeof value !== "string") return false;
    const normalized = value.trim().replace(/[\t\r\n]/g, "");
    return normalized !== "" && !/^data:/i.test(normalized);
  }
  function hasImageArea(rect) {
    return rect.right > rect.left && rect.bottom > rect.top;
  }
  function intersectsImageClip(rect, clip) {
    return !(rect.bottom < clip.top || rect.top > clip.bottom || rect.right < clip.left || rect.left > clip.right);
  }
  function intersectImageClips(left, right) {
    return {
      top: Math.max(left.top, right.top),
      right: Math.min(left.right, right.right),
      bottom: Math.min(left.bottom, right.bottom),
      left: Math.max(left.left, right.left)
    };
  }
  function expandedImageClip(rect, margin) {
    return {
      top: rect.top - margin,
      right: rect.right + margin,
      bottom: rect.bottom + margin,
      left: rect.left - margin
    };
  }

  // inject/src/messenger/lib/media-viewer.ts
  var MEDIA_VIEWER_ATTR = "data-chatpane-media-viewer";
  var DIALOG = '[role="dialog"]';
  var SURFACE = '[role="main"]';
  var HIDDEN = '[hidden], [aria-hidden="true"], [inert]';
  function isMediaViewerShape(shape) {
    if (shape.excluded || !shape.overlay || !shape.hasMedia) return false;
    if (!shape.hasDownload && !shape.hasVideoControls) return false;
    return coversViewport(shape.rect, shape.viewport);
  }
  function coversViewport(rect, viewport) {
    const visible = intersectImageClips(rect, viewport);
    const width2 = viewport.right - viewport.left;
    const height = viewport.bottom - viewport.top;
    return width2 > 0 && height > 0 && visible.right - visible.left >= width2 * 0.75 && visible.bottom - visible.top >= height * 0.7;
  }
  function isRendered(element2) {
    const rect = element2.getBoundingClientRect();
    return getComputedStyle(element2).visibility === "visible" && rect.width > 0 && rect.height > 0;
  }
  function isVisible(element2) {
    return !element2.closest(HIDDEN) && isRendered(element2);
  }
  function mediaViewerCandidates(surface) {
    const candidates = new Set(document.querySelectorAll(DIALOG));
    const hidden = surface?.closest(HIDDEN);
    for (const layer of hidden?.parentElement?.children ?? []) {
      if (layer !== hidden && layer instanceof HTMLElement) candidates.add(layer);
    }
    return candidates;
  }
  function ownsViewerElement(viewer, element2) {
    return (element2.closest(DIALOG) ?? viewer) === viewer;
  }
  function isMediaViewer(candidate, surface) {
    if (!isVisible(candidate)) return false;
    const viewport = { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
    const rect = candidate.getBoundingClientRect();
    if (!coversViewport(rect, viewport)) return false;
    let overlay = !(surface && isVisible(surface)) || candidate.getAttribute("aria-modal") === "true";
    let excluded = !!candidate.closest("[data-chatpane-shortcuts-overlay]");
    for (let ancestor = candidate; ancestor; ancestor = ancestor.parentElement) {
      const position = getComputedStyle(ancestor).position;
      if (position === "fixed" || position === "absolute") overlay = true;
    }
    const owns = (element2) => ownsViewerElement(candidate, element2);
    const shows = (element2) => owns(element2) && isRendered(element2);
    excluded || (excluded = [
      ...candidate.querySelectorAll('[role="navigation"], [contenteditable="true"]')
    ].some(owns));
    if (excluded || !overlay) return false;
    const media = [
      ...candidate.querySelectorAll("img, video")
    ].filter((element2) => {
      if (!shows(element2)) return false;
      const bounds = element2.getBoundingClientRect();
      const visible = intersectImageClips(intersectImageClips(bounds, rect), viewport);
      const width2 = (visible.right - visible.left) / Math.min(rect.width, viewport.right);
      const height = (visible.bottom - visible.top) / Math.min(rect.height, viewport.bottom);
      return width2 > 0 && height > 0 && (width2 >= 0.15 && height >= 0.15 || width2 >= 0.5 || height >= 0.5);
    });
    return isMediaViewerShape({
      rect,
      viewport,
      overlay,
      excluded,
      hasMedia: media.length > 0,
      hasDownload: [...candidate.querySelectorAll("a[download]")].some(shows),
      hasVideoControls: media.some(
        (element2) => element2 instanceof HTMLVideoElement && element2.controls
      )
    });
  }

  // inject/src/messenger/lib/media-zoom.ts
  var MIN_SCALE = 1;
  var MAX_SCALE = 8;
  function wheelZoomFactor({ deltaY, deltaMode, ctrlKey, ctrlKeyHeld }) {
    const pixels = deltaY * (deltaMode === 1 ? 40 : deltaMode === 2 ? 800 : 1);
    if (ctrlKey && !ctrlKeyHeld && Math.abs(pixels) < 50) return Math.exp(-pixels / 100);
    return 2 ** (-Math.min(Math.max(pixels, -120), 120) * 2e-3);
  }
  function zoomAround(state3, scale, x, y, rect) {
    const next = Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale));
    if (next <= MIN_SCALE) return { scale: MIN_SCALE, tx: 0, ty: 0 };
    const k = next / state3.scale;
    return {
      scale: next,
      tx: state3.tx + (x - (rect.left + rect.width / 2)) * (1 - k),
      ty: state3.ty + (y - (rect.top + rect.height / 2)) * (1 - k)
    };
  }

  // inject/src/messenger/features/media-viewer.ts
  var zoomActive = false;
  var isMediaZoomActive = () => zoomActive;
  function initMediaViewer() {
    const PAN = 40;
    let target = null;
    let targetCssText = "";
    let targetTabIndex = null;
    let previousFocus = null;
    let scale = 1;
    let tx = 0;
    let ty = 0;
    let active = false;
    let dragging = false;
    let sx = 0;
    let sy = 0;
    let stx = 0;
    let sty = 0;
    let ctrlKeyHeld = false;
    let pinching = false;
    let pinchFrom = 1;
    function pickTarget(target2) {
      if (!(target2 instanceof Element)) return null;
      const t2 = target2;
      const video = t2.closest("video") || t2.closest("div")?.querySelector("video");
      if (video) return video;
      const img = t2.closest("img[alt]");
      if (!img) return null;
      const src = img.currentSrc || img.src || "";
      if (src.startsWith("data:") || src.includes("stp=dst-png_s")) return null;
      return img;
    }
    function render(animated = true) {
      if (!target) return;
      const reset = scale === 1 && tx === 0 && ty === 0;
      target.style.transition = !animated || dragging ? "none" : "transform .15s cubic-bezier(0,0,.2,1)";
      target.style.transformOrigin = "center center";
      target.style.zIndex = reset ? "" : "1000";
      target.style.maxWidth = reset ? "" : "none";
      target.style.maxHeight = reset ? "" : "none";
      target.style.transform = reset ? "" : `translate(${tx}px,${ty}px) scale(${scale})`;
      target.style.cursor = reset ? "zoom-in" : dragging ? "grabbing" : "grab";
    }
    function zoomTo(next, x, y, animated = true) {
      if (!target) return;
      ({ scale, tx, ty } = zoomAround({ scale, tx, ty }, next, x, y, target.getBoundingClientRect()));
      render(animated);
    }
    function exit() {
      if (!active) return;
      active = false;
      zoomActive = false;
      pinching = false;
      handlers.forEach(([t2, f, o]) => {
        document.removeEventListener(t2, f, o);
      });
      const closedTarget = target;
      if (closedTarget) {
        closedTarget.style.cssText = targetCssText;
        if (targetTabIndex === null) closedTarget.removeAttribute("tabindex");
        else closedTarget.setAttribute("tabindex", targetTabIndex);
      }
      target = null;
      targetCssText = "";
      targetTabIndex = null;
      scale = 1;
      tx = 0;
      ty = 0;
      dragging = false;
      previousFocus?.focus({ preventScroll: true });
      previousFocus = null;
    }
    const onWheel = (e) => {
      if (!target) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (pinching) return;
      const factor = wheelZoomFactor({
        deltaY: e.deltaY,
        deltaMode: e.deltaMode,
        ctrlKey: e.ctrlKey,
        ctrlKeyHeld
      });
      zoomTo(scale * factor, e.clientX, e.clientY, !e.ctrlKey && Math.abs(e.deltaY) >= 50);
    };
    const onDown = (e) => {
      if (e.button !== 0 || scale <= 1 || !target?.contains(e.target)) return;
      dragging = true;
      sx = e.clientX;
      sy = e.clientY;
      stx = tx;
      sty = ty;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    const onMove = (e) => {
      ctrlKeyHeld = e.ctrlKey;
      if (!dragging) return;
      tx = stx + (e.clientX - sx);
      ty = sty + (e.clientY - sy);
      render();
    };
    const onUp = () => {
      dragging = false;
      render();
    };
    const onKeyUp = (e) => {
      ctrlKeyHeld = e.ctrlKey;
    };
    const onKey = (e) => {
      ctrlKeyHeld = e.ctrlKey;
      if (e.key === "Escape") return exit();
      if (e.key === "Tab") {
        e.preventDefault();
        e.stopImmediatePropagation();
        target?.focus({ preventScroll: true });
        return;
      }
      const d = {
        ArrowLeft: [PAN, 0],
        ArrowRight: [-PAN, 0],
        ArrowUp: [0, PAN],
        ArrowDown: [0, -PAN]
      }[e.key];
      if (d && scale > 1) {
        e.preventDefault();
        e.stopImmediatePropagation();
        tx += d[0];
        ty += d[1];
        render();
      }
    };
    const onClick = (e) => {
      if (active && target && !target.contains(e.target)) exit();
    };
    const handlers = [
      ["wheel", onWheel, { passive: false, capture: true }],
      ["mousedown", onDown, { capture: true }],
      ["mousemove", onMove, { capture: true }],
      ["mouseup", onUp, { capture: true }],
      ["keydown", onKey, { capture: true }],
      ["keyup", onKeyUp, { capture: true, passive: true }],
      ["click", onClick, { capture: true }]
    ];
    function enter(t2) {
      active = true;
      zoomActive = true;
      target = t2;
      targetCssText = t2.style.cssText;
      targetTabIndex = t2.getAttribute("tabindex");
      previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      t2.setAttribute("tabindex", "-1");
      scale = 1;
      tx = 0;
      ty = 0;
      t2.focus({ preventScroll: true });
      handlers.forEach(([type, f, o]) => {
        document.addEventListener(type, f, o);
      });
    }
    document.addEventListener(
      "dblclick",
      (e) => {
        const t2 = pickTarget(e.target);
        if (!t2) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        if (active) return exit();
        enter(t2);
        zoomTo(2, e.clientX, e.clientY, false);
      },
      { capture: true }
    );
    document.addEventListener(
      "gesturestart",
      (event) => {
        const e = event;
        if (!active) {
          const t2 = pickTarget(e.target);
          if (!t2) return;
          enter(t2);
        }
        e.preventDefault();
        pinching = true;
        pinchFrom = scale;
      },
      { capture: true }
    );
    document.addEventListener(
      "gesturechange",
      (event) => {
        if (!pinching) return;
        const e = event;
        e.preventDefault();
        zoomTo(pinchFrom * e.scale, e.clientX, e.clientY, false);
      },
      { capture: true }
    );
    document.addEventListener(
      "gestureend",
      (event) => {
        if (!pinching) return;
        event.preventDefault();
        pinching = false;
        if (scale <= MIN_SCALE) exit();
      },
      { capture: true }
    );
  }

  // inject/src/messenger/features/composer-keys.ts
  var isMac = /mac/i.test(navigator.platform) || /mac/i.test(navigator.userAgent);
  var composerSelector = '[contenteditable="true"][role="textbox"], [contenteditable="true"][data-lexical-editor="true"], textarea';
  function isComposerTarget(target) {
    if (!(target instanceof Element)) return false;
    const editor = target.closest(composerSelector);
    return !!editor?.closest('[role="main"]');
  }
  var overlaySelector = '[role="dialog"], [role="menu"], [role="listbox"]';
  var textboxSelector = '[role="main"] [role="textbox"][contenteditable="true"]';
  function composerRegion2(box) {
    const region = box.closest('[role="region"]');
    return region && box.closest('[role="main"]')?.contains(region) && !region.querySelector('[role="log"]') ? region : null;
  }
  function keepComposerFocus(box, from, picker = false) {
    const guard = new AbortController();
    const stop = () => guard.abort();
    const options = { capture: true, signal: guard.signal };
    window.addEventListener("pointerdown", stop, options);
    window.addEventListener("keydown", stop, options);
    const timer2 = setTimeout(stop, picker ? 400 : 100);
    guard.signal.addEventListener("abort", () => clearTimeout(timer2));
    const restore2 = () => {
      if (guard.signal.aborted) return;
      if (!box.isConnected || !isShown(box)) return stop();
      if (picker && (from.getAttribute("aria-expanded") === "true" && from.isConnected || firstShown(overlaySelector))) {
        requestAnimationFrame(restore2);
        return;
      }
      const active = document.activeElement;
      if (active && !box.contains(active) && active !== document.body && active !== document.documentElement && !from.contains(active) && isShown(active) && !active.matches(
        '[role="main"] :is([role="log"], [role="grid"], [role="row"], [role="gridcell"], [data-scope="messages_table"])'
      )) {
        return stop();
      }
      if (!box.contains(active)) box.focus({ preventScroll: true });
      if (picker) {
        window.addEventListener(
          "focusin",
          (event) => {
            if (event.target === from && !firstShown(overlaySelector) && box.isConnected) {
              box.focus({ preventScroll: true });
            }
            stop();
          },
          options
        );
      } else stop();
    };
    requestAnimationFrame(restore2);
  }
  function voiceClipCancelButton() {
    return [...document.querySelectorAll('[role="main"] [role="button"]')].find(
      (button) => isVoiceClipCancelIcon(button.querySelector("svg path")?.getAttribute("d")) && isShown(button)
    );
  }
  function replyCancelButton(bar) {
    const reply = replyParts(bar);
    if (!bar || !reply || !isShown(bar)) return;
    return [...bar.querySelectorAll('[role="button"]')].reverse().find((button) => !reply.text.contains(button) && isShown(button));
  }
  function onComposerEscape(event, opener) {
    if (event.defaultPrevented || event.repeat || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || isMediaZoomActive() || document.fullscreenElement || firstShown(`[${MEDIA_VIEWER_ATTR}]`))
      return;
    const box = document.activeElement?.closest(textboxSelector) ?? firstShown(textboxSelector);
    const region = box && composerRegion2(box);
    let picker = region && firstShown('[role="button"][aria-expanded="true"]', region);
    const popup = document.activeElement?.closest(overlaySelector) ?? firstShown(overlaySelector);
    if (region && popup && !picker) {
      if (popup.id)
        picker = firstShown(`[role="button"][aria-controls~="${CSS.escape(popup.id)}"]`, region);
      if (!picker && opener && region.contains(opener)) picker = opener;
    }
    if (picker && box) {
      keepComposerFocus(box, picker, true);
      return;
    }
    const target = event.target;
    const inChat = target === document.body || target === document.documentElement || target instanceof Element && !!target.closest('[role="main"]');
    if (!inChat || popup) return;
    if (box && region && box.contains(document.activeElement) && target instanceof Element && box.contains(target)) {
      if (box.getAttribute("aria-expanded") === "true" || box.hasAttribute("aria-activedescendant"))
        return;
      const bar = region.previousElementSibling;
      const close = replyCancelButton(bar);
      if (close && bar) {
        event.preventDefault();
        event.stopImmediatePropagation();
        close.click();
        keepComposerFocus(box, bar);
        return;
      }
    }
    const cancel = voiceClipCancelButton();
    if (!cancel) return;
    event.preventDefault();
    event.stopPropagation();
    cancel.click();
  }
  function initComposerKeys() {
    let compositionActive = false;
    document.addEventListener(
      "compositionstart",
      (event) => {
        if (isComposerTarget(event.target)) compositionActive = true;
      },
      true
    );
    document.addEventListener(
      "compositionend",
      () => {
        compositionActive = false;
      },
      true
    );
    document.addEventListener(
      "keydown",
      (event) => {
        if (!isComposerTarget(event.target)) return;
        if (!shouldKeepEnterInComposer({
          key: event.key,
          isComposing: event.isComposing,
          compositionActive,
          keyCode: event.keyCode,
          requireAccelerator: window.__CHATPANE_SETTINGS__?.send_with_accelerator === true,
          acceleratorPressed: isMac ? event.metaKey : event.ctrlKey,
          shiftKey: event.shiftKey
        }))
          return;
        event.stopImmediatePropagation();
      },
      true
    );
    let opener;
    document.addEventListener(
      "click",
      (event) => {
        if (!(event.target instanceof Element) || event.target.closest(overlaySelector)) return;
        const trigger = event.target.closest('[role="button"][aria-haspopup]');
        opener = trigger ? new WeakRef(trigger) : void 0;
      },
      true
    );
    window.addEventListener(
      "keydown",
      (event) => {
        if (event.key !== "Escape" || compositionActive || event.isComposing || event.keyCode === 229)
          return;
        onComposerEscape(event, opener?.deref());
        opener = void 0;
      },
      true
    );
  }

  // inject/src/messenger/lib/chat-row-menu.ts
  var CHAT_ROW_CONTEXT_MENU_KEYS = [
    "shared.context.mark_as_read",
    "shared.context.mark_as_unread",
    "shared.context.mute_notifications",
    "shared.context.unmute_notifications",
    "shared.context.view_profile",
    "shared.context.start_encrypted_chat",
    "shared.context.block",
    "shared.context.unblock",
    "shared.context.archive_chat",
    "shared.context.unarchive_chat",
    "shared.context.delete_chat",
    "shared.context.report",
    "shared.context.leave_group"
  ];
  var MESSENGER_ROW_TEXT = {
    "shared.context.mark_as_read": "Mark as read",
    "shared.context.mark_as_unread": "Mark as unread",
    "shared.context.mute_notifications": "Mute notifications",
    "shared.context.unmute_notifications": "Unmute notifications",
    "shared.context.view_profile": "View profile",
    "shared.context.start_encrypted_chat": "Start end-to-end encrypted chat",
    "shared.context.block": "Block",
    "shared.context.unblock": "Unblock",
    "shared.context.archive_chat": "Archive chat",
    "shared.context.unarchive_chat": "Unarchive chat",
    "shared.context.delete_chat": "Delete chat",
    "shared.context.report": "Report",
    "shared.context.leave_group": "Leave group"
  };
  function chatRowAction(text2) {
    const normalized = text2.replace(/\s+/g, " ").trim();
    return CHAT_ROW_CONTEXT_MENU_KEYS.find((action2) => MESSENGER_ROW_TEXT[action2] === normalized) ?? null;
  }
  function chatRowActions(offered) {
    const set = new Set(offered);
    return CHAT_ROW_CONTEXT_MENU_KEYS.filter((action2) => set.has(action2));
  }
  function classifyChatRow(fiber, c) {
    let icon3;
    for (const node of ancestors(fiber)) {
      if (renders(node, c.menu)) break;
      const props = propsOf(node);
      if (icon3 === void 0 && props.icon != null && "primaryText" in props) icon3 = props.icon;
      if (renders(node, c.markRead))
        return props.isUnread === true ? "shared.context.mark_as_read" : "shared.context.mark_as_unread";
      if (renders(node, c.mute)) return "shared.context.mute_notifications";
      if (renders(node, c.unmute)) return "shared.context.unmute_notifications";
      if (renders(node, c.archive)) return "shared.context.archive_chat";
      if (renders(node, c.unarchive)) return "shared.context.unarchive_chat";
      if (renders(node, c.deleteChat)) return "shared.context.delete_chat";
      if (renders(node, c.leaveGroup)) return "shared.context.leave_group";
      if (renders(node, c.startEncryptedChat)) return "shared.context.start_encrypted_chat";
      if (renders(node, c.block)) return { blockContact: props.contactId };
    }
    if (icon3 != null && icon3 === c.viewProfileIcon) return "shared.context.view_profile";
    if (icon3 != null && c.reportIcons.includes(icon3)) return "shared.context.report";
    return null;
  }
  var MESSAGE_BLOCKED = 1;
  var FULLY_BLOCKED = 2;
  function blockAction(blockedByViewerStatus) {
    return blockedByViewerStatus === MESSAGE_BLOCKED || blockedByViewerStatus === FULLY_BLOCKED ? "shared.context.unblock" : "shared.context.block";
  }
  var CHAT_PIN_CONTEXT_MENU_KEYS = [
    "shared.context.pin_chat",
    "shared.context.unpin_chat"
  ];
  var CHAT_EXPORT_CONTEXT_MENU_KEYS = [
    "shared.context.export_chat_html",
    "shared.context.export_chat_json"
  ];

  // inject/src/messenger/lib/download-completion.ts
  var DOWNLOAD_FINISHED_EVENT = "chatpane:download-finished";
  var NativePromise = Promise;
  var nativePromiseThen = Promise.prototype.then;
  var nativeReflectApply = Reflect.apply;
  var nativeAddEventListener = EventTarget.prototype.addEventListener;
  var nativeRemoveEventListener = EventTarget.prototype.removeEventListener;
  var nativeSetTimeout3 = globalThis.setTimeout;
  var nativeClearTimeout3 = globalThis.clearTimeout;
  function detailFor(event) {
    const detail = event.detail;
    if (!detail || typeof detail !== "object") return null;
    const candidate = detail;
    if (typeof candidate.id !== "string" || typeof candidate.url !== "string" || typeof candidate.success !== "boolean" || typeof candidate.denied !== "boolean" || typeof candidate.signature !== "string")
      return null;
    return {
      id: candidate.id,
      url: candidate.url,
      success: candidate.success,
      denied: candidate.denied,
      signature: candidate.signature
    };
  }
  var verifyDetail = (verifyResult, detail) => verifyResult(
    DOWNLOAD_FINISHED_EVENT,
    { id: detail.id, url: detail.url, success: detail.success, denied: detail.denied },
    detail.signature
  );
  function waitForNativeDownload(target, expectedUrl, verifyResult, timeoutMs = 12e4) {
    return new NativePromise((resolve, reject) => {
      let timer2;
      const cleanup = () => {
        nativeReflectApply(nativeClearTimeout3, globalThis, [timer2]);
        nativeReflectApply(nativeRemoveEventListener, target, [DOWNLOAD_FINISHED_EVENT, onFinished]);
      };
      const onFinished = (event) => {
        const detail = detailFor(event);
        if (!detail || detail.url !== expectedUrl) return;
        if (!verifyResult) {
          cleanup();
          reject(new Error("native download bridge unavailable"));
          return;
        }
        nativeReflectApply(nativePromiseThen, verifyDetail(verifyResult, detail), [
          (authenticated) => {
            if (!authenticated) return;
            cleanup();
            if (detail.success) resolve({ id: detail.id, url: detail.url });
            else reject(new Error(detail.denied ? DOWNLOAD_ACCESS_DENIED : "native download failed"));
          },
          () => {
          }
        ]);
      };
      nativeReflectApply(nativeAddEventListener, target, [DOWNLOAD_FINISHED_EVENT, onFinished]);
      timer2 = nativeReflectApply(nativeSetTimeout3, globalThis, [
        () => {
          cleanup();
          reject(new Error("native download timed out"));
        },
        timeoutMs
      ]);
    });
  }
  function watchDeniedDownloads(target, verifyResult, onDenied) {
    const onFinished = (event) => {
      const detail = detailFor(event);
      if (!detail || detail.success || !detail.denied || !verifyResult) return;
      nativeReflectApply(nativePromiseThen, verifyDetail(verifyResult, detail), [
        (authenticated) => {
          if (authenticated) onDenied();
        },
        () => {
        }
      ]);
    };
    nativeReflectApply(nativeAddEventListener, target, [DOWNLOAD_FINISHED_EVENT, onFinished]);
  }

  // inject/src/messenger/lib/menu-integrity.ts
  var RECT_TOLERANCE = 1;
  var nativeAbs = Math.abs;
  var nativeCharCodeAt = String.prototype.charCodeAt;
  var nativeFromCharCode = String.fromCharCode;
  var nativeReflectApply2 = Reflect.apply;
  function cssPropertyName(property) {
    let result = "";
    for (let index = 0; index < property.length; index += 1) {
      const code = nativeReflectApply2(nativeCharCodeAt, property, [index]);
      result += code >= 65 && code <= 90 ? `-${nativeReflectApply2(nativeFromCharCode, void 0, [code + 32])}` : property[index] ?? "";
    }
    return result;
  }
  function rectsMatch(a, b, tolerance = RECT_TOLERANCE) {
    return nativeAbs(a.x - b.x) <= tolerance && nativeAbs(a.y - b.y) <= tolerance && nativeAbs(a.width - b.width) <= tolerance && nativeAbs(a.height - b.height) <= tolerance;
  }
  function pointInRect(rect, x, y) {
    return x >= rect.x && x <= rect.x + rect.width && y >= rect.y && y <= rect.y + rect.height;
  }
  function pointerActivationIsSound(expected, current2, x, y) {
    return rectsMatch(expected, current2) && pointInRect(current2, x, y);
  }

  // inject/src/messenger/lib/message-menu.ts
  var MESSAGE_CONTEXT_MENU_KEYS = [
    "shared.context.reply",
    "shared.context.copy_text",
    "shared.context.edit",
    "shared.context.forward",
    "shared.context.pin",
    "shared.context.unpin",
    "shared.context.unsend",
    "shared.context.remove"
  ];
  var COPY_TEXT = "shared.context.copy_text";
  var MESSENGER_ROW_TEXT2 = {
    "shared.context.reply": "Reply",
    "shared.context.edit": "Edit",
    "shared.context.forward": "Forward",
    "shared.context.pin": "Pin",
    "shared.context.unpin": "Unpin",
    "shared.context.unsend": "Unsend",
    "shared.context.remove": "Remove"
  };
  var DRIVEN_ACTIONS = MESSAGE_CONTEXT_MENU_KEYS.filter(
    (action2) => action2 !== COPY_TEXT
  );
  function menuRowAction(text2) {
    const normalized = text2.replace(/\s+/g, " ").trim();
    return DRIVEN_ACTIONS.find((action2) => MESSENGER_ROW_TEXT2[action2] === normalized) ?? null;
  }
  var REPLY_ICON_PATH = "M6.497 1.035C7.593-.088 9.5.688 9.5 2.257V4.54c1.923.215 3.49 1.246 4.593 2.672C15.328 8.808 16 10.91 16 13v.305c0 .632-.465 1.017-.893 1.127-.422.11-.99.005-1.318-.493-.59-.894-1.2-1.482-1.951-1.859-.611-.307-1.359-.496-2.338-.558v2.23c0 1.57-1.908 2.346-3.003 1.222L.893 9.223a1.75 1.75 0 0 1 .001-2.444l5.603-5.744z";
  function toolbarAction(label, iconPath = "") {
    if (iconPath === REPLY_ICON_PATH || /^Reply\b/.test(label)) return "shared.context.reply";
    if (/^Forward\b/.test(label)) return "shared.context.forward";
    return null;
  }
  function classifyToolbarButton(fiber, c) {
    for (const node of ancestors(fiber, 30)) {
      if (renders(node, c.reactButton)) return "react";
      if (renders(node, c.moreButton)) return "more";
      if (renders(node, c.replyButton)) return "shared.context.reply";
      if (renders(node, c.forwardButton)) return "shared.context.forward";
    }
    return null;
  }
  function classifyMoreRow(fiber, c, isOwn) {
    for (const node of ancestors(fiber)) {
      if (renders(node, c.menu)) break;
      const props = propsOf(node);
      if (renders(node, c.replyRow)) return "shared.context.reply";
      if (renders(node, c.editRow)) return "shared.context.edit";
      if (renders(node, c.forwardRow)) return "shared.context.forward";
      if (renders(node, c.pinRow)) return { pinMessage: props.message };
      if (renders(node, c.removeRow)) {
        const sender = props.message?.senderId;
        return props.canRemoveMessageGlobally === true && isOwn(sender) ? "shared.context.unsend" : "shared.context.remove";
      }
    }
    return null;
  }
  var pinAction = (pinned) => pinned ? "shared.context.unpin" : "shared.context.pin";
  function messageActions(offer) {
    return MESSAGE_CONTEXT_MENU_KEYS.filter(
      (action2) => action2 === COPY_TEXT ? offer.text.length > 0 : offer.actions.includes(action2)
    );
  }
  function reactionLabel(emoji) {
    const codePoints = [...emoji];
    const first = codePoints[0]?.codePointAt(0) ?? 0;
    return codePoints.length === 1 && first >= 8192 && first < 13056 ? `${emoji}️` : emoji;
  }
  function uniqueReactions(reactions) {
    const seen = /* @__PURE__ */ new Set();
    return reactions.filter(({ emoji }) => {
      if (!emoji || seen.has(emoji)) return false;
      seen.add(emoji);
      return true;
    });
  }
  function keyboardMenuPoint(point, target, anchor) {
    const inside2 = point.x >= target.x && point.x <= target.x + target.width && point.y >= target.y && point.y <= target.y + target.height;
    if (inside2 && (point.x !== 0 || point.y !== 0)) return null;
    return [Math.max(0, Math.round(anchor.x)), Math.max(0, Math.round(anchor.y + anchor.height))];
  }
  function messageNodeText(node) {
    if (!node) return "";
    if (node.nodeType === 3) return node.nodeValue || "";
    if (node.nodeType !== 1) return "";
    if (node.getAttribute?.(SYSTEM_EMOJI_GLYPH_ATTR) != null) return "";
    const tag = (node.tagName || "").toUpperCase();
    if (tag === "IMG") return node.getAttribute?.("alt") || "";
    if (tag === "BR") return "\n";
    let text2 = "";
    for (const child of Array.from(node.childNodes || [])) {
      const part = messageNodeText(child);
      const block = (child.tagName || "").toUpperCase() === "DIV";
      if (part && text2 && block && !text2.endsWith("\n")) text2 += "\n";
      text2 += part;
    }
    return text2;
  }

  // inject/src/messenger/features/hidden-menu.ts
  var PROBE_ATTRIBUTE = "data-chatpane-message-menu-probe";
  var POLL_MS = 16;
  var MENU_WAIT_MS = 800;
  async function waitFor(read, ms) {
    const deadline = Date.now() + ms;
    while (true) {
      const value = read();
      if (value) return value;
      if (Date.now() >= deadline) return null;
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    }
  }
  var expanded = (button) => button.getAttribute("aria-expanded") === "true";
  function openMenu() {
    const menus = document.querySelectorAll('[role="menu"]');
    for (let index = menus.length - 1; index >= 0; index -= 1) {
      const menu = menus[index];
      if (menu?.querySelector('[role^="menuitem"]')) return menu;
    }
    return null;
  }
  async function withHiddenMenu(button, use, picks = false) {
    const root = document.documentElement;
    const focused = document.activeElement;
    root.setAttribute(PROBE_ATTRIBUTE, "");
    try {
      if (!expanded(button)) button.click();
      const menu = await waitFor(() => expanded(button) ? openMenu() : null, MENU_WAIT_MS);
      if (!menu) return null;
      const result = await use(menu);
      if (picks && result) await waitFor(() => !expanded(button), MENU_WAIT_MS);
      return result;
    } finally {
      if (expanded(button)) {
        button.click();
        await waitFor(() => !expanded(button), MENU_WAIT_MS);
      }
      root.removeAttribute(PROBE_ATTRIBUTE);
      if (!picks && focused instanceof HTMLElement && focused.isConnected)
        focused.focus({ preventScroll: true });
    }
  }

  // inject/src/messenger/features/chat-row-menu.ts
  var rowMenuButton = (link) => {
    const row = link.closest('[role="row"]');
    const linkCell = link.closest('[role="gridcell"]');
    for (const button of row?.querySelectorAll('[aria-haspopup="menu"]') ?? [])
      if (button.closest('[role="gridcell"]') !== linkCell) return button;
    return null;
  };
  function chatRowFor(anchor) {
    if (!anchor.getAttribute("href")?.includes("/t/")) return null;
    return rowMenuButton(anchor) || anchor.hasAttribute("data-chatpane-pinned-chat") ? anchor : null;
  }
  var menuRows = (menu) => [...menu.querySelectorAll('[role="menuitem"]')];
  function chatRowComponents() {
    const load = pageRequire();
    const icons2 = moduleExport(load, "MWThreadListHoverButtonDropdownMenuIcons");
    const archive = "MWV2ArchiveThreadMenuItem.react";
    return {
      markRead: moduleExport(load, "MAWMarkThreadAsReadMenuItem.react"),
      mute: moduleExport(load, "MWV2ChatSettingsMute.react"),
      unmute: moduleExport(load, "MWV2ChatSettingsUnmute.react"),
      archive: moduleExport(load, archive, "MWV2ArchiveThreadMenuItemArchive"),
      unarchive: moduleExport(load, archive, "MWV2ArchiveThreadMenuItemUnarchive"),
      deleteChat: moduleExport(load, "MWThreadListHoverButtonDropdownMenuDeleteThreadButton.react"),
      leaveGroup: moduleExport(load, "MWLSLeaveGroupMenuItem.react"),
      startEncryptedChat: moduleExport(load, "MAWSecureConversationThreadListMenuItem.react"),
      block: moduleExport(load, "MWInboxInfoBlockMessages.react"),
      menu: moduleExport(load, "FDSMenu.react"),
      viewProfileIcon: icons2?.ViewProfile,
      reportIcons: [
        moduleExport(load, "FBNucleusCautionTriangleOutline20Icon.react"),
        icons2?.SomethingIsWrong,
        icons2?.Report
      ].filter((icon3) => icon3 != null)
    };
  }
  function rowKinds(menu) {
    const components = chatRowComponents();
    const load = pageRequire();
    return menuRows(menu).map((row) => [
      row,
      classifyChatRow(fiberOf(row, load), components) ?? chatRowAction(row.textContent ?? "")
    ]);
  }
  async function contactBlockStatus(contactId) {
    try {
      const load = pageRequire();
      const singleton = load?.("LSDatabaseSingleton");
      const db = await singleton?.LSDatabaseSingleton;
      const intEnum = load?.("LSIntEnum");
      const contact = await db?.tables?.contacts?.get(contactId);
      const status = contact?.blockedByViewerStatus;
      return status == null || typeof intEnum?.toNumber !== "function" ? null : intEnum.toNumber(status);
    } catch {
      return null;
    }
  }
  async function offeredAction(kind) {
    return kind !== null && typeof kind === "object" ? blockAction(await contactBlockStatus(kind.blockContact)) : kind;
  }
  async function readChatRowActions(link) {
    const button = rowMenuButton(link);
    if (!button) return [];
    const kinds = await withHiddenMenu(button, (menu) => rowKinds(menu).map(([, kind]) => kind)) ?? [];
    return chatRowActions(await Promise.all(kinds.map(offeredAction)));
  }
  function currentMenuButton(href) {
    for (const link of document.querySelectorAll('[role="row"] a[href]'))
      if (link.getAttribute("href") === href) return rowMenuButton(link);
    return null;
  }
  async function runChatRowAction(href, action2) {
    const button = currentMenuButton(href);
    if (!button) {
      toast(t("page.context.conversation_gone"));
      return;
    }
    const picked = await withHiddenMenu(
      button,
      // A Block row is checked again here: the contact may have been blocked or
      // unblocked elsewhere since the menu was read.
      async (menu) => {
        for (const [row, kind] of rowKinds(menu))
          if (await offeredAction(kind) === action2) {
            row.click();
            return true;
          }
        return false;
      },
      true
    );
    if (picked) return;
    diag("chat-row-menu.action", `${action2} was not offered when chosen`);
    toast(t("page.context.action_unavailable"));
  }

  // inject/src/messenger/lib/conversation-export.ts
  var EXPORT_MESSAGE_LIMIT = 5e4;
  var PARTICIPANT_LIMIT = 1e3;
  var ROW_LIMIT = 2e5;
  var UNKNOWN_SENDER_LIMIT = 200;
  function i64Text(value, i64ToText) {
    if (typeof value === "bigint") return value.toString();
    if (typeof value === "number") return Number.isSafeInteger(value) ? String(value) : null;
    if (typeof value === "string") return /^-?\d+$/.test(value) ? value : null;
    if (value == null || !i64ToText) return null;
    try {
      const text2 = i64ToText(value);
      return typeof text2 === "string" && /^-?\d+$/.test(text2) ? text2 : null;
    } catch {
      return null;
    }
  }
  var VAULT_MARKER = /\d{10}##\d{10}/;
  function isVaulted(value) {
    return VAULT_MARKER.test(value);
  }
  function revealText(value, unvault) {
    if (typeof value !== "string" || value.trim() === "") return { text: null, unreadable: false };
    if (!isVaulted(value)) return { text: value, unreadable: false };
    let plain;
    try {
      plain = unvault?.(value);
    } catch {
      plain = void 0;
    }
    if (typeof plain !== "string" || isVaulted(plain)) return { text: null, unreadable: true };
    return { text: plain.trim() === "" ? null : plain, unreadable: false };
  }
  function messengerUnvault(load) {
    try {
      const vault = load("MAWVault");
      if (typeof vault?.unvault === "function") {
        const fn = vault.unvault;
        return (value) => fn(value);
      }
    } catch (_) {
    }
    return void 0;
  }
  var isRow = (value) => !!value && typeof value === "object";
  function attachmentKind(row, mimeType, filename) {
    if (mimeType?.startsWith("image/")) return "image";
    if (mimeType?.startsWith("video/")) return "video";
    if (mimeType?.startsWith("audio/")) return "audio";
    if (row.hasXma === true) return "link";
    if (filename) return "file";
    return "other";
  }
  function callFromAttachment(row, unvault) {
    const dataclass = revealText(row.xmaDataclass, unvault).text;
    if (dataclass) {
      try {
        const parsed = JSON.parse(dataclass);
        const content = isRow(parsed) ? parsed.content : null;
        const items = !isRow(content) ? [] : content.__typename === "XMSGXmaSingleContent" ? [content] : Array.isArray(content.list) ? content.list : [];
        for (const item of items) {
          const data = isRow(item) ? item.custom_template_data : null;
          if (!isRow(data) || data.__typename !== "XMSGXmaCallingTemplateData") continue;
          const state3 = data.call_state;
          const duration2 = Number(data.call_duration_sec);
          return {
            type: data.call_type === "VIDEO" ? "video" : "audio",
            outcome: state3 === "MISSED" ? "missed" : state3 === "ENDED" ? "ended" : state3 === "STARTED" ? "started" : null,
            durationSec: Number.isFinite(duration2) && duration2 > 0 ? Math.round(duration2) : null
          };
        }
      } catch (_) {
      }
    }
    for (const cta of [row.defaultCtaType, row.cta1Type]) {
      if (typeof cta !== "string" || !cta.startsWith("xma_rtc_")) continue;
      return {
        type: cta.includes("video") ? "video" : "audio",
        outcome: cta.includes("missed") ? "missed" : cta.includes("ended") ? "ended" : null,
        durationSec: null
      };
    }
    return null;
  }
  function exportHistory(ranges, truncated) {
    if (truncated) return "partial";
    const rows = ranges.filter(isRow);
    if (rows.length > 1) return "partial";
    const oldest = rows[0];
    if (!oldest || typeof oldest.hasMoreBefore !== "boolean") return "unknown";
    return oldest.hasMoreBefore ? "partial" : "complete";
  }
  function buildConversationExport(rows, i64ToText, unvault) {
    const id = (value) => i64Text(value, i64ToText);
    const plain = (value) => revealText(value, unvault).text;
    const people = /* @__PURE__ */ new Map();
    const participants = [];
    for (const pair of rows.participants) {
      if (!Array.isArray(pair)) continue;
      const [participant, contact] = pair;
      if (!isRow(participant)) continue;
      const personId = id(participant.contactId) ?? (isRow(contact) ? id(contact.id) : null);
      if (!personId || people.has(personId)) continue;
      const person = {
        id: personId,
        name: isRow(contact) && plain(contact.name) || "",
        nickname: plain(participant.nickname)
      };
      people.set(personId, person);
      participants.push(person);
    }
    for (const contact of rows.contacts) {
      if (!isRow(contact)) continue;
      const personId = id(contact.id);
      const name = plain(contact.name);
      if (personId && name && !people.has(personId)) {
        people.set(personId, { id: personId, name, nickname: null });
      }
    }
    const nameOf2 = (personId) => personId && people.get(personId)?.name || null;
    const reactionsByMessage = /* @__PURE__ */ new Map();
    for (const row of rows.reactions) {
      if (!isRow(row) || typeof row.messageId !== "string") continue;
      const reaction = plain(row.reaction);
      if (!reaction) continue;
      const actorId = id(row.actorId);
      const timestamp = id(row.timestampMs);
      const list = reactionsByMessage.get(row.messageId) ?? [];
      list.push({
        actorId,
        actorName: nameOf2(actorId),
        reaction,
        timestampMs: timestamp === null ? null : Number(timestamp)
      });
      reactionsByMessage.set(row.messageId, list);
    }
    for (const list of reactionsByMessage.values()) {
      list.sort((a, b) => (a.timestampMs ?? 0) - (b.timestampMs ?? 0));
    }
    const attachmentsByMessage = /* @__PURE__ */ new Map();
    const callsByMessage = /* @__PURE__ */ new Map();
    for (const row of rows.attachments) {
      if (!isRow(row) || typeof row.messageId !== "string") continue;
      const call = callFromAttachment(row, unvault);
      if (call) {
        callsByMessage.set(row.messageId, call);
        continue;
      }
      const mimeType = plain(row.playableUrlMimeType) ?? plain(row.previewUrlMimeType);
      const filename = plain(row.filename);
      const list = attachmentsByMessage.get(row.messageId) ?? [];
      list.push({
        index: Number(id(row.attachmentIndex) ?? list.length),
        value: {
          kind: attachmentKind(row, mimeType, filename),
          filename,
          title: plain(row.titleText),
          mimeType
        }
      });
      attachmentsByMessage.set(row.messageId, list);
    }
    const messages = [];
    const seen = /* @__PURE__ */ new Set();
    for (const row of rows.messages) {
      if (!isRow(row) || typeof row.messageId !== "string" || !row.messageId) continue;
      if (seen.has(row.messageId)) continue;
      const timestamp = id(row.timestampMs);
      const timestampMs = timestamp === null ? Number.NaN : Number(timestamp);
      if (!Number.isFinite(timestampMs)) continue;
      seen.add(row.messageId);
      const senderId = id(row.senderId);
      const unsent = row.isUnsent === true;
      const body = unsent ? { text: null, unreadable: false } : revealText(row.text, unvault);
      const replySource = typeof row.replySourceId === "string" ? row.replySourceId : "";
      const replySenderId = id(row.replyToUserId);
      const sticker = id(row.stickerId);
      messages.push({
        id: row.messageId,
        senderId,
        senderName: nameOf2(senderId),
        timestampMs,
        utcOffsetMinutes: rows.utcOffsetMinutes(timestampMs),
        text: body.text,
        system: row.isAdminMessage === true,
        unsent,
        unreadable: body.unreadable,
        forwarded: row.isForwarded === true,
        edited: Number(id(row.editCount) ?? 0) > 0,
        sticker: sticker !== null && sticker !== "0",
        call: callsByMessage.get(row.messageId) ?? null,
        replyTo: replySource ? {
          messageId: replySource,
          senderId: replySenderId,
          senderName: nameOf2(replySenderId),
          text: plain(row.replyMessageText) ?? plain(row.replySnippet)
        } : null,
        reactions: reactionsByMessage.get(row.messageId) ?? [],
        attachments: (attachmentsByMessage.get(row.messageId) ?? []).sort((a, b) => a.index - b.index).map(({ value }) => value)
      });
    }
    messages.sort(
      (a, b) => a.timestampMs - b.timestampMs || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
    );
    return {
      conversation: {
        id: rows.threadId,
        title: conversationTitle(rows, plain(rows.threadName), participants),
        isGroup: rows.isGroup,
        participants
      },
      history: exportHistory(rows.ranges, rows.truncated),
      truncated: rows.truncated,
      missing: rows.missing,
      messages
    };
  }
  function conversationTitle(rows, threadName, participants) {
    if (threadName?.trim()) return threadName.trim();
    const others = participants.filter((person) => person.id !== rows.viewerId && person.name);
    if (!rows.isGroup && others[0]) return others[0].name;
    if (others.length) return listedNames(others.map((person) => person.name));
    return t("page.export.untitled");
  }
  var TITLE_BYTES = 900;
  function listedNames(names) {
    const bytes = (text2) => new TextEncoder().encode(text2).length;
    let title = "";
    for (const [index, name] of names.entries()) {
      const next = title ? `${title}, ${name}` : name;
      const more = names.length - index - 1;
      const shown = more ? tn("page.export.names_and_more", more, { names: next }) : next;
      if (bytes(shown) > TITLE_BYTES) {
        return title ? tn("page.export.names_and_more", names.length - index, { names: title }) : tn("page.export.people", names.length);
      }
      title = next;
    }
    return title;
  }
  async function readConversationExport(threadId, importModule, options) {
    if (!/^\d+$/.test(threadId) || typeof importModule !== "function") return null;
    const load = importModule;
    let timer2;
    const read = async () => {
      const singleton = load("LSDatabaseSingleton");
      const db = await singleton.LSDatabaseSingleton;
      const i64 = load("I64");
      const q = load("ReQL");
      const i64ToText = i64.to_string?.bind(i64);
      const unvault = messengerUnvault(load);
      const key = i64.of_string(threadId);
      const thread2 = await db.tables.threads.get(key);
      if (!isRow(thread2)) return null;
      let isGroup = false;
      try {
        const types = load("LSMessagingThreadTypeUtil");
        isGroup = types.isGroup(thread2.threadType) === true;
      } catch (_) {
      }
      const rows = async (query) => {
        const result = await q.toArrayAsync(query);
        if (!Array.isArray(result)) throw new Error("unexpected query result");
        return result;
      };
      const missing = [];
      const optional = async (part, query) => {
        try {
          return await rows(query());
        } catch (_) {
          missing.push(part);
          return [];
        }
      };
      const messages = await rows(
        q.fromTableDescending(db.tables.messages).getKeyRange(key).take(EXPORT_MESSAGE_LIMIT + 1)
      );
      const truncated = messages.length > EXPORT_MESSAGE_LIMIT;
      if (truncated) messages.length = EXPORT_MESSAGE_LIMIT;
      const participants = await optional(
        "participants",
        () => q.leftJoin(
          q.fromTableAscending(db.tables.participants).getKeyRange(key),
          q.fromTableAscending(db.tables.contacts)
        ).take(PARTICIPANT_LIMIT)
      );
      const capped = async (part, table) => {
        const found = await optional(
          part,
          () => q.fromTableDescending(table).getKeyRange(key).take(ROW_LIMIT + 1)
        );
        if (found.length > ROW_LIMIT) {
          found.length = ROW_LIMIT;
          if (!missing.includes(part)) missing.push(part);
        }
        return found;
      };
      const reactions = await capped("reactions", db.tables.reactions);
      const attachments = await capped("attachments", db.tables.attachments);
      let ranges = [];
      try {
        ranges = await rows(
          q.fromTableAscending(db.tables.messages_ranges_v2__generated).getKeyRange(key)
        );
      } catch (_) {
      }
      const known = /* @__PURE__ */ new Set();
      for (const pair of participants) {
        if (Array.isArray(pair) && isRow(pair[0])) {
          const personId = i64Text(pair[0].contactId, i64ToText);
          if (personId) known.add(personId);
        }
      }
      const unknown = /* @__PURE__ */ new Set();
      for (const row of [...messages, ...reactions]) {
        if (!isRow(row)) continue;
        for (const value of [row.senderId, row.actorId, row.replyToUserId]) {
          const personId = i64Text(value, i64ToText);
          if (personId && !known.has(personId)) unknown.add(personId);
        }
      }
      const contacts = [];
      for (const personId of [...unknown].slice(0, UNKNOWN_SENDER_LIMIT)) {
        try {
          contacts.push(
            ...await rows(
              q.fromTableAscending(db.tables.contacts).getKeyRange(i64.of_string(personId)).take(1)
            )
          );
        } catch (_) {
        }
      }
      return buildConversationExport(
        {
          threadId,
          threadName: typeof thread2.threadName === "string" ? thread2.threadName : "",
          isGroup,
          viewerId: options.viewerId,
          participants,
          contacts,
          messages,
          reactions,
          attachments,
          ranges,
          truncated,
          missing,
          utcOffsetMinutes: options.utcOffsetMinutes
        },
        i64ToText,
        unvault
      );
    };
    try {
      return await Promise.race([
        read().catch(() => null),
        new Promise((resolve) => {
          timer2 = setTimeout(() => resolve(null), options.timeoutMs ?? 3e4);
        })
      ]);
    } finally {
      clearTimeout(timer2);
    }
  }

  // inject/src/messenger/features/conversation-export.ts
  var EXPORT_MAX_BYTES = 32 * 1024 * 1024;
  function randomHex() {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  }
  async function exportConversation(threadId, format2) {
    toast(t("page.export.preparing"));
    const conversation = await readConversationExport(
      threadId,
      window.require,
      {
        viewerId: accountId(document.cookie),
        utcOffsetMinutes: (timestampMs) => -new Date(timestampMs).getTimezoneOffset()
      }
    );
    if (!conversation) {
      diag("export.read", "conversation database unavailable");
      toast(t("page.export.read_failed"), void 0, { warning: true });
      return;
    }
    if (new TextEncoder().encode(JSON.stringify(conversation)).length > EXPORT_MAX_BYTES) {
      toast(t("page.export.too_large"), void 0, { warning: true });
      return;
    }
    const reveal = `chatpane-export:${randomHex()}`;
    try {
      await chatpaneExportConversation({ format: format2, conversation, reveal });
    } catch (error) {
      if (error instanceof Error && error.message === "export cancelled") {
        toast(t("page.export.cancelled"));
        return;
      }
      diag("export.save", error instanceof Error ? error.message : "save failed");
      toast(t("page.export.save_failed"), void 0, { warning: true });
      return;
    }
    toast(tn("page.export.done", conversation.messages.length), {
      label: downloadRevealLabel(navigator.userAgent),
      kind: "reveal-download",
      url: reveal
    });
  }
  var busy = false;
  function startConversationExport(format2, threadId = threadIdFromHref(location.pathname)) {
    if (!threadId) {
      toast(t("page.export.no_conversation"));
      return;
    }
    if (busy) {
      toast(t("page.export.in_progress"));
      return;
    }
    busy = true;
    exportConversation(threadId, format2).catch(() => {
      diag("export.run", "export failed");
      toast(t("page.export.failed"), void 0, { warning: true });
    }).finally(() => {
      busy = false;
    });
  }
  function initConversationExport() {
    window.__chatpaneExportConversation = (format2) => {
      if (format2 === "html" || format2 === "json") startConversationExport(format2);
    };
  }

  // inject/src/messenger/features/message-menu.ts
  var MESSAGE = "[data-message-id]";
  var TOOLBAR_WAIT_MS = 600;
  var MAX_REACTIONS = 12;
  var messageFor = (target) => target.closest(MESSAGE);
  function messageMenuComponents() {
    const load = pageRequire();
    const get = (name) => moduleExport(load, name);
    return {
      reactButton: get("MWV2MessageReactionButton.react"),
      replyButton: get("MWV2ReplyButton.react"),
      forwardButton: get("MWV2ForwardMessageButton.react"),
      moreButton: get("MWV2ContextualActionsButton.react"),
      replyRow: get("MWV2ReplyMenuItem.react"),
      editRow: get("MAWEditMenuItem.react"),
      forwardRow: get("MWV2ForwardMenuItem.react"),
      pinRow: get("MWPinMessageMenuItem.react"),
      removeRow: get("MWV2RemoveMenuItem.react"),
      menu: get("MWV2ContextualActionsMenu.react")
    };
  }
  function toolbarButtons(message) {
    const components = messageMenuComponents();
    const load = pageRequire();
    return [
      ...message.querySelectorAll('[role="toolbar"] [role="button"][aria-label]')
    ].map((button) => {
      const kind = classifyToolbarButton(fiberOf(button, load), components);
      if (kind) return [button, kind];
      const label = button.getAttribute("aria-label") ?? "";
      if (/^React\b/.test(label)) return [button, "react"];
      if (/^More\b/.test(label)) return [button, "more"];
      return [
        button,
        toolbarAction(label, button.querySelector("svg path")?.getAttribute("d") ?? "")
      ];
    });
  }
  var toolbarButton = (message, kind) => toolbarButtons(message).find(([, found]) => found === kind)?.[0] ?? null;
  async function ensureToolbar(message) {
    const mounted = () => message.querySelector('[role="toolbar"] [role="button"][aria-label]');
    if (mounted()) return true;
    const rect = message.getBoundingClientRect();
    const point = { bubbles: true, clientX: rect.x + rect.width / 2, clientY: rect.y + 4 };
    message.dispatchEvent(new MouseEvent("mouseover", point));
    message.dispatchEvent(new MouseEvent("mousemove", point));
    return await waitFor(mounted, TOOLBAR_WAIT_MS) !== null;
  }
  var reactionRows = (menu) => menu.querySelectorAll('[role="menuitemradio"]');
  var reactionEmoji = (row) => (row.querySelector("img[alt]")?.getAttribute("alt") || row.textContent || "").trim();
  var moreRows = (menu) => menu.querySelectorAll('[role="menuitem"]');
  function isOwnSender(senderId) {
    const account4 = accountId(document.cookie);
    try {
      const i64 = pageRequire()?.("I64");
      return account4 !== null && senderId != null && String(i64?.to_string?.(senderId)) === account4;
    } catch {
      return false;
    }
  }
  function moreRowKinds(menu) {
    const components = messageMenuComponents();
    const load = pageRequire();
    return [...moreRows(menu)].map((row) => [
      row,
      classifyMoreRow(fiberOf(row, load), components, isOwnSender) ?? menuRowAction(row.textContent ?? "")
    ]);
  }
  async function isPinned(message) {
    try {
      const load = pageRequire();
      const m = message;
      const ReQL = load?.("ReQL");
      const singleton = load?.("LSDatabaseSingleton");
      const db = await singleton?.LSDatabaseSingleton;
      if (!m || !db || typeof ReQL?.firstAsync !== "function") return null;
      const first = (table, ...key) => ReQL.firstAsync(ReQL.fromTableAscending(db.tables[table]).getKeyRange(...key));
      if (await first("msg_pinned_messages_v2", m.threadKey, m.messageId)) return true;
      if (m.isUnsent) return false;
      return !!await first("client_web_pinned_messages", m.threadKey, m.offlineThreadingId);
    } catch {
      return null;
    }
  }
  async function offeredMoreAction(kind) {
    if (kind === null || typeof kind !== "object") return kind;
    const pinned = await isPinned(kind.pinMessage);
    return pinned === null ? null : pinAction(pinned);
  }
  function messageTextBlock(message) {
    const blocks = [
      ...message.querySelectorAll('span[dir="auto"] > div[dir="auto"]')
    ].filter((block) => !block.closest('[role="toolbar"]'));
    return blocks[blocks.length - 1] ?? null;
  }
  function messageText(message) {
    const block = messageTextBlock(message);
    return block ? messageNodeText(block).trim() : "";
  }
  function toolbarActions(message) {
    const found = [];
    for (const [button, kind] of toolbarButtons(message))
      if (kind && kind !== "react" && kind !== "more") found.push([kind, button]);
    return found;
  }
  async function readMessageOffer(message) {
    const text2 = messageText(message);
    if (!await ensureToolbar(message)) return { reactions: [], text: text2, actions: [] };
    const react2 = toolbarButton(message, "react");
    const reactions = react2 ? await withHiddenMenu(
      react2,
      (menu) => [...reactionRows(menu)].map((row) => ({
        emoji: reactionEmoji(row),
        checked: row.getAttribute("aria-checked") === "true"
      }))
    ) ?? [] : [];
    const actions = toolbarActions(message).map(([action2]) => action2);
    const more = toolbarButton(message, "more");
    if (more) {
      const kinds = await withHiddenMenu(more, (menu) => moreRowKinds(menu).map(([, kind]) => kind)) ?? [];
      for (const kind of kinds) {
        const action2 = await offeredMoreAction(kind);
        if (action2 !== null) actions.push(action2);
      }
    }
    return { reactions: uniqueReactions(reactions).slice(0, MAX_REACTIONS), text: text2, actions };
  }
  async function drive(message, run2, what) {
    if (!message.isConnected) {
      toast(t("page.context.message_gone"));
      return;
    }
    if (await run2()) return;
    diag("message-menu.action", `${what} was not offered when chosen`);
    toast(t("page.context.action_unavailable"));
  }
  var reactTo = (message, emoji) => drive(
    message,
    async () => {
      const react2 = await ensureToolbar(message) ? toolbarButton(message, "react") : null;
      if (!react2) return false;
      const picked = await withHiddenMenu(
        react2,
        (menu) => {
          const row = [...reactionRows(menu)].find((item) => reactionEmoji(item) === emoji);
          row?.click();
          return row !== void 0;
        },
        true
      );
      return picked === true;
    },
    "reaction"
  );
  async function pressMessageAction(message, action2) {
    if (!await ensureToolbar(message)) return false;
    const button = toolbarActions(message).find(([offered]) => offered === action2)?.[1];
    if (button) {
      button.click();
      return true;
    }
    const more = toolbarButton(message, "more");
    if (!more) return false;
    const picked = await withHiddenMenu(
      more,
      // A Pin row is checked again here: someone may have pinned or unpinned
      // the message since the menu was read.
      async (menu) => {
        for (const [row, kind] of moreRowKinds(menu))
          if (await offeredMoreAction(kind) === action2) {
            row.click();
            return true;
          }
        return false;
      },
      true
    );
    return picked === true;
  }
  var runMessageAction = (message, action2) => drive(message, () => pressMessageAction(message, action2), action2);

  // inject/src/messenger/lib/pinned-chats.ts
  var MAX_PINNED_CHATS = 50;
  var MAX_PINNED_NAME_CHARS = 60;
  var MAX_HIDDEN_PINS = 50;
  var THREAD_ID_RE = /^\d{1,32}$/;
  function cleanName(name) {
    if (typeof name !== "string") return "";
    return [...name.replace(/\s+/g, " ").trim()].slice(0, MAX_PINNED_NAME_CHARS).join("");
  }
  function parsePinnedChats(value) {
    if (!Array.isArray(value)) return [];
    const out = [];
    const seen = /* @__PURE__ */ new Set();
    for (const item of value) {
      if (out.length >= MAX_PINNED_CHATS) break;
      if (!item || typeof item !== "object") continue;
      const { id, name } = item;
      if (typeof id !== "string" || !THREAD_ID_RE.test(id) || seen.has(id)) continue;
      seen.add(id);
      out.push({ id, name: cleanName(name) });
    }
    return out;
  }
  function parseHiddenPins(value) {
    if (!Array.isArray(value)) return [];
    const ids = value.filter((id) => typeof id === "string" && THREAD_ID_RE.test(id));
    return [...new Set(ids)].slice(-MAX_HIDDEN_PINS);
  }
  function parsePinnedSnapshot(value) {
    if (!value || typeof value !== "object") return null;
    const { revision: revision2, pins, hidden } = value;
    if (typeof revision2 !== "number" || !Number.isSafeInteger(revision2)) return null;
    return { revision: revision2, pins: parsePinnedChats(pins), hidden: parseHiddenPins(hidden) };
  }
  function withPin(list, chat) {
    if (!THREAD_ID_RE.test(chat.id) || list.length >= MAX_PINNED_CHATS) return list;
    if (list.some((pin) => pin.id === chat.id)) return list;
    return [...list, { id: chat.id, name: cleanName(chat.name) }];
  }
  function withoutPin(list, id) {
    return list.some((pin) => pin.id === id) ? list.filter((pin) => pin.id !== id) : list;
  }
  function withName(list, id, name) {
    const clean = cleanName(name);
    if (!clean || !list.some((pin) => pin.id === id && pin.name !== clean)) return list;
    return list.map((pin) => pin.id === id ? { id, name: clean } : pin);
  }
  function hiddenAfter(hidden, change) {
    const listed = hidden.includes(change.id);
    if (change.op === "hide" && !listed && THREAD_ID_RE.test(change.id))
      return [...hidden, change.id].slice(-MAX_HIDDEN_PINS);
    if (change.op === "unhide" && listed) return hidden.filter((id) => id !== change.id);
    return hidden;
  }
  function pinsAfter(list, change) {
    if (change.op === "pin") return withPin(list, change);
    if (change.op === "unpin" || change.op === "hide") return withoutPin(list, change.id);
    if (change.op === "rename") return withName(list, change.id, change.name);
    return list;
  }
  function applyPinChange(state3, change) {
    const pins = pinsAfter(state3.pins, change);
    const hidden = hiddenAfter(state3.hidden, change);
    return pins === state3.pins && hidden === state3.hidden ? state3 : { pins, hidden };
  }
  function shownPins(state3, synced) {
    const skipped = /* @__PURE__ */ new Set([...state3.hidden, ...state3.pins.map((pin) => pin.id)]);
    const fromPhone = synced.filter((id) => !skipped.has(id)).map((id) => ({ id, name: "", synced: true }));
    return fromPhone.length ? [...fromPhone, ...state3.pins] : state3.pins;
  }
  function createPinnedChatsStore() {
    let state3 = { pins: [], hidden: [] };
    let synced = [];
    let shown = [];
    let ids = /* @__PURE__ */ new Set();
    const listeners2 = /* @__PURE__ */ new Set();
    const show = () => {
      const next = shownPins(state3, synced);
      if (next.length === shown.length && next.every(
        (pin, i) => pin.id === shown[i]?.id && pin.name === shown[i]?.name && pin.synced === shown[i]?.synced
      ))
        return;
      shown = next;
      ids = new Set(next.map((pin) => pin.id));
      for (const listener of [...listeners2]) listener();
    };
    return {
      subscribe(listener) {
        listeners2.add(listener);
        return () => listeners2.delete(listener);
      },
      getSnapshot: () => shown,
      getIds: () => ids,
      getState: () => state3,
      replace(next) {
        state3 = next;
        show();
      },
      getSynced: () => synced,
      setSynced(next) {
        if (next.length === synced.length && next.every((id, i) => id === synced[i])) return;
        synced = next;
        show();
      }
    };
  }
  function createPinnedChatsSync(store, request3) {
    let latest = null;
    const unconfirmed = [];
    let sending = false;
    const show = (snapshot) => {
      if (snapshot && (!latest || snapshot.revision >= latest.revision)) latest = snapshot;
      if (latest) store.replace(unconfirmed.reduce(applyPinChange, latest));
    };
    return {
      async refresh() {
        show(await request3());
      },
      async change(change) {
        const state3 = store.getState();
        const changed = applyPinChange(state3, change);
        if (changed === state3) return;
        store.replace(changed);
        unconfirmed.push(change);
        if (sending) return;
        sending = true;
        let resync = false;
        try {
          while (unconfirmed[0] || resync) {
            if (unconfirmed[0]) {
              const snapshot = await request3(unconfirmed[0]);
              unconfirmed.shift();
              if (!snapshot) resync = true;
              show(snapshot);
            } else {
              resync = false;
              show(await request3());
            }
          }
        } finally {
          sending = false;
        }
      }
    };
  }
  var pinnedChats = createPinnedChatsStore();

  // inject/src/messenger/lib/module-factory.ts
  function sameArity(wrapped3, original) {
    try {
      Object.defineProperty(wrapped3, "length", { value: original.length });
    } catch {
    }
    return wrapped3;
  }
  function wrapFactoryExports(factory, patch) {
    const tryPatch = (exports) => Boolean(exports) && typeof exports === "object" && patch(exports);
    return sameArity(function(...args) {
      const result = Reflect.apply(factory, this, args);
      for (const candidate of [result, ...args.slice(-2)]) {
        try {
          if (tryPatch(candidate)) break;
          if (candidate && typeof candidate === "object" && tryPatch(candidate.exports)) {
            break;
          }
        } catch {
        }
      }
      return result;
    }, factory);
  }

  // inject/src/messenger/lib/pinned-chats-section.ts
  var THREAD_LIST_MODULE = "MWThreadList.react";
  var PINNED_SECTION_SLOT = "cr:34927";
  var PINNED_UTILS_MODULE = "MWLSPinnedThreadUtils";
  var INBOX_ENTRY_POINT = "inboxThreadList";
  function isPinnedListView(props, idString) {
    if (!props || typeof props !== "object") return false;
    const list = props;
    if (list.lsEntryPoint !== INBOX_ENTRY_POINT || list.customThreadFilter != null) return false;
    if (list.filter == null) return true;
    try {
      return String(idString(list.filter)) === "0";
    } catch (_) {
      return false;
    }
  }
  function hasMethods(value, names) {
    return !!value && (typeof value === "object" || typeof value === "function") && names.every((name) => typeof value[name] === "function");
  }
  var keepEveryThread = () => true;
  function createParts(load, store, hooks) {
    const react2 = load("react");
    const i64 = load("I64");
    const queries = load("ReQL");
    const suspense = load("ReQLSuspense");
    const useReStore = defaultExport(load("useReStore"));
    const ThreadListItem = defaultExport(load("MWThreadListItem.react"));
    const ThreadKeyProvider = load("MWThreadKey.react")?.MWThreadKeyProvider;
    const DialogProvider = defaultExport(load("CometTransientDialogProvider.react"));
    if (!hasMethods(react2, [
      "createElement",
      "createContext",
      "useContext",
      "useSyncExternalStore",
      "useMemo",
      "useEffect",
      "useRef"
    ]) || !react2.Suspense || typeof react2.Component !== "function" || !hasMethods(i64, ["of_string", "to_string", "equal"]) || !hasMethods(queries, ["fromTableAscending"]) || !hasMethods(suspense, ["useFirst"]) || typeof useReStore !== "function" || !ThreadListItem || !ThreadKeyProvider || !DialogProvider)
      return null;
    const int64 = i64;
    const threads = queries;
    const rows = suspense;
    const h = react2.createElement;
    const { Suspense, useContext, useEffect, useMemo, useRef, useSyncExternalStore } = react2;
    const readStore = useReStore;
    const authority = defaultExport(load("LSAuthorityLevel"));
    const intEnum = load("LSIntEnum");
    const partial = authority?.CLIENT_PARTIAL;
    const complete = (thread2) => typeof partial !== "number" || !hasMethods(intEnum, ["toNumber"]) || intEnum.toNumber(thread2.authorityLevel) > partial;
    const isPhonePinned = load(PINNED_UTILS_MODULE)?.isPinnedThread;
    let routerContext = null;
    try {
      routerContext = defaultExport(
        pageRequire()?.("CometRouterDispatcherContext")
      );
    } catch (_) {
    }
    const router = routerContext?.Provider ? routerContext : react2.createContext(null);
    const ListView = react2.createContext(false);
    let failed = false;
    const failureListeners = /* @__PURE__ */ new Set();
    const subscribeFailure = (listener) => {
      failureListeners.add(listener);
      return () => failureListeners.delete(listener);
    };
    const hasFailed = () => failed;
    const Base = react2.Component;
    class Boundary extends Base {
      constructor() {
        super(...arguments);
        __publicField(this, "state", { failed: false });
      }
      static getDerivedStateFromError() {
        return { failed: true };
      }
      componentDidCatch(error) {
        hooks.onError(error);
        if (failed) return;
        failed = true;
        for (const listener of [...failureListeners]) listener();
      }
      render() {
        return this.state.failed ? null : this.props.children ?? null;
      }
    }
    function FallbackRow(props) {
      const pin = props.pin;
      const dispatcher = useContext(router);
      const path = `/messages/t/${pin.id}/`;
      const initial = ([...pin.name][0] ?? "").toLocaleUpperCase();
      const open = (event) => {
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
          return;
        if (!hasMethods(dispatcher, ["go"])) return;
        event.preventDefault();
        try {
          dispatcher.go(path, {});
        } catch (_) {
          location.assign(path);
        }
      };
      return h(
        "div",
        { role: "row", className: "chatpane-pinned-fallback", "data-chatpane-pinned-row": "" },
        h(
          "div",
          { role: "gridcell" },
          h(
            "a",
            {
              href: path,
              role: "link",
              "aria-label": pin.name,
              "data-chatpane-pinned-chat": "",
              onClick: open
            },
            h(
              "svg",
              { viewBox: "0 0 40 40", "aria-hidden": "true" },
              h("circle", { cx: 20, cy: 20, r: 20 }),
              h("text", { x: 20, y: 20, textAnchor: "middle", dominantBaseline: "central" }, initial)
            ),
            h("span", null, pin.name)
          )
        )
      );
    }
    function PinnedRow(props) {
      const pin = props.pin;
      const list = props.list;
      const db = readStore();
      const thread2 = rows.useFirst(
        () => threads.fromTableAscending(db?.tables?.threads).getKeyRange(int64.of_string(pin.id)),
        [db, pin.id],
        "ChatpanePinnedChats.row"
      );
      const ref = useRef(null);
      useEffect(() => {
        if (ref.current && !pin.synced) hooks.onRow(pin.id, ref.current);
      });
      if (!thread2 || !complete(thread2)) return pin.synced ? null : h(FallbackRow, { pin });
      if (!int64.equal(thread2.parentThreadKey, list.parentThreadKey)) return null;
      const selected = list.selectedThreadKey != null && int64.equal(list.selectedThreadKey, thread2.threadKey);
      return h(
        "div",
        { ref, "data-chatpane-pinned-row": "" },
        h(
          ThreadKeyProvider,
          { id: thread2.threadKey },
          h(
            DialogProvider,
            null,
            h(ThreadListItem, {
              lsEntryPoint: list.lsEntryPoint,
              lsSubEntryPoint: list.lsSubEntryPoint,
              messagingEntrypoint: list.messagingEntrypoint,
              onClose: list.onClose,
              selected,
              showFollowUpReminder: false,
              size: 56,
              thread: thread2
            })
          )
        )
      );
    }
    function PhonePinsInner(props) {
      const parentThreadKey = props.parentThreadKey;
      const parentKey = props.parentKey;
      const db = readStore();
      const found = rows.useArray?.(
        () => threads.fromTableAscending(db?.tables?.threads).filter(
          (thread2) => !!isPhonePinned(thread2.threadTags) && int64.equal(thread2.parentThreadKey, parentThreadKey) && complete(thread2)
        ),
        [db, parentKey],
        "ChatpanePinnedChats.phone"
      );
      const ids = useMemo(
        () => Array.isArray(found) ? found.map((thread2) => ({
          id: String(int64.to_string(thread2.threadKey)),
          active: Number(int64.to_string(thread2.lastActivityTimestampMs)) || 0
        })).sort((a, b) => b.active - a.active).map((thread2) => thread2.id).join(",") : "",
        [found]
      );
      useEffect(() => store.setSynced(ids ? ids.split(",") : []), [ids]);
      return null;
    }
    const PhonePins = typeof react2.memo === "function" ? react2.memo(PhonePinsInner, (prev, next) => prev.parentKey === next.parentKey) : PhonePinsInner;
    const readsPhonePins = typeof isPhonePinned === "function" && !!rows.useArray;
    function ChatpanePinnedChats(props) {
      const shown = useContext(ListView);
      const pins = useSyncExternalStore(store.subscribe, store.getSnapshot);
      const broken = useSyncExternalStore(subscribeFailure, hasFailed);
      if (!shown || broken || pins.length === 0 && !readsPhonePins) return null;
      const parentKey = props.parentThreadKey == null ? "" : String(int64.to_string(props.parentThreadKey));
      return h(
        Boundary,
        null,
        h(
          "div",
          { className: "chatpane-pinned-chats", role: "rowgroup", "aria-label": hooks.title() },
          ...pins.map(
            (pin) => h(Suspense, { key: pin.id, fallback: null }, h(PinnedRow, { pin, list: props }))
          )
        ),
        readsPhonePins ? h(
          Suspense,
          { fallback: null },
          h(PhonePins, { parentKey, parentThreadKey: props.parentThreadKey })
        ) : null
      );
    }
    function useChatpaneFilterPinnedThreads() {
      const shown = useContext(ListView);
      const ids = useSyncExternalStore(store.subscribe, store.getIds);
      const broken = useSyncExternalStore(subscribeFailure, hasFailed);
      return useMemo(
        () => shown && !broken && ids.size ? (thread2) => {
          const key = thread2?.threadKey;
          return key == null || !ids.has(String(int64.to_string(key)));
        } : keepEveryThread,
        [shown, broken, ids]
      );
    }
    const utils = /* @__PURE__ */ new WeakMap();
    return {
      Section: ChatpanePinnedChats,
      utils(original) {
        if (!original || typeof original !== "object") return original;
        let patched = utils.get(original);
        if (!patched) {
          patched = { ...original, useFilterPinnedThreads: useChatpaneFilterPinnedThreads };
          utils.set(original, patched);
        }
        return patched;
      },
      wrapList(list) {
        return function ChatpaneThreadList(props) {
          return h(
            ListView.Provider,
            { value: isPinnedListView(props, (value) => int64.to_string(value)) },
            h(list, props)
          );
        };
      }
    };
  }
  function listExports(result, args) {
    for (const candidate of [result, ...args.slice(-2)]) {
      for (const value of [candidate, candidate?.exports]) {
        if (value && typeof value === "object" && typeof value.default === "function")
          return value;
      }
    }
    return null;
  }
  function wrapThreadListFactory(factory, store, hooks) {
    return sameArity(function(...args) {
      const require2 = args[1];
      const load = args[3];
      if (typeof require2 !== "function" || typeof load !== "function")
        return Reflect.apply(factory, this, args);
      let parts = null;
      try {
        parts = createParts(load, store, hooks);
      } catch (error) {
        hooks.onError(error);
      }
      args[1] = sameArity(function(...names) {
        if (parts && names[0] === PINNED_SECTION_SLOT) return parts.Section;
        return Reflect.apply(require2, this, names);
      }, require2);
      args[3] = sameArity(function(...names) {
        const value = Reflect.apply(load, this, names);
        return parts && names[0] === PINNED_UTILS_MODULE ? parts.utils(value) : value;
      }, load);
      const result = Reflect.apply(factory, this, args);
      try {
        const exports = parts && listExports(result, args);
        if (parts && exports) exports.default = parts.wrapList(exports.default);
      } catch (error) {
        hooks.onError(error);
      }
      return result;
    }, factory);
  }
  function interceptThreadListModule(define, store, hooks) {
    return new Proxy(define, {
      apply(target, thisArg, args) {
        if (args[0] === THREAD_LIST_MODULE && typeof args[2] === "function") {
          args[2] = wrapThreadListFactory(args[2], store, hooks);
        }
        return Reflect.apply(target, thisArg, args);
      }
    });
  }

  // inject/src/messenger/features/pinned-chats.ts
  var CHANGED_EVENT = "chatpane:pinned-chats-changed";
  var account = null;
  async function request(change) {
    const owner = account;
    if (!owner || typeof chatpanePinnedChats !== "function") return null;
    try {
      const snapshot = parsePinnedSnapshot(
        await chatpanePinnedChats(change ? { account: owner, ...change } : { account: owner })
      );
      return owner === account ? snapshot : null;
    } catch (_) {
      diag("pinned-chats.sync", "request failed");
      return null;
    }
  }
  var sync = createPinnedChatsSync(pinnedChats, request);
  function isChatPinned(id) {
    return pinnedChats.getIds().has(id);
  }
  function canPinChat(id) {
    return account !== null && (pinnedChats.getSynced().includes(id) || pinnedChats.getState().pins.length < MAX_PINNED_CHATS);
  }
  function setChatPinned(id, name, pinned) {
    if (!account) return;
    const onPhone = pinnedChats.getSynced().includes(id);
    if (!pinned) return void sync.change({ op: onPhone ? "hide" : "unpin", id });
    if (pinnedChats.getState().hidden.includes(id)) void sync.change({ op: "unhide", id });
    if (!onPhone) void sync.change({ op: "pin", id, name });
  }
  function interceptPinnedChatModules(define) {
    const rowNames = /* @__PURE__ */ new WeakMap();
    return interceptThreadListModule(define, pinnedChats, {
      title: () => t("page.pinned_chats.title"),
      // Keep the remembered name in step with what the chat list shows, for
      // when the chat isn't loaded on a later start.
      onRow(id, row) {
        const name = chatRowName(row);
        if (!account || rowNames.get(row) === name) return;
        rowNames.set(row, name);
        void sync.change({ op: "rename", id, name });
      },
      onError: (error) => diag("pinned-chats.section", error instanceof Error ? error.name : "render failed")
    });
  }
  function initPinnedChats() {
    if (!window.__TAURI_INTERNALS__) return;
    account = accountId(document.cookie);
    if (!account) return;
    window.addEventListener(CHANGED_EVENT, () => void sync.refresh());
    void sync.refresh();
  }

  // inject/src/messenger/features/context-menu.ts
  var MAX_BLOB = 512 * 1024 * 1024;
  var MAX_CLIPBOARD_IMAGE = 16 * 1024 * 1024;
  var MAX_NATIVE_CONTEXT_VALUE = 64 * 1024;
  var IMAGE_CONTEXT_MENU_KEYS = [
    "shared.context.copy_image",
    "shared.context.download_image",
    "shared.context.share",
    "shared.context.copy_image_address",
    "shared.context.open_image_in_browser"
  ];
  var VIDEO_CONTEXT_MENU_KEYS = [
    "shared.context.download_video",
    "shared.context.share",
    "shared.context.copy_video_address"
  ];
  var LINK_CONTEXT_MENU_KEYS = [
    "shared.context.copy_link_address",
    "shared.context.open_link_in_browser"
  ];
  var ROW_LABELS = Object.fromEntries(
    [
      ...IMAGE_CONTEXT_MENU_KEYS,
      ...VIDEO_CONTEXT_MENU_KEYS,
      ...LINK_CONTEXT_MENU_KEYS,
      ...MESSAGE_CONTEXT_MENU_KEYS,
      ...CHAT_PIN_CONTEXT_MENU_KEYS,
      ...CHAT_ROW_CONTEXT_MENU_KEYS,
      ...CHAT_EXPORT_CONTEXT_MENU_KEYS
    ].map((key) => [key, t(key)])
  );
  var ROW_LANGUAGE = language();
  var nativeAddEventListener2 = EventTarget.prototype.addEventListener;
  var nativeRemoveEventListener2 = EventTarget.prototype.removeEventListener;
  var nativeObjectDefineProperty = Object.defineProperty;
  var nativeObjectEntries = Object.entries;
  var nativeReflectApply3 = Reflect.apply;
  var nativeSetStyleProperty = CSSStyleDeclaration.prototype.setProperty;
  var nativeSetTimeout4 = setTimeout;
  var nativeClearTimeout4 = clearTimeout;
  var nativeAttachShadow = Element.prototype.attachShadow;
  var nativeAppendChild = Node.prototype.appendChild;
  var nativeContains = Node.prototype.contains;
  var nativeCreateElement = Document.prototype.createElement;
  var nativeFocus = HTMLElement.prototype.focus;
  var nativeGetBoundingClientRect = Element.prototype.getBoundingClientRect;
  var nativeGetEventTarget = Object.getOwnPropertyDescriptor(Event.prototype, "target")?.get;
  var nativeGetMouseClientX = Object.getOwnPropertyDescriptor(MouseEvent.prototype, "clientX")?.get;
  var nativeGetMouseClientY = Object.getOwnPropertyDescriptor(MouseEvent.prototype, "clientY")?.get;
  var nativePreventDefault = Event.prototype.preventDefault;
  var nativeRemove = Element.prototype.remove;
  var nativeStopPropagation = Event.prototype.stopPropagation;
  var nativeGetRectX = Object.getOwnPropertyDescriptor(DOMRectReadOnly.prototype, "x")?.get;
  var nativeGetRectY = Object.getOwnPropertyDescriptor(DOMRectReadOnly.prototype, "y")?.get;
  var nativeGetRectWidth = Object.getOwnPropertyDescriptor(DOMRectReadOnly.prototype, "width")?.get;
  var nativeGetRectHeight = Object.getOwnPropertyDescriptor(
    DOMRectReadOnly.prototype,
    "height"
  )?.get;
  var nativeGetKeyboardKey = Object.getOwnPropertyDescriptor(KeyboardEvent.prototype, "key")?.get;
  var nativeGetStyle = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "style")?.get;
  var nativeSetAttribute = Element.prototype.setAttribute;
  var nativeSetTextContent = Object.getOwnPropertyDescriptor(Node.prototype, "textContent")?.set;
  var nativeSetTabIndex = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "tabIndex")?.set;
  var NativePromise2 = Promise;
  var NativeFileReader = FileReader;
  var nativeReadAsDataURL = FileReader.prototype.readAsDataURL;
  var nativeGetFileReaderResult = Object.getOwnPropertyDescriptor(
    FileReader.prototype,
    "result"
  )?.get;
  var NativeUint8Array = Uint8Array;
  var nativeGetRandomValues = crypto.getRandomValues.bind(crypto);
  var nativeShowContextMenu = typeof chatpaneShowContextMenu === "function" ? chatpaneShowContextMenu : void 0;
  var appendOwn = (items, item) => {
    nativeReflectApply3(nativeObjectDefineProperty, void 0, [
      items,
      `${items.length}`,
      { value: item, writable: true, enumerable: true, configurable: true }
    ]);
  };
  var setStyleProperty = (style, property, value) => {
    nativeReflectApply3(nativeSetStyleProperty, style, [property, value]);
  };
  var applyStyles = (style, values) => {
    for (const [property, value] of nativeReflectApply3(nativeObjectEntries, void 0, [values])) {
      setStyleProperty(style, cssPropertyName(property), value);
    }
  };
  var rectOf = (el) => {
    const r = nativeReflectApply3(nativeGetBoundingClientRect, el, []);
    return {
      x: nativeReflectApply3(nativeGetRectX, r, []),
      y: nativeReflectApply3(nativeGetRectY, r, []),
      width: nativeReflectApply3(nativeGetRectWidth, r, []),
      height: nativeReflectApply3(nativeGetRectHeight, r, [])
    };
  };
  var eventTargetOf = (event) => nativeReflectApply3(nativeGetEventTarget, event, []);
  var clientPointOf = (event) => ({
    x: nativeReflectApply3(nativeGetMouseClientX, event, []),
    y: nativeReflectApply3(nativeGetMouseClientY, event, [])
  });
  var isMac2 = /mac/i.test(navigator.platform) || /mac/i.test(navigator.userAgent);
  var isLinux = !isMac2 && /linux/i.test(navigator.platform);
  function contextActionToken() {
    const bytes = new NativeUint8Array(16);
    nativeGetRandomValues(bytes);
    const hex = "0123456789abcdef";
    let token = "";
    for (let index = 0; index < bytes.length; index += 1) {
      const byte = bytes[index] ?? 0;
      token += (hex[byte >> 4] ?? "") + (hex[byte & 15] ?? "");
    }
    return token;
  }
  var KEYBOARD_MENU_TTL_MS = 1e3;
  var nativeActionHandlers = [];
  var nativeMenuGeneration = 0;
  var nativeDismissArmed = false;
  var onNativeDismissInput = (event) => {
    if (event.isTrusted) invalidateNativeMenu();
  };
  var onNativeDismissVisibility = () => {
    if (document.hidden) invalidateNativeMenu();
  };
  var disarmNativeDismiss = () => {
    if (!nativeDismissArmed) return;
    nativeDismissArmed = false;
    nativeReflectApply3(nativeRemoveEventListener2, document, [
      "pointerdown",
      onNativeDismissInput,
      true
    ]);
    nativeReflectApply3(nativeRemoveEventListener2, document, ["keydown", onNativeDismissInput, true]);
    nativeReflectApply3(nativeRemoveEventListener2, document, [
      "visibilitychange",
      onNativeDismissVisibility,
      true
    ]);
  };
  var armNativeDismiss = () => {
    disarmNativeDismiss();
    nativeDismissArmed = true;
    nativeReflectApply3(nativeAddEventListener2, document, ["pointerdown", onNativeDismissInput, true]);
    nativeReflectApply3(nativeAddEventListener2, document, ["keydown", onNativeDismissInput, true]);
    nativeReflectApply3(nativeAddEventListener2, document, [
      "visibilitychange",
      onNativeDismissVisibility,
      true
    ]);
  };
  var invalidateNativeMenu = () => {
    nativeMenuGeneration += 1;
    nativeActionHandlers = [];
    disarmNativeDismiss();
  };
  async function runNativeAction(event) {
    const detail = event.detail;
    if (!detail || typeof detail !== "object") return;
    const { action: action2, signature } = detail;
    if (typeof action2 !== "string" || !chatpaneVerifyResult) return;
    const generation2 = nativeMenuGeneration;
    const handlers = nativeActionHandlers;
    if (!handlers.length) return;
    if (!await chatpaneVerifyResult("chatpane:context-action", { action: action2 }, signature)) return;
    if (generation2 !== nativeMenuGeneration) return;
    for (let index = 0; index < handlers.length; index += 1) {
      const handler = handlers[index];
      if (!handler || handler[0] !== action2) continue;
      invalidateNativeMenu();
      handler[1]();
      return;
    }
  }
  function showNativeContextMenu(items, position) {
    const nativeItems = [];
    invalidateNativeMenu();
    const generation2 = nativeMenuGeneration;
    for (let index = 0; index < items.length; index += 1) {
      const item = items[index];
      if (!item) continue;
      const action2 = contextActionToken();
      const run2 = () => {
        item[1](isMac2 ? action2 : void 0);
      };
      appendOwn(nativeActionHandlers, [action2, run2]);
      const nativeItem = { label: item[0], action: action2 };
      if (item[2]) nativeItem.value = item[2];
      if (item[3]) nativeItem.reaction = true;
      if (item[3]?.checked) nativeItem.checked = true;
      appendOwn(nativeItems, nativeItem);
    }
    if (!nativeShowContextMenu) {
      invalidateNativeMenu();
      return NativePromise2.reject(new Error("native context menu unavailable"));
    }
    armNativeDismiss();
    return nativeShowContextMenu(nativeItems, position ?? void 0).catch((error) => {
      if (generation2 !== nativeMenuGeneration) return;
      invalidateNativeMenu();
      throw error;
    });
  }
  async function shareSrc(src, fallbackName, fx, fy, action2) {
    await chatpaneClaimContextAction(action2);
    const { id } = await downloadSrc(src, fallbackName, action2);
    await chatpaneShareDownload(id, fx, fy, action2);
  }
  async function mediaBlob(src, maxSize) {
    const inline = src.startsWith("data:");
    const blob = inline ? dataUrlBlob(src) : null;
    if (inline && !blob) throw new Error("malformed data URL");
    if (blob) {
      if (blob.size > maxSize) throw new Error("file too large");
      return blob;
    }
    const res = await fetch(src);
    if (!res.ok) throw new Error(`fetch failed (${res.status})`);
    if (Number(res.headers.get("content-length")) > maxSize) throw new Error("file too large");
    const fetched = await res.blob();
    if (fetched.size > maxSize) throw new Error("file too large");
    return fetched;
  }
  async function pngBlob(blob) {
    const bitmap = await createImageBitmap(blob);
    const canvas = document.createElement("canvas");
    try {
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      canvas.getContext("2d")?.drawImage(bitmap, 0, 0);
    } catch (error) {
      canvas.width = 0;
      canvas.height = 0;
      throw error;
    } finally {
      bitmap.close();
    }
    return new Promise((resolve, reject) => {
      try {
        canvas.toBlob((png) => {
          canvas.width = 0;
          canvas.height = 0;
          if (png) resolve(png);
          else reject(new Error("image conversion failed"));
        }, "image/png");
      } catch (error) {
        canvas.width = 0;
        canvas.height = 0;
        reject(error);
      }
    });
  }
  var copyAddress = (text2) => navigator.clipboard?.writeText(cleanSharedUrl(text2)).then(() => toast(t("shared.context.address_copied"))).catch(() => toast(t("shared.context.copy_failed")));
  var copyText = (text2) => navigator.clipboard?.writeText(text2).then(() => toast(t("shared.context.text_copied"))).catch(() => toast(t("shared.context.copy_failed")));
  async function downloadSrc(src, fallbackName, action2) {
    const blob = await mediaBlob(src, MAX_BLOB);
    const href = URL.createObjectURL(blob);
    let name = friendlyDownloadName(filenameFromUrl(src, location.href) || fallbackName);
    if (!name.includes(".")) {
      const ext = ((blob.type || "").split("/")[1] || "").split(";")[0];
      if (ext) name += `.${ext}`;
    }
    const a = document.createElement("a");
    a.href = href;
    a.download = name;
    a.setAttribute("data-chatpane-native-download", "");
    a.style.display = "none";
    document.body.appendChild(a);
    try {
      if (action2) await chatpanePrepareDownload(action2, href);
      if (window.__CHATPANE_SETTINGS__?.download_behavior === "ask") {
        await chatpaneChooseDownload(href, name);
      }
      const completion = waitForNativeDownload(window, href, chatpaneVerifyResult);
      a.click();
      return await completion;
    } finally {
      a.remove();
      URL.revokeObjectURL(href);
    }
  }
  async function copyImageSrc(src, action2) {
    if (action2) await chatpaneClaimContextAction(action2);
    const blob = await mediaBlob(src, action2 ? MAX_CLIPBOARD_IMAGE : MAX_BLOB);
    if (!action2) {
      const image = ClipboardItem.supports?.(blob.type) === false ? await pngBlob(blob) : blob;
      await navigator.clipboard.write([new ClipboardItem({ [image.type]: image })]);
      return;
    }
    const dataUrl2 = await new NativePromise2((resolve, reject) => {
      if (!nativeGetFileReaderResult) {
        reject(new Error("native FileReader result getter unavailable"));
        return;
      }
      const reader = new NativeFileReader();
      nativeReflectApply3(nativeAddEventListener2, reader, [
        "load",
        () => {
          const result = nativeReflectApply3(nativeGetFileReaderResult, reader, []);
          if (typeof result === "string") resolve(result);
          else reject(new Error("image conversion failed"));
        },
        { once: true }
      ]);
      nativeReflectApply3(nativeAddEventListener2, reader, [
        "error",
        () => reject(new Error("image conversion failed")),
        { once: true }
      ]);
      nativeReflectApply3(nativeReadAsDataURL, reader, [blob]);
    });
    await chatpaneCopyImage(dataUrl2, action2);
  }
  var ctxMenu = null;
  var ctxMenuReturnFocus = null;
  var closeMenuFromClick = (event) => {
    if (!ctxMenu || eventTargetOf(event) === ctxMenu) return;
    closeMenu();
  };
  var closeMenuFromScroll = () => {
    if (!ctxMenu) return;
    closeMenu();
  };
  var closeMenu = (restoreFocus = false) => {
    invalidateNativeMenu();
    if (ctxMenu) nativeReflectApply3(nativeRemove, ctxMenu, []);
    ctxMenu = null;
    nativeReflectApply3(nativeRemoveEventListener2, document, ["click", closeMenuFromClick, true]);
    nativeReflectApply3(nativeRemoveEventListener2, document, ["scroll", closeMenuFromScroll, true]);
    if (restoreFocus && ctxMenuReturnFocus) {
      nativeReflectApply3(nativeFocus, ctxMenuReturnFocus, [{ preventScroll: true }]);
    }
    ctxMenuReturnFocus = null;
  };
  function initContextMenu() {
    if (!nativeGetRectX || !nativeGetRectY || !nativeGetRectWidth || !nativeGetRectHeight || !nativeGetEventTarget || !nativeGetMouseClientX || !nativeGetMouseClientY || !nativeGetKeyboardKey || !nativeGetStyle || !nativeSetTextContent || !nativeSetTabIndex)
      return;
    nativeReflectApply3(nativeAddEventListener2, window, [
      "chatpane:context-action",
      runNativeAction,
      true
    ]);
    let menuRequest = 0;
    const abandonMenu = (event) => {
      if (!event.isTrusted) return;
      if (event.type === "keydown") {
        const key = nativeReflectApply3(nativeGetKeyboardKey, event, []);
        if (key !== "Escape") return;
      }
      menuRequest += 1;
    };
    const openContextMenu = async (target, contextPoint, keyboard, prevent, selectedByClick = false) => {
      const anchor = target.closest?.("a[href]");
      const chatRow = anchor && chatRowFor(anchor);
      const video = chatRow ? null : target.closest?.("video") || (target.closest?.("div")?.querySelector?.("video") ?? null);
      const img = chatRow ? null : target.closest?.("img[alt]");
      const imgSrc = img && (img.currentSrc || img.src);
      const vidSrc = video && (video.currentSrc || video.src);
      const linkHref = chatRow ? void 0 : anchor?.href;
      const fx = contextPoint.x / Math.max(1, innerWidth);
      const fy = contextPoint.y / Math.max(1, innerHeight);
      const items = [];
      const addItem = (item) => {
        appendOwn(items, item);
      };
      if (imgSrc) {
        addItem([
          IMAGE_CONTEXT_MENU_KEYS[0],
          (action2) => copyImageSrc(imgSrc, action2).then(() => toast(t("page.context.image_copied"))).catch(() => toast(t("shared.context.copy_failed")))
        ]);
        addItem([
          IMAGE_CONTEXT_MENU_KEYS[1],
          () => downloadSrc(imgSrc, "image").then(({ url }) => toastDownloadSaved(url)).catch((error) => toastDownloadFailure(error))
        ]);
        if (isMac2) {
          addItem([
            IMAGE_CONTEXT_MENU_KEYS[2],
            (action2) => action2 ? shareSrc(imgSrc, "image", fx, fy, action2).catch(
              (error) => toastDownloadFailure(error, t("page.context.share_failed"))
            ) : void 0
          ]);
        }
        addItem([IMAGE_CONTEXT_MENU_KEYS[3], () => copyAddress(imgSrc), cleanSharedUrl(imgSrc)]);
        addItem([IMAGE_CONTEXT_MENU_KEYS[4], () => openUrl(imgSrc)]);
      } else if (vidSrc) {
        addItem([
          VIDEO_CONTEXT_MENU_KEYS[0],
          () => downloadSrc(vidSrc, "video").then(({ url }) => toastDownloadSaved(url)).catch((error) => toastDownloadFailure(error))
        ]);
        if (isMac2) {
          addItem([
            VIDEO_CONTEXT_MENU_KEYS[1],
            (action2) => action2 ? shareSrc(vidSrc, "video", fx, fy, action2).catch(
              (error) => toastDownloadFailure(error, t("page.context.share_failed"))
            ) : void 0
          ]);
        }
        addItem([VIDEO_CONTEXT_MENU_KEYS[2], () => copyAddress(vidSrc), cleanSharedUrl(vidSrc)]);
      } else if (linkHref && !linkHref.startsWith("javascript:")) {
        addItem([LINK_CONTEXT_MENU_KEYS[0], () => copyAddress(linkHref), cleanSharedUrl(linkHref)]);
        addItem([LINK_CONTEXT_MENU_KEYS[1], () => openUrl(linkHref)]);
      }
      const selection = getSelection();
      const selected = !selectedByClick && selection !== null && !selection.isCollapsed && selection.containsNode(target, true);
      const message = (imgSrc || vidSrc || !items.length) && !(selected && !items.length) ? messageFor(target) ?? null : null;
      const conversation = selected ? null : chatRow;
      if (!items.length && !message && !conversation) {
        closeMenu();
        return;
      }
      prevent();
      if (selectedByClick && selection && !selection.isCollapsed) selection.collapseToEnd();
      const focusableSelector = 'a[href], button, input, select, textarea, [tabindex], [contenteditable="true"]';
      const previouslyFocused = document.activeElement;
      const priorReturnFocus = ctxMenu && nativeReflectApply3(nativeContains, ctxMenu, [previouslyFocused]) ? ctxMenuReturnFocus : previouslyFocused instanceof HTMLElement && previouslyFocused !== document.body ? previouslyFocused : null;
      closeMenu();
      const keyboardPoint = message || keyboard ? keyboardMenuPoint(
        contextPoint,
        rectOf(target),
        rectOf(message ? messageTextBlock(message) ?? message : target)
      ) : null;
      menuRequest += 1;
      const request3 = menuRequest;
      const readAbandonably = async (read) => {
        nativeReflectApply3(nativeAddEventListener2, document, ["pointerdown", abandonMenu, true]);
        nativeReflectApply3(nativeAddEventListener2, document, ["keydown", abandonMenu, true]);
        try {
          return await read();
        } finally {
          nativeReflectApply3(nativeRemoveEventListener2, document, ["pointerdown", abandonMenu, true]);
          nativeReflectApply3(nativeRemoveEventListener2, document, ["keydown", abandonMenu, true]);
        }
      };
      if (conversation) {
        const href = conversation.getAttribute("href") ?? "";
        const actions = await readAbandonably(() => readChatRowActions(conversation));
        if (request3 !== menuRequest) return;
        const threadId = threadIdFromHref(href);
        if (threadId && isChatPinned(threadId)) {
          addItem([CHAT_PIN_CONTEXT_MENU_KEYS[1], () => setChatPinned(threadId, "", false)]);
        } else if (threadId && canPinChat(threadId)) {
          const name = chatRowName(conversation);
          addItem([CHAT_PIN_CONTEXT_MENU_KEYS[0], () => setChatPinned(threadId, name, true)]);
        }
        for (let index = 0; index < actions.length; index += 1) {
          const action2 = actions[index];
          if (action2) addItem([action2, () => runChatRowAction(href, action2)]);
        }
        if (threadId) {
          addItem([
            CHAT_EXPORT_CONTEXT_MENU_KEYS[0],
            () => startConversationExport("html", threadId)
          ]);
          addItem([
            CHAT_EXPORT_CONTEXT_MENU_KEYS[1],
            () => startConversationExport("json", threadId)
          ]);
        }
        if (!items.length) {
          toast(t("page.context.no_conversation_actions"));
          return;
        }
      }
      let hasReactions = false;
      if (message) {
        const offer = await readAbandonably(() => readMessageOffer(message));
        if (request3 !== menuRequest) return;
        hasReactions = offer.reactions.length > 0;
        for (let index = 0; index < offer.reactions.length; index += 1) {
          const reaction = offer.reactions[index];
          if (reaction)
            addItem([
              reactionLabel(reaction.emoji),
              () => reactTo(message, reaction.emoji),
              void 0,
              reaction
            ]);
        }
        const actions = messageActions(offer);
        for (let index = 0; index < actions.length; index += 1) {
          const action2 = actions[index];
          if (action2 === MESSAGE_CONTEXT_MENU_KEYS[1])
            addItem([action2, () => copyText(offer.text), offer.text]);
          else if (action2) addItem([action2, () => runMessageAction(message, action2)]);
        }
        if (!items.length) {
          toast(t("page.context.no_message_actions"));
          return;
        }
      }
      let nativeItemsAreValid = true;
      for (let index = 0; index < items.length; index += 1) {
        const item = items[index];
        if (item?.[2] && item[2].length > MAX_NATIVE_CONTEXT_VALUE) {
          nativeItemsAreValid = false;
          break;
        }
      }
      const nativeImageCopyIsSafe = isMac2 || !imgSrc;
      const nativeTakesKeyboard = !keyboard || !isLinux;
      const nativeShowsReactionRow = isMac2 || isLinux || !hasReactions;
      if (nativeShowContextMenu && nativeItemsAreValid && nativeImageCopyIsSafe && nativeTakesKeyboard && nativeShowsReactionRow) {
        try {
          const zoom = (Number(window.__CHATPANE_SETTINGS__?.zoom) || 100) / 100;
          const point = keyboardPoint ?? (isLinux ? [contextPoint.x, contextPoint.y] : null);
          await showNativeContextMenu(
            items,
            point ? [Math.round(point[0] * zoom), Math.round(point[1] * zoom)] : null
          );
          return;
        } catch {
          if (request3 !== menuRequest) return;
        }
      }
      closeMenu();
      ctxMenuReturnFocus = target.closest?.(focusableSelector) ?? priorReturnFocus;
      ctxMenu = nativeReflectApply3(nativeCreateElement, document, ["div"]);
      const ctxMenuStyle = nativeReflectApply3(nativeGetStyle, ctxMenu, []);
      applyStyles(ctxMenuStyle, {
        position: "fixed",
        left: `${keyboardPoint?.[0] ?? contextPoint.x}px`,
        top: `${keyboardPoint?.[1] ?? contextPoint.y}px`,
        zIndex: "2147483647"
      });
      const shadow = nativeReflectApply3(nativeAttachShadow, ctxMenu, [
        { mode: "closed" }
      ]);
      const menu = nativeReflectApply3(nativeCreateElement, document, ["div"]);
      nativeReflectApply3(nativeSetAttribute, menu, ["role", "menu"]);
      nativeReflectApply3(nativeSetAttribute, menu, ["lang", ROW_LANGUAGE.lang]);
      nativeReflectApply3(nativeSetAttribute, menu, ["dir", ROW_LANGUAGE.dir]);
      nativeReflectApply3(nativeSetAttribute, menu, [
        "aria-label",
        t(
          message ? "page.context.message_actions" : conversation ? "page.context.conversation_actions" : "page.context.media_actions"
        )
      ]);
      const menuStyle = nativeReflectApply3(nativeGetStyle, menu, []);
      applyStyles(menuStyle, {
        background: "var(--card-background, Canvas)",
        color: "var(--primary-text, CanvasText)",
        border: "1px solid var(--divider, rgba(127,127,127,.3))",
        borderRadius: "8px",
        padding: "4px",
        boxShadow: "0 6px 24px rgba(0,0,0,.4)",
        minWidth: "170px",
        font: "13px -apple-system, system-ui, sans-serif"
      });
      const menuItems = [];
      let reactionRow = null;
      let previousGroup = null;
      const laidOutRects = [];
      let focusedIndex = 0;
      const activate = (fn, restoreFocus = false) => {
        closeMenu(restoreFocus);
        fn();
      };
      for (let index = 0; index < items.length; index += 1) {
        const item = items[index];
        if (!item) continue;
        const label = item[0];
        if (isMac2 && (label === IMAGE_CONTEXT_MENU_KEYS[2] || label === VIDEO_CONTEXT_MENU_KEYS[1])) {
          continue;
        }
        const fn = item[1];
        const rowIndex = menuItems.length;
        const reaction = item[3];
        const group = reaction ? 1 : MESSAGE_CONTEXT_MENU_KEYS.includes(label) ? 2 : conversation && CHAT_ROW_CONTEXT_MENU_KEYS.includes(label) ? 3 : conversation && CHAT_EXPORT_CONTEXT_MENU_KEYS.includes(label) ? 4 : conversation && CHAT_PIN_CONTEXT_MENU_KEYS.includes(label) ? 5 : 0;
        if (previousGroup !== null && previousGroup !== group) {
          const divider = nativeReflectApply3(nativeCreateElement, document, [
            "div"
          ]);
          nativeReflectApply3(nativeSetAttribute, divider, ["role", "separator"]);
          applyStyles(nativeReflectApply3(nativeGetStyle, divider, []), {
            height: "1px",
            margin: "4px 8px",
            background: "var(--divider, rgba(127,127,127,.3))"
          });
          nativeReflectApply3(nativeAppendChild, menu, [divider]);
        }
        previousGroup = group;
        const el = nativeReflectApply3(nativeCreateElement, document, ["div"]);
        nativeReflectApply3(nativeSetTextContent, el, [
          reaction ? label : ROW_LABELS[label] ?? label
        ]);
        nativeReflectApply3(nativeSetAttribute, el, [
          "role",
          reaction ? "menuitemcheckbox" : "menuitem"
        ]);
        if (reaction) {
          nativeReflectApply3(nativeSetAttribute, el, [
            "aria-label",
            t("page.context.react_with", { emoji: label })
          ]);
          nativeReflectApply3(nativeSetAttribute, el, ["aria-checked", `${reaction.checked}`]);
        }
        nativeReflectApply3(nativeSetTabIndex, el, [-1]);
        const elStyle = nativeReflectApply3(nativeGetStyle, el, []);
        applyStyles(elStyle, {
          padding: reaction ? "6px 8px" : "8px 12px",
          cursor: "pointer",
          borderRadius: "6px",
          outline: "none"
        });
        if (reaction) {
          applyStyles(elStyle, { fontSize: "18px", lineHeight: "1" });
          if (reaction.checked) setStyleProperty(elStyle, "box-shadow", "inset 0 0 0 2px Highlight");
        }
        nativeReflectApply3(nativeAddEventListener2, el, [
          "mouseenter",
          () => setStyleProperty(elStyle, "background", "var(--hover-overlay, rgba(127,127,127,.18))")
        ]);
        nativeReflectApply3(nativeAddEventListener2, el, [
          "mouseleave",
          () => setStyleProperty(elStyle, "background", "")
        ]);
        nativeReflectApply3(nativeAddEventListener2, el, [
          "focus",
          () => {
            focusedIndex = rowIndex;
            setStyleProperty(elStyle, "background", "var(--hover-overlay, rgba(127,127,127,.18))");
          }
        ]);
        nativeReflectApply3(nativeAddEventListener2, el, [
          "blur",
          () => setStyleProperty(elStyle, "background", "")
        ]);
        nativeReflectApply3(nativeAddEventListener2, el, [
          "click",
          (ev) => {
            if (!ev.isTrusted) return;
            nativeReflectApply3(nativeStopPropagation, ev, []);
            const expected = laidOutRects[rowIndex];
            const point = clientPointOf(ev);
            if (!expected || !pointerActivationIsSound(expected, rectOf(el), point.x, point.y)) {
              closeMenu();
              toast(t("page.context.action_cancelled"));
              return;
            }
            activate(fn);
          }
        ]);
        nativeReflectApply3(nativeAddEventListener2, el, [
          "keydown",
          (event) => {
            const key = nativeReflectApply3(nativeGetKeyboardKey, event, []);
            if (key !== "Enter" && key !== " ") return;
            if (!event.isTrusted) return;
            nativeReflectApply3(nativePreventDefault, event, []);
            nativeReflectApply3(nativeStopPropagation, event, []);
            activate(fn, true);
          }
        ]);
        appendOwn(menuItems, el);
        if (reaction) {
          if (!reactionRow) {
            reactionRow = nativeReflectApply3(nativeCreateElement, document, [
              "div"
            ]);
            nativeReflectApply3(nativeSetAttribute, reactionRow, ["role", "group"]);
            nativeReflectApply3(nativeSetAttribute, reactionRow, [
              "aria-label",
              t("shared.context.react")
            ]);
            applyStyles(nativeReflectApply3(nativeGetStyle, reactionRow, []), {
              display: "flex",
              gap: "2px"
            });
            nativeReflectApply3(nativeAppendChild, menu, [reactionRow]);
          }
          nativeReflectApply3(nativeAppendChild, reactionRow, [el]);
        } else {
          nativeReflectApply3(nativeAppendChild, menu, [el]);
        }
      }
      nativeReflectApply3(nativeAppendChild, shadow, [menu]);
      nativeReflectApply3(nativeAppendChild, document.body, [ctxMenu]);
      const r = rectOf(menu);
      if (r.x + r.width > innerWidth) {
        setStyleProperty(ctxMenuStyle, "left", `${innerWidth - r.width - 8}px`);
      }
      if (r.y + r.height > innerHeight) {
        setStyleProperty(ctxMenuStyle, "top", `${innerHeight - r.height - 8}px`);
      }
      for (let i = 0; i < menuItems.length; i += 1) {
        const row = menuItems[i];
        appendOwn(laidOutRects, row ? rectOf(row) : { x: 0, y: 0, width: 0, height: 0 });
      }
      nativeReflectApply3(nativeAddEventListener2, ctxMenu, [
        "keydown",
        (event) => {
          if (!event.isTrusted) return;
          const key = nativeReflectApply3(nativeGetKeyboardKey, event, []);
          const current2 = focusedIndex;
          let next = null;
          if (key === "ArrowDown") next = (current2 + 1) % menuItems.length;
          if (key === "ArrowUp") next = (current2 - 1 + menuItems.length) % menuItems.length;
          if (key === "Home") next = 0;
          if (key === "End") next = menuItems.length - 1;
          if (key === "Escape") {
            nativeReflectApply3(nativePreventDefault, event, []);
            closeMenu(true);
            return;
          }
          if (key === "Tab") {
            nativeReflectApply3(nativePreventDefault, event, []);
            closeMenu(true);
            return;
          }
          if (next !== null) {
            nativeReflectApply3(nativePreventDefault, event, []);
            focusedIndex = next;
            const nextItem = menuItems[next];
            if (nextItem) nativeReflectApply3(nativeFocus, nextItem, []);
          }
        }
      ]);
      focusedIndex = 0;
      const firstItem = menuItems[0];
      if (firstItem) nativeReflectApply3(nativeFocus, firstItem, [{ preventScroll: true }]);
      nativeReflectApply3(nativeSetTimeout4, window, [
        () => {
          nativeReflectApply3(nativeAddEventListener2, document, ["click", closeMenuFromClick, true]);
          nativeReflectApply3(nativeAddEventListener2, document, ["scroll", closeMenuFromScroll, true]);
        },
        0
      ]);
    };
    let keyboardMenu = null;
    let keyboardMenuTimer;
    const clearKeyboardMenu = () => {
      keyboardMenu = null;
      if (keyboardMenuTimer !== void 0) {
        nativeReflectApply3(nativeClearTimeout4, window, [keyboardMenuTimer]);
        keyboardMenuTimer = void 0;
      }
    };
    nativeReflectApply3(nativeAddEventListener2, window, ["blur", clearKeyboardMenu, true]);
    nativeReflectApply3(nativeAddEventListener2, window, [
      "keydown",
      (event) => {
        if (!event.isTrusted) return;
        const key = nativeReflectApply3(nativeGetKeyboardKey, event, []);
        if (key !== "ContextMenu" && !(key === "F10" && event.shiftKey)) return;
        const focused = document.activeElement;
        const message = focused && messageFor(focused);
        if (!focused || !message) return;
        const selection = getSelection();
        if (selection && !selection.isCollapsed && selection.containsNode(message, true)) return;
        nativeReflectApply3(nativePreventDefault, event, []);
        nativeReflectApply3(nativeStopPropagation, event, []);
        clearKeyboardMenu();
        keyboardMenu = { target: focused, at: Date.now() };
        keyboardMenuTimer = nativeReflectApply3(nativeSetTimeout4, window, [
          clearKeyboardMenu,
          KEYBOARD_MENU_TTL_MS
        ]);
        void openContextMenu(focused, { x: -1, y: -1 }, true, () => {
        });
      },
      true
    ]);
    let secondaryPress = null;
    nativeReflectApply3(nativeAddEventListener2, window, [
      "mousedown",
      (e) => {
        if (!e.isTrusted || !(e.button === 2 || isMac2 && e.button === 0 && e.ctrlKey)) return;
        secondaryPress = { collapsed: getSelection()?.isCollapsed ?? true, at: Date.now() };
      },
      true
    ]);
    nativeReflectApply3(nativeAddEventListener2, document, [
      "contextmenu",
      (e) => {
        if (!e.isTrusted) return;
        const target = eventTargetOf(e);
        const duplicate = keyboardMenu?.target === target && Date.now() - keyboardMenu.at < KEYBOARD_MENU_TTL_MS;
        clearKeyboardMenu();
        if (duplicate) {
          nativeReflectApply3(nativePreventDefault, e, []);
          return;
        }
        const selectedByClick = !!secondaryPress?.collapsed && Date.now() - secondaryPress.at < 1e3;
        secondaryPress = null;
        void openContextMenu(
          target,
          clientPointOf(e),
          false,
          () => nativeReflectApply3(nativePreventDefault, e, []),
          selectedByClick
        );
      },
      true
    ]);
  }

  // inject/src/messenger/lib/color.ts
  var rgb = (color) => {
    const m = color?.match(/rgba?\(([^)]+)\)/);
    if (!m) return null;
    const [r = NaN, g = NaN, b = NaN, a = 1] = m[1].split(",").map((v) => parseFloat(v));
    return Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b) ? { r, g, b, a } : null;
  };
  var isLightFill = (bg) => {
    const c = rgb(bg);
    return !!c && c.a > 0.9 && (c.r + c.g + c.b) / 3 > 200;
  };

  // inject/src/messenger/lib/login-page.ts
  function isLanguageFooterLink(link) {
    return link.href.trim() === "#";
  }
  function topLanguageLinkIndexes(links) {
    const indexes = links.flatMap((link, index) => isLanguageFooterLink(link) ? [index] : []);
    return indexes.length >= 2 ? indexes : [];
  }
  function isCookiePolicyHref(href) {
    try {
      const url = new URL(href, "https://www.facebook.com/");
      const host = url.hostname.toLowerCase();
      const metaOwned = host === "facebook.com" || host.endsWith(".facebook.com") || host === "meta.com" || host.endsWith(".meta.com") || host === "instagram.com" || host.endsWith(".instagram.com");
      if (!metaOwned) return false;
      return /(?:^|\/)(?:privacy|policies|cookie|cookies)(?:\/|$)/i.test(url.pathname);
    } catch {
      return false;
    }
  }
  function qualifiesCookieActionRow(scores) {
    return scores.length >= 2 && Math.max(...scores) > 40;
  }
  function lowestScoreIndex(scores) {
    if (!scores.length) return null;
    let lowest = 0;
    for (let index = 1; index < scores.length; index++) {
      if (scores[index] < scores[lowest]) lowest = index;
    }
    return lowest;
  }

  // inject/src/messenger/features/cookie-consent.ts
  var hasCookieConsentContext = (el) => {
    const links = [];
    if (el.matches?.("a[href]")) links.push(el);
    links.push(...el.querySelectorAll?.("a[href]") || []);
    return links.some((link) => isCookiePolicyHref(link.getAttribute("href") || ""));
  };
  var onFacebookHost = () => /(^|\.)facebook\.com$/i.test(location.hostname);
  var onFacebookLoginSurface = () => onFacebookHost() && (/\/login(?:\.php)?$/i.test(location.pathname) || location.pathname === "/" || !!document.querySelector('input[name="email"], input[name="pass"], input[type="password"]'));
  var beforeLogin = () => onFacebookLoginSurface() || onFacebookHost() && !/(?:^|;\s*)c_user=/.test(document.cookie);
  var visibleBox = (el) => {
    if (el?.nodeType !== 1) return null;
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return null;
    const s = getComputedStyle(el);
    if (s.display === "none" || s.visibility === "hidden") return null;
    return r;
  };
  var blueScore = (el) => {
    const c = rgb(getComputedStyle(el).backgroundColor);
    if (!c || c.a < 0.35) return null;
    const chroma = c.b - Math.max(c.r, c.g);
    return { score: chroma < 60 ? 0 : chroma + Math.max(0, c.b - 120), opaque: c.a > 0.9 };
  };
  var coversButton = (inner, button) => {
    const r = inner.getBoundingClientRect();
    return r.width * r.height >= 0.7 * button.width * button.height;
  };
  var primaryBlueScore = (el) => {
    let best = 0;
    for (let cur = el; cur && cur !== document.documentElement; cur = cur.parentElement) {
      const fill2 = blueScore(cur);
      if (!fill2) continue;
      best = Math.max(best, fill2.score);
      if (fill2.opaque) break;
    }
    const box = el.getBoundingClientRect();
    for (const inner of el.querySelectorAll("*")) {
      const fill2 = blueScore(inner);
      if (fill2 && coversButton(inner, box)) best = Math.max(best, fill2.score);
    }
    return best;
  };
  var actionButtonsIn = (root) => {
    const selector = 'button, [role="button"]';
    const buttons = [];
    if (root.matches?.(selector)) buttons.push(root);
    buttons.push(...root.querySelectorAll?.(selector) || []);
    const visible = buttons.filter((button) => {
      if (button.closest('[aria-hidden="true"]')) return false;
      const r = visibleBox(button);
      if (!r || r.width < 90 || r.height < 28) return false;
      if (button.disabled || button.getAttribute("aria-disabled") === "true")
        return false;
      if (button.hasAttribute("aria-expanded")) return false;
      if (button.getAttribute("aria-haspopup")) return false;
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      if (!hit || !button.contains(hit)) return false;
      return true;
    });
    return visible.filter(
      (button) => !visible.some((other) => other !== button && button.contains(other))
    );
  };
  var bottomActionRow = (root) => {
    const rootRect = visibleBox(root);
    if (!rootRect) return null;
    const buttons = actionButtonsIn(root).map((button) => ({ button, rect: button.getBoundingClientRect() })).sort((a, b) => a.rect.top - b.rect.top);
    const rows = [];
    for (const item of buttons) {
      const center = item.rect.top + item.rect.height / 2;
      let row = rows.find((candidate) => Math.abs(candidate.center - center) < 24);
      if (!row) {
        row = { center, items: [] };
        rows.push(row);
      }
      row.items.push(item);
      row.center = row.items.reduce((sum, i) => sum + i.rect.top + i.rect.height / 2, 0) / row.items.length;
    }
    return rows.filter((row) => row.items.length >= 2).map((row) => ({
      ...row,
      bottom: Math.max(...row.items.map((i) => i.rect.bottom)),
      primaryScore: Math.max(...row.items.map((i) => primaryBlueScore(i.button)))
    })).filter(
      (row) => qualifiesCookieActionRow(row.items.map((item) => primaryBlueScore(item.button)))
    ).sort((a, b) => b.bottom - a.bottom)[0]?.items;
  };
  function findOptionalCookieDeclineButton(root = document) {
    if (!beforeLogin()) return null;
    const roots = /* @__PURE__ */ new Set();
    for (const button of actionButtonsIn(root)) {
      let node = button.parentElement;
      for (let depth = 0; node && node !== document.body && depth < 12; depth++, node = node.parentElement) {
        const row = bottomActionRow(node);
        if (row?.length === 2 && hasCookieConsentContext(node) && !node.querySelector?.('input[name="email"], input[name="pass"], input[type="password"]')) {
          roots.add(node);
        }
      }
    }
    const candidates = [...roots].sort((a, b) => {
      const ar = a.getBoundingClientRect();
      const br = b.getBoundingClientRect();
      return ar.width * ar.height - br.width * br.height;
    });
    for (const candidate of candidates) {
      const row = bottomActionRow(candidate);
      if (!row) continue;
      const target = lowestScoreIndex(row.map((item) => primaryBlueScore(item.button)));
      if (target !== null) return row[target].button;
    }
    return null;
  }
  var isSignedInMessagesRoute = () => /(?:^|;\s*)c_user=[^;]+/.test(document.cookie) && /^\/messages(?:\/|$)/i.test(location.pathname);
  function initCookieAutoDecline() {
    if (!onFacebookHost() || isSignedInMessagesRoute()) return;
    let done = false;
    let scheduled = false;
    let retryTimer = 0;
    const deadline = Date.now() + 6e4;
    let observer;
    const stop = () => {
      observer?.disconnect();
      if (retryTimer) {
        clearTimeout(retryTimer);
        retryTimer = 0;
      }
    };
    const decline = (button) => {
      done = true;
      document.documentElement.setAttribute("data-chatpane-cookie-decline", "attempted");
      stop();
      button.dispatchEvent(
        new MouseEvent("mousedown", { bubbles: true, cancelable: true, view: window })
      );
      button.dispatchEvent(
        new MouseEvent("mouseup", { bubbles: true, cancelable: true, view: window })
      );
      button.click();
    };
    const scan = () => {
      scheduled = false;
      if (done) return;
      if (isSignedInMessagesRoute()) {
        done = true;
        stop();
        return;
      }
      const button = findOptionalCookieDeclineButton();
      if (button) {
        decline(button);
      } else if (Date.now() < deadline && !retryTimer) {
        retryTimer = setTimeout(() => {
          retryTimer = 0;
          schedule2();
        }, 250);
      } else if (Date.now() >= deadline) {
        stop();
      }
    };
    const schedule2 = () => {
      if (scheduled || done) return;
      scheduled = true;
      requestAnimationFrame(scan);
    };
    observer = new MutationObserver(schedule2);
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["aria-checked", "aria-expanded", "class", "role", "style"]
    });
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", schedule2, { once: true });
    }
    window.addEventListener("pageshow", schedule2);
    schedule2();
  }

  // inject/src/messenger/lib/dom-roots.ts
  function connectedRoots(roots) {
    return [...roots].filter((root) => {
      if (!root.isConnected) return false;
      for (let parent = root.parentElement; parent; parent = parent.parentElement) {
        if (roots.has(parent)) return false;
      }
      return true;
    });
  }

  // inject/src/messenger/lib/scroll-activity.ts
  var DEFAULT_SETTLE_MS = 180;
  function createScrollActivity(target, settleMs = DEFAULT_SETTLE_MS) {
    let active = false;
    let timer2;
    const queued = /* @__PURE__ */ new Set();
    const flush = () => {
      timer2 = void 0;
      active = false;
      if (!queued.size) return;
      const callbacks = [...queued];
      queued.clear();
      for (const fn of callbacks) {
        try {
          fn();
        } catch (_) {
        }
      }
    };
    const onScroll = () => {
      active = true;
      if (timer2 !== void 0) clearTimeout(timer2);
      timer2 = setTimeout(flush, settleMs);
    };
    let attached = false;
    const ensureAttached = () => {
      if (attached || !target) return;
      attached = true;
      target.addEventListener("scroll", onScroll, { capture: true, passive: true });
    };
    return {
      isScrolling() {
        ensureAttached();
        return active;
      },
      afterScroll(fn) {
        ensureAttached();
        if (!active) {
          fn();
          return;
        }
        queued.add(fn);
      },
      dispose() {
        if (attached && target) {
          target.removeEventListener("scroll", onScroll, { capture: true });
          attached = false;
        }
        if (timer2 !== void 0) {
          clearTimeout(timer2);
          timer2 = void 0;
        }
        active = false;
        queued.clear();
      }
    };
  }
  var shared = null;
  function sharedScrollActivity() {
    if (!shared) {
      shared = createScrollActivity(typeof document !== "undefined" ? document : null);
    }
    return shared;
  }
  function isScrolling() {
    return sharedScrollActivity().isScrolling();
  }
  function afterScroll(fn) {
    sharedScrollActivity().afterScroll(fn);
  }

  // inject/src/messenger/features/download-anchors.ts
  var stripDlTarget = (a) => {
    const el = a;
    if (el?.matches?.("a[download][target]")) {
      el.removeAttribute("target");
      el.removeAttribute("rel");
    }
  };
  var sweepDlAnchors = (root) => {
    stripDlTarget(root);
    root.querySelectorAll?.("a[download][target]").forEach(stripDlTarget);
  };
  var addedNodeSweeps = [];
  var queuedSweepRoots = /* @__PURE__ */ new Set();
  var sweepTimer = 0;
  var sweepsStarted = false;
  var runSweeps = () => {
    sweepTimer = 0;
    if (isScrolling()) {
      afterScroll(runSweeps);
      return;
    }
    const roots = connectedRoots(queuedSweepRoots);
    queuedSweepRoots.clear();
    for (const root of roots) {
      if (!root.isConnected) continue;
      for (const fn of addedNodeSweeps) fn(root);
    }
  };
  var sweepObserver = new MutationObserver((muts) => {
    for (const m of muts) {
      if (m.type === "attributes") stripDlTarget(m.target);
      else for (const n of m.addedNodes) if (n.nodeType === 1) queuedSweepRoots.add(n);
    }
    if (!sweepTimer && queuedSweepRoots.size) sweepTimer = setTimeout(runSweeps, 50);
  });
  var observeSweeps = () => sweepObserver.observe(document.documentElement, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ["target", "download"]
  });
  var ensureSweepObserver = () => {
    if (sweepsStarted) return;
    sweepsStarted = true;
    const deferred = !isMessengerSurfaceReady();
    whenMessengerReady(() => {
      if (!document.hidden) {
        observeSweeps();
        if (deferred) {
          for (const fn of addedNodeSweeps) fn(document.documentElement);
        }
      }
      document.addEventListener("visibilitychange", () => {
        if (document.hidden) {
          sweepObserver.disconnect();
          clearTimeout(sweepTimer);
          sweepTimer = 0;
          queuedSweepRoots.clear();
        } else {
          observeSweeps();
          for (const fn of addedNodeSweeps) fn(document.documentElement);
        }
      });
    });
  };
  function registerAddedNodeSweep(fn) {
    addedNodeSweeps.push(fn);
    ensureSweepObserver();
  }
  function initDownloadAnchors() {
    whenMessengerReady(startDownloadAnchors);
  }
  function startDownloadAnchors() {
    sweepDlAnchors(document.documentElement);
    watchDeniedDownloads(window, chatpaneVerifyResult, toastDownloadAccessDenied);
    registerAddedNodeSweep(sweepDlAnchors);
    document.addEventListener(
      "pointerdown",
      (e) => {
        const a = e.target?.closest?.("a[download][target]");
        if (a) stripDlTarget(a);
      },
      true
    );
    document.addEventListener(
      "click",
      (e) => {
        const a = e.target?.closest?.("a[download]");
        const href = a?.href;
        if (!a || !href || !/^(blob:|data:|https?:)/i.test(href)) return;
        if (a.hasAttribute("data-chatpane-native-download")) return;
        if (!e.isTrusted) return;
        a.removeAttribute("target");
        e.preventDefault();
        e.stopImmediatePropagation();
        downloadSrc(href, a.getAttribute("download") || "download").then(({ url }) => toastDownloadSaved(url)).catch((error) => toastDownloadFailure(error));
      },
      true
    );
  }

  // inject/src/messenger/features/emoji-images.ts
  var PREFETCH_MARGIN = 80;
  var SCAN_DELAY_MS = 50;
  var SCROLL_LISTENER_OPTIONS = { capture: true, passive: true };
  var RESIZE_LISTENER_OPTIONS = { passive: true };
  function rectOf2(element2) {
    const rect = element2.getBoundingClientRect();
    return { top: rect.top, right: rect.right, bottom: rect.bottom, left: rect.left };
  }
  function visibleClipFor(image, viewport, rectCache, scrollAncestorCache) {
    const dialog = image.closest('[role="dialog"]');
    if (!dialog) return viewport;
    const cachedRect = (el) => {
      let rect = rectCache.get(el);
      if (!rect) {
        rect = rectOf2(el);
        rectCache.set(el, rect);
      }
      return rect;
    };
    let clip = intersectImageClips(viewport, expandedImageClip(cachedRect(dialog), PREFETCH_MARGIN));
    const parent = image.parentElement;
    if (parent && parent !== dialog) {
      let scrollAncestor = scrollAncestorCache.get(parent);
      if (scrollAncestor === void 0) {
        scrollAncestor = null;
        let ancestor = parent;
        while (ancestor && ancestor !== dialog) {
          if (ancestor.scrollHeight > ancestor.clientHeight + 2) {
            scrollAncestor = ancestor;
            break;
          }
          ancestor = ancestor.parentElement;
        }
        scrollAncestorCache.set(parent, scrollAncestor);
      }
      if (scrollAncestor) {
        clip = intersectImageClips(
          clip,
          expandedImageClip(cachedRect(scrollAncestor), PREFETCH_MARGIN)
        );
      }
    }
    return clip;
  }
  function initEmojiImageLoading() {
    const sourceDescriptor = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "src");
    const nativeSetAttribute2 = HTMLImageElement.prototype.setAttribute;
    if (!sourceDescriptor?.set) return;
    const pending = /* @__PURE__ */ new Set();
    const previousLoading = /* @__PURE__ */ new WeakMap();
    let scanTimer2;
    let scrolled = null;
    let watching = false;
    const applyLoading = (image, applied2) => {
      const entry = previousLoading.get(image);
      const current2 = image.getAttribute("loading");
      if (!entry || entry.applied !== current2) {
        previousLoading.set(image, { original: current2, applied: applied2 });
      } else {
        entry.applied = applied2;
      }
      image.loading = applied2;
    };
    const promote = (image) => {
      const source = image.getAttribute("src");
      if (!isFacebookEmojiImage(source)) return restoreNonEmoji(image);
      applyLoading(image, "eager");
      sourceDescriptor.set?.call(image, source);
      pending.delete(image);
    };
    const observer = new MutationObserver((records) => {
      if (!records.some((record5) => record5.removedNodes.length > 0)) return;
      for (const image of pending) {
        if (!image.isConnected) pending.delete(image);
      }
      syncWatchers();
    });
    const scan = () => {
      scanTimer2 = void 0;
      const pane = scrolled;
      scrolled = null;
      const viewport = expandedImageClip(
        { top: 0, right: innerWidth, bottom: innerHeight, left: 0 },
        PREFETCH_MARGIN
      );
      const rectCache = /* @__PURE__ */ new Map();
      const scrollAncestorCache = /* @__PURE__ */ new Map();
      const visible = [];
      for (const image of pending) {
        if (!image.isConnected) {
          pending.delete(image);
          continue;
        }
        if (pane && !pane.contains(image)) continue;
        const rect = rectOf2(image);
        if (!hasImageArea(rect) || !intersectsImageClip(rect, viewport)) continue;
        if (intersectsImageClip(rect, visibleClipFor(image, viewport, rectCache, scrollAncestorCache))) {
          visible.push(image);
        }
      }
      for (const image of visible) promote(image);
      syncWatchers();
    };
    const scheduleScan = (event) => {
      if (pending.size === 0) return;
      const pane = event?.type === "scroll" && event.target instanceof Element ? event.target : null;
      if (pane) {
        let hasPendingInPane = false;
        for (const image of pending) {
          if (pane.contains(image)) {
            hasPendingInPane = true;
            break;
          }
        }
        if (!hasPendingInPane) return;
      }
      if (scanTimer2 !== void 0) {
        if (pane !== scrolled) scrolled = null;
        return;
      }
      scrolled = pane;
      scanTimer2 = setTimeout(scan, SCAN_DELAY_MS);
    };
    const startWatching = () => {
      if (watching) return;
      watching = true;
      document.addEventListener("scroll", scheduleScan, SCROLL_LISTENER_OPTIONS);
      window.addEventListener("resize", scheduleScan, RESIZE_LISTENER_OPTIONS);
      observer.observe(document.documentElement ?? document, { childList: true, subtree: true });
    };
    const stopWatching = () => {
      if (!watching) return;
      watching = false;
      document.removeEventListener("scroll", scheduleScan, SCROLL_LISTENER_OPTIONS);
      window.removeEventListener("resize", scheduleScan);
      observer.disconnect();
      if (scanTimer2 !== void 0) {
        clearTimeout(scanTimer2);
        scanTimer2 = void 0;
        scrolled = null;
      }
    };
    const syncWatchers = () => {
      if (pending.size > 0) startWatching();
      else stopWatching();
    };
    const defer = (image) => {
      applyLoading(image, "lazy");
      pending.add(image);
      syncWatchers();
      scheduleScan();
    };
    const restoreNonEmoji = (image) => {
      const wasPending = pending.delete(image);
      const entry = previousLoading.get(image);
      if (entry) {
        previousLoading.delete(image);
        if (image.getAttribute("loading") === entry.applied) {
          if (entry.original === null) image.removeAttribute("loading");
          else nativeSetAttribute2.call(image, "loading", entry.original);
        }
      }
      if (wasPending) syncWatchers();
    };
    const prepareSource = (image, value) => {
      const source = `${value}`;
      if (!image.hasAttribute("decoding") && shouldUseAsyncImageDecoding(source)) {
        image.decoding = "async";
      }
      if (isFacebookEmojiImage(source)) defer(image);
      else restoreNonEmoji(image);
      return source;
    };
    try {
      Object.defineProperty(HTMLImageElement.prototype, "src", {
        configurable: sourceDescriptor.configurable,
        enumerable: sourceDescriptor.enumerable,
        get: sourceDescriptor.get,
        set(value) {
          return sourceDescriptor.set?.call(this, prepareSource(this, value));
        }
      });
      HTMLImageElement.prototype.setAttribute = function(name, value) {
        const next = name.toLowerCase() === "src" ? prepareSource(this, value) : value;
        return nativeSetAttribute2.call(this, name, next);
      };
    } catch (_) {
      return;
    }
  }

  // inject/src/messenger/lib/facebook-bootloader.ts
  var EMPTY_COMPONENT_ENTRY = Object.freeze({ r: Object.freeze([]) });
  var patchedBootloaders = /* @__PURE__ */ new WeakSet();
  function pruneBootloaderComponentMap(componentMap, deadRoots, predefine) {
    if (!componentMap || typeof componentMap !== "object" || Array.isArray(componentMap)) {
      return componentMap;
    }
    const map = componentMap;
    let pruned;
    for (const moduleName of deadRoots) {
      if (!Object.prototype.hasOwnProperty.call(map, moduleName)) continue;
      if (!predefine(moduleName)) continue;
      pruned ?? (pruned = { ...map });
      pruned[moduleName] = EMPTY_COMPONENT_ENTRY;
    }
    return pruned ?? componentMap;
  }
  function isBootloader(value) {
    if (!value || typeof value !== "object") return false;
    try {
      const record5 = value;
      return typeof record5.enableBootload === "function" && typeof record5.loadModules === "function";
    } catch (_) {
      return false;
    }
  }
  function patchBootloaderExports(value, deadRoots, predefine) {
    let target = value;
    if (!isBootloader(target)) {
      try {
        target = value && typeof value === "object" ? value.default : null;
      } catch (_) {
        return false;
      }
      if (!isBootloader(target)) return false;
    }
    if (patchedBootloaders.has(target)) return true;
    const bootloader = target;
    const original = bootloader.enableBootload;
    const wrapped3 = function(...args) {
      try {
        args[0] = pruneBootloaderComponentMap(args[0], deadRoots, predefine);
      } catch (_) {
      }
      return Reflect.apply(original, this, args);
    };
    try {
      Object.defineProperty(wrapped3, "length", { value: original.length });
    } catch (_) {
    }
    try {
      bootloader.enableBootload = wrapped3;
    } catch (_) {
      return false;
    }
    if (bootloader.enableBootload !== wrapped3) return false;
    patchedBootloaders.add(bootloader);
    return true;
  }
  function isReleasablePreload({
    as,
    hasBootloaderHash,
    hasId,
    rel
  }) {
    if (hasBootloaderHash || hasId) return false;
    if (!rel.toLowerCase().split(/\s+/).includes("preload")) return false;
    const kind = as.toLowerCase();
    return kind === "script" || kind === "style";
  }

  // inject/src/messenger/features/facebook-bootloader.ts
  function initFacebookBootloader() {
    const release = (event) => {
      const link = event.target;
      if (!event.isTrusted || !(link instanceof HTMLLinkElement)) return;
      if (isReleasablePreload({
        as: link.getAttribute("as") ?? "",
        hasBootloaderHash: link.hasAttribute("data-bootloader-hash"),
        hasId: link.id !== "",
        rel: link.rel
      })) {
        link.remove();
      }
    };
    document.addEventListener("load", release, true);
    document.addEventListener("error", release, true);
  }

  // inject/src/messenger/lib/dark-mode.ts
  var DARK_MODE_MODULE = "CometDarkMode";
  var SETTING_MODULE = "CometDarkModeSetting";
  var FOLLOW_SYSTEM = "USE_SYSTEM";
  function followSystemSetting(setting) {
    if (!setting || typeof setting !== "object") return setting;
    const own = setting.initialSetting;
    if (typeof own !== "string" || own === FOLLOW_SYSTEM) return setting;
    return { ...setting, initialSetting: FOLLOW_SYSTEM };
  }
  function wrapDarkModeFactory(factory, onOverride) {
    let reported = false;
    const followSystem = (load) => {
      if (typeof load !== "function") return load;
      return function(...args) {
        const setting = Reflect.apply(load, this, args);
        if (args[0] !== SETTING_MODULE) return setting;
        const followed = followSystemSetting(setting);
        if (followed !== setting && !reported) {
          reported = true;
          const own = setting.initialSetting;
          onOverride(/^[A-Z_]{1,20}$/.test(own) ? own : "unknown");
        }
        return followed;
      };
    };
    return sameArity(function(...args) {
      for (let i = 1; i <= 3; i++) args[i] = followSystem(args[i]);
      return Reflect.apply(factory, this, args);
    }, factory);
  }

  // inject/src/messenger/lib/nicknames.ts
  function nicknameMode(settings) {
    if (settings?.nickname_scope) return settings.nickname_scope;
    return settings?.show_nicknames === false ? "off" : settings?.nicknames_group_only ? "groups" : "all";
  }
  function showNicknames(mode, isGroup) {
    return mode === "all" || mode === "groups" && isGroup !== false || mode === "direct" && isGroup !== true;
  }
  var threadContexts = /* @__PURE__ */ new WeakMap();
  function threadContext(react2, runtime) {
    let context3 = threadContexts.get(react2);
    if (!context3 && runtime.createContext) {
      context3 = runtime.createContext(void 0);
      threadContexts.set(react2, context3);
    }
    return context3;
  }
  function patchNicknameThreadContext(value, react2, isGroup) {
    if (!value || typeof value !== "object" || !react2 || typeof react2 !== "object" || typeof isGroup !== "function")
      return;
    const exports = value;
    const runtime = react2;
    const original = exports.Provider;
    if (typeof original !== "function" || wrappedProviders.has(original) || !runtime.createElement)
      return;
    const context3 = threadContext(react2, runtime);
    if (!context3) return;
    const { createElement } = runtime;
    const provider = (props) => {
      let group;
      try {
        if (props && typeof props === "object" && "thread" in props && props.thread && typeof props.thread === "object" && "threadType" in props.thread) {
          const result = isGroup(props.thread.threadType);
          if (typeof result === "boolean") group = result;
        }
      } catch (_) {
      }
      return createElement(context3.Provider, {
        value: group,
        children: createElement(original, props)
      });
    };
    try {
      exports.Provider = provider;
      wrappedProviders.add(provider);
    } catch (_) {
    }
  }
  var wrappedProviders = /* @__PURE__ */ new WeakSet();
  function patchNicknameContext(value, react2, preference) {
    if (!value || typeof value !== "object" || !react2 || typeof react2 !== "object") return;
    const exports = value;
    const runtime = react2;
    const original = exports.MWPContactContextProvider;
    if (typeof original !== "function" || wrappedProviders.has(original) || typeof runtime.createElement !== "function" || typeof runtime.useSyncExternalStore !== "function")
      return;
    const { createElement, useSyncExternalStore, useContext } = runtime;
    const context3 = threadContext(react2, runtime);
    const provider = function ChatpaneNicknameProvider(props) {
      const mode = useSyncExternalStore(preference.subscribe, preference.getSnapshot);
      const group = context3 && useContext ? useContext(context3) : void 0;
      const enabled3 = showNicknames(mode, group);
      if (!enabled3 && props && typeof props === "object") {
        const record5 = props;
        const contact = record5.contact;
        if (typeof record5.nickname === "string" && contact && typeof contact === "object" && typeof contact.name === "string") {
          return createElement(original, { ...record5, nickname: void 0 });
        }
      }
      return createElement(original, props);
    };
    try {
      exports.MWPContactContextProvider = provider;
      wrappedProviders.add(provider);
    } catch (_) {
    }
  }

  // inject/src/messenger/lib/sender-avatars.ts
  var SENDER_AVATAR_LIMIT = 500;
  var SENDER_AVATAR_VERSION = 3;
  var SENDER_AVATAR_STORAGE_KEY = "__chatpane_sender_avatars__";
  var normalizeSenderName = (value) => value.replace(/\s+/g, " ").trim().toLowerCase();
  var entryKey = (threadId, name) => `${threadId}\0${normalizeSenderName(name)}`;
  var isAvatarSize = (width2, height) => width2 > 0 && width2 === height && width2 <= 256;
  function avatarPhotoId(url) {
    try {
      return new URL(url, "https://www.facebook.com/").pathname;
    } catch (_) {
      return url;
    }
  }
  var COLLISION_WINDOW_MS = 5 * 6e4;
  var GROUP_THREAD_LIMIT = 200;
  var AMBIGUOUS_LIMIT = 200;
  var pendingByStorage = /* @__PURE__ */ new WeakMap();
  var SenderAvatarStore = class {
    constructor(storage = null, limit = SENDER_AVATAR_LIMIT) {
      __publicField(this, "storage", storage);
      __publicField(this, "limit", limit);
      __publicField(this, "entries", /* @__PURE__ */ new Map());
      __publicField(this, "ambiguous", /* @__PURE__ */ new Set());
      __publicField(this, "groupThreads", /* @__PURE__ */ new Set());
      __publicField(this, "dirty", false);
      __publicField(this, "flushScheduled", false);
      if (this.storage) {
        const pending = pendingByStorage.get(this.storage);
        if (pending) {
          for (const store of [...pending]) store.flush();
        }
      }
      try {
        const raw = this.storage?.getItem(SENDER_AVATAR_STORAGE_KEY);
        const parsed = raw ? JSON.parse(raw) : null;
        const persisted = parsed && typeof parsed === "object" && "version" in parsed && parsed.version === SENDER_AVATAR_VERSION && "entries" in parsed && Array.isArray(parsed.entries) ? parsed.entries : [];
        for (const entry of persisted) {
          if (Array.isArray(entry) && typeof entry[0] === "string" && typeof entry[1] === "string" && typeof entry[2] === "string") {
            if (entry[1]) {
              this.entries.set(entry[0], {
                url: entry[1],
                owner: entry[2],
                photo: typeof entry[3] === "string" ? entry[3] : avatarPhotoId(entry[1]),
                at: typeof entry[4] === "number" ? entry[4] : 0
              });
            } else {
              this.ambiguous.add(entry[0]);
            }
          }
        }
        const ambiguous = parsed && typeof parsed === "object" && "ambiguous" in parsed && Array.isArray(parsed.ambiguous) ? parsed.ambiguous : [];
        for (const key of ambiguous) {
          if (typeof key === "string" && key) this.ambiguous.add(key);
        }
        const groups = parsed && typeof parsed === "object" && "groups" in parsed && Array.isArray(parsed.groups) ? parsed.groups : [];
        for (const id of groups) {
          if (typeof id === "string" && id) this.groupThreads.add(id);
        }
      } catch (_) {
      }
      if (this.trim()) this.persistNow();
    }
    trim() {
      let trimmed = false;
      while (this.entries.size > this.limit) {
        this.entries.delete(this.entries.keys().next().value);
        trimmed = true;
      }
      while (this.ambiguous.size > AMBIGUOUS_LIMIT) {
        this.ambiguous.delete(this.ambiguous.values().next().value);
        trimmed = true;
      }
      while (this.groupThreads.size > GROUP_THREAD_LIMIT) {
        this.groupThreads.delete(this.groupThreads.values().next().value);
        trimmed = true;
      }
      return trimmed;
    }
    persistNow() {
      try {
        this.storage?.setItem(
          SENDER_AVATAR_STORAGE_KEY,
          JSON.stringify({
            version: SENDER_AVATAR_VERSION,
            entries: [...this.entries].map(([key, entry]) => [
              key,
              entry.url,
              entry.owner,
              entry.photo,
              entry.at
            ]),
            ambiguous: [...this.ambiguous],
            groups: [...this.groupThreads]
          })
        );
      } catch (_) {
      }
    }
    /** Coalesce a burst of harvest updates into one storage serialization. */
    persist() {
      if (!this.storage) return;
      this.dirty = true;
      let pending = pendingByStorage.get(this.storage);
      if (!pending) {
        pending = /* @__PURE__ */ new Set();
        pendingByStorage.set(this.storage, pending);
      }
      pending.add(this);
      if (this.flushScheduled) return;
      this.flushScheduled = true;
      queueMicrotask(() => {
        this.flushScheduled = false;
        this.flush();
      });
    }
    /** Write any pending changes to storage immediately. */
    flush() {
      if (!this.dirty) return;
      this.dirty = false;
      if (this.storage) {
        const pending = pendingByStorage.get(this.storage);
        if (pending) {
          pending.delete(this);
          if (pending.size === 0) pendingByStorage.delete(this.storage);
        }
      }
      this.persistNow();
    }
    /**
     * Record one name/avatar pairing; returns whether anything changed. `owner`
     * names who the URL belongs to when the key is an alias for them ("Kim" for
     * "Kim Andersen"): an alias two different people answer to identifies
     * neither, so the second claim retires it and the group photo wins instead.
     * Two contacts who share a name across different threads never meet here.
     * Re-seeing an unchanged pairing writes nothing — a rendered thread repeats
     * the same faces on every scan.
     */
    remember(threadId, name, url, owner = name, at = 0) {
      const normalized = normalizeSenderName(name);
      const ownerKey = normalizeSenderName(owner) || normalized;
      if (!threadId || !normalized || !url) return false;
      const key = entryKey(threadId, name);
      if (this.ambiguous.has(key)) return false;
      const photo = avatarPhotoId(url);
      const existing = this.entries.get(key);
      if (existing) {
        if (existing.owner !== ownerKey) return this.markAmbiguous(threadId, name);
        if (existing.photo !== photo && at - existing.at < COLLISION_WINDOW_MS) {
          return this.markAmbiguous(threadId, name);
        }
        if (existing.url === url) {
          const stale = at - existing.at >= COLLISION_WINDOW_MS;
          existing.at = at;
          this.entries.delete(key);
          this.entries.set(key, existing);
          if (stale) this.persist();
          return false;
        }
      }
      this.entries.delete(key);
      this.entries.set(key, { url, owner: ownerKey, photo, at });
      this.trim();
      this.persist();
      return true;
    }
    /**
     * Resolve a preview's sender prefix. Group previews name the sender the same
     * way the thread does ("Kim"), but a members list may hold the full name — so
     * a unique "Kim …" match counts, while several of them do not, even when one
     * of them also cached the short name: showing the wrong person's face is
     * worse than showing the group photo.
     */
    resolve(threadId, name) {
      const normalized = normalizeSenderName(name);
      if (!threadId || !normalized) return { verdict: "no-sender", url: "" };
      const key = entryKey(threadId, name);
      if (this.ambiguous.has(key)) return { verdict: "ambiguous", url: "" };
      const prefix = `${key} `;
      const prefixed = [...this.entries].filter(([candidate]) => candidate.startsWith(prefix));
      const retired = [...this.ambiguous].filter((candidate) => candidate.startsWith(prefix)).length;
      if (prefixed.length + retired > 1 || retired > 0) return { verdict: "ambiguous", url: "" };
      const exact = this.entries.get(key);
      if (exact) {
        const rival = prefixed.some(([, entry]) => entry.owner !== exact.owner);
        return rival ? { verdict: "ambiguous", url: "" } : { verdict: "exact", url: exact.url };
      }
      const only = prefixed[0];
      return only ? { verdict: "full-name", url: only[1].url } : { verdict: "miss", url: "" };
    }
    /** The avatar for a preview's sender prefix, or "" when it is not knowable. */
    lookup(threadId, name) {
      return this.resolve(threadId, name).url;
    }
    /** Why a sender resolves the way it does — for the dev-only MCP probe. */
    describe(threadId, name) {
      return this.resolve(threadId, name).verdict;
    }
    /**
     * Remember that a thread is a group, which only its own message rows can
     * prove (they print the sender's name above each message). A direct message
     * that happens to start with "John: " must not be read as a sender prefix.
     */
    rememberGroupThread(id) {
      if (!id || this.groupThreads.has(id)) return false;
      this.groupThreads.add(id);
      this.trim();
      this.persist();
      return true;
    }
    /**
     * Give up on a name: two people in this thread answer to it. Sticky, and
     * held outside the avatar entries so evicting a face cannot resurrect it.
     */
    markAmbiguous(threadId, name) {
      const normalized = normalizeSenderName(name);
      if (!threadId || !normalized) return false;
      const key = entryKey(threadId, name);
      if (this.ambiguous.has(key)) return false;
      this.ambiguous.add(key);
      this.entries.delete(key);
      const prefix = `${threadId}\0`;
      for (const [candidate, entry] of [...this.entries]) {
        if (!candidate.startsWith(prefix) || entry.owner !== normalized) continue;
        this.entries.delete(candidate);
        this.ambiguous.add(candidate);
      }
      this.trim();
      this.persist();
      return true;
    }
    isGroupThread(id) {
      return this.groupThreads.has(id);
    }
    get size() {
      return this.entries.size;
    }
    /** Counts only, for the dev-only MCP probe. */
    get stats() {
      return {
        avatars: this.entries.size,
        groups: this.groupThreads.size,
        retired: this.ambiguous.size
      };
    }
  };

  // inject/src/messenger/lib/notification-names.ts
  function participantFirstName(person) {
    return person.firstName.trim() || person.name.trim().split(/\s+/u)[0] || person.name;
  }
  function aliases(person) {
    return [person.name, person.firstName, person.nickname].filter(Boolean).map(normalizeSenderName);
  }
  function namedParticipant(name, group) {
    const matches = group.participants.filter(
      (person) => aliases(person).includes(normalizeSenderName(name))
    );
    return matches.length === 1 ? matches[0] : void 0;
  }
  function notificationSenderPrefix(body, group) {
    const matches = /* @__PURE__ */ new Map();
    for (let end2 = body.indexOf(": "); end2 > 0 && end2 <= 200; end2 = body.indexOf(": ", end2 + 2)) {
      const prefix = normalizeSenderName(body.slice(0, end2));
      for (const person2 of group.participants) {
        if (aliases(person2).includes(prefix)) matches.set(person2, end2 + 2);
      }
    }
    if (matches.size !== 1) return void 0;
    const [person, end] = matches.entries().next().value;
    return { person, end };
  }
  function addressedGroupSender(title, group, templates) {
    if (!group?.isGroup || !group.title) return void 0;
    for (const template of templates) {
      const [before2, after, ...extra] = template.split("{threadName}").join(group.title).split("{senderName}");
      if (before2 === void 0 || after === void 0 || extra.length) continue;
      if (title.length <= before2.length + after.length) continue;
      if (!title.startsWith(before2) || !title.endsWith(after)) continue;
      const sender = title.slice(before2.length, title.length - after.length);
      const person = namedParticipant(sender, group);
      if (person) return person;
    }
    return void 0;
  }
  function notificationSender(body, group) {
    if (!group?.isGroup) return void 0;
    return notificationSenderPrefix(body, group)?.person;
  }
  function notificationNames(title, body, group, showNicknames2, titleKind = "unknown") {
    if (!group) return { title, body };
    const displayName = (person2) => showNicknames2 && person2.nickname || group.isGroup && person2.firstName || person2.name;
    if (!group.isGroup) {
      const person2 = namedParticipant(title, group);
      return { title: person2 ? displayName(person2) : title, body };
    }
    const kind = titleKind === "unknown" && group.title ? normalizeSenderName(title) === normalizeSenderName(group.title) ? "group" : "sender" : titleKind;
    const person = kind === "sender" ? namedParticipant(title, group) : void 0;
    const prefix = kind === "group" ? notificationSenderPrefix(body, group) : void 0;
    return {
      title: person ? displayName(person) : title,
      body: prefix ? `${displayName(prefix.person)}: ${body.slice(prefix.end)}` : body
    };
  }
  var PARTICIPANT_LIMIT2 = 500;
  async function readConversationNotificationNames(threadId, importModule, timeoutMs = 750) {
    if (!/^\d+$/.test(threadId) || typeof importModule !== "function") return null;
    let timer2;
    const read = async () => {
      const singleton = importModule("LSDatabaseSingleton");
      const db = await singleton.LSDatabaseSingleton;
      const i64 = importModule("I64");
      const q = importModule("ReQL");
      const types = importModule("LSMessagingThreadTypeUtil");
      const key = i64.of_string(threadId);
      const thread2 = await db.tables.threads.get(key);
      if (!thread2 || typeof thread2 !== "object" || !("threadType" in thread2)) return null;
      const isGroup = types.isGroup(thread2.threadType) === true;
      if (!isGroup && types.isOneToOne(thread2.threadType) !== true) return null;
      const rows = await q.toArrayAsync(
        q.leftJoin(
          q.fromTableAscending(db.tables.participants).getKeyRange(key),
          q.fromTableAscending(db.tables.contacts)
        ).take(PARTICIPANT_LIMIT2 + 1)
      );
      if (!Array.isArray(rows) || !rows.length || rows.length > PARTICIPANT_LIMIT2) return null;
      let photo;
      let pictureOf;
      try {
        photo = importModule("getLSMediaContactProfilePictureUrl");
      } catch (_) {
      }
      try {
        pictureOf = importModule("getLSMediaThreadPictureUrl");
      } catch (_) {
      }
      const participants = [];
      for (const row of rows) {
        if (!Array.isArray(row)) return null;
        const [participant, contact] = row;
        if (!participant || typeof participant !== "object" || !contact || typeof contact !== "object")
          return null;
        const p = participant;
        const c = contact;
        if (typeof c.name !== "string" || !c.name.trim()) return null;
        let avatar;
        let id;
        try {
          if (c.id != null) id = i64.to_string?.(c.id);
        } catch (_) {
        }
        try {
          if (typeof photo === "function") avatar = photo(contact);
        } catch (_) {
        }
        participants.push({
          ...typeof id === "string" && /^\d+$/.test(id) ? { id } : {},
          name: c.name,
          firstName: typeof c.firstName === "string" ? c.firstName : "",
          nickname: typeof p.nickname === "string" ? p.nickname : "",
          avatar: typeof avatar === "string" ? avatar : ""
        });
      }
      return {
        isGroup,
        title: "threadName" in thread2 && typeof thread2.threadName === "string" ? thread2.threadName : "",
        participants,
        picture: isGroup ? groupPicture(thread2, pictureOf) : ""
      };
    };
    try {
      return await Promise.race([
        read().catch(() => null),
        new Promise((resolve) => {
          timer2 = setTimeout(() => resolve(null), timeoutMs);
        })
      ]);
    } finally {
      clearTimeout(timer2);
    }
  }
  function groupPicture(thread2, pictureOf) {
    try {
      const url = typeof pictureOf === "function" ? pictureOf(thread2) : null;
      return typeof url === "string" && url.startsWith("https://") ? url : "";
    } catch (_) {
      return "";
    }
  }
  function communicationSender(title, body, group, account4, showNicknames2, titleKind, groupTitle = "", photo = false) {
    if (!group || !account4) return void 0;
    const display = (person2) => showNicknames2 && person2.nickname || person2.name;
    if (!group.isGroup) {
      const others = group.participants.filter((person3) => person3.id && person3.id !== account4);
      const person2 = others.length === 1 ? others[0] : void 0;
      return person2?.id ? { id: person2.id, name: display(person2), group: "", photo: true } : void 0;
    }
    const kind = titleKind === "unknown" && group.title ? normalizeSenderName(title) === normalizeSenderName(group.title) ? "group" : "sender" : titleKind;
    const person = kind === "sender" ? namedParticipant(title, group) : notificationSenderPrefix(body, group)?.person;
    const name = group.title || groupTitle;
    if (!person?.id || person.id === account4 || !name) return void 0;
    return { id: person.id, name: display(person), group: name, photo };
  }

  // inject/src/messenger/lib/nickname-replies.ts
  function replyAttribution(text2, sender, recipient, info, mode) {
    if (showNicknames(mode, info.isGroup)) return text2;
    const person = (id) => info.participants.find((p) => p.id === id);
    const name = (p) => info.isGroup ? participantFirstName(p) : p.name;
    const from = person(sender), to = person(recipient);
    let result = text2;
    if (from) {
      const alias = [from.nickname, from.name].find(
        (value) => value && result.startsWith(`${value} `)
      );
      if (alias) result = name(from) + result.slice(alias.length);
    }
    if (to) {
      const alias = [to.nickname, to.name].find((value) => value && result.endsWith(` ${value}`));
      if (alias) result = result.slice(0, -alias.length) + name(to);
    }
    return result;
  }
  var wrapped = /* @__PURE__ */ new WeakSet();
  function patchNicknameReplies(value, importModule, preference, loadNames = (key) => readConversationNotificationNames(
    key,
    globalThis.require
  )) {
    if (!value || typeof value !== "object") return;
    const exports = value, original = exports.default;
    if (typeof original !== "function" || wrapped.has(original)) return;
    const react2 = importModule("react");
    const i64 = importModule("I64");
    if (typeof react2?.useSyncExternalStore !== "function" || typeof react2.useState !== "function" || typeof react2.useEffect !== "function" || typeof i64?.to_string !== "function")
      return;
    const { useSyncExternalStore, useState, useEffect } = react2, { to_string: stringify } = i64;
    const pending = /* @__PURE__ */ new Map();
    const readNames = (key) => {
      const existing = pending.get(key);
      if (existing) return existing;
      const request3 = loadNames(key);
      pending.set(key, request3);
      void request3.then(
        () => pending.delete(key),
        () => pending.delete(key)
      );
      return request3;
    };
    const hook = function useChatpaneReplyAttribution(...args) {
      const text2 = Reflect.apply(original, this, args);
      const mode = useSyncExternalStore(preference.subscribe, preference.getSnapshot);
      const [names, setNames] = useState(null);
      const message = args[0];
      const id = (field) => {
        try {
          if (message && typeof message === "object" && field in message) {
            const value2 = stringify(message[field]);
            if (typeof value2 === "string" && /^\d+$/.test(value2)) return value2;
          }
        } catch (_) {
        }
        return "";
      };
      const key = id("threadKey"), sender = id("senderId"), recipient = id("replyToUserId");
      useEffect(() => {
        if (mode === "all") {
          if (names !== null) setNames(null);
          return;
        }
        if (!key || !sender && !recipient || typeof text2 !== "string" || !text2) return;
        let cancelled = false;
        readNames(key).then((info) => {
          if (cancelled) return;
          const slimInfo = info ? {
            title: "",
            isGroup: info.isGroup,
            participants: info.participants.filter(
              (person) => sender !== "" && person.id === sender || recipient !== "" && person.id === recipient
            ).map(({ id: id2, name, firstName, nickname }) => ({
              id: id2,
              name,
              firstName,
              nickname,
              avatar: ""
            }))
          } : null;
          setNames({ key, info: slimInfo });
        }).catch(() => {
        });
        return () => {
          cancelled = true;
        };
      }, [key, sender, recipient, text2, mode]);
      return mode !== "all" && typeof text2 === "string" && names?.key === key && names.info ? replyAttribution(text2, sender, recipient, names.info, mode) : text2;
    };
    try {
      exports.default = hook;
      wrapped.add(hook);
    } catch (_) {
    }
  }

  // inject/src/messenger/lib/nickname-snippets.ts
  function readDraftLabel(source) {
    const labels = /* @__PURE__ */ new Set();
    for (const [, literal = ""] of source.matchAll(
      /[\w$]+\._\(\s*(?:\/\*BTDS\*\/\s*)?"((?:[^"\\\n]|\\.)*)"/g
    )) {
      try {
        const label = String(JSON.parse(`"${literal}"`)).replace(/\s+/g, " ").trim();
        if (label) labels.add(label);
      } catch {
      }
    }
    return labels.size === 1 ? [...labels][0] : null;
  }
  var NativeSnippetPrefixes = class {
    constructor() {
      __publicField(this, "entries", /* @__PURE__ */ new Map());
      __publicField(this, "drafts", /* @__PURE__ */ new Map());
      /** Messenger's translated label before a draft ("Draft:"), read from its
       * snippet component (see {@link readDraftLabel}). */
      __publicField(this, "draftLabel", null);
    }
    rememberDraft(thread2, owner, snippet, draft) {
      if (!/^\d+$/.test(thread2)) return;
      if (!draft) return this.forgetDraft(thread2, owner);
      const entries = this.drafts.get(thread2) ?? /* @__PURE__ */ new Map();
      entries.set(owner, snippet.replace(/\s+/g, " ").trim());
      this.drafts.set(thread2, entries);
    }
    forgetDraft(thread2, owner) {
      const entries = this.drafts.get(thread2);
      entries?.delete(owner);
      if (entries?.size === 0) this.drafts.delete(thread2);
    }
    isDraft(thread2, body) {
      const preview = body.replace(/\s+/g, " ").trim();
      const drafts = this.drafts.get(thread2);
      const label = this.draftLabel;
      if (!drafts?.size || !label || !preview.startsWith(label)) return false;
      if (preview === label) return true;
      return [...drafts.values()].some((snippet) => {
        if (snippet.slice(0, 240) === preview) return true;
        return `${label} ${snippet}`.slice(0, 240) === preview;
      });
    }
    remember(thread2, original, displayed) {
      this.entries.delete(thread2);
      if (!/^\d+$/.test(thread2) || original === displayed) return;
      const normalize = (text2) => text2.replace(/\s+/g, " ");
      this.entries.set(thread2, { original: normalize(original), displayed: normalize(displayed) });
      if (this.entries.size > 500) this.entries.delete(this.entries.keys().next().value);
    }
    original(thread2, text2) {
      const entry = this.entries.get(thread2);
      return entry && text2.startsWith(entry.displayed) ? entry.original + text2.slice(entry.displayed.length) : text2;
    }
  };
  var nativeSnippetPrefixes = new NativeSnippetPrefixes();
  var wrapped2 = /* @__PURE__ */ new WeakSet();
  function patchNicknameSnippets(value, importModule, preference, loadNames = (key) => readConversationNotificationNames(
    key,
    globalThis.require
  ), prefixes = nativeSnippetPrefixes) {
    if (!value || typeof value !== "object") return;
    const exports = value;
    const original = exports.default;
    if (typeof original !== "function" || wrapped2.has(original)) return;
    const react2 = importModule("react");
    const i64 = importModule("I64");
    const vault = importModule("ReStoreVaulting");
    if (typeof react2?.createElement !== "function" || typeof react2.useSyncExternalStore !== "function" || typeof react2.useState !== "function" || typeof react2.useRef !== "function" || typeof react2.useEffect !== "function" || typeof react2.useLayoutEffect !== "function" || typeof i64?.to_string !== "function" || typeof vault?.maybeUnvault !== "function")
      return;
    const { createElement, useSyncExternalStore, useState, useRef, useEffect, useLayoutEffect } = react2;
    const { to_string: threadKey } = i64;
    const { maybeUnvault } = vault;
    const component = function ChatpaneNicknameSnippet(props) {
      const mode = useSyncExternalStore(preference.subscribe, preference.getSnapshot);
      const [names, setNames] = useState(null);
      const owner = useRef({}).current;
      const record5 = props && typeof props === "object" ? props : {};
      const thread2 = record5.thread;
      let key = "", snippet = "";
      try {
        if (thread2 && typeof thread2 === "object" && "threadKey" in thread2) {
          const id = threadKey(thread2.threadKey);
          if (typeof id === "string") key = id;
        }
        const raw = typeof record5.snippetRaw === "string" ? maybeUnvault(record5.snippetRaw) ?? record5.snippetRaw : null;
        if (typeof raw === "string") snippet = raw;
      } catch (_) {
      }
      const draft = record5.isDraftMessage === true;
      useEffect(() => {
        if (!key || !snippet.includes(": ") || draft || showNicknames(mode, true)) return;
        let cancelled = false;
        loadNames(key).then((info2) => {
          if (!cancelled) setNames({ key, snippet, info: info2 });
        }).catch(() => {
        });
        return () => {
          cancelled = true;
        };
      }, [key, snippet, draft, mode]);
      const info = !draft && names?.key === key && names.snippet === snippet ? names.info : null;
      const sender = info ? notificationSenderPrefix(snippet, info) : void 0;
      let displayed = snippet;
      if (sender && info?.isGroup) {
        const name = showNicknames(mode, info.isGroup) && sender.person.nickname || participantFirstName(sender.person);
        displayed = `${name}: ${snippet.slice(sender.end)}`;
      }
      const tail = sender ? snippet.slice(sender.end) : snippet;
      const originalPrefix = sender ? snippet.slice(0, sender.end) : "";
      const displayedPrefix = displayed.slice(0, displayed.length - tail.length);
      useLayoutEffect(() => {
        prefixes.remember(key, originalPrefix, displayedPrefix);
      }, [key, originalPrefix, displayedPrefix]);
      useLayoutEffect(() => {
        prefixes.rememberDraft(key, owner, snippet, draft);
        return () => prefixes.forgetDraft(key, owner);
      }, [key, owner, snippet, draft]);
      return createElement(
        original,
        displayed !== snippet ? { ...record5, snippetRaw: displayed } : props
      );
    };
    try {
      exports.default = component;
      wrapped2.add(component);
    } catch (_) {
    }
  }

  // inject/src/messenger/lib/nickname-thread-titles.ts
  var NativeThreadTitles = class {
    constructor() {
      __publicField(this, "titles", /* @__PURE__ */ new Map());
    }
    remember(thread2, original, displayed) {
      if (!/^\d+$/.test(thread2)) return;
      const normalize = (value) => value.replace(/\s+/g, " ").trim().slice(0, 80);
      this.titles.delete(thread2);
      this.titles.set(thread2, { original: normalize(original), displayed: normalize(displayed) });
      if (this.titles.size > 500) this.titles.delete(this.titles.keys().next().value);
    }
    displayed(thread2, original, fallback2 = original) {
      const entry = this.titles.get(thread2);
      return entry?.original === original ? entry.displayed : fallback2;
    }
    original(thread2, displayed) {
      const entry = this.titles.get(thread2);
      return entry?.displayed === displayed ? entry.original : displayed;
    }
  };
  var nativeThreadTitles = new NativeThreadTitles();
  var wrappedHooks = /* @__PURE__ */ new WeakSet();
  function patchNicknameThreadTitles(value, importModule, preference, titles = nativeThreadTitles) {
    if (!value || typeof value !== "object") return;
    const exports = value;
    const original = exports.default;
    if (typeof original !== "function" || wrappedHooks.has(original)) return;
    const react2 = importModule("react");
    const compute = importModule("MWPGetThreadTitle");
    const i64 = importModule("I64");
    const listModule = importModule("intlList");
    const intlList = listModule?.default ?? listModule;
    const types = importModule("LSMessagingThreadTypeUtil");
    const computeTitle = compute?.computeThreadTitle;
    const threadKey = i64?.to_string;
    if (typeof react2?.useSyncExternalStore !== "function" || typeof react2.useMemo !== "function" || typeof computeTitle !== "function" || typeof threadKey !== "function")
      return;
    const { useSyncExternalStore, useMemo } = react2;
    const wrapped3 = new Proxy(original, {
      apply(target, receiver, args) {
        const mode = useSyncExternalStore(preference.subscribe, preference.getSnapshot);
        const result = Reflect.apply(target, receiver, args);
        return useMemo(() => {
          if (!result || typeof result !== "object") return result;
          const record5 = result;
          const thread2 = args[0];
          if (!thread2 || typeof thread2 !== "object" || !("threadKey" in thread2) || !("threadType" in thread2) || typeof record5.threadTitle !== "string" || !Array.isArray(record5.participantsAndContacts))
            return result;
          try {
            let displayed = record5.threadTitle;
            const group = typeof types?.isGroup === "function" ? types.isGroup(thread2.threadType) === true : void 0;
            if (!showNicknames(mode, group)) {
              const pairs2 = record5.participantsAndContacts.map((pair) => {
                if (!Array.isArray(pair)) return pair;
                const [participant, contact] = pair;
                if (!participant || typeof participant !== "object" || !contact || typeof contact !== "object" || !("name" in contact) || typeof contact.name !== "string")
                  return pair;
                return [{ ...participant, nickname: void 0 }, contact];
              });
              const computed = computeTitle(
                intlList.CONJUNCTIONS?.NONE,
                thread2.threadType,
                pairs2,
                record5.actorId
              );
              if (typeof computed === "string") displayed = computed;
            }
            const key = threadKey(thread2.threadKey);
            if (typeof key === "string") titles.remember(key, record5.threadTitle, displayed);
            return displayed === record5.threadTitle ? result : { ...record5, threadTitle: displayed };
          } catch (_) {
            return result;
          }
        }, [result, args[0], mode]);
      }
    });
    try {
      exports.default = wrapped3;
      wrappedHooks.add(wrapped3);
    } catch (_) {
    }
  }

  // inject/src/messenger/lib/facebook-modules.ts
  function isConversationSearchInput({
    hasAccessibleName,
    insideForm,
    insideMain,
    role,
    type
  }) {
    if (!insideMain || insideForm) return false;
    return type === "search" || role === "searchbox" || type === "text" && role === null && hasAccessibleName;
  }
  function isMediaRestoreTrigger({
    ariaExpanded,
    insideComposer,
    insideDetails,
    insideLog,
    insideMain,
    isInteractive,
    isTextInput
  }) {
    if (!isInteractive || isTextInput) return false;
    if (insideDetails) return true;
    return insideMain && !insideLog && !insideComposer && ariaExpanded === "false";
  }
  function opensConversationInfo(ariaExpanded, detailsOpen) {
    return ariaExpanded === null ? !detailsOpen : ariaExpanded === "false";
  }
  var NULL_COMPONENT_MODULES = /* @__PURE__ */ new Set([
    // Chatpane's CSS already hides this entire Facebook-wide header tree. Stubbing
    // the React roots with zero dependencies skips loading their transitive
    // search, notification, account, and portal modules.
    "CometAppLoggedInNavigation.react",
    "CometBaseAppNavigation.react",
    // Messenger's server-driven promotion banner is not part of messaging.
    "MWInboxQuickPromotionWrapper.react",
    "MWInboxQuickPromotionWrapperImportUnconditionally.react",
    "MAWSecureThreadQuickPromotion.react",
    "MWThreadListQP.react",
    "MWMessageSearchEBRestoreUpsell.react",
    // Chatpane owns desktop notification delivery; Facebook's browser-push root
    // is redundant inside the native WebView.
    "CometBrowserPushRoot.react",
    // Casting is Facebook-wide video chrome, not Messenger media playback.
    "CometCastingMiniplayerRoot.react",
    // Facebook-wide top-navigation pieces, only reached from the global header
    // (tab bar, notifications bell, global search box) that messenger.css
    // hides. The badges and search box load lazily, so Bootloader pruning
    // (facebook-bootloader.ts) skips their bundles; the notifications badge
    // alone runs a GraphQL query and a live subscription. Messenger's own
    // search, notifications and left-rail Facebook button use other modules.
    "CometTopNav.react",
    "CometTopNavTabBadge.react",
    "CometNotificationsDropdownTrigger.react",
    "CometNotificationsBadgeCount.react",
    "SearchCometGlobalTypeahead.react"
  ]);
  var NULL_COMPONENT_NAMED_EXPORTS = /* @__PURE__ */ new Map([
    ["MWThreadListQP.react", ["MWThreadListQP"]]
  ]);
  var TELEMETRY_MODULES = /* @__PURE__ */ new Set([
    "Banzai",
    "BanzaiLazyQueue",
    "DOMMutationTracker",
    "FalcoLoggerInternal",
    "ImageMutationTracker",
    "ODS",
    "QuickPerformanceLogger",
    "RSTWebWorkerClientMainThreadImpl",
    "ResourceTimingsStore",
    "ResponsiveTrackerMainThread",
    "ScrollPerfTracker",
    "TimeSpentImmediateActiveSecondsLogger",
    "TimeSpentImmediateActiveSecondsLoggerComet",
    "TypingPerfMetric",
    "ZenonLSLogsUploader",
    "hyperionAutoLogging"
  ]);
  var BACKGROUND_SERVICE_MODULES = /* @__PURE__ */ new Set(["MAWFTSRestoreSync"]);
  var ODS_METHODS = ["bumpEntityKey", "bumpFraction", "flush", "setEntitySample"];
  var FALCO_METHODS = ["log", "logAsync", "logCritical", "logImmediately"];
  var HYPERION_METHODS = ["init", "initSurfaces"];
  var TYPING_PERF_METHODS = ["init", "track", "start", "measure"];
  var QPL_RECORDING_METHODS = [
    "addAlignmentPointForJoin",
    "markEvent",
    "markerAnnotate",
    "markerPoint",
    "markerStart",
    "markerStartForJoin"
  ];
  var UNTRACKED_RESOURCE_UID = "chatpane_untracked";
  var BANZAI_PRIORITIES = ["vital", "basic"];
  var NICKNAME_DEPS = ["react", "I64", "LSMessagingThreadTypeUtil"];
  var NICKNAME_SNIPPET_DEPS = [
    "react",
    "I64",
    "LSMessagingThreadTypeUtil",
    "ReStoreVaulting"
  ];
  var returnUndefined = () => void 0;
  var returnTrue = () => true;
  var returnFalse = () => false;
  var returnEmptyArray = () => [];
  var returnResolvedPromise = () => Promise.resolve();
  var noop = () => {
  };
  var returnNoop = () => noop;
  var DEFERRED_PREWARM_METHOD_SPECS = /* @__PURE__ */ new Map([
    ["WAMediaWasmWorkerClient", [["prewarmMediaWasmWorker", returnResolvedPromise]]],
    ["WAPrewarmMediaValidate", [["prewarmMediaValidate", returnResolvedPromise]]]
  ]);
  var TYPING_PERF_SPECS = TYPING_PERF_METHODS.map(
    (method2) => [method2, returnNoop]
  );
  var TELEMETRY_METHOD_SPECS = /* @__PURE__ */ new Map([
    ["Banzai", [["post", returnUndefined]]],
    [
      "QuickPerformanceLogger",
      QPL_RECORDING_METHODS.map((method2) => [method2, returnUndefined])
    ],
    ["ResourceTimingsStore", [["getUID", () => UNTRACKED_RESOURCE_UID]]],
    ["ODS", ODS_METHODS.map((method2) => [method2, returnUndefined])],
    ["TimeSpentImmediateActiveSecondsLogger", [["maybeReportActiveSecond", returnUndefined]]],
    ["TimeSpentImmediateActiveSecondsLoggerComet", [["maybeReportActiveSecond", returnUndefined]]],
    ["RSTWebWorkerClientMainThreadImpl", [["startRSTFromMainThread", returnUndefined]]],
    [
      "ResponsiveTrackerMainThread",
      ["init", "postEvent", "postEventLightweight", "start"].map(
        (method2) => [method2, returnUndefined]
      )
    ],
    ["DOMMutationTracker", [["init", returnUndefined]]],
    ["ImageMutationTracker", [["init", returnUndefined]]],
    ["ScrollPerfTracker", [["init", returnUndefined]]],
    ["TypingPerfMetric", TYPING_PERF_SPECS],
    [
      "BanzaiLazyQueue",
      [
        ["queuePost", returnUndefined],
        ["flushQueue", returnEmptyArray]
      ]
    ],
    [
      "ZenonLSLogsUploader",
      [
        "logCallStartEvents",
        "uploadLogs",
        "uploadLSLogs",
        "uploadPendingLogs",
        "maybeUploadLogs",
        "upload",
        "startUploadingLogs"
      ].map((method2) => [method2, returnResolvedPromise])
    ]
  ]);
  var wrappedPatchedMethods = /* @__PURE__ */ new WeakSet();
  var banzaiQueues = /* @__PURE__ */ new Map();
  var wrappedFalcoFactories = /* @__PURE__ */ new WeakSet();
  var wrappedRestoreSyncGetters = /* @__PURE__ */ new WeakSet();
  function nullComponent() {
    return null;
  }
  Object.defineProperty(nullComponent, "displayName", {
    value: "ChatpaneNullFacebookComponent"
  });
  Object.defineProperty(nullComponent, "default", {
    enumerable: true,
    value: nullComponent
  });
  var HASTE_ES_MODULE_EXPORTS = 64;
  function isHasteESModule(flags) {
    return typeof flags === "number" && (flags & HASTE_ES_MODULE_EXPORTS) !== 0;
  }
  var HASTE_PREDEFINE_FLAGS = 98;
  var NULL_COMPONENT_PLACEHOLDER = (_global, _require, _importDefault, _importNamespace, _requireLazy, _module, _exports) => {
  };
  function createNullComponentFactory(factory, esModule, namedExports = []) {
    const stub = function(...factoryArgs) {
      let module;
      let namespace;
      for (const candidate of factoryArgs.slice(-2)) {
        if (!candidate || typeof candidate !== "object") continue;
        const record5 = candidate;
        if (Object.prototype.hasOwnProperty.call(record5, "exports")) module = record5;
        else namespace = record5;
      }
      try {
        if (namespace && (esModule || !module)) {
          namespace.default = nullComponent;
          for (const name of namedExports) namespace[name] = nullComponent;
        } else if (module) {
          if (namedExports.length > 0) {
            const exportsValue = () => null;
            Object.defineProperty(exportsValue, "default", {
              enumerable: true,
              value: nullComponent
            });
            for (const name of namedExports) {
              Object.defineProperty(exportsValue, name, {
                enumerable: true,
                value: nullComponent
              });
            }
            module.exports = exportsValue;
          } else {
            module.exports = nullComponent;
          }
        }
      } catch (_) {
      }
      return void 0;
    };
    return preserveArity(stub, factory);
  }
  var RESTORE_SYNC_GETTERS = [
    ["getFTSRestoreSync", "fts"],
    ["getMediaRestoreSync", "media"]
  ];
  function isFacebookFTSRestoreSync(value) {
    if (!value || typeof value !== "object") return false;
    const restore2 = value;
    return typeof readProperty(restore2, "setKeepWhileLoop_FOR_TESTING_ONLY") === "function" && typeof readProperty(restore2, "setIsStarted") === "function" && typeof readProperty(restore2, "startSyncingLoop") === "function";
  }
  function collectRestoreSyncs(value, seen, emitted, onFTSRestoreSync) {
    if (!value || typeof value !== "object" || seen.has(value)) return;
    seen.add(value);
    const record5 = value;
    const notify = (candidate, kind) => {
      if (!isFacebookFTSRestoreSync(candidate)) return;
      if (emitted.get("fts") === candidate || emitted.get("media") === candidate) return;
      emitted.set(kind, candidate);
      try {
        onFTSRestoreSync(candidate, kind);
      } catch (_) {
      }
    };
    for (const [getterName, kind] of RESTORE_SYNC_GETTERS) {
      const getter = readProperty(record5, getterName);
      if (typeof getter !== "function") continue;
      try {
        notify(Reflect.apply(getter, value, []), kind);
      } catch (_) {
      }
      if (!wrappedRestoreSyncGetters.has(getter)) {
        const originalGetter = getter;
        const wrappedGetter = preserveArity(function(...args) {
          const restore2 = Reflect.apply(originalGetter, this, args);
          notify(restore2, kind);
          return restore2;
        }, originalGetter);
        wrappedRestoreSyncGetters.add(wrappedGetter);
        assignMethod(record5, getterName, wrappedGetter, true);
      }
    }
    collectRestoreSyncs(readProperty(record5, "default"), seen, emitted, onFTSRestoreSync);
  }
  function captureFTSRestoreSync(result, factoryArgs, onFTSRestoreSync) {
    const seen = /* @__PURE__ */ new WeakSet();
    const emitted = /* @__PURE__ */ new Map();
    const inspect2 = (value) => {
      collectRestoreSyncs(value, seen, emitted, onFTSRestoreSync);
    };
    inspect2(result);
    const firstExportIndex = Math.max(0, factoryArgs.length - 2);
    for (let index = firstExportIndex; index < factoryArgs.length; index++) {
      const candidate = factoryArgs[index];
      inspect2(candidate);
      if (!candidate || typeof candidate !== "object") continue;
      const record5 = candidate;
      if (Object.prototype.hasOwnProperty.call(record5, "exports")) {
        inspect2(readProperty(record5, "exports"));
      }
    }
  }
  var FacebookFTSIdleCoordinator = class {
    constructor() {
      __publicField(this, "active", false);
      __publicField(this, "current");
      __publicField(this, "wrapped", /* @__PURE__ */ new WeakSet());
    }
    register(restore2) {
      if (this.current === restore2) return;
      const previous = this.current;
      this.current = restore2;
      if (previous && this.active) this.stop(previous);
      if (!this.wrapped.has(restore2)) this.wrapStartSyncingLoop(restore2);
      if (this.active) this.start(restore2);
      else this.stop(restore2);
    }
    wake() {
      if (this.active) return;
      this.active = true;
      if (this.current) this.start(this.current);
    }
    pause() {
      this.active = false;
      if (this.current) this.stop(this.current);
    }
    wrapStartSyncingLoop(restore2) {
      const original = restore2.startSyncingLoop;
      const isActive = () => this.active && this.current === restore2;
      const wrapped3 = preserveArity(function(...args) {
        if (!isActive()) return Promise.resolve();
        return Reflect.apply(original, this, args);
      }, original);
      try {
        restore2.startSyncingLoop = wrapped3;
        this.wrapped.add(restore2);
      } catch (_) {
      }
    }
    start(restore2) {
      try {
        restore2.setKeepWhileLoop_FOR_TESTING_ONLY(true);
        restore2.setIsStarted(false);
        const result = restore2.startSyncingLoop();
        if (result && typeof result.then === "function") {
          Promise.resolve(result).catch(() => {
          });
        }
      } catch (_) {
      }
    }
    stop(restore2) {
      try {
        restore2.setKeepWhileLoop_FOR_TESTING_ONLY(false);
      } catch (_) {
      }
    }
  };
  function preserveArity(wrapper, original) {
    try {
      Object.defineProperty(wrapper, "length", { value: original.length });
    } catch (_) {
    }
    return wrapper;
  }
  function readProperty(record5, key) {
    try {
      return record5[key];
    } catch (_) {
      return void 0;
    }
  }
  function assignMethod(record5, key, value, allowGetterFallback = false) {
    try {
      record5[key] = value;
      if (readProperty(record5, key) === value) return true;
    } catch (_) {
    }
    if (!allowGetterFallback) return false;
    try {
      const descriptor = Object.getOwnPropertyDescriptor(record5, key);
      if (descriptor?.configurable && typeof descriptor.get === "function" && !descriptor.set) {
        Object.defineProperty(record5, key, {
          configurable: true,
          enumerable: descriptor.enumerable ?? true,
          value,
          writable: true
        });
        return readProperty(record5, key) === value;
      }
    } catch (_) {
    }
    return false;
  }
  function wrapPatchedFunction(original, shouldPatch, blockedResult) {
    if (wrappedPatchedMethods.has(original)) return original;
    const wrapped3 = preserveArity(function(...args) {
      if (shouldPatch()) return blockedResult();
      return Reflect.apply(original, this, args);
    }, original);
    wrappedPatchedMethods.add(wrapped3);
    return wrapped3;
  }
  function wrapPatchedMethod(record5, key, shouldPatch, blockedResult = returnUndefined, allowGetterFallback = false) {
    const original = readProperty(record5, key);
    if (typeof original !== "function") return false;
    if (wrappedPatchedMethods.has(original)) return true;
    const wrapped3 = wrapPatchedFunction(
      original,
      shouldPatch,
      blockedResult
    );
    return assignMethod(record5, key, wrapped3, allowGetterFallback);
  }
  function patchFalcoLogger(value, shouldBlockTelemetry) {
    if (!value || typeof value !== "object") return;
    const logger = value;
    for (const method2 of FALCO_METHODS) {
      wrapPatchedMethod(logger, method2, shouldBlockTelemetry);
    }
  }
  function wrapFalcoFactory(record5, shouldBlockTelemetry) {
    const original = readProperty(record5, "create");
    if (typeof original !== "function" || wrappedFalcoFactories.has(original)) return;
    const wrapped3 = function(...args) {
      const logger = Reflect.apply(original, this, args);
      patchFalcoLogger(logger, shouldBlockTelemetry);
      return logger;
    };
    wrappedFalcoFactories.add(wrapped3);
    try {
      record5.create = wrapped3;
    } catch (_) {
    }
  }
  function patchHyperionAutoLogging(record5, shouldBlockTelemetry) {
    const autoLogging = readProperty(record5, "AutoLogging");
    if (!autoLogging || typeof autoLogging !== "object") return;
    const target = autoLogging;
    let needsProxy = false;
    for (const method2 of HYPERION_METHODS) {
      if (typeof readProperty(target, method2) === "function" && !wrapPatchedMethod(target, method2, shouldBlockTelemetry, returnFalse)) {
        needsProxy = true;
      }
    }
    if (!needsProxy) return;
    try {
      const overrides = /* @__PURE__ */ new Map();
      for (const method2 of HYPERION_METHODS) {
        const original = readProperty(target, method2);
        if (typeof original !== "function" || wrappedPatchedMethods.has(original)) continue;
        const wrapped3 = function(...args) {
          if (shouldBlockTelemetry()) return false;
          return Reflect.apply(original, this === proxy ? target : this, args);
        };
        wrappedPatchedMethods.add(wrapped3);
        overrides.set(method2, wrapped3);
      }
      if (overrides.size === 0) return;
      const boundMethods = /* @__PURE__ */ new WeakMap();
      const wrapMethod = (fn) => {
        let bound = boundMethods.get(fn);
        if (!bound) {
          bound = function(...args) {
            return Reflect.apply(fn, this === proxy ? target : this, args);
          };
          boundMethods.set(fn, bound);
        }
        return bound;
      };
      const shadow = Object.create(Object.getPrototypeOf(target));
      const read = (prop) => {
        const overridden = overrides.get(prop);
        if (overridden !== void 0) return overridden;
        const value = Reflect.get(target, prop, target);
        return typeof value === "function" ? wrapMethod(value) : value;
      };
      for (const prop of Reflect.ownKeys(target)) {
        Object.defineProperty(shadow, prop, {
          enumerable: Object.getOwnPropertyDescriptor(target, prop)?.enumerable,
          get: () => read(prop)
        });
      }
      const proxy = new Proxy(shadow, {
        get: (_, prop) => read(prop)
      });
      if (!Object.isExtensible(target)) Object.preventExtensions(shadow);
      record5.AutoLogging = proxy;
    } catch (_) {
    }
  }
  function patchMethodsOnObject(record5, specs, shouldPatch, allowGetterFallback) {
    for (const [method2, blockedResult] of specs) {
      wrapPatchedMethod(record5, method2, shouldPatch, blockedResult, allowGetterFallback);
    }
  }
  function patchMethodTarget(value, specs, shouldPatch, seen, namedExportKey, allowGetterFallback = false) {
    if (!value || typeof value !== "object" && typeof value !== "function") return;
    if (seen.has(value)) return;
    seen.add(value);
    const record5 = value;
    patchMethodsOnObject(record5, specs, shouldPatch, allowGetterFallback);
    if (typeof value === "function") {
      const proto = readProperty(record5, "prototype");
      if (proto && typeof proto === "object" && !seen.has(proto)) {
        seen.add(proto);
        patchMethodsOnObject(
          proto,
          specs,
          shouldPatch,
          allowGetterFallback
        );
      }
      return;
    }
    const defaultExport2 = readProperty(record5, "default");
    if (defaultExport2 !== void 0 && defaultExport2 !== value) {
      patchMethodTarget(defaultExport2, specs, shouldPatch, seen, namedExportKey, allowGetterFallback);
    }
    if (namedExportKey) {
      const namedExport = readProperty(record5, namedExportKey);
      if (namedExport !== void 0 && namedExport !== value) {
        patchMethodTarget(namedExport, specs, shouldPatch, seen, void 0, allowGetterFallback);
      }
    }
  }
  function patchMethodExports(moduleName, result, factoryArgs, specs, shouldPatch) {
    const seen = /* @__PURE__ */ new WeakSet();
    const patch = (value) => patchMethodTarget(value, specs, shouldPatch, seen, moduleName, true);
    patch(result);
    const firstExportIndex = Math.max(0, factoryArgs.length - 2);
    for (let index = firstExportIndex; index < factoryArgs.length; index++) {
      const candidate = factoryArgs[index];
      patch(candidate);
      if (!candidate || typeof candidate !== "object") continue;
      const record5 = candidate;
      if (Object.prototype.hasOwnProperty.call(record5, "exports")) {
        patch(readProperty(record5, "exports"));
      }
    }
    return result;
  }
  function drainBanzai(banzai) {
    try {
      const flushBatchMap = readProperty(banzai, "_flushBatchMap");
      if (typeof flushBatchMap === "function") Reflect.apply(flushBatchMap, banzai, []);
      const getPostBuffer = readProperty(banzai, "_getPostBuffer");
      if (typeof getPostBuffer !== "function") return;
      for (const priority of BANZAI_PRIORITIES) {
        const buffer = Reflect.apply(getPostBuffer, banzai, [priority]);
        if (Array.isArray(buffer)) buffer.length = 0;
      }
    } catch (_) {
    }
  }
  function trackBanzaiQueue(value, shouldBlockTelemetry) {
    for (const candidate of [
      value,
      value && readProperty(value, "default")
    ]) {
      if (!candidate || typeof candidate !== "object") continue;
      const banzai = candidate;
      if (banzaiQueues.has(banzai) || typeof readProperty(banzai, "_getPostBuffer") !== "function") {
        continue;
      }
      banzaiQueues.set(banzai, shouldBlockTelemetry);
      const restore2 = readProperty(banzai, "_restore");
      if (typeof restore2 === "function") {
        assignMethod(
          banzai,
          "_restore",
          preserveArity(function(...args) {
            const result = Reflect.apply(restore2, this, args);
            if (shouldBlockTelemetry()) drainBanzai(banzai);
            return result;
          }, restore2)
        );
      }
      if (shouldBlockTelemetry()) drainBanzai(banzai);
    }
  }
  function drainBlockedTelemetryBuffers() {
    for (const [banzai, shouldBlockTelemetry] of banzaiQueues) {
      if (shouldBlockTelemetry()) drainBanzai(banzai);
    }
  }
  function patchTelemetryValue(moduleName, value, shouldBlockTelemetry, seen) {
    const specs = TELEMETRY_METHOD_SPECS.get(moduleName);
    if (specs) {
      patchMethodTarget(value, specs, shouldBlockTelemetry, seen, moduleName);
      if (moduleName === "Banzai") trackBanzaiQueue(value, shouldBlockTelemetry);
      return;
    }
    if (!value || typeof value !== "object" || seen.has(value)) return;
    seen.add(value);
    const record5 = value;
    if (moduleName === "FalcoLoggerInternal") {
      wrapFalcoFactory(record5, shouldBlockTelemetry);
    } else if (moduleName === "hyperionAutoLogging") {
      patchHyperionAutoLogging(record5, shouldBlockTelemetry);
    }
    const defaultExport2 = readProperty(record5, "default");
    if (defaultExport2 && defaultExport2 !== value && typeof defaultExport2 === "object") {
      patchTelemetryValue(moduleName, defaultExport2, shouldBlockTelemetry, seen);
    }
  }
  function patchTelemetryExports(moduleName, result, factoryArgs, shouldBlockTelemetry) {
    const seen = /* @__PURE__ */ new WeakSet();
    patchTelemetryValue(moduleName, result, shouldBlockTelemetry, seen);
    const firstExportIndex = Math.max(0, factoryArgs.length - 2);
    for (let index = firstExportIndex; index < factoryArgs.length; index++) {
      const candidate = factoryArgs[index];
      patchTelemetryValue(moduleName, candidate, shouldBlockTelemetry, seen);
      if (!candidate || typeof candidate !== "object") continue;
      const record5 = candidate;
      if (Object.prototype.hasOwnProperty.call(record5, "exports")) {
        patchTelemetryValue(moduleName, readProperty(record5, "exports"), shouldBlockTelemetry, seen);
      }
    }
    return result;
  }
  function wrapFactory(moduleName, factory, shouldBlockTelemetry, onFTSRestoreSync, onFacebookError, onWorkerSetup, onProcessingLogger, onWorkerLifecycle, predefineNullComponent, nicknamePreference) {
    const wrapped3 = function(...factoryArgs) {
      const result = Reflect.apply(factory, this, factoryArgs);
      try {
        if ((moduleName === "MWPContactContext.react" || moduleName === "useLSGetThreadTitle.react" || moduleName === "MWPThreadCapabilitiesContext" || moduleName === "MWThreadSnippetForDisplay.react" || moduleName === "useMWReplySnippetContent") && nicknamePreference) {
          if (moduleName === "MWThreadSnippetForDisplay.react") {
            nativeSnippetPrefixes.draftLabel = readDraftLabel(
              Function.prototype.toString.call(factory)
            );
          }
          const importModule = factoryArgs[3];
          if (typeof importModule === "function") {
            const react2 = importModule("react");
            const patch = (value) => {
              if (moduleName === "useMWReplySnippetContent") {
                patchNicknameReplies(value, (name) => importModule(name), nicknamePreference);
              } else if (moduleName === "MWThreadSnippetForDisplay.react") {
                patchNicknameSnippets(value, (name) => importModule(name), nicknamePreference);
              } else if (moduleName === "useLSGetThreadTitle.react") {
                patchNicknameThreadTitles(value, (name) => importModule(name), nicknamePreference);
              } else if (moduleName === "MWPThreadCapabilitiesContext") {
                const types = importModule("LSMessagingThreadTypeUtil");
                patchNicknameThreadContext(value, react2, types?.isGroup);
              } else patchNicknameContext(value, react2, nicknamePreference);
            };
            for (const candidate of [result, ...factoryArgs.slice(-2)]) {
              patch(candidate);
              if (candidate && typeof candidate === "object") {
                patch(candidate.exports);
              }
            }
          }
          return result;
        }
        if (moduleName === "MAWSetupWorker" || moduleName === "MAWWebWorkerSingleton" || moduleName === "shouldUseMAWSharedWorker" || moduleName === "MAWBridgeUIEventQueueQPLLogger") {
          const observe = moduleName === "MAWSetupWorker" ? onWorkerSetup : moduleName === "MAWWebWorkerSingleton" ? onWorkerLifecycle : moduleName === "shouldUseMAWSharedWorker" ? preferDedicatedWorkerExports : onProcessingLogger;
          for (const candidate of [result, ...factoryArgs.slice(-2)]) {
            try {
              observe(candidate);
              if (candidate && typeof candidate === "object") {
                observe(candidate.exports);
              }
            } catch (_) {
            }
          }
          return result;
        }
        if (moduleName === "ErrorPubSub") {
          observeFacebookErrors(result, factoryArgs, onFacebookError);
          return result;
        }
        if (moduleName === "Bootloader") {
          for (const candidate of [result, ...factoryArgs.slice(-2)]) {
            if (patchBootloaderExports(candidate, NULL_COMPONENT_MODULES, predefineNullComponent)) {
              break;
            }
            if (candidate && typeof candidate === "object") {
              const exports = readProperty(candidate, "exports");
              if (patchBootloaderExports(exports, NULL_COMPONENT_MODULES, predefineNullComponent)) {
                break;
              }
            }
          }
          return result;
        }
        const prewarmSpecs = DEFERRED_PREWARM_METHOD_SPECS.get(moduleName);
        if (prewarmSpecs) {
          return patchMethodExports(moduleName, result, factoryArgs, prewarmSpecs, returnTrue);
        }
        if (BACKGROUND_SERVICE_MODULES.has(moduleName)) {
          captureFTSRestoreSync(result, factoryArgs, onFTSRestoreSync);
          return result;
        }
        return patchTelemetryExports(moduleName, result, factoryArgs, shouldBlockTelemetry);
      } catch (_) {
        return result;
      }
    };
    return preserveArity(wrapped3, factory);
  }
  function interceptOnce(define, intercept, intercepted) {
    const record5 = preserveArity(function(...args) {
      const factory = args[2];
      if (typeof factory === "function") intercepted.add(factory);
      return Reflect.apply(define, this, args);
    }, define);
    const chain = intercept(record5);
    return preserveArity(function(...args) {
      const factory = args[2];
      if (typeof factory === "function" && intercepted.has(factory)) {
        return Reflect.apply(define, this, args);
      }
      return Reflect.apply(chain, this, args);
    }, define);
  }
  function createFacebookModuleDefineInterceptor(define, shouldBlockTelemetry, onFTSRestoreSync = () => {
  }, onFacebookError = () => {
  }, onWorkerSetup = () => {
  }, onProcessingLogger = () => {
  }, onWorkerLifecycle = () => {
  }, preferDedicatedWorker = false, nicknamePreference, externalDefines, resolveActiveDefine) {
    const dispatch = /* @__PURE__ */ new Map();
    const targetFor = (moduleName) => externalDefines?.get(moduleName) ?? define;
    const predefined = /* @__PURE__ */ new Set();
    const predefineNullComponent = (moduleName) => {
      if (predefined.has(moduleName)) return true;
      const handle = dispatch.get(moduleName);
      if (!NULL_COMPONENT_MODULES.has(moduleName) || handle === void 0) return false;
      try {
        const activeDefine = resolveActiveDefine?.();
        if (activeDefine) {
          activeDefine(moduleName, [], NULL_COMPONENT_PLACEHOLDER, HASTE_PREDEFINE_FLAGS);
        } else {
          handle(void 0, [moduleName, [], NULL_COMPONENT_PLACEHOLDER, HASTE_PREDEFINE_FLAGS]);
        }
        predefined.add(moduleName);
        return true;
      } catch (_) {
        return false;
      }
    };
    const registerWrapped = (moduleName, extraDeps) => {
      const nextDefine = targetFor(moduleName);
      dispatch.set(moduleName, (thisArg, args) => {
        if (extraDeps && Array.isArray(args[1])) {
          args[1] = [.../* @__PURE__ */ new Set([...args[1], ...extraDeps])];
        }
        args[2] = wrapFactory(
          moduleName,
          args[2],
          shouldBlockTelemetry,
          onFTSRestoreSync,
          onFacebookError,
          onWorkerSetup,
          onProcessingLogger,
          onWorkerLifecycle,
          predefineNullComponent,
          nicknamePreference
        );
        return Reflect.apply(nextDefine, thisArg, args);
      });
    };
    const registerNullComponent = (moduleName) => {
      const nextDefine = targetFor(moduleName);
      const namedExports = NULL_COMPONENT_NAMED_EXPORTS.get(moduleName);
      dispatch.set(moduleName, (thisArg, args) => {
        if (Array.isArray(args[1])) {
          args[1] = [];
        }
        args[2] = createNullComponentFactory(
          args[2],
          isHasteESModule(args[3]),
          namedExports
        );
        return Reflect.apply(nextDefine, thisArg, args);
      });
    };
    if (nicknamePreference !== void 0) {
      registerWrapped("MWPContactContext.react");
      registerWrapped("useLSGetThreadTitle.react", NICKNAME_DEPS);
      registerWrapped("MWPThreadCapabilitiesContext", NICKNAME_DEPS);
      registerWrapped("MWThreadSnippetForDisplay.react", NICKNAME_SNIPPET_DEPS);
      registerWrapped("useMWReplySnippetContent", NICKNAME_DEPS);
    }
    if (preferDedicatedWorker) registerWrapped("shouldUseMAWSharedWorker");
    registerWrapped("MAWSetupWorker");
    registerWrapped("MAWWebWorkerSingleton");
    registerWrapped("MAWBridgeUIEventQueueQPLLogger");
    registerWrapped("ErrorPubSub");
    registerWrapped("Bootloader");
    for (const moduleName of NULL_COMPONENT_MODULES) registerNullComponent(moduleName);
    for (const moduleName of DEFERRED_PREWARM_METHOD_SPECS.keys()) registerWrapped(moduleName);
    for (const moduleName of BACKGROUND_SERVICE_MODULES) registerWrapped(moduleName);
    for (const moduleName of TELEMETRY_MODULES) registerWrapped(moduleName);
    if (externalDefines) {
      for (const [moduleName, externalDefine] of externalDefines) {
        if (!dispatch.has(moduleName)) {
          dispatch.set(moduleName, (thisArg, args) => Reflect.apply(externalDefine, thisArg, args));
        }
      }
    }
    return preserveArity(function(...args) {
      const moduleName = args[0];
      if (typeof moduleName === "string") {
        const handle = dispatch.get(moduleName);
        if (handle !== void 0 && typeof args[2] === "function") {
          return handle(this, args);
        }
      }
      return Reflect.apply(define, this, args);
    }, define);
  }
  var dedicatedWorkerGates = /* @__PURE__ */ new WeakSet();
  function preferDedicatedWorkerExports(value) {
    if (!value || typeof value !== "object") return;
    const exports = value;
    const gate = exports.shouldUseMAWSharedWorker;
    if (typeof gate !== "function" || gate.length !== 0 || dedicatedWorkerGates.has(gate)) return;
    const wrapped3 = new Proxy(gate, {
      apply(target, receiver, args) {
        const result = Reflect.apply(target, receiver, args);
        return typeof result === "boolean" ? false : result;
      }
    });
    exports.shouldUseMAWSharedWorker = wrapped3;
    dedicatedWorkerGates.add(wrapped3);
  }
  var observedErrorStreams = /* @__PURE__ */ new WeakSet();
  function observeFacebookErrors(result, args, listener) {
    const inspect2 = (value) => {
      if (!value || typeof value !== "object" || observedErrorStreams.has(value)) return;
      try {
        const stream = value;
        if (typeof stream.addListener !== "function") return;
        observedErrorStreams.add(value);
        Reflect.apply(stream.addListener, value, [
          (error) => {
            try {
              listener(error);
            } catch (_) {
            }
          }
        ]);
      } catch (_) {
      }
    };
    for (const value of [result, ...args.slice(-2)]) {
      try {
        inspect2(value);
        if (value && typeof value === "object") {
          const record5 = value;
          inspect2(record5.default);
          inspect2(record5.exports);
          if (record5.exports && typeof record5.exports === "object") {
            inspect2(record5.exports.default);
          }
        }
      } catch (_) {
      }
    }
  }

  // inject/src/messenger/lib/incoming-call.ts
  var PRE_CALL_MODULE = "RTWebPreCallContextSingleton";
  var CALL_NOTIFICATION_MODULE = "showDesktopNotification";
  var RING_ID = /^[\w.:@-]{1,128}$/;
  var DIGITS = /^\d{1,32}$/;
  var GROUP_THREAD_TYPES = /* @__PURE__ */ new Set([2, 16]);
  function record3(value) {
    return value && typeof value === "object" ? value : null;
  }
  function identifier(value) {
    return typeof value === "string" || typeof value === "number" ? String(value) : "";
  }
  function ringingInvite(invite) {
    const model = record3(invite);
    if (model?.type !== "ringing") return null;
    const ringId = identifier(model.ringID);
    if (!RING_ID.test(ringId)) return null;
    const inviterId = identifier(model.inviterID);
    const context3 = record3(model.context);
    const thread2 = context3?.type === "thread" ? record3(context3.thread) : null;
    const groupThread = identifier(thread2?.id);
    const group = Array.isArray(model.participants) && model.participants.length > 1 || GROUP_THREAD_TYPES.has(Number(thread2?.type));
    return {
      ringId,
      inviterId: DIGITS.test(inviterId) ? inviterId : "",
      video: model.requestingVideo === true,
      group,
      groupThread: group && DIGITS.test(groupThread) && groupThread !== "0" ? groupThread : "",
      thread: thread2 !== null
    };
  }
  function inviteShape(invite) {
    const model = record3(invite);
    if (!model) return "none";
    const context3 = record3(model.context);
    const thread2 = record3(context3?.thread);
    return [
      `state=${typeof model.type === "string" ? model.type.slice(0, 24) : typeof model.type}`,
      `video=${model.requestingVideo === true}`,
      `participants=${Array.isArray(model.participants) ? model.participants.length : "?"}`,
      `context=${typeof context3?.type === "string" ? context3.type.slice(0, 12) : "?"}`,
      `thread=${typeof thread2?.type === "number" ? thread2.type : "?"}`,
      `e2ee=${model.isE2eeMandated === true}`
    ].join(" ");
  }
  function callEntryNeedsNoNotification(call, rangJustNow) {
    if (!call || call.outcome === "missed") return false;
    return call.outcome === "ended" || rangJustNow;
  }
  var RingTracker = class {
    constructor() {
      __publicField(this, "ring", null);
      __publicField(this, "endedAt", Number.NEGATIVE_INFINITY);
    }
    get current() {
      return this.ring;
    }
    /** Whether a call rings now, or stopped ringing no more than `ms` ago. */
    rangWithin(ms, now) {
      return this.ring !== null || now - this.endedAt <= ms;
    }
    /**
     * Feed every emission. A repeat of the ring already tracked reports nothing;
     * anything else ends it, and a new ringing invite starts the next.
     */
    update(invite, now = Date.now()) {
      const next = ringingInvite(invite);
      if (next && next.ringId === this.ring?.ringId) return {};
      const ended = this.ring?.ringId;
      if (ended) this.endedAt = now;
      this.ring = next;
      return { ...ended ? { ended } : {}, ...next ? { started: next } : {} };
    }
  };

  // inject/src/messenger/lib/page-notifications.ts
  var CHAT_POPPER_MODULE = "useMWLSChatPopperUpper";
  var DESKTOP_NOTIFICATIONS_MODULE = "MWDesktopNotifications";
  var CHAT_POPPER_REWRITES = [
    // Notify while the window is merely unfocused, not only when hidden.
    [
      /(\w+)\("VisibilityAPI"\)\.isVisibilityHidden\(\)===!0/,
      '($1("VisibilityAPI").isVisibilityHidden()===!0||!document.hasFocus())'
    ],
    // The installed-app gate.
    [/\w+\("isMessengerPWA"\)\(\)&&\w+\("justknobx"\)\._\("1465"\)/, "!0"]
  ];
  function rewriteChatPopperSource(source) {
    let rewritten = source;
    for (const [pattern, replacement] of CHAT_POPPER_REWRITES) {
      if (rewritten.match(new RegExp(pattern.source, "g"))?.length !== 1) return null;
      rewritten = rewritten.replace(pattern, replacement);
    }
    return rewritten;
  }
  function messengerId(value, i64ToString) {
    let text2 = value;
    if (typeof value === "number" || typeof value === "bigint") text2 = String(value);
    else if (typeof value !== "string" && value != null && i64ToString) {
      try {
        text2 = i64ToString(value);
      } catch {
        return null;
      }
    }
    return typeof text2 === "string" && /^\d+$/.test(text2) ? text2 : null;
  }
  var MESSAGE_LIMIT = 100;
  var PageMessageIndex = class {
    constructor() {
      __publicField(this, "threads", /* @__PURE__ */ new Map());
      __publicField(this, "stale", /* @__PURE__ */ new Set());
      __publicField(this, "raised", /* @__PURE__ */ new Set());
      __publicField(this, "textless", /* @__PURE__ */ new Set());
    }
    record(messageId, threadId, textless = false) {
      this.threads.delete(messageId);
      this.threads.set(messageId, threadId);
      if (this.threads.size > MESSAGE_LIMIT) {
        const oldest = this.threads.keys().next().value;
        this.threads.delete(oldest);
        this.textless.delete(oldest);
      }
      if (textless) this.textless.add(messageId);
      else this.textless.delete(messageId);
    }
    /** The message has no text of its own, only attachments: Messenger's
     * notification body is its translated summary of them. */
    isTextless(tag) {
      return typeof tag === "string" && this.textless.has(tag);
    }
    /** The conversation of the notification tagged with this message id. */
    threadFor(tag) {
      return typeof tag === "string" ? this.threads.get(tag) : void 0;
    }
    /** The message is old news (see {@link isOldNews}): its notification is suppressed. */
    markStale(messageId) {
      this.stale.add(messageId);
      if (this.stale.size > MESSAGE_LIMIT) this.stale.delete(this.stale.values().next().value);
    }
    isStale(tag) {
      return typeof tag === "string" && this.stale.has(tag);
    }
    /** Messenger raised a Notification for this message. */
    wasRaised(tag) {
      return typeof tag === "string" && this.raised.has(tag);
    }
    /**
     * Whether a Notification with this tag was already raised; records it if
     * not. Messenger can notify twice about one message, and a web notification
     * reusing a shown tag replaces it rather than adding another.
     */
    repeats(tag) {
      if (typeof tag !== "string" || !tag) return false;
      if (this.raised.has(tag)) return true;
      this.raised.add(tag);
      if (this.raised.size > MESSAGE_LIMIT) this.raised.delete(this.raised.values().next().value);
      return false;
    }
  };
  var pageMessages = new PageMessageIndex();
  var groupTitleTemplates = [];
  function readGroupTitleTemplates(source) {
    const templates = /* @__PURE__ */ new Set();
    for (const [, literal = ""] of source.matchAll(/"((?:[^"\\\n]|\\.)*)"/g)) {
      if (!literal.includes("{senderName}") || !literal.includes("{threadName}")) continue;
      try {
        templates.add(JSON.parse(`"${literal}"`));
      } catch {
      }
    }
    return [...templates];
  }
  function recordNotifiedMessage(message, load) {
    if (!message || typeof message !== "object") return;
    const row = message;
    if (typeof row.messageId !== "string" || !row.messageId) return;
    const threadId = messageThreadId(message, load);
    if (threadId) pageMessages.record(row.messageId, threadId, row.text == null || row.text === "");
  }
  function messageThreadId(message, load) {
    if (!message || typeof message !== "object") return null;
    return pageId(message.threadKey, load);
  }
  function pageId(value, load) {
    let i64ToString;
    try {
      const i64 = typeof load === "function" ? load("I64") : null;
      if (typeof i64?.to_string === "function") {
        i64ToString = i64.to_string.bind(i64);
      }
    } catch {
    }
    return messengerId(value, i64ToString);
  }
  var LATE_NOTIFICATION_MS = 2 * 6e4;
  function isOldNews(sentMs, nowMs, readUpToMs) {
    if (sentMs === null) return false;
    if (nowMs !== null && nowMs - sentMs > LATE_NOTIFICATION_MS) return true;
    return readUpToMs !== null && readUpToMs >= sentMs;
  }
  function messengerMillis(value, load) {
    let i64ToString;
    try {
      const i64 = typeof load === "function" ? load("I64") : null;
      if (typeof i64?.to_string === "function") i64ToString = i64.to_string.bind(i64);
    } catch {
    }
    const digits = messengerId(value, i64ToString);
    const millis = digits === null ? Number.NaN : Number(digits);
    return Number.isSafeInteger(millis) ? millis : null;
  }
  function serverNowMs(load) {
    try {
      const time = typeof load === "function" ? load("ServerTime") : null;
      const millis = time?.getMillis?.();
      return typeof millis === "number" && Number.isFinite(millis) ? millis : null;
    } catch {
      return null;
    }
  }
  async function readOldNews(db, message, load, timeoutMs = 750) {
    if (!message || typeof message !== "object") return false;
    const row = message;
    const sentMs = messengerMillis(row.timestampMs, load);
    if (sentMs === null) return false;
    const nowMs = serverNowMs(load);
    if (isOldNews(sentMs, nowMs, null)) return true;
    const threads = db?.tables?.threads;
    if (typeof threads?.get !== "function") return false;
    let timer2;
    const read = async () => {
      const thread2 = await threads.get(row.threadKey);
      if (!thread2 || typeof thread2 !== "object") return false;
      return isOldNews(sentMs, nowMs, messengerMillis(thread2.lastReadWatermarkTimestampMs, load));
    };
    try {
      return await Promise.race([
        read().catch(() => false),
        new Promise((resolve) => {
          timer2 = setTimeout(() => resolve(false), timeoutMs);
        })
      ]);
    } finally {
      clearTimeout(timer2);
    }
  }
  function wrapDesktopNotificationsFactory(factory, load) {
    const templates = readGroupTitleTemplates(Function.prototype.toString.call(factory));
    groupTitleTemplates.splice(0, groupTitleTemplates.length, ...templates);
    return wrapFactoryExports(factory, (exports) => {
      const trigger = exports.triggerLocalNotification;
      if (typeof trigger !== "function") return false;
      exports.triggerLocalNotification = function(...args) {
        const notify = () => Reflect.apply(trigger, this, args);
        let check;
        try {
          const page2 = load();
          recordNotifiedMessage(args[1], page2);
          check = readOldNews(args[0], args[1], page2);
        } catch {
          return notify();
        }
        return check.then((old) => {
          const messageId = args[1]?.messageId;
          if (old && typeof messageId === "string") pageMessages.markStale(messageId);
          return notify();
        }, notify);
      };
      return true;
    });
  }
  function wrapChatPopperFactory(factory, loadRewritten2, onUnmatched) {
    let rewritten = null;
    const source = rewriteChatPopperSource(Function.prototype.toString.call(factory));
    if (source === null) onUnmatched();
    else {
      loadRewritten2(source, (ready2) => {
        rewritten = ready2;
      });
    }
    return sameArity(function(...args) {
      return Reflect.apply(rewritten ?? factory, this, args);
    }, factory);
  }
  var rewriteSeq = 0;
  function loadRewrittenScript(source, ready2, doc, global, report2) {
    const key = `__chatpaneRewritten${++rewriteSeq}`;
    const url = URL.createObjectURL(
      new Blob([`window[${JSON.stringify(key)}] = (${source});`], { type: "text/javascript" })
    );
    const script = doc.createElement("script");
    script.src = url;
    const done = () => {
      URL.revokeObjectURL(url);
      script.remove();
    };
    script.onload = () => {
      const rewritten = global[key];
      delete global[key];
      done();
      if (typeof rewritten === "function") {
        ready2(rewritten);
        report2("loaded");
      } else report2("invalid");
    };
    script.onerror = () => {
      done();
      report2("refused");
    };
    (doc.head ?? doc.documentElement).append(script);
  }

  // inject/src/messenger/features/force-theme.ts
  function interceptDarkModeModule(define) {
    return new Proxy(define, {
      apply(target, thisArg, args) {
        if (args[0] === DARK_MODE_MODULE && typeof args[2] === "function") {
          args[2] = wrapDarkModeFactory(
            args[2],
            (own) => diag("theme.account-dark-mode", `Facebook's own dark mode ${own} follows the theme`)
          );
        }
        return Reflect.apply(target, thisArg, args);
      }
    });
  }
  function initForceTheme() {
    const html = document.documentElement;
    const system = window.matchMedia("(prefers-color-scheme: dark)");
    let forcedClass = null;
    let followSystem = false;
    const show = (dark) => {
      const want = dark ? "__fb-dark-mode" : "__fb-light-mode";
      const other = dark ? "__fb-light-mode" : "__fb-dark-mode";
      if (!html.classList.contains(want) || html.classList.contains(other)) {
        html.classList.remove(other);
        html.classList.add(want);
      }
      return want;
    };
    const apply2 = () => {
      const forced = window.__CHATPANE_SETTINGS__?.theme;
      if (forced !== "light" && forced !== "dark") {
        if (forcedClass) {
          forcedClass = null;
          followSystem = true;
          show(system.matches);
        }
        return;
      }
      forcedClass = show(forced === "dark");
    };
    apply2();
    window.addEventListener("chatpane:settings", apply2);
    system.addEventListener("change", () => {
      if (followSystem && !forcedClass) show(system.matches);
    });
    new MutationObserver(apply2).observe(html, { attributes: true, attributeFilter: ["class"] });
  }
  var DARK_MARKERS = ["data-chatpane-dark", "data-fmess-dark"];
  function initThemeMarkers() {
    const html = document.documentElement;
    const query = window.matchMedia("(prefers-color-scheme: dark)");
    const apply2 = () => {
      for (const marker of DARK_MARKERS) {
        if (query.matches) html.setAttribute(marker, "");
        else html.removeAttribute(marker);
      }
    };
    apply2();
    query.addEventListener("change", apply2);
  }

  // inject/src/messenger/lib/avatar-image.ts
  var AVATAR_SIZE = 64;
  var loadAvatarImage = (url) => new Promise((resolve) => {
    if (!url) return resolve(null);
    const img = new Image();
    img.crossOrigin = "anonymous";
    let settled = false;
    const done = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer2);
      img.onload = null;
      img.onerror = null;
      resolve(value);
    };
    const timer2 = setTimeout(() => done(null), 2500);
    img.onload = () => done(img);
    img.onerror = () => done(null);
    img.src = url;
  });
  var facesToDataUrl = (urls) => {
    const requested = urls.slice(0, 2);
    return Promise.all(requested.map(loadAvatarImage)).then((images) => {
      const faces = images.filter((image) => image !== null);
      if (!faces.length) return "";
      if (requested.length > 1 && faces.length !== requested.length) return "";
      let canvas = null;
      try {
        canvas = document.createElement("canvas");
        canvas.width = AVATAR_SIZE;
        canvas.height = AVATAR_SIZE;
        const context3 = canvas.getContext("2d");
        const paired = faces.length > 1;
        const diameter = paired ? AVATAR_SIZE * 0.68 : AVATAR_SIZE;
        const offset = AVATAR_SIZE - diameter;
        faces.forEach((face, index) => {
          const left = index * offset;
          const top = index * offset;
          const centerX = left + diameter / 2;
          const centerY = top + diameter / 2;
          if (paired) {
            context3.save();
            context3.globalCompositeOperation = "destination-out";
            context3.beginPath();
            context3.arc(centerX, centerY, diameter / 2 + 2, 0, 2 * Math.PI);
            context3.fill();
            context3.restore();
            context3.save();
            context3.beginPath();
            context3.arc(centerX, centerY, diameter / 2, 0, 2 * Math.PI);
            context3.clip();
          }
          const scale = Math.max(diameter / face.width, diameter / face.height);
          const sourceSize = diameter / scale;
          context3.drawImage(
            face,
            (face.width - sourceSize) / 2,
            (face.height - sourceSize) / 2,
            sourceSize,
            sourceSize,
            left,
            top,
            diameter,
            diameter
          );
          if (paired) context3.restore();
        });
        return canvas.toDataURL("image/png");
      } catch (_) {
        return "";
      } finally {
        if (canvas) {
          canvas.width = 0;
          canvas.height = 0;
        }
      }
    });
  };
  var avatarToDataUrl = (url) => facesToDataUrl([url]);

  // inject/src/messenger/lib/mute.ts
  var MUTED_ROW_ICON_SHAPE = 2001357332;
  var MUTED_ROW_ICON_PATH_PREFIX = "M2.5 6c0-.322";
  var MUTED_ROW_ICON_MAX_RIGHT_GAP = 64;
  var MUTED_THREAD_LIMIT = 500;
  var MUTE_ABSENCE_CONFIRM_MS = 1e3;
  var MUTE_ABSENCE_MIN_OBSERVATIONS = 2;
  function mutedConversationPolicy(settings) {
    const policy = settings?.muted_conversations;
    if (policy === "ignore" || policy === "badge" || policy === "include") return policy;
    return settings?.ignore_muted_conversations === false ? "include" : "ignore";
  }
  function ignoresMutedConversations(settings) {
    return mutedConversationPolicy(settings) !== "include";
  }
  function badgeIgnoresMutedConversations(settings) {
    return mutedConversationPolicy(settings) === "ignore";
  }
  function suppressMutedDelivery(muted, settings) {
    return muted && ignoresMutedConversations(settings);
  }
  function notificationsGloballyMuted(settings, now = Date.now()) {
    const pausedUntil = settings?.notifications_paused_until;
    return settings?.mute_notifications === true || typeof pausedUntil === "number" && pausedUntil > now || messengerDndActive(now);
  }
  function suppressNotificationDelivery(muted, settings) {
    return notificationsGloballyMuted(settings) || suppressMutedDelivery(muted, settings);
  }
  function isMutedRowIconShape(shape) {
    return shape.width >= 14 && shape.width <= 18 && shape.height >= 14 && shape.height <= 18 && shape.rightGap >= 8 && shape.rightGap <= MUTED_ROW_ICON_MAX_RIGHT_GAP && !shape.interactive && shape.ariaHidden && shape.viewBox.replace(/\s+/g, " ").trim() === "0 0 16 16" && shape.pathCount === 1 && (shape.shapeHash === MUTED_ROW_ICON_SHAPE || shape.pathPrefixMatched);
  }
  var svgShapeHash = (svg) => {
    let shapeText = "";
    for (const shape of svg.querySelectorAll("path, line, polyline, circle")) {
      shapeText += `${shape.tagName}:${shape.getAttribute("d") || ""}:${shape.getAttribute("points") || ""}:${shape.getAttribute("cx") || ""}:${shape.getAttribute("cy") || ""};`;
    }
    let hash = 2166136261;
    for (let index = 0; index < shapeText.length; index++) {
      hash ^= shapeText.charCodeAt(index);
      hash = Math.imul(hash, 16777619);
    }
    return hash >>> 0;
  };
  var INTERACTIVE_ANCESTOR_SEL = 'button, [role="button"], [role="menuitem"], [role="menuitemcheckbox"], [role="switch"]';
  function hasMutedRowIcon(root) {
    if (!(root instanceof Element)) return false;
    let rootRect = null;
    for (const svg of root.querySelectorAll('svg[aria-hidden="true"]')) {
      const viewBox = svg.getAttribute("viewBox") || "";
      if (viewBox !== "0 0 16 16" && viewBox.replace(/\s+/g, " ").trim() !== "0 0 16 16") continue;
      if (svg.closest(INTERACTIVE_ANCESTOR_SEL)) continue;
      const paths = svg.querySelectorAll("path");
      if (paths.length !== 1) continue;
      const rawPath = paths[0]?.getAttribute("d");
      const pathPrefixMatched = typeof rawPath === "string" && (rawPath.startsWith(MUTED_ROW_ICON_PATH_PREFIX) || rawPath.replace(/\s+/g, " ").trim().startsWith(MUTED_ROW_ICON_PATH_PREFIX));
      const shapeHash = pathPrefixMatched ? 0 : svgShapeHash(svg);
      if (!pathPrefixMatched && shapeHash !== MUTED_ROW_ICON_SHAPE) continue;
      rootRect ?? (rootRect = root.getBoundingClientRect());
      const rect = svg.getBoundingClientRect();
      if (isMutedRowIconShape({
        width: rect.width,
        height: rect.height,
        rightGap: rootRect.right - rect.right,
        interactive: false,
        ariaHidden: true,
        viewBox,
        pathCount: 1,
        shapeHash,
        pathPrefixMatched
      })) {
        return true;
      }
    }
    return false;
  }
  var MutedThreadStore = class {
    constructor() {
      __publicField(this, "states", /* @__PURE__ */ new Map());
      __publicField(this, "rowAbsences", /* @__PURE__ */ new Map());
      __publicField(this, "inboxMute");
    }
    /** Newer keyed reads and mute icons win until the next inbox snapshot. */
    setInbox(read) {
      this.inboxMute = read;
      if (!read) return;
      for (const id of this.states.keys()) {
        if (read(id) === void 0) continue;
        this.states.delete(id);
        this.rowAbsences.delete(id);
      }
    }
    observe(id, muted) {
      if (!id || muted === void 0) return;
      this.rowAbsences.delete(id);
      this.states.delete(id);
      if (this.inboxMute?.(id) === muted) return;
      this.states.set(id, muted);
      if (this.states.size > MUTED_THREAD_LIMIT) {
        const oldest = this.states.keys().next().value;
        this.states.delete(oldest);
        this.rowAbsences.delete(oldest);
      }
    }
    observeMountedRow(id, muted, observedAt = Date.now()) {
      if (!id) return;
      if (muted !== void 0) {
        this.observe(id, muted);
        return;
      }
      if (!this.states.get(id)) {
        this.rowAbsences.delete(id);
        return;
      }
      const absence = this.rowAbsences.get(id);
      if (absence === void 0 || observedAt < absence.since) {
        this.rowAbsences.set(id, { since: observedAt, observations: 1 });
        return;
      }
      absence.observations += 1;
      if (observedAt - absence.since >= MUTE_ABSENCE_CONFIRM_MS && absence.observations >= MUTE_ABSENCE_MIN_OBSERVATIONS) {
        this.observe(id, false);
      }
    }
    isMuted(id) {
      return this.states.get(id) ?? this.inboxMute?.(id) ?? false;
    }
    /**
     * Milliseconds until the next mute-icon absence confirmation for a currently
     * mounted row, or null when no mounted row is awaiting confirmation.
     */
    nextAbsenceCheckDelay(mountedIds, now = Date.now()) {
      if (this.rowAbsences.size === 0 || mountedIds.size === 0) return null;
      let soonest = Number.POSITIVE_INFINITY;
      for (const [id, absence] of this.rowAbsences) {
        if (!mountedIds.has(id)) continue;
        const remaining = MUTE_ABSENCE_CONFIRM_MS - Math.max(0, now - absence.since);
        soonest = Math.min(soonest, remaining <= 0 ? 50 : remaining + 50);
      }
      return Number.isFinite(soonest) ? soonest : null;
    }
    invalidateMute(id) {
      if (id) this.observe(id, false);
    }
    knownMutedUnread(unreadIds) {
      for (const id of unreadIds) {
        if (this.isMuted(id)) return true;
      }
      return false;
    }
  };
  var mutedThreads = new MutedThreadStore();
  function observeConversationMuteSignal(id, hasIcon) {
    mutedThreads.observeMountedRow(id, hasIcon ? true : void 0);
    return mutedThreads.isMuted(id);
  }
  function observeDatabaseMute(id, muted) {
    mutedThreads.observe(id, muted);
    return muted;
  }

  // inject/src/messenger/features/incoming-call.ts
  var DETAILS_WAIT_MS = 2e3;
  var CALL_ENTRY_GRACE_MS = 15e3;
  var context = null;
  var tracker2 = new RingTracker();
  var reports = Promise.resolve();
  function report(payload) {
    reports = reports.then(() => chatpaneCallAlert(payload)).catch(() => diag("call.report", "incoming-call report failed"));
  }
  async function callerDetails(ring) {
    const load = pageRequire();
    const settings = window.__CHATPANE_SETTINGS__;
    const details = { name: "", group: "", icon: "" };
    if (!load || settings?.hide_notification_preview === true) return details;
    let picture;
    try {
      const users = load("ZenonUsers");
      const caller = ring.inviterId ? await users.get(ring.inviterId) : null;
      if (typeof caller?.name === "string") details.name = caller.name;
      picture = caller?.profilePictureUrl;
    } catch (_) {
    }
    const [group, icon3] = await Promise.all([
      ring.groupThread ? readConversationNotificationNames(ring.groupThread, load) : null,
      typeof picture === "string" ? avatarToDataUrl(picture) : ""
    ]);
    if (group?.isGroup) details.group = group.title;
    details.icon = icon3;
    return details;
  }
  async function readDndForNoAlert() {
    if (window.__CHATPANE_SETTINGS__?.calls_while_muted !== "none" || messengerDndKnown()) return;
    try {
      const until = await readMessengerDndUntil(accountId(document.cookie) ?? "", pageRequire());
      if (until !== null) setMessengerDndUntil(until);
    } catch (_) {
    }
  }
  async function announce(ring) {
    let timer2;
    const [details] = await Promise.all([
      Promise.race([
        callerDetails(ring).catch(() => null),
        new Promise((resolve) => {
          timer2 = setTimeout(() => resolve(null), DETAILS_WAIT_MS);
        })
      ]),
      readDndForNoAlert()
    ]);
    clearTimeout(timer2);
    if (tracker2.current?.ringId !== ring.ringId) return;
    const settings = window.__CHATPANE_SETTINGS__;
    if (settings?.calls_while_muted === "none" && notificationsGloballyMuted(settings)) return;
    report({
      state: "ringing",
      ring: ring.ringId,
      video: ring.video,
      group_call: ring.group,
      name: details?.name ?? "",
      group: details?.group ?? "",
      icon: details?.icon ?? ""
    });
  }
  function onInvite(invite) {
    const { ended, started: started2 } = tracker2.update(invite);
    if (ended) report({ state: "ended", ring: ended });
    if (started2) {
      diag("call.ring", inviteShape(invite));
      void announce(started2);
    }
  }
  function watch(value) {
    const model = value?.callInviteModel;
    if (!model || typeof model.addListener !== "function" || context?.callInviteModel === model) {
      return;
    }
    context = value;
    model.addListener("callInvite", onInvite);
    try {
      onInvite(model.getCurrentInvite());
    } catch (_) {
    }
  }
  function patchPreCallContext(exports) {
    const create = exports.create;
    if (typeof create !== "function") return false;
    exports.create = function(...args) {
      const created = Reflect.apply(create, this, args);
      try {
        watch(created);
      } catch (_) {
        diag("call.hook", "Messenger's call context changed; calls ring only in the window");
      }
      return created;
    };
    return true;
  }
  function patchCallNotification(exports) {
    const original = exports.default;
    if (typeof original !== "function") return false;
    exports.default = function(...args) {
      const show = Reflect.apply(original, this, args);
      if (typeof show !== "function") return show;
      return function(...shown) {
        return context ? void 0 : Reflect.apply(show, this, shown);
      };
    };
    return true;
  }
  function ringtoneSilenced() {
    const settings = window.__CHATPANE_SETTINGS__;
    return context !== null && settings?.calls_while_muted !== "ring" && notificationsGloballyMuted(settings);
  }
  function callRangJustNow() {
    return tracker2.rangWithin(CALL_ENTRY_GRACE_MS, Date.now());
  }
  function interceptCallModules(define) {
    if (!engineSupportsCalls(window)) return define;
    const gated = chatpaneMediaPlatform === "macos";
    return new Proxy(define, {
      apply(target, thisArg, args) {
        const factory = args[2];
        if (typeof factory === "function") {
          if (args[0] === PRE_CALL_MODULE) {
            args[2] = wrapFactoryExports(factory, patchPreCallContext);
          } else if (args[0] === CALL_NOTIFICATION_MODULE) {
            args[2] = wrapFactoryExports(factory, patchCallNotification);
          } else if (gated && args[0] === GATE_MODULE) {
            args[2] = wrapFactoryExports(
              factory,
              (exports) => openCallEncryptionGate(exports, (own) => diag("call.encryption-gate", own))
            );
          }
        }
        return Reflect.apply(target, thisArg, args);
      }
    });
  }
  function initIncomingCalls() {
    window.__chatpaneCallAction = (ringId, action2) => {
      const model = context?.callInviteModel;
      try {
        const ring = ringingInvite(model?.getCurrentInvite());
        if (!model || ring?.ringId !== ringId) return false;
        if (action2 === "decline") {
          model.decline("IgnoreCall");
          return true;
        }
        if (!ring.thread) return false;
        const calls = pageRequire()?.("ZenonPreCallHookBuilderHelper");
        calls.acceptCall(context, false).catch(() => diag("call.answer", "Messenger could not answer the call"));
        return true;
      } catch (_) {
        diag("call.action", `incoming-call ${action2 === "decline" ? "decline" : "answer"} failed`);
        return false;
      }
    };
  }

  // inject/src/messenger/features/messenger-sounds.ts
  /*! Includes code adapted from fMess (https://github.com/toanbku/fmess).
   *
   * MIT License
   *
   * Copyright (c) 2026 fMess contributors
   *
   * Permission is hereby granted, free of charge, to any person obtaining a copy
   * of this software and associated documentation files (the "Software"), to deal
   * in the Software without restriction, including without limitation the rights
   * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
   * copies of the Software, and to permit persons to whom the Software is
   * furnished to do so, subject to the following conditions:
   *
   * The above copyright notice and this permission notice shall be included in all
   * copies or substantial portions of the Software.
   *
   * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
   * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
   * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
   * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
   * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
   * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
   * SOFTWARE.
   */
  var SOUND_PLAYER_MODULE = "SoundPlayer";
  var CHAT_POPPER_COMMON_MODULE = "MWLSChatPopperCommon";
  var RESUME_WAIT_MS = 1e3;
  var pageLoad = () => window.require;
  var soundPlayerCalls = 0;
  var MESSAGE_SOUND_RING_MS = 5e3;
  var messageSound = null;
  function messageSoundJustPlayed(thread2, messageId = "") {
    const sound = messageSound;
    if (!sound || Date.now() - sound.at >= MESSAGE_SOUND_RING_MS) return false;
    if (messageId) return sound.messageId === messageId;
    if (thread2 === null || sound.thread !== thread2) return false;
    messageSound = null;
    return true;
  }
  var MAX_SOUND_BUFFERS = 16;
  var CONTEXT_IDLE_CLOSE_MS = 6e4;
  var ROTATING_CDN_PARAMS = /* @__PURE__ */ new Set(["oe", "oh", "ccb", "efg", "ext", "hash"]);
  function soundCacheKey(src) {
    try {
      const base = typeof location !== "undefined" ? location.href : "https://www.facebook.com/";
      const url = new URL(src, base);
      if (url.protocol !== "http:" && url.protocol !== "https:") return src;
      const kept = [];
      url.searchParams.forEach((value, name) => {
        const lower = name.toLowerCase();
        if (ROTATING_CDN_PARAMS.has(lower) || lower.startsWith("_nc_")) return;
        kept.push([name, value]);
      });
      kept.sort((a, b) => a[0] === b[0] ? a[1].localeCompare(b[1]) : a[0].localeCompare(b[0]));
      url.search = "";
      for (const [name, value] of kept) url.searchParams.append(name, value);
      return url.href;
    } catch (_) {
      return src;
    }
  }
  var context2 = null;
  var idleCloseTimer;
  var soundUsers = 0;
  var buffers = /* @__PURE__ */ new Map();
  var sources = /* @__PURE__ */ new WeakMap();
  var pauses = /* @__PURE__ */ new WeakMap();
  var pausesOf = (element2) => pauses.get(element2) ?? 0;
  var quieted = /* @__PURE__ */ new WeakSet();
  var quiet = (element2) => {
    if (element2.muted) return;
    element2.muted = true;
    quieted.add(element2);
  };
  var unquiet = (element2) => {
    if (quieted.delete(element2)) element2.muted = false;
  };
  var cancelIdleClose = () => {
    if (idleCloseTimer !== void 0) {
      clearTimeout(idleCloseTimer);
      idleCloseTimer = void 0;
    }
  };
  var scheduleIdleClose = (audio) => {
    cancelIdleClose();
    idleCloseTimer = setTimeout(() => {
      idleCloseTimer = void 0;
      if (soundUsers === 0 && context2 === audio) {
        context2 = null;
        audio.close().catch(() => {
        });
      }
    }, CONTEXT_IDLE_CLOSE_MS);
  };
  function decoded(audio, src) {
    const key = soundCacheKey(src);
    const existing = buffers.get(key);
    if (existing) {
      buffers.delete(key);
      buffers.set(key, existing);
      return existing;
    }
    const buffer = fetch(src).then(
      (response) => response.ok ? response.arrayBuffer() : Promise.reject(new Error(`HTTP ${response.status}`))
    ).then((data) => audio.decodeAudioData(data));
    buffers.set(key, buffer);
    while (buffers.size > MAX_SOUND_BUFFERS) {
      buffers.delete(buffers.keys().next().value);
    }
    buffer.catch(() => {
      if (buffers.get(key) === buffer) buffers.delete(key);
    });
    return buffer;
  }
  async function resumeForSound(audio) {
    let timer2;
    try {
      return await Promise.race([
        audio.resume().then(() => true),
        new Promise((resolve) => {
          timer2 = setTimeout(() => resolve(false), RESUME_WAIT_MS);
        })
      ]);
    } finally {
      clearTimeout(timer2);
    }
  }
  async function playThroughWebAudio(element2) {
    const pausesAtStart = pausesOf(element2);
    const src = element2.currentSrc || element2.src;
    const Context = window.AudioContext;
    if (!src || typeof Context !== "function") throw new Error("no Web Audio");
    cancelIdleClose();
    if (!context2 || context2.state === "closed") context2 = new Context();
    const audio = context2;
    soundUsers += 1;
    let cleanup;
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      cleanup?.();
      soundUsers -= 1;
      if (soundUsers === 0 && context2 === audio) {
        audio.suspend().catch(() => {
        });
        scheduleIdleClose(audio);
      }
    };
    try {
      const [resumed, data] = await Promise.all([resumeForSound(audio), decoded(audio, src)]);
      if (resumed && audio.state === "suspended" && pausesOf(element2) === pausesAtStart) {
        await resumeForSound(audio);
      }
      if (pausesOf(element2) !== pausesAtStart) return finish();
      if (audio.state !== "running") throw new Error(`audio ${audio.state}`);
      const source = audio.createBufferSource();
      const gain = audio.createGain();
      source.buffer = data;
      gain.gain.value = element2.muted && !quieted.has(element2) ? 0 : element2.volume;
      source.connect(gain).connect(audio.destination);
      let playing = sources.get(element2);
      if (!playing) sources.set(element2, playing = /* @__PURE__ */ new Set());
      playing.add(source);
      cleanup = () => {
        playing.delete(source);
        if (playing.size === 0) sources.delete(element2);
        try {
          source.disconnect();
          gain.disconnect();
        } catch (_) {
        }
      };
      source.onended = finish;
      source.start();
    } catch (error) {
      finish();
      throw error;
    }
  }
  var playbackInstalled = false;
  var soundRequests = /* @__PURE__ */ new WeakMap();
  function trackSound(element2) {
    if (soundRequests.has(element2)) return;
    soundRequests.set(element2, null);
    element2.addEventListener("play", () => {
      if (soundRequests.get(element2) || element2.paused) return;
      diag("sound.unrequested", "paused a Messenger sound the system replayed");
      element2.pause();
    });
    const clearStopped = () => {
      if (element2.paused) soundRequests.set(element2, null);
    };
    element2.addEventListener("pause", clearStopped);
    element2.addEventListener("ended", clearStopped);
  }
  function installMessengerSoundPlayback() {
    if (playbackInstalled) return;
    playbackInstalled = true;
    const proto = HTMLMediaElement.prototype;
    const nativePlay = proto.play;
    const nativePause = proto.pause;
    const playElement = (element2) => {
      unquiet(element2);
      const request3 = nativePlay.call(element2);
      if (soundRequests.has(element2)) {
        soundRequests.set(element2, request3);
        request3.catch(() => {
          if (soundRequests.get(element2) === request3) soundRequests.set(element2, null);
        });
      }
      return request3;
    };
    proto.play = function() {
      if (soundPlayerCalls === 0 || !(this instanceof HTMLAudioElement)) return playElement(this);
      trackSound(this);
      if (this.loop && ringtoneSilenced()) return Promise.resolve();
      if (!this.src || this.loop || this.srcObject) return playElement(this);
      quiet(this);
      if (notificationsGloballyMuted(window.__CHATPANE_SETTINGS__)) return Promise.resolve();
      const pausesAtStart = pausesOf(this);
      return playThroughWebAudio(this).catch(() => {
        diag("sound.web-audio", "Web Audio could not play a Messenger sound; using the element");
        if (pausesOf(this) !== pausesAtStart) return void 0;
        return playElement(this);
      });
    };
    proto.pause = function() {
      if (soundRequests.has(this)) soundRequests.set(this, null);
      if (this instanceof HTMLAudioElement) {
        pauses.set(this, pausesOf(this) + 1);
        for (const source of sources.get(this) ?? []) {
          try {
            source.stop();
          } catch (_) {
          }
        }
      }
      return nativePause.call(this);
    };
  }
  function quietPreloaded(urls) {
    const paths = /* @__PURE__ */ new Set();
    for (const url of Array.isArray(urls) ? urls : [urls]) {
      try {
        paths.add(new URL(String(url), location.href).pathname);
      } catch (_) {
      }
    }
    for (const element2 of document.querySelectorAll("audio")) {
      try {
        if (!element2.loop && paths.has(new URL(element2.src).pathname)) quiet(element2);
      } catch (_) {
      }
    }
  }
  function patchSoundPlayer(exports) {
    const play = exports.play;
    if (typeof play !== "function") return false;
    const preload = exports.preload;
    if (typeof preload === "function") {
      exports.preload = function(...args) {
        const result = Reflect.apply(preload, this, args);
        quietPreloaded(args[0]);
        return result;
      };
    }
    exports.play = function(...args) {
      soundPlayerCalls += 1;
      try {
        return Reflect.apply(play, this, args);
      } finally {
        soundPlayerCalls -= 1;
      }
    };
    return true;
  }
  function patchChatPopperCommon(exports) {
    if (typeof exports.playChatTabSound !== "function") return false;
    exports.playChatTabSound = (...args) => {
      const load = pageLoad();
      const message = args[0];
      const plays = playsMessageSound({
        globallyMuted: notificationsGloballyMuted(window.__CHATPANE_SETTINGS__),
        oldNews: isOldNews(messengerMillis(message?.timestampMs, load), serverNowMs(load), null),
        focused: document.hasFocus()
      });
      if (!plays) return void 0;
      const thread2 = messageThreadId(message, load);
      const messageId = typeof message?.messageId === "string" ? message.messageId : "";
      messageSound = thread2 ? { thread: thread2, messageId, at: Date.now() } : null;
      invoke("plugin:event|emit", { event: "chatpane:message-sound", payload: null })?.catch?.(
        () => diag("sound.message", "chatpane:message-sound emit failed")
      );
      return void 0;
    };
    return true;
  }
  function interceptSoundModules(define) {
    return new Proxy(define, {
      apply(target, thisArg, args) {
        const factory = args[2];
        if (typeof factory === "function") {
          if (args[0] === SOUND_PLAYER_MODULE) {
            args[2] = wrapFactoryExports(factory, patchSoundPlayer);
          } else if (args[0] === CHAT_POPPER_COMMON_MODULE) {
            args[2] = wrapFactoryExports(factory, patchChatPopperCommon);
          }
        }
        return Reflect.apply(target, thisArg, args);
      }
    });
  }

  // inject/src/messenger/features/page-notifications.ts
  function loadRewritten(source, ready2) {
    loadRewrittenScript(source, ready2, document, globalThis, (outcome) => {
      if (outcome === "loaded")
        diag("notify.page-enabled", "Messenger's own notifications are enabled");
      else if (outcome === "refused") {
        diag("notify.page-rewrite", "the page refused the rewritten notification module");
      } else diag("notify.page-rewrite", "rewritten notification module did not load");
    });
  }
  function interceptNotificationModules(define) {
    const load = () => window.require;
    return new Proxy(define, {
      apply(target, thisArg, args) {
        const name = args[0];
        const factory = args[2];
        if (typeof factory === "function") {
          if (name === CHAT_POPPER_MODULE) {
            args[2] = wrapChatPopperFactory(
              factory,
              loadRewritten,
              () => diag(
                "notify.page-rewrite",
                "Messenger's notification gate changed; using the fallback"
              )
            );
          } else if (name === DESKTOP_NOTIFICATIONS_MODULE) {
            args[2] = wrapDesktopNotificationsFactory(factory, load);
            if (!groupTitleTemplates.length) {
              diag("notify.page-title", "Messenger's group title format was not found");
            }
          }
        }
        return Reflect.apply(target, thisArg, args);
      }
    });
  }

  // inject/src/messenger/lib/unsent-messages.ts
  var KINDS = /* @__PURE__ */ new Set(["image", "video", "audio", "file", "link", "sticker", "other"]);
  var MAX_ATTACHMENTS = 20;
  var ATTACHMENT_TYPES = {
    1: "sticker",
    2: "image",
    3: "image",
    4: "video",
    5: "audio",
    6: "file",
    7: "link",
    8: "image",
    9: "video",
    10: "sticker",
    12: "audio",
    15: "sticker"
  };
  var MESSAGES_TABLE = 12;
  var ATTACHMENTS_TABLE = 16;
  var REVOKED = "Revoked";
  var PAIR_WINDOW_MS = 3e4;
  var isRow2 = (value) => !!value && typeof value === "object";
  function attachmentOf(row, options) {
    const plain = (value) => revealText(value, options.unvault).text;
    const mime = plain(row.playableUrlMimeType) ?? plain(row.previewUrlMimeType);
    const type = Number(i64Text(row.attachmentType, options.i64ToText));
    const filename = plain(row.filename);
    let kind = mime?.startsWith("image/") ? "image" : mime?.startsWith("video/") ? "video" : mime?.startsWith("audio/") ? "audio" : ATTACHMENT_TYPES[type] ?? (row.hasXma === true ? "link" : filename ? "file" : "other");
    const title = plain(row.titleText);
    if (kind === "link") {
      if (!title && !plain(row.actionUrl)) return null;
    } else if (filename && kind === "other") {
      kind = "file";
    }
    const duration2 = Number(i64Text(row.playableDurationMs, options.i64ToText));
    return {
      kind,
      name: (kind === "link" ? title : filename) ?? null,
      durationMs: (kind === "audio" || kind === "video") && Number.isFinite(duration2) && duration2 > 0 ? duration2 : null
    };
  }
  function copyFromRow(row, attachments, id, options) {
    if (!isRow2(row) || row.isAdminMessage === true || row.isUnsent === true) return null;
    const thread2 = i64Text(row.threadKey, options.i64ToText);
    const sender = i64Text(row.senderId, options.i64ToText);
    const sent = Number(i64Text(row.timestampMs, options.i64ToText));
    if (!thread2 || !sender || sender === options.account || !(sent > 0) || !id) return null;
    const text2 = revealText(row.text, options.unvault).text;
    const kept = attachments.filter(isRow2).map((attachment) => attachmentOf(attachment, options)).filter((attachment) => attachment !== null).slice(0, MAX_ATTACHMENTS);
    const sticker = i64Text(row.stickerId, options.i64ToText);
    if (sticker && sticker !== "0" && !kept.some((attachment) => attachment.kind === "sticker")) {
      kept.push({ kind: "sticker", name: null, durationMs: null });
    }
    if (!text2 && kept.length === 0) return null;
    return { id, thread: thread2, sender, sentMs: sent, text: text2, attachments: kept };
  }
  function parseCopies(data) {
    const list = isRow2(data) && Array.isArray(data.messages) ? data.messages : [];
    const copies2 = [];
    for (const item of list) {
      if (!isRow2(item) || typeof item.id !== "string" || typeof item.thread !== "string") continue;
      if (typeof item.sender !== "string" || typeof item.sentMs !== "number") continue;
      const attachments = (Array.isArray(item.attachments) ? item.attachments : []).filter(isRow2).filter((attachment) => typeof attachment.kind === "string").map((attachment) => ({
        kind: KINDS.has(attachment.kind) ? attachment.kind : "other",
        name: typeof attachment.name === "string" ? attachment.name : null,
        durationMs: typeof attachment.durationMs === "number" ? attachment.durationMs : null
      }));
      copies2.push({
        id: item.id,
        thread: item.thread,
        sender: item.sender,
        sentMs: item.sentMs,
        text: typeof item.text === "string" ? item.text : null,
        attachments
      });
    }
    return copies2;
  }
  var UnsentCopies = class {
    constructor() {
      __publicField(this, "copies", /* @__PURE__ */ new Map());
      __publicField(this, "listeners", /* @__PURE__ */ new Set());
      __publicField(this, "subscribe", (listener) => {
        this.listeners.add(listener);
        return () => {
          this.listeners.delete(listener);
        };
      });
      __publicField(this, "get", (id) => typeof id === "string" ? this.copies.get(id) : void 0);
    }
    replace(copies2) {
      this.copies = new Map(copies2.map((copy) => [copy.id, copy]));
      this.emit();
    }
    add(copy) {
      this.copies = new Map(this.copies).set(copy.id, copy);
      this.emit();
    }
    clear() {
      if (this.copies.size === 0) return;
      this.copies = /* @__PURE__ */ new Map();
      this.emit();
    }
    emit() {
      for (const listener of [...this.listeners]) listener();
    }
  };
  var schedulePair = (run2, delay) => {
    const timer2 = setTimeout(run2, delay);
    return () => clearTimeout(timer2);
  };
  var RevokePairs = class {
    constructor(keep2, schedule2 = schedulePair) {
      __publicField(this, "keep", keep2);
      __publicField(this, "schedule", schedule2);
      __publicField(this, "waiting", /* @__PURE__ */ new Map());
    }
    /** A thread and a message's sort key (its time in milliseconds). */
    static key(jid, sortKey) {
      const time = Number(sortKey);
      if (typeof jid !== "string" || !jid || !Number.isFinite(time) || time <= 0) return null;
      return `${jid}
${time}`;
    }
    /** A row was deleted; the copy to keep if a Revoked message pairs with it. */
    deletedRow(key, copy) {
      const entry = this.wait(key);
      entry.copy = entry.copy === void 0 ? copy : null;
    }
    /** A Revoked message arrived as row `id`; the copy to keep if one waits. */
    revokedMessage(key, id) {
      const entry = this.wait(key);
      entry.id = entry.id === void 0 ? id : null;
    }
    /** Forget everything waiting: turning the setting off ends every capture. */
    clear() {
      for (const entry of this.waiting.values()) entry.cancel();
      this.waiting.clear();
    }
    wait(key) {
      let entry = this.waiting.get(key);
      if (!entry) {
        entry = {
          cancel: this.schedule(() => {
            const pending = this.waiting.get(key);
            this.waiting.delete(key);
            if (pending?.copy && pending.id) this.keep({ ...pending.copy, id: pending.id });
          }, PAIR_WINDOW_MS)
        };
        this.waiting.set(key, entry);
      }
      return entry;
    }
  };
  function isContext(value) {
    const context3 = value;
    return !!context3 && typeof context3.forEach === "function" && typeof context3.db?.table === "function";
  }
  function wrapMessageProcedure(procedure, hooks) {
    const wrapped3 = sameArity(function(...args) {
      const run2 = () => Reflect.apply(procedure, this, args);
      const context3 = args[args.length - 1];
      if (args[17] !== true || !hooks.enabled() || !isContext(context3)) return run2();
      let read;
      try {
        const messages = context3.db.table(MESSAGES_TABLE);
        const found = messages.fetch([[[args[9]]], "optimistic"]).next();
        read = found.then((step) => {
          const row = step.done ? null : step.value?.item;
          if (!isRow2(row) || row.isUnsent === true || row.messageId !== args[8]) return;
          const attachments = [];
          return context3.forEach(
            context3.db.table(ATTACHMENTS_TABLE).fetch([[[row.threadKey, row.timestampMs, row.messageId]], "fk_messages"]),
            (entry) => {
              attachments.push(entry?.item);
            }
          ).then(() => {
            try {
              const copy = copyFromRow(row, attachments, row.messageId, hooks.options());
              if (copy) hooks.keep(copy);
            } catch (error) {
              hooks.onError(error);
            }
          });
        });
      } catch (error) {
        hooks.onError(error);
        return run2();
      }
      return read.then(run2, (error) => {
        hooks.onError(error);
        return run2();
      });
    }, procedure);
    for (const key of ["__sproc_name__", "__tables__"]) {
      if (key in procedure) wrapped3[key] = procedure[key];
    }
    return wrapped3;
  }
  async function readRow(transaction, id) {
    const queries = pageRequire()?.("ReQL");
    if (typeof id !== "string" || typeof queries?.firstAsync !== "function") return null;
    const row = await queries.firstAsync(
      queries.fromTableAscending(transaction.messages.index("messageId")).getKeyRange(id)
    );
    if (!isRow2(row)) return null;
    return [row, await readAttachments(transaction, row, queries)];
  }
  async function readAttachments(transaction, row, queries) {
    const reql = queries ?? pageRequire()?.("ReQL");
    const found = await reql?.toArrayAsync(
      reql.fromTableAscending(transaction.attachments).getKeyRange(row.threadKey, row.messageId)
    );
    return Array.isArray(found) ? found : [];
  }
  function before(exports, name, observe, hooks) {
    const method2 = exports[name];
    if (typeof method2 !== "function") return false;
    exports[name] = sameArity(async function(...args) {
      if (hooks.enabled()) {
        try {
          await observe(args);
        } catch (error) {
          hooks.onError(error);
        }
      }
      return Reflect.apply(method2, this, args);
    }, method2);
    return true;
  }
  function encryptedChatHooks(hooks, pairs2 = new RevokePairs((copy) => {
    if (hooks.enabled()) hooks.keep(copy);
  })) {
    const revoked = (message) => {
      if (!isRow2(message) || message.type_ !== REVOKED || message.isAuthorMe === true) return;
      const key = RevokePairs.key(message.chatJid, message.sortOrderMs);
      if (!key || typeof message.msgId !== "string") return;
      pairs2.revokedMessage(key, message.msgId);
    };
    return {
      /** MAWBridgeDeleteMessagesHandler: hold each deleted row for its pair. */
      patchDelete(exports) {
        return before(
          exports,
          "call",
          async ([transaction, event]) => {
            if (!isRow2(event) || !Array.isArray(event.messages)) return;
            if (typeof event.threadJid !== "string") return;
            for (const item of event.messages) {
              const found = isRow2(item) ? await readRow(transaction, item.msgId) : null;
              if (!found || !hooks.enabled()) continue;
              const [row, attachments] = found;
              const copy = copyFromRow(row, attachments, row.messageId, hooks.options());
              const sortKey = i64Text(row.primarySortKey, hooks.options().i64ToText);
              const key = copy && RevokePairs.key(event.threadJid, sortKey);
              if (key) pairs2.deletedRow(key, copy);
            }
          },
          hooks
        );
      },
      /** MAWBridgeNewMsgHandler: a Revoked message names the notice's row. */
      patchNew(exports) {
        const single = async ([, message]) => revoked(message);
        const one = before(exports, "call", single, hooks);
        const unwaited = before(exports, "callWithoutWaitingForAnything", single, hooks);
        const bulk = before(
          exports,
          "bulkCall",
          async ([, messages]) => {
            if (Array.isArray(messages)) for (const message of messages) revoked(message);
          },
          hooks
        );
        return one || unwaited || bulk;
      },
      /** MAWUpdateMsg: a Revoked update turns the existing row into the notice. */
      patchUpdate(exports) {
        return before(
          exports,
          "call",
          async ([transaction, message, existing]) => {
            if (!isRow2(message) || message.type_ !== REVOKED || message.isAuthorMe === true) return;
            if (!isRow2(existing) || typeof existing.messageId !== "string") return;
            const attachments = await readAttachments(transaction, existing);
            const copy = copyFromRow(existing, attachments, existing.messageId, hooks.options());
            if (copy) hooks.keep(copy);
          },
          hooks
        );
      }
    };
  }
  function wrapUnsentNoticeFactory(factory, copies2, view) {
    return wrapFactoryExports(factory, (exports) => {
      const Notice = exports.MWV2ChatUnsentMessage;
      if (typeof Notice !== "function") return false;
      function ChatpaneUnsentMessage(props) {
        const react2 = pageRequire()?.("react");
        const message = isRow2(props?.message) ? props.message : null;
        const notice = react2?.createElement(Notice, props);
        if (!react2 || typeof react2.useSyncExternalStore !== "function") return notice ?? null;
        const copy = react2.useSyncExternalStore(
          copies2.subscribe,
          () => copies2.get(message?.messageId)
        );
        if (!copy || props.outgoing === true) return notice;
        let shown = null;
        try {
          shown = view.render(react2, copy);
        } catch (error) {
          view.onError(error);
        }
        return react2.createElement(react2.Fragment, null, notice, shown);
      }
      exports.MWV2ChatUnsentMessage = ChatpaneUnsentMessage;
      return true;
    });
  }

  // inject/src/messenger/features/unsent-messages.ts
  var CHANGED_EVENT2 = "chatpane:unsent-messages-changed";
  var RESET_EVENT = "chatpane:unsent-messages-reset";
  var MESSAGE_PROCEDURES = /* @__PURE__ */ new Set(["LSUpsertMessage", "LSDeleteThenInsertMessage"]);
  var copies = new UnsentCopies();
  var pairs = new RevokePairs(keep);
  var account2 = null;
  var revision = 0;
  var generation = 0;
  function enabled2() {
    return account2 !== null && window.__CHATPANE_SETTINGS__?.recover_unsent_messages === true;
  }
  function readOptions() {
    const load = pageRequire();
    const options = { account: account2 };
    try {
      const i64 = load?.("I64");
      const toText = i64?.to_string;
      if (typeof toText === "function") options.i64ToText = (value) => toText.call(i64, value);
    } catch (_) {
    }
    try {
      const vault = load?.("MAWVault");
      const unvault = vault?.unvault;
      if (typeof unvault === "function") options.unvault = (value) => unvault.call(vault, value);
    } catch (_) {
    }
    return options;
  }
  async function request2(change) {
    const owner = account2;
    const requestedGeneration = generation;
    if (!owner || typeof chatpaneUnsentMessages !== "function") return;
    try {
      const data = await chatpaneUnsentMessages(
        change ? { account: owner, op: "add", message: change } : { account: owner, op: "list" }
      );
      const answer = data;
      if (owner !== account2 || requestedGeneration !== generation || answer?.error === true) return;
      const answered = Number(answer?.revision);
      if (!(answered >= revision)) return;
      revision = answered;
      if (enabled2()) copies.replace(parseCopies(data));
      else copies.clear();
    } catch (_) {
      diag("unsent.sync", "request failed");
    }
  }
  function keep(copy) {
    if (!enabled2()) return;
    copies.add(copy);
    void request2(copy);
  }
  var ATTACHMENT_LABELS = {
    image: () => t("page.unsent.photo"),
    video: () => t("page.unsent.video"),
    audio: () => t("page.unsent.audio"),
    file: () => t("page.unsent.file"),
    link: () => t("page.unsent.link"),
    sticker: () => t("page.unsent.sticker"),
    other: () => t("page.unsent.attachment")
  };
  function duration(ms) {
    const seconds = Math.round(ms / 1e3);
    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  }
  function attachmentLabel(attachment) {
    const kind = ATTACHMENT_LABELS[attachment.kind]();
    const name = attachment.name ?? (attachment.durationMs ? duration(attachment.durationMs) : null);
    return name ? t("page.unsent.attachment_named", { kind, name }) : kind;
  }
  function renderCopy(react2, copy) {
    const h = react2.createElement;
    return h(
      "div",
      { className: "chatpane-unsent-copy", role: "note", "data-chatpane-unsent-copy": "" },
      h("div", { className: "chatpane-unsent-label", ...language() }, t("page.unsent.kept")),
      copy.text ? h("div", { className: "chatpane-unsent-text", dir: "auto" }, copy.text) : null,
      ...copy.attachments.map(
        (attachment, index) => h(
          "div",
          { key: index, className: "chatpane-unsent-attachment", dir: "auto" },
          attachmentLabel(attachment)
        )
      )
    );
  }
  function reportError(error) {
    diag("unsent.capture", error instanceof Error ? error.name : "failed");
  }
  function interceptUnsentMessageModules(define) {
    const hooks = { enabled: enabled2, options: readOptions, keep, onError: reportError };
    const encrypted = encryptedChatHooks(hooks, pairs);
    const patches = {
      MAWBridgeDeleteMessagesHandler: encrypted.patchDelete,
      MAWBridgeNewMsgHandler: encrypted.patchNew,
      MAWUpdateMsg: encrypted.patchUpdate
    };
    return new Proxy(define, {
      apply(target, thisArg, args) {
        const name = args[0];
        const factory = args[2];
        if (typeof name === "string" && typeof factory === "function") {
          if (MESSAGE_PROCEDURES.has(name)) {
            args[2] = wrapFactoryExports(factory, (module) => {
              if (typeof module.exports !== "function") return false;
              module.exports = wrapMessageProcedure(module.exports, hooks);
              return true;
            });
          } else if (patches[name]) {
            args[2] = wrapFactoryExports(factory, patches[name]);
          } else if (name === "MWV2ChatUnsentMessage.react") {
            args[2] = wrapUnsentNoticeFactory(factory, copies, {
              render: renderCopy,
              onError: (error) => diag("unsent.render", error instanceof Error ? error.name : "render failed")
            });
          }
        }
        return Reflect.apply(target, thisArg, args);
      }
    });
  }
  function initUnsentMessages() {
    if (!window.__TAURI_INTERNALS__) return;
    account2 = accountId(document.cookie);
    if (!account2) return;
    let wasEnabled = enabled2();
    const forget = () => {
      generation++;
      copies.clear();
      pairs.clear();
    };
    window.addEventListener(CHANGED_EVENT2, () => void (enabled2() ? request2() : forget()));
    window.addEventListener(RESET_EVENT, forget);
    window.addEventListener("chatpane:settings", () => {
      if (enabled2() === wasEnabled) return;
      wasEnabled = enabled2();
      if (wasEnabled) void request2();
      else forget();
    });
    if (wasEnabled) void request2();
  }

  // inject/src/messenger/features/facebook-modules.ts
  var SEARCH_INDEX_WAKE_MS = 5 * 6e4;
  var WAKE_RENEW_THROTTLE_MS = 1e4;
  var UNSENT_MESSAGE_MODULES = [
    "LSUpsertMessage",
    "LSDeleteThenInsertMessage",
    "MAWBridgeDeleteMessagesHandler",
    "MAWBridgeNewMsgHandler",
    "MAWUpdateMsg",
    "MWV2ChatUnsentMessage.react"
  ];
  var SOUND_MODULES = ["SoundPlayer", "MWLSChatPopperCommon"];
  function initFacebookModuleInterception() {
    const page2 = window;
    const shouldBlockTelemetry = () => window.__CHATPANE_SETTINGS__?.block_telemetry === true;
    const wrappedDefines = /* @__PURE__ */ new WeakSet();
    const interceptedFactories = /* @__PURE__ */ new WeakSet();
    let latestDefine;
    const searchIndex = new FacebookFTSIdleCoordinator();
    const mediaIndex = new FacebookFTSIdleCoordinator();
    const nicknamePreference = {
      getSnapshot: () => nicknameMode(window.__CHATPANE_SETTINGS__),
      subscribe: (listener) => {
        window.addEventListener("chatpane:settings", listener);
        return () => window.removeEventListener("chatpane:settings", listener);
      }
    };
    installMessengerSoundPlayback();
    window.addEventListener("chatpane:settings", drainBlockedTelemetryBuffers);
    const createTimedWake = (coordinator) => {
      let pauseTimer;
      let armedAt = 0;
      return (throttle = false) => {
        const now = performance.now();
        if (throttle && pauseTimer !== void 0 && now - armedAt < WAKE_RENEW_THROTTLE_MS) return;
        coordinator.wake();
        if (pauseTimer !== void 0) clearTimeout(pauseTimer);
        armedAt = now;
        pauseTimer = setTimeout(() => {
          pauseTimer = void 0;
          coordinator.pause();
        }, SEARCH_INDEX_WAKE_MS);
      };
    };
    const wakeSearchIndex = createTimedWake(searchIndex);
    const wakeMediaIndex = createTimedWake(mediaIndex);
    window.__chatpaneWakeSearchIndex = wakeSearchIndex;
    document.addEventListener(
      "focusin",
      (event) => {
        const input = event.target instanceof HTMLInputElement ? event.target : null;
        if (input && isConversationSearchInput({
          hasAccessibleName: input.hasAttribute("aria-label"),
          insideForm: input.closest("form") !== null,
          insideMain: input.closest('[role="main"]') !== null,
          role: input.getAttribute("role"),
          type: input.type
        })) {
          wakeSearchIndex();
        }
      },
      true
    );
    const isInsideDetailsPane = (el) => {
      if (el.closest('[role="complementary"], [data-chatpane-ui="details"]') !== null) {
        return true;
      }
      const chatRow = el.closest("[data-chatpane-chat-row]");
      const detailsPane = chatRow?.children[1];
      return detailsPane?.contains(el) === true && detailsPane.querySelector('[role="log"]') === null;
    };
    const isDetailsPaneOpen = () => {
      if (document.querySelector('[role="complementary"], [data-chatpane-ui="details"]')) return true;
      const detailsPane = document.querySelector("[data-chatpane-chat-row]")?.children[1];
      return detailsPane !== void 0 && detailsPane.querySelector('[role="log"]') === null;
    };
    window.__chatpaneWakeMediaRestore = (infoButton) => {
      if (opensConversationInfo(infoButton.getAttribute("aria-expanded"), isDetailsPaneOpen())) {
        wakeMediaIndex();
      }
    };
    const isInsideComposer = (el) => {
      if (el.closest('[data-chatpane-ui="composer"]') !== null) return true;
      const region = el.closest('[role="region"]');
      return region !== null && region.querySelector('[role="log"]') === null && region.querySelector('[role="textbox"][contenteditable="true"]') !== null;
    };
    const maybeWakeMediaIndex = (event) => {
      if (!event.isTrusted) return;
      const target = event.target instanceof Element ? event.target : event.target instanceof Node ? event.target.parentElement : null;
      if (!target) return;
      const control = target.closest(
        'button, a, [role="button"], [role="tab"], [role="link"], [role="menuitem"]'
      );
      const anchor = control ?? target;
      if (isMediaRestoreTrigger({
        ariaExpanded: control?.getAttribute("aria-expanded") ?? null,
        insideComposer: isInsideComposer(anchor),
        insideDetails: isInsideDetailsPane(anchor),
        insideLog: anchor.closest('[role="log"]') !== null,
        insideMain: anchor.closest('[role="main"]') !== null,
        isInteractive: control !== null,
        isTextInput: target.closest('input, textarea, [role="searchbox"], [role="textbox"]') !== null
      })) {
        wakeMediaIndex();
      }
    };
    document.addEventListener("click", maybeWakeMediaIndex, true);
    document.addEventListener(
      "keydown",
      (event) => {
        if (event.key === "Enter" || event.key === " ") maybeWakeMediaIndex(event);
      },
      true
    );
    document.addEventListener(
      "scroll",
      (event) => {
        if (event.isTrusted && event.target instanceof Element && isInsideDetailsPane(event.target)) {
          wakeMediaIndex(true);
        }
      },
      { capture: true, passive: true }
    );
    const wrap = (value) => {
      if (typeof value !== "function" || wrappedDefines.has(value)) return value;
      const wrapped3 = interceptOnce(
        value,
        (define) => {
          const unsent = interceptUnsentMessageModules(define);
          const pinned = interceptPinnedChatModules(define);
          const notifications = interceptNotificationModules(define);
          const errorBlock = interceptErrorBlock(define);
          const sounds = interceptSoundModules(define);
          const calls = interceptCallModules(define);
          const darkMode = interceptDarkModeModule(define);
          const externalDefines = new Map([
            ...UNSENT_MESSAGE_MODULES.map((name) => [name, unsent]),
            [THREAD_LIST_MODULE, pinned],
            [CHAT_POPPER_MODULE, notifications],
            [DESKTOP_NOTIFICATIONS_MODULE, notifications],
            [ERROR_BLOCK_MODULE, errorBlock],
            ...SOUND_MODULES.map((name) => [name, sounds]),
            [PRE_CALL_MODULE, calls],
            [CALL_NOTIFICATION_MODULE, calls],
            [GATE_MODULE, calls],
            [DARK_MODE_MODULE, darkMode]
          ]);
          return createFacebookModuleDefineInterceptor(
            define,
            shouldBlockTelemetry,
            (restore2, kind) => {
              if (kind === "media") mediaIndex.register(restore2);
              else searchIndex.register(restore2);
            },
            (error) => {
              if (isFacebookRateLimitError(error)) reportRateLimit("graphql-1675004");
            },
            (exports) => workerRecovery.observeSetupExports(exports),
            (exports) => syncProcessing.observeLogger(exports),
            (exports) => {
              workerRecovery.observeLifecycleExports(exports);
              workerReplacement.observeLifecycleExports(exports);
            },
            // macOS keeps Messenger's encrypted engine per window (#295), unless a
            // second window moved the session onto Facebook's shared engine.
            /mac/i.test(navigator.platform) && window.__CHATPANE_SHARED_ENGINE__ !== true,
            nicknamePreference,
            externalDefines,
            () => latestDefine
          );
        },
        interceptedFactories
      );
      wrappedDefines.add(wrapped3);
      latestDefine = wrapped3;
      return wrapped3;
    };
    try {
      const inherited = Object.getOwnPropertyDescriptor(window, "__d");
      if (typeof inherited?.get === "function" && typeof inherited.set === "function") {
        Object.defineProperty(window, "__d", {
          configurable: inherited.configurable,
          enumerable: inherited.enumerable,
          get: () => inherited.get?.call(window),
          set: (value) => inherited.set?.call(window, wrap(value))
        });
        return;
      }
      let current2 = wrap(page2.__d);
      Object.defineProperty(window, "__d", {
        configurable: true,
        enumerable: true,
        get: () => current2,
        set: (value) => {
          current2 = wrap(value);
        }
      });
    } catch (_) {
    }
  }

  // inject/src/messenger/lib/facebook-stores.ts
  var RELEASE_BUFFER_LIMIT = 10;
  var constructors = /* @__PURE__ */ new WeakMap();
  var wrappedGetters = /* @__PURE__ */ new WeakSet();
  function wrapStoreConstructor(Store) {
    if (typeof Store !== "function") return Store;
    const known = constructors.get(Store);
    if (known) return known;
    if (typeof Store.prototype?.retain !== "function") return Store;
    const wrapped3 = new Proxy(Store, {
      construct(target, args, newTarget) {
        try {
          const options = args[1];
          if (options && typeof options === "object") {
            const size = Object.getOwnPropertyDescriptor(options, "gcReleaseBufferSize");
            if (size && Number.isSafeInteger(size.value) && size.value > RELEASE_BUFFER_LIMIT) {
              const descriptors = Object.getOwnPropertyDescriptors(options);
              descriptors.gcReleaseBufferSize = { ...size, value: RELEASE_BUFFER_LIMIT };
              args[1] = Object.create(Object.getPrototypeOf(options), descriptors);
            }
          }
        } catch {
        }
        return Reflect.construct(target, args, newTarget);
      }
    });
    constructors.set(Store, wrapped3);
    constructors.set(wrapped3, wrapped3);
    return wrapped3;
  }
  function patchStore(container, key) {
    if (!container || typeof container !== "object") return;
    const wrap = (value) => {
      try {
        if (key === "exports") patchStore(value, "default");
        return wrapStoreConstructor(value);
      } catch {
        return value;
      }
    };
    try {
      const descriptor = Object.getOwnPropertyDescriptor(container, key);
      if (!descriptor) return;
      const getter = descriptor.get;
      if (getter && descriptor.configurable && !wrappedGetters.has(getter)) {
        const get = function() {
          return wrap(getter.call(this));
        };
        wrappedGetters.add(get);
        Object.defineProperty(container, key, { ...descriptor, get });
      } else if ("value" in descriptor) {
        const value = wrap(descriptor.value);
        if (value !== descriptor.value)
          Object.defineProperty(container, key, { ...descriptor, value });
      }
    } catch {
    }
  }
  function wrapStoreFactory(factory) {
    return new Proxy(factory, {
      apply(target, receiver, params) {
        const result = Reflect.apply(target, receiver, params);
        for (const candidate of params.slice(4)) {
          patchStore(candidate, "exports");
          patchStore(candidate, "default");
        }
        patchStore(result, "default");
        try {
          return wrapStoreConstructor(result);
        } catch {
          return result;
        }
      }
    });
  }
  function interceptRelayStore(page2) {
    const descriptor = Object.getOwnPropertyDescriptor(page2, "__d");
    if (!descriptor?.configurable || !descriptor.get || !descriptor.set) return;
    const originalGet = descriptor.get;
    const wrapped3 = /* @__PURE__ */ new WeakSet();
    const loaders = /* @__PURE__ */ new WeakMap();
    Object.defineProperty(page2, "__d", {
      ...descriptor,
      get() {
        const value = originalGet.call(this);
        if (typeof value !== "function") return value;
        const known = loaders.get(value);
        if (known) return known;
        const define = sameArity(function(...args) {
          const name = args[0];
          if (name === "relay-runtime/store/RelayModernStore" || name === "RelayModernStore") {
            const factory = args[2];
            if (typeof factory === "function" && !wrapped3.has(factory)) {
              try {
                const patched = wrapStoreFactory(factory);
                wrapped3.add(patched);
                args[2] = patched;
              } catch {
              }
            }
          }
          return Reflect.apply(value, this, args);
        }, value);
        loaders.set(value, define);
        loaders.set(define, define);
        return define;
      }
    });
  }
  function collectRelayStore(load) {
    try {
      const environment = defaultExport(load?.("CometRelayEnvironment"));
      const store = environment?.getStore?.();
      const collect = store?.scheduleGC ?? store?.gc;
      if (typeof collect === "function") {
        const result = collect.call(store);
        if (result instanceof Promise) result.catch(() => {
        });
      }
    } catch {
    }
  }

  // inject/src/messenger/features/facebook-stores.ts
  var NAVIGATION_DELAY_MS = 1e4;
  var HIDDEN_DELAY_MS = 15e3;
  var COOLDOWN_MS = 6e4;
  function initFacebookStores() {
    if (window.opener) return;
    try {
      interceptRelayStore(window);
    } catch {
    }
    let thread2 = threadIdFromHref(location.pathname);
    let timer2 = 0;
    let lastRun = -Infinity;
    const cancel = () => {
      clearTimeout(timer2);
      timer2 = 0;
    };
    const schedule2 = () => {
      cancel();
      if (!isMessengerContentPath(location.pathname)) return;
      const delay = document.hidden ? HIDDEN_DELAY_MS : NAVIGATION_DELAY_MS;
      timer2 = setTimeout(
        () => {
          timer2 = 0;
          if (!isMessengerContentPath(location.pathname) || !accountId(document.cookie)) return;
          lastRun = performance.now();
          collectRelayStore(pageRequire());
        },
        Math.max(delay, lastRun + COOLDOWN_MS - performance.now())
      );
    };
    onRouteChange(() => {
      const next = threadIdFromHref(location.pathname);
      if (next === thread2) return;
      thread2 = next;
      schedule2();
    });
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) schedule2();
      else cancel();
    });
    window.addEventListener("pagehide", cancel);
  }

  // inject/src/messenger/lib/facebook-workers.ts
  function isResponsivenessWorkerMessage(message) {
    if (!message || typeof message !== "object") return false;
    return message.type === "responsiveness";
  }
  function isResponsivenessProfilerHandshake(message) {
    if (!message || typeof message !== "object") return false;
    return message.type === "endpoint_started";
  }
  function optimizeFacebookWorker(worker, shouldBlockTelemetry, onStopped = () => {
  }) {
    const nativePostMessage = worker.postMessage;
    let profilerHandshakeSeen = false;
    let stopped = false;
    worker.postMessage = function(...args) {
      if (stopped) return;
      const message = args[0];
      if (isResponsivenessProfilerHandshake(message)) profilerHandshakeSeen = true;
      if (profilerHandshakeSeen && shouldBlockTelemetry() && isResponsivenessWorkerMessage(message)) {
        stopped = true;
        try {
          worker.terminate();
        } catch (_) {
        }
        onStopped();
        return;
      }
      Reflect.apply(nativePostMessage, this, args);
    };
    return worker;
  }

  // inject/src/messenger/features/facebook-workers.ts
  function initFacebookWorkerOptimization() {
    if (typeof window.Worker !== "function" || typeof Proxy !== "function") return;
    const state3 = { responsivenessWorkersStopped: 0 };
    window.__CHATPANE_WORKER_OPTIMIZATION__ = state3;
    const NativeWorker = window.Worker;
    window.Worker = new Proxy(NativeWorker, {
      construct(Target, args, NewTarget) {
        const worker = Reflect.construct(Target, args, NewTarget);
        return optimizeFacebookWorker(
          worker,
          () => window.__CHATPANE_SETTINGS__?.block_telemetry === true,
          () => {
            state3.responsivenessWorkersStopped++;
          }
        );
      }
    });
  }

  // inject/src/messenger/features/fullscreen.ts
  function initFullscreenPolyfill() {
    if (document.fullscreenEnabled && Element.prototype.requestFullscreen)
      return;
    let current2 = null;
    const enter = (el) => {
      current2 = el;
      el.dataset.chatpanePrevStyle = el.getAttribute("style") || "";
      Object.assign(el.style, {
        position: "fixed",
        inset: "0",
        width: "100vw",
        height: "100vh",
        zIndex: "2147483647",
        background: "#000"
      });
      document.dispatchEvent(new Event("fullscreenchange"));
      return Promise.resolve();
    };
    const leave = () => {
      if (current2) {
        current2.setAttribute("style", current2.dataset.chatpanePrevStyle || "");
        delete current2.dataset.chatpanePrevStyle;
        current2 = null;
        document.dispatchEvent(new Event("fullscreenchange"));
      }
      return Promise.resolve();
    };
    Object.defineProperty(document, "fullscreenElement", { get: () => current2, configurable: true });
    Element.prototype.requestFullscreen = function() {
      return enter(this);
    };
    Element.prototype.webkitRequestFullscreen = Element.prototype.requestFullscreen;
    document.exitFullscreen = leave;
    document.webkitExitFullscreen = leave;
    document.addEventListener(
      "keydown",
      (e) => {
        if (e.key === "Escape" && current2) leave();
      },
      true
    );
  }

  // inject/src/messenger/lib/privacy.ts
  var PREVIEW_NAME_RE = /^([^:]{1,40}):(?=\s|$)/;
  function isMetaText(value) {
    return !value || /^[·•.,\s\d]+$/.test(value) || /^\d+\s*\p{L}{1,4}\.?$/u.test(value);
  }
  function previewIdentity(value) {
    const match = value.match(PREVIEW_NAME_RE);
    if (!match) return null;
    const prefix = match[1].trim();
    if (prefix.length < 2) return null;
    if (/[:;!?]/.test(prefix) || /^\d+(?:[ .-]\d+)*$/.test(prefix)) return null;
    return { prefix, colon: true };
  }
  var WORD_CHAR = /[\p{L}\p{M}\p{N}]/u;
  var UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}]/u;
  var nameEdge = (beside, edge) => beside === void 0 || !WORD_CHAR.test(beside) || UNSPACED.test(beside) || UNSPACED.test(edge);
  function nameRanges(text2, names) {
    const sorted = [...new Set([...names].map((name) => name.trim()))].filter((name) => name.length >= 2).sort((a, b) => b.length - a.length);
    const ranges = [];
    for (const name of sorted) {
      for (let from = text2.indexOf(name); from !== -1; from = text2.indexOf(name, from + 1)) {
        const to = from + name.length;
        const before2 = [...text2.slice(Math.max(0, from - 2), from)].pop();
        const after = [...text2.slice(to, to + 2)][0];
        const letters = [...name];
        if (!nameEdge(before2, letters[0]) || !nameEdge(after, letters[letters.length - 1]))
          continue;
        if (ranges.some(([start2, end]) => from < end && to > start2)) continue;
        ranges.push([from, to]);
      }
    }
    return ranges.sort((a, b) => a[0] - b[0]);
  }
  function locateSpan(texts, from, to) {
    const locate = (index, atEnd) => {
      let offset = index;
      for (let node = 0; node < texts.length; node += 1) {
        const length = texts[node].length;
        if (atEnd ? offset <= length : offset < length) return [node, offset];
        offset -= length;
      }
      return [texts.length - 1, texts[texts.length - 1].length];
    };
    return { start: locate(from, false), end: locate(to, true) };
  }
  function prefixRange(text2, prefix) {
    const lead = text2.length - text2.trimStart().length;
    if (!prefix || !text2.startsWith(prefix, lead)) return null;
    return [lead, lead + prefix.length];
  }
  var NAME_CHAR = "[\\p{L}\\p{M}\\p{N}_.'-]";
  var PARTICLE = "(?:van|von|der|den|de|del|della|di|da|du|dos|das|la|le|ten|ter|bin|ibn|al)";
  var MENTION_RE = new RegExp(
    `(^|[^\\p{L}\\p{M}\\p{N}_])(@${NAME_CHAR}+(?:[ \\u00a0](?:${PARTICLE}[ \\u00a0])*\\p{Lu}${NAME_CHAR}*){0,3})`,
    "gu"
  );
  function mentionRanges(text2) {
    return [...text2.matchAll(MENTION_RE)].map((m) => {
      const start2 = m.index + m[1].length;
      return [start2, start2 + m[2].length];
    });
  }
  function hidesNames(settings) {
    return (settings?.hide_names ?? settings?.hide_names_avatars) === true;
  }
  function hidesAvatars(settings) {
    return (settings?.hide_avatars ?? settings?.hide_names_avatars) === true;
  }

  // inject/src/messenger/lib/scrollbars.ts
  var INDICATOR_MIN_HEIGHT = 24;
  var INDICATOR_INSET = 9;
  function indicatorPlace(box, scroll) {
    const range = scroll.scrollHeight - scroll.clientHeight;
    if (range <= 1 || box.height <= 0 || scroll.scrollHeight <= 0) return null;
    const height = Math.min(
      box.height,
      Math.max(INDICATOR_MIN_HEIGHT, box.height * scroll.clientHeight / scroll.scrollHeight)
    );
    const progress = Math.min(1, Math.max(0, scroll.scrollTop / range));
    return {
      left: box.right - INDICATOR_INSET,
      top: box.top + (box.height - height) * progress,
      height
    };
  }

  // inject/src/messenger/features/scrollbars.ts
  var KIND_ATTR = "data-chatpane-scrollbars";
  var SCROLL_INDICATOR_ID = "chatpane-scroll-indicator";
  var CHATS_ATTR = "data-chatpane-chats";
  var COVER_CHECK_MS = 250;
  var HIDE_AFTER_MS = 800;
  function drawsOverlayScrollbars(root) {
    const host = document.createElement("div");
    host.style.cssText = "position:absolute;top:-200px;left:0;width:0;height:0;overflow:hidden;";
    const box = document.createElement("div");
    box.style.cssText = "width:100px;height:100px;overflow:scroll;";
    host.attachShadow({ mode: "closed" }).append(box);
    root.append(host);
    const overlay = box.offsetWidth === box.clientWidth;
    host.remove();
    return overlay;
  }
  function initScrollbars() {
    const html = document.documentElement;
    const overlay = drawsOverlayScrollbars(html);
    html.setAttribute(KIND_ATTR, overlay ? "overlay" : "classic");
    if (overlay) return;
    const indicator = document.createElement("div");
    indicator.id = SCROLL_INDICATOR_ID;
    indicator.setAttribute("aria-hidden", "true");
    html.append(indicator);
    let scrolled = null;
    let frame = 0;
    let shownHeight = 0;
    let coverPane = null;
    let coverCheckedAt = Number.NEGATIVE_INFINITY;
    let covered = false;
    let hideTimer = 0;
    let rectPane = null;
    let cachedRect = null;
    const invalidateRect = () => {
      cachedRect = null;
    };
    const paneResizeObserver = typeof ResizeObserver === "function" ? new ResizeObserver(invalidateRect) : null;
    window.addEventListener("resize", invalidateRect, { passive: true });
    const rectForPane = (pane) => {
      if (pane === rectPane && cachedRect) return cachedRect;
      if (pane !== rectPane) {
        if (rectPane) paneResizeObserver?.unobserve(rectPane);
        rectPane = pane;
        paneResizeObserver?.observe(pane);
      }
      cachedRect = pane.getBoundingClientRect();
      return cachedRect;
    };
    const hide = () => {
      indicator.style.opacity = "0";
    };
    const draw = (now) => {
      frame = 0;
      const pane = scrolled;
      scrolled = null;
      if (!pane?.isConnected) return;
      const rect = rectForPane(pane);
      const place = indicatorPlace(rect, pane);
      if (!place) return;
      if (pane !== coverPane || now - coverCheckedAt > COVER_CHECK_MS) {
        coverPane = pane;
        coverCheckedAt = now;
        if (document.querySelector('[role="menu"], [role="dialog"], [role="listbox"]')) {
          const x = place.left + 3;
          covered = [place.top + 2, place.top + place.height / 2, place.top + place.height - 2].some(
            (y) => {
              const hit = document.elementFromPoint(x, y);
              return hit !== null && hit !== indicator && !pane.contains(hit);
            }
          );
        } else {
          covered = false;
        }
      }
      clearTimeout(hideTimer);
      if (covered) return hide();
      if (place.height !== shownHeight) {
        shownHeight = place.height;
        indicator.style.height = `${place.height}px`;
      }
      indicator.style.transform = `translate(${place.left}px, ${place.top}px)`;
      indicator.style.opacity = "1";
      hideTimer = setTimeout(() => {
        hide();
        coverPane = null;
        cachedRect = null;
      }, HIDE_AFTER_MS);
    };
    document.addEventListener(
      "scroll",
      (event) => {
        if (!html.hasAttribute(CHATS_ATTR) || !(event.target instanceof Element)) return;
        scrolled = event.target;
        if (!frame) frame = requestAnimationFrame(draw);
      },
      { capture: true, passive: true }
    );
  }

  // inject/src/messenger/features/hide-names.ts
  var IDENTITY_ATTR = "data-chatpane-private-identity";
  var AVATAR_ATTR = "data-chatpane-private-avatar";
  var THREAD_ROW_SEL = '[role="grid"] a[href*="/t/"], [role="navigation"] a[href*="/t/"]';
  var PROFILE_LINK_SEL = 'a[href^="/"][href$="/"]:not([href*="/messages/"]), a[href*="/profile.php"]';
  var DETAILS_SEL = '[data-chatpane-chat-row] > :nth-child(2), [data-chatpane-ui="details"]';
  var SEARCH_HEADING = 'h3[dir="auto"], h3 [dir="auto"]';
  var SEARCH_INPUT = 'input[type="search"], input[role="searchbox"], input[role="combobox"]';
  var TEXT_SURFACE_SEL = "span, div, h1, h2, h3, h4";
  var VISUAL_SEL = 'img, svg, image, [style*="background-image"]';
  var PREFIX_HIGHLIGHT = "chatpane-private-identity";
  var PREFIX_HOST_ATTR = "data-chatpane-private-prefix";
  var NAMES_TTL_MS = 5 * 6e4;
  var NAMES_RETRY_MS = 1e4;
  var NAMES_LIMIT = 300;
  function initHideNames() {
    const html = document.documentElement;
    let observer = null;
    let pending = false;
    let suppressMutations = false;
    const namesHidden = () => hidesNames(window.__CHATPANE_SETTINGS__);
    const avatarsHidden = () => hidesAvatars(window.__CHATPANE_SETTINGS__);
    const on2 = () => namesHidden() || avatarsHidden();
    const chatNames = /* @__PURE__ */ new Map();
    const loadingNames = /* @__PURE__ */ new Set();
    function namesFor(id, rowText) {
      const row = rowText.replace(/\d+/g, "");
      const known = chatNames.get(id);
      const ttl = known?.names ? NAMES_TTL_MS : NAMES_RETRY_MS;
      const due = !known || Date.now() - known.at > ttl || known.row !== row;
      if (due && !loadingNames.has(id)) {
        loadingNames.add(id);
        readConversationNotificationNames(id, pageRequire()).then((info) => {
          if (!namesHidden()) return;
          const names = info ? info.participants.flatMap((person) => [
            person.name,
            participantFirstName(person),
            person.nickname
          ]) : null;
          const previous = chatNames.get(id)?.names;
          chatNames.delete(id);
          chatNames.set(id, { names, at: Date.now(), row });
          if (chatNames.size > NAMES_LIMIT) chatNames.delete(chatNames.keys().next().value);
          if (names && (names.length !== previous?.length || names.some((name, i) => name !== previous[i])))
            schedule2();
        }).catch(() => {
          if (!namesHidden()) return;
          chatNames.delete(id);
          chatNames.set(id, { names: null, at: Date.now(), row });
          if (chatNames.size > NAMES_LIMIT) chatNames.delete(chatNames.keys().next().value);
        }).finally(() => loadingNames.delete(id));
      }
      return known?.names ?? null;
    }
    function textValue(el) {
      return (el?.textContent || "").replace(/\s+/g, " ").trim();
    }
    function visibleRect(el) {
      const r = el?.getBoundingClientRect();
      if (!r || r.width <= 0 || r.height <= 0) return null;
      const cs = getComputedStyle(el);
      return cs.display !== "none" && cs.visibility !== "hidden" ? r : null;
    }
    function visible(el) {
      return visibleRect(el) !== null;
    }
    function isPicture(el) {
      if (el.matches("img, svg, image")) return true;
      return /url\(/.test(getComputedStyle(el).backgroundImage || "");
    }
    function mark(el) {
      if (!el?.setAttribute) return;
      want(el, IDENTITY_ATTR);
      for (const node of [el, ...el.querySelectorAll("*")]) {
        if (isPicture(node) && node.getBoundingClientRect().width >= 20) markAvatar(node);
      }
    }
    function markAvatar(el) {
      if (el?.setAttribute) want(el, AVATAR_ATTR);
    }
    const MARKER_ATTRS = [IDENTITY_ATTR, AVATAR_ATTR, PREFIX_HOST_ATTR];
    let wanted = /* @__PURE__ */ new Map();
    let wantedRanges = [];
    let appliedRanges = [];
    function want(el, attr) {
      let attrs = wanted.get(el);
      if (!attrs) {
        attrs = /* @__PURE__ */ new Set();
        wanted.set(el, attrs);
      }
      attrs.add(attr);
    }
    const sameRange = (a, b) => a.startContainer === b.startContainer && a.startOffset === b.startOffset && a.endContainer === b.endContainer && a.endOffset === b.endOffset;
    const rangeAlive = (range) => !range.collapsed && range.startContainer.isConnected && range.endContainer.isConnected;
    function pruneDetachedRanges() {
      if (!appliedRanges.length) return;
      const live = appliedRanges.filter(rangeAlive);
      if (live.length === appliedRanges.length) return;
      appliedRanges = live;
      const highlights = globalThis.CSS?.highlights;
      if (highlights) {
        if (live.length) highlights.set(PREFIX_HIGHLIGHT, new Highlight(...live));
        else highlights.delete(PREFIX_HIGHLIGHT);
      }
    }
    function applyMarkers() {
      document.querySelectorAll(MARKER_ATTRS.map((attr) => `[${attr}]`).join(", ")).forEach((el) => {
        const attrs = wanted.get(el);
        for (const attr of MARKER_ATTRS) {
          if (!attrs?.has(attr)) el.removeAttribute(attr);
        }
      });
      wanted.forEach((attrs, el) => {
        attrs.forEach((attr) => {
          if (!el.hasAttribute(attr)) el.setAttribute(attr, "");
        });
      });
      const nextRanges = wantedRanges.filter(rangeAlive);
      const highlights = globalThis.CSS?.highlights;
      const unchanged = nextRanges.length === appliedRanges.length && nextRanges.every((range, i) => sameRange(range, appliedRanges[i]));
      if (highlights && !unchanged) {
        if (nextRanges.length) highlights.set(PREFIX_HIGHLIGHT, new Highlight(...nextRanges));
        else highlights.delete(PREFIX_HIGHLIGHT);
      }
      appliedRanges = nextRanges;
      wanted.clear();
      wantedRanges = [];
    }
    function clearMarkers() {
      wanted.clear();
      wantedRanges = [];
      applyMarkers();
    }
    function textSurfaces(root) {
      const out = [];
      root.querySelectorAll?.(TEXT_SURFACE_SEL).forEach((el) => {
        const rect = visibleRect(el);
        if (!rect || el.closest?.('[contenteditable="true"]')) return;
        if (!textValue(el)) return;
        out.push({ el, rect });
      });
      return out.sort(
        (a, b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x || a.rect.height - b.rect.height
      );
    }
    function deepestSurfaces(items) {
      return items.filter(
        (item) => !items.some((other) => other.el !== item.el && item.el.contains(other.el))
      );
    }
    function markDeepest(items) {
      let count = 0;
      deepestSurfaces(items).map(({ el, rect }) => ({ el, x: rect.x, area: rect.width * rect.height })).sort((a, b) => a.x - b.x || a.area - b.area).forEach(({ el }) => {
        if (isMetaText(textValue(el))) return;
        mark(el);
        count += 1;
      });
      return count > 0;
    }
    function markPreviewNames(el, elRect, names) {
      const identity = names ? null : previewIdentity(textValue(el));
      let prefixDone = !identity;
      if (identity) {
        let best = null;
        let bestArea = Number.POSITIVE_INFINITY;
        for (const { el: candidate, rect } of [{ el, rect: elRect }, ...textSurfaces(el)]) {
          if (candidate.querySelector(VISUAL_SEL)) continue;
          const candidateText = textValue(candidate);
          if (candidateText !== identity.prefix && !(identity.colon && candidateText === `${identity.prefix}:`))
            continue;
          const candidateArea = rect.width * rect.height;
          if (candidateArea < bestArea) {
            best = candidate;
            bestArea = candidateArea;
          }
        }
        if (best) {
          mark(best);
          prefixDone = true;
        }
      }
      const nodes = [];
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) nodes.push(walker.currentNode);
      const texts = nodes.map((node) => node.data);
      const joined = texts.join("");
      const ranges = mentionRanges(joined);
      if (names) ranges.push(...nameRanges(joined, names));
      if (identity && !prefixDone) {
        const prefix = prefixRange(joined, identity.prefix);
        if (prefix) ranges.push(prefix);
        else ranges.length = 0;
      }
      if (!ranges.length) {
        if (identity && !prefixDone) mark(el);
        return;
      }
      if (!highlightRanges(nodes, texts, ranges)) mark(el);
    }
    function highlightRanges(nodes, texts, ranges) {
      if (!globalThis.CSS?.highlights || typeof Highlight === "undefined") return false;
      for (const [from, to] of ranges) {
        const span = locateSpan(texts, from, to);
        for (const node of nodes.slice(span.start[0], span.end[0] + 1)) {
          if (node.parentElement) want(node.parentElement, PREFIX_HOST_ATTR);
        }
        const range = document.createRange();
        range.setStart(nodes[span.start[0]], span.start[1]);
        range.setEnd(nodes[span.end[0]], span.end[1]);
        wantedRanges.push(range);
      }
      return true;
    }
    function markConversationRows() {
      const seen = /* @__PURE__ */ new Set();
      for (const row of document.querySelectorAll(THREAD_ROW_SEL)) {
        const href = row.getAttribute("href") || "";
        if (!href || seen.has(href)) continue;
        const rr = visibleRect(row);
        if (!rr) continue;
        seen.add(href);
        const id = namesHidden() ? threadIdFromHref(href) : null;
        const names = id ? namesFor(id, textValue(row)) : null;
        row.querySelectorAll(VISUAL_SEL).forEach((el) => {
          const r = visibleRect(el);
          if (!r) return;
          const leftAvatar = r.left < rr.left + 80 && r.width >= 20 && r.height >= 20;
          const rightReceipt = r.right > rr.right - 56 && r.width >= 12 && r.width <= 34 && r.height >= 12 && r.height <= 34;
          if (leftAvatar || rightReceipt) markAvatar(el);
        });
        const surfaces = textSurfaces(row).filter(({ el, rect }) => {
          if (el.getAttribute("aria-hidden") === "true") return false;
          if (el.closest("abbr")) return false;
          return rect.left > rr.left + 56;
        });
        if (!surfaces.length) continue;
        let firstLineY = Number.POSITIVE_INFINITY;
        for (const { rect } of surfaces) {
          if (rect.top < firstLineY) firstLineY = rect.top;
        }
        const firstLine = [];
        for (const surface of surfaces) {
          const { el, rect } = surface;
          if (Math.abs(rect.top - firstLineY) < 4 && rect.height <= 24) firstLine.push(surface);
          else if (rect.top > firstLineY + 8 && rect.height <= 24) markPreviewNames(el, rect, names);
        }
        markDeepest(firstLine);
      }
    }
    function markSearchResult(row, name) {
      mark(name);
      for (const picture of row.querySelectorAll(
        'img:not([src*="emoji.php"]), svg image, [role="img"], [style*="background-image"]'
      )) {
        const line = picture.closest('[dir="auto"]');
        if (line && row.contains(line) && textValue(line)) continue;
        if (picture.parentElement?.closest('[role="img"]')) continue;
        const rect = visibleRect(picture);
        if (rect && rect.width >= 20 && rect.height >= 20) markAvatar(picture);
      }
      if (!namesHidden()) return;
      for (const snippet of row.querySelectorAll('[dir="auto"]')) {
        if (name.contains(snippet) || snippet.contains(name) || snippet.querySelector('[dir="auto"]'))
          continue;
        const rect = visibleRect(snippet);
        if (rect) markPreviewNames(snippet, rect, row.matches('[role="option"]') ? null : []);
      }
    }
    function markSearchResults() {
      for (const input of document.querySelectorAll(`[role="navigation"] :is(${SEARCH_INPUT})`)) {
        const ids = input.getAttribute("aria-controls")?.trim().split(/\s+/) ?? [];
        const lists = ids.map((id) => document.getElementById(id));
        const inline = input.closest('[role="navigation"]')?.querySelector('[role="listbox"]');
        if (inline && !lists.includes(inline)) lists.push(inline);
        for (const list of lists) {
          if (!list?.matches('[role="listbox"]')) continue;
          for (const row of list.querySelectorAll('[role="option"]')) {
            const name = row.querySelector(SEARCH_HEADING) ?? [...row.querySelectorAll('[dir="auto"]')].find(
              (el) => textValue(el) && !el.querySelector('[dir="auto"]')
            );
            if (name) markSearchResult(row, name);
          }
        }
      }
      const searchPanes = [...document.querySelectorAll(DETAILS_SEL)].filter(
        (pane) => pane.querySelector(`${SEARCH_INPUT}, input[type="text"], input:not([type])`)
      );
      for (const details of searchPanes) {
        for (const row of details.querySelectorAll('[role="button"]:not([aria-expanded])')) {
          const name = row.querySelector(SEARCH_HEADING);
          if (name) markSearchResult(row, name);
        }
      }
      return searchPanes;
    }
    function mainPane() {
      return document.querySelector('[role="main"]') || document.querySelector("main");
    }
    function markThreadHeader(main3, searchPanes) {
      const mr = main3.getBoundingClientRect();
      const headerBottom = mr.top + 96;
      const actionStart = mr.right - 150;
      const inHeader = (el) => {
        const r = el.getBoundingClientRect();
        return r.top >= mr.top && r.bottom <= headerBottom && r.left < actionStart;
      };
      let list = null;
      for (let a = main3.querySelector('[role="article"]')?.parentElement; a && a !== main3; ) {
        const overflow = getComputedStyle(a).overflowY;
        if (overflow === "auto" || overflow === "scroll") {
          list = a;
          break;
        }
        a = a.parentElement;
      }
      const outsideHeader = (el) => Boolean(list?.contains(el)) || Boolean(el.closest('[role="article"], [role="log"]')) || searchPanes.some((pane) => pane.contains(el));
      main3.querySelectorAll(TEXT_SURFACE_SEL).forEach((el) => {
        if (outsideHeader(el) || !inHeader(el) || !visible(el) || el.closest('[contenteditable="true"]'))
          return;
        if (!textValue(el) || [...el.children].some((child) => textValue(child))) return;
        mark(el);
      });
      main3.querySelectorAll(VISUAL_SEL).forEach((el) => {
        if (outsideHeader(el) || !inHeader(el) || !visible(el)) return;
        const r = el.getBoundingClientRect();
        if (r.width >= 20 && r.height >= 20) markAvatar(el);
      });
    }
    function hasBareText(el) {
      return [...el.childNodes].some(
        (node) => node.nodeType === Node.TEXT_NODE && (node.textContent || "").trim()
      );
    }
    function markMixedProfileLinks(main3) {
      for (const link of main3.querySelectorAll(PROFILE_LINK_SEL)) {
        if (!visible(link)) continue;
        const nodes = [link, ...link.querySelectorAll("*")];
        const pictures = nodes.filter(isPicture);
        pictures.forEach(markAvatar);
        if (!textValue(link) || !pictures.length) continue;
        for (const el of nodes) {
          if (!hasBareText(el)) continue;
          if (pictures[0] === link || pictures.some((picture) => el.contains(picture))) {
            want(link, IDENTITY_ATTR);
            break;
          }
          want(el, IDENTITY_ATTR);
        }
      }
    }
    function markThreadMessages(main3) {
      main3.querySelectorAll('[role="article"]').forEach((article) => {
        article.querySelectorAll("h4").forEach((el) => {
          if (visible(el) && textValue(el)) mark(el);
        });
        article.querySelectorAll(
          'img[referrerpolicy="origin-when-cross-origin"], img[height="14"][width="14"][tabindex="-1"], a[href^="/"][href$="/"]:not([href*="/messages/"]) [style*="background-image"], a[href*="/profile.php"] [style*="background-image"]'
        ).forEach((el) => {
          if (!visible(el)) return;
          if (el.matches('img[referrerpolicy="origin-when-cross-origin"]')) {
            const r = el.getBoundingClientRect();
            const square = Math.abs(r.width - r.height) <= 2;
            if (!square || r.width < 20 || r.width > 64) return;
          }
          markAvatar(el);
        });
      });
      const load = pageRequire();
      const replySnippet = moduleExport(load, "MWReplySnippet.react");
      for (const icon3 of replySnippet == null ? [] : main3.querySelectorAll("svg")) {
        let line = null;
        for (let el = icon3; el && el !== main3 && isRenderedBy(el, replySnippet, load, 40); el = el.parentElement) {
          line = el;
        }
        if (line && line !== icon3 && visible(line)) mark(line);
      }
      markEventLines(main3, load);
    }
    function markEventLines(main3, load) {
      const eventRow = moduleExport(load, "MWMessageRowAdminMessage.react");
      if (eventRow == null) return;
      const rows = /* @__PURE__ */ new Map();
      const walker = document.createTreeWalker(main3, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const node = walker.currentNode;
        const host = node.parentElement;
        if (!host || !node.data.trim() || host.closest('[contenteditable="true"]')) continue;
        const row = host.closest('[role="row"]') ?? host;
        let isEvent = rows.get(row);
        if (isEvent === void 0) {
          isEvent = isRenderedBy(host, eventRow, load);
          rows.set(row, isEvent);
        }
        if (isEvent && visible(host)) mark(host);
      }
    }
    function scan() {
      suppressMutations = true;
      try {
        wanted = /* @__PURE__ */ new Map();
        wantedRanges = [];
        if (on2()) {
          markConversationRows();
          const searchPanes = markSearchResults();
          const main3 = mainPane();
          if (main3) {
            markThreadHeader(main3, searchPanes);
            markThreadMessages(main3);
            markMixedProfileLinks(main3);
          }
        }
        applyMarkers();
      } finally {
        wanted.clear();
        wantedRanges = [];
        queueMicrotask(() => {
          suppressMutations = false;
        });
      }
    }
    const SCAN_MIN_GAP_MS = 150;
    let lastScanAt = 0;
    let pendingTimer;
    let pendingRaf;
    let dirtyWhileHidden = false;
    function cancelPendingScan() {
      if (pendingTimer !== void 0) {
        clearTimeout(pendingTimer);
        pendingTimer = void 0;
      }
      if (pendingRaf !== void 0) {
        cancelAnimationFrame(pendingRaf);
        pendingRaf = void 0;
      }
      pending = false;
    }
    function pruneExpiredNames() {
      if (!chatNames.size) return;
      const now = Date.now();
      for (const [id, entry] of chatNames) {
        const ttl = entry.names ? NAMES_TTL_MS : NAMES_RETRY_MS;
        if (now - entry.at > ttl) chatNames.delete(id);
      }
    }
    function schedule2() {
      if (suppressMutations || !on2()) return;
      if (document.hidden) {
        dirtyWhileHidden = true;
        return;
      }
      if (pending) return;
      pending = true;
      const wait = Math.max(0, SCAN_MIN_GAP_MS - (performance.now() - lastScanAt));
      pendingTimer = setTimeout(() => {
        pendingTimer = void 0;
        if (document.hidden || !on2()) {
          pending = false;
          if (on2()) dirtyWhileHidden = true;
          return;
        }
        pendingRaf = requestAnimationFrame(() => {
          pendingRaf = void 0;
          pending = false;
          if (document.hidden || !on2()) {
            if (on2()) dirtyWhileHidden = true;
            return;
          }
          lastScanAt = performance.now();
          scan();
        });
      }, wait);
    }
    const onVisibilityChange = () => {
      pruneDetachedRanges();
      if (document.hidden) {
        if (pending) dirtyWhileHidden = true;
        cancelPendingScan();
        pruneExpiredNames();
        return;
      }
      if (dirtyWhileHidden && on2()) {
        dirtyWhileHidden = false;
        schedule2();
      }
    };
    function start2() {
      if (observer) return;
      observer = new MutationObserver((records) => {
        if (records.some((record5) => record5.removedNodes.length > 0)) {
          pruneDetachedRanges();
        }
        for (const record5 of records) {
          const target = record5.target;
          if (target instanceof Element && target.id === SCROLL_INDICATOR_ID) continue;
          if (record5.type === "characterData" && !target.parentElement?.closest(
            `${THREAD_ROW_SEL}, [role="option"], ${DETAILS_SEL}, ${PROFILE_LINK_SEL}`
          ))
            continue;
          schedule2();
          break;
        }
      });
      observer.observe(document.documentElement, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
        attributeFilter: [
          "aria-label",
          "aria-controls",
          "aria-expanded",
          "data-chatpane-chat-row",
          "dir",
          "href",
          "role",
          "src",
          "style"
        ]
      });
      window.addEventListener("resize", schedule2);
      document.addEventListener("visibilitychange", onVisibilityChange);
    }
    function stop() {
      observer?.disconnect();
      observer = null;
      cancelPendingScan();
      dirtyWhileHidden = false;
      chatNames.clear();
      clearMarkers();
      window.removeEventListener("resize", schedule2);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    }
    const apply2 = () => {
      html.toggleAttribute("data-chatpane-hide-names", namesHidden());
      html.toggleAttribute("data-chatpane-hide-avatars", avatarsHidden());
      if (!namesHidden()) chatNames.clear();
      if (on2()) {
        start2();
        schedule2();
      } else {
        stop();
      }
    };
    apply2();
    window.addEventListener("chatpane:settings", apply2);
  }

  // inject/src/messenger/lib/image-paste.ts
  var ADDRESS = /^(https?|blob|data):\S+$/;
  function isImageWithOnlyItsAddress(paste) {
    if (!paste.fileTypes.length || !paste.fileTypes.every((type) => type.startsWith("image/"))) {
      return false;
    }
    const text2 = paste.text.trim();
    if (!text2 && paste.htmlText === null) return false;
    if (text2 && !ADDRESS.test(text2)) return false;
    if (paste.htmlText === null) return true;
    return !paste.htmlText.trim() && paste.htmlHasImage;
  }

  // inject/src/messenger/lib/share-intake.ts
  var MAX_SHARED_FILES = 21;
  var MAX_SHARED_NAME_BYTES = 255;
  var MAX_SHARED_DATA_LENGTH = 140 * 1024 * 1024;
  var SHARE_DELIVERY_TTL_MS = 2 * 60 * 1e3;
  var MIME_BY_EXTENSION = /* @__PURE__ */ new Map([
    ["png", "image/png"],
    ["jpg", "image/jpeg"],
    ["jpeg", "image/jpeg"],
    ["gif", "image/gif"],
    ["webp", "image/webp"],
    ["heic", "image/heic"],
    ["mp4", "video/mp4"],
    ["mov", "video/quicktime"],
    ["webm", "video/webm"],
    ["pdf", "application/pdf"]
  ]);
  var utf8Length = (value) => new TextEncoder().encode(value).length;
  function dispatchTransferEvent(target, event, property, transfer) {
    let payloadRead = false;
    Object.defineProperty(event, property, {
      configurable: true,
      get: () => {
        payloadRead = true;
        return transfer;
      }
    });
    const cancelled = !target.dispatchEvent(event);
    return { acknowledged: cancelled && payloadRead, payloadRead };
  }
  function sanitizeSharedFiles(payload, maxTotalDataLength = MAX_SHARED_DATA_LENGTH) {
    if (!Array.isArray(payload)) return [];
    const files = [];
    let totalData = 0;
    for (const entry of payload) {
      if (files.length >= MAX_SHARED_FILES) break;
      if (!entry || typeof entry !== "object") continue;
      if (!Object.hasOwn(entry, "name") || !Object.hasOwn(entry, "data")) continue;
      const { name, data } = entry;
      if (typeof name !== "string" || typeof data !== "string") continue;
      if (name.length === 0 || utf8Length(name) > MAX_SHARED_NAME_BYTES) continue;
      if (name.includes("/") || name.includes("\\") || name.startsWith(".")) continue;
      totalData += data.length;
      if (totalData > maxTotalDataLength) break;
      files.push({ name, data });
    }
    return files;
  }
  function decodeToFile(entry) {
    try {
      if ("fromBase64" in Uint8Array && typeof Uint8Array.fromBase64 === "function") {
        return new File([Uint8Array.fromBase64(entry.data)], entry.name, {
          type: mimeForName(entry.name)
        });
      }
      const binary = atob(entry.data);
      const bytes = new Uint8Array(binary.length);
      for (let index = 0; index < binary.length; index += 1) {
        bytes[index] = binary.charCodeAt(index);
      }
      return new File([bytes], entry.name, { type: mimeForName(entry.name) });
    } catch {
      return null;
    }
  }
  function decodeSharedFiles(entries) {
    const files = entries.map(decodeToFile).filter((file) => file !== null);
    return { files, failures: entries.length - files.length };
  }
  function shareIsDeliverable(parkedAtMs, nowMs) {
    const age = nowMs - parkedAtMs;
    return age >= 0 && age <= SHARE_DELIVERY_TTL_MS;
  }
  function mimeForName(name) {
    const extension = name.toLowerCase().split(".").pop() ?? "";
    return MIME_BY_EXTENSION.get(extension) ?? "application/octet-stream";
  }

  // inject/src/messenger/features/image-paste.ts
  function htmlContents(html) {
    if (!html) return { htmlText: null, htmlHasImage: false };
    const body = new DOMParser().parseFromString(html, "text/html").body;
    return { htmlText: body.textContent ?? "", htmlHasImage: body.querySelector("img") !== null };
  }
  function initImagePaste() {
    document.addEventListener(
      "paste",
      (event) => {
        if (!event.isTrusted || !isComposerTarget(event.target)) return;
        const data = event.clipboardData;
        if (!data?.files.length) return;
        const files = [...data.files];
        const contents = {
          fileTypes: files.map((file) => file.type),
          text: data.getData("text/plain"),
          ...htmlContents(data.getData("text/html"))
        };
        if (!isImageWithOnlyItsAddress(contents)) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        const pictures = new DataTransfer();
        for (const file of files) pictures.items.add(file);
        const again = new ClipboardEvent("paste", { bubbles: true, cancelable: true });
        dispatchTransferEvent(event.target, again, "clipboardData", pictures);
      },
      true
    );
  }

  // inject/src/messenger/features/link-handling.ts
  function handleLink(e) {
    const a = e.target?.closest?.("a[href]");
    if (!a) return;
    const href = a.href;
    if (!href || href.startsWith("javascript:")) return;
    if (a.hasAttribute("download")) return;
    const modified = e.shiftKey || e.metaKey || e.ctrlKey || e.button === 1;
    const blank = a.target === "_blank";
    if (classifyHref(href, location.href).external) {
      e.preventDefault();
      e.stopImmediatePropagation();
      openUrl(href);
    } else if (modified || blank) {
      e.preventDefault();
      e.stopImmediatePropagation();
      location.href = href;
    }
  }
  function initLinkHandling() {
    document.addEventListener("click", handleLink, true);
    document.addEventListener("auxclick", (e) => e.button === 1 && handleLink(e), true);
  }

  // inject/src/messenger/features/linux-call-notice.ts
  var CALL_BUTTON_COMPONENTS = [
    "MWV2ChatRTCButtonsBaseButton.react",
    "MWV2ChatRTCButtonsJoinExistingChat.react"
  ];
  function isCallButton(button) {
    const load = pageRequire();
    if (!load) return false;
    return CALL_BUTTON_COMPONENTS.some(
      (name) => isRenderedBy(button, moduleExport(load, name), load)
    );
  }
  var ISSUE_URL = "https://github.com/kristofferR/Chatpane/issues/345";
  var WIDTH = 280;
  var GAP = 8;
  var inside = (rect, x, y) => x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
  function initLinuxCallNotice() {
    whenMessengerReady(startLinuxCallNotice);
  }
  function startLinuxCallNotice() {
    if (chatpaneMediaPlatform !== "linux" || engineSupportsCalls(window)) return;
    let host = null;
    let hideFacebookTooltips = null;
    const ensureNotice = () => {
      if (host && hideFacebookTooltips) return { host, hideFacebookTooltips };
      host = document.createElement("div");
      host.id = "chatpane-linux-call-notice";
      Object.assign(host, language());
      const root = host.attachShadow({ mode: "closed" });
      root.innerHTML = `<style>
      :host { all: initial; color-scheme: light dark;
        --surface: #fff; --text: #1c1e21; --muted: #65676b; --border: #d8dbe1; --link: #0866ff; }
      @media (prefers-color-scheme: dark) { :host { --surface: #303133; --text: #e4e6eb;
        --muted: #b0b3b8; --border: #4b4d53; --link: #83b2ff; } }
      :host([data-theme="dark"]) { --surface: #303133; --text: #e4e6eb; --muted: #b0b3b8;
        --border: #4b4d53; --link: #83b2ff; }
      :host([data-theme="light"]) { --surface: #fff; --text: #1c1e21; --muted: #65676b;
        --border: #d8dbe1; --link: #0866ff; }
      section { box-sizing: border-box; width: ${WIDTH}px; padding: 12px 14px;
        border: 1px solid var(--border); border-radius: 10px; background: var(--surface);
        color: var(--text); box-shadow: 0 8px 24px #0004; font: 12px/1.5 system-ui, sans-serif; }
      strong { display: block; margin-bottom: 4px; font-size: 13px; font-weight: 600; }
      p { margin: 0 0 8px; color: var(--muted); }
      button { all: unset; color: var(--link); font-weight: 600; cursor: pointer; }
      button:hover { text-decoration: underline; }
      button:focus-visible { outline: 2px solid var(--link); outline-offset: 2px; border-radius: 3px; }
    </style><section role="note"><strong></strong><p></p><button type="button"></button></section>`;
      root.querySelector("strong").textContent = t("page.linux_calls.title");
      root.querySelector("p").textContent = t("page.linux_calls.body");
      const more = root.querySelector("button");
      more.textContent = t("page.linux_calls.read_more");
      more.addEventListener("click", () => openUrl(ISSUE_URL));
      hideFacebookTooltips = document.createElement("style");
      hideFacebookTooltips.textContent = '[role="tooltip"] { visibility: hidden !important; }';
      return { host, hideFacebookTooltips };
    };
    let anchor = null;
    const hide = () => {
      if (!anchor) return;
      anchor = null;
      host?.remove();
      hideFacebookTooltips?.remove();
      document.removeEventListener("pointermove", track2, true);
    };
    function track2(event) {
      if (!anchor?.isConnected || !host) return hide();
      const button = anchor.getBoundingClientRect();
      const notice = host.getBoundingClientRect();
      const zone = new DOMRect(
        Math.min(button.left, notice.left),
        button.top,
        Math.max(button.right, notice.right) - Math.min(button.left, notice.left),
        notice.bottom - button.top
      );
      if (!inside(zone, event.clientX, event.clientY)) hide();
    }
    const show = (button) => {
      if (anchor === button) return;
      anchor = button;
      const notice = ensureNotice();
      const rect = button.getBoundingClientRect();
      const left = Math.max(GAP, Math.min(rect.right - WIDTH, innerWidth - WIDTH - GAP));
      notice.host.style.cssText = `position: fixed; top: ${rect.bottom + GAP}px; left: ${left}px; z-index: 2147483646;`;
      notice.host.dataset.theme = window.__CHATPANE_SETTINGS__?.theme ?? "system";
      (document.body ?? document.documentElement).append(notice.host);
      (document.head ?? document.documentElement).append(notice.hideFacebookTooltips);
      document.addEventListener("pointermove", track2, true);
    };
    document.addEventListener(
      "pointerover",
      (event) => {
        if (isScrolling()) return;
        const target = event.target;
        if (!(target instanceof Element) || target === host) return;
        if (target.closest('[role="navigation"]')) return;
        const { clientX: x, clientY: y } = event;
        const own = target.closest('[role="button"]');
        const candidates = own ? [own] : target.querySelectorAll('[role="button"]');
        for (const button of candidates) {
          if (inside(button.getBoundingClientRect(), x, y) && isCallButton(button)) {
            show(button);
            return;
          }
        }
      },
      true
    );
    document.addEventListener(
      "pointerdown",
      (event) => {
        if (event.target !== host) hide();
      },
      true
    );
    document.documentElement.addEventListener("pointerleave", hide);
    window.addEventListener("blur", hide);
  }

  // inject/src/messenger/lib/list-row-marks.ts
  var COUNT_LIMIT = 99;
  function countUnread(newestFirst, readUpTo, me, complete = true) {
    let count = 0;
    for (const message of newestFirst) {
      if (message.at <= readUpTo || count > COUNT_LIMIT) return count || null;
      if (!message.admin && message.sender !== me) count++;
    }
    return count > COUNT_LIMIT || complete ? count || null : null;
  }
  function unreadLabel(unread) {
    if (unread === false) return null;
    if (unread === null) return "•";
    return unread > COUNT_LIMIT ? `${COUNT_LIMIT}+` : String(unread);
  }
  var formats = /* @__PURE__ */ new Map();
  var format = (key, make) => {
    let found = formats.get(key);
    if (!found) {
      found = make();
      formats.set(key, found);
    }
    return found;
  };
  function rowTime(at, now, locale, clock3) {
    const midnight = (value) => new Date(value).setHours(0, 0, 0, 0);
    const days = Math.round((midnight(now) - midnight(at)) / 864e5);
    if (days <= 0) return clock3(at);
    if (days === 1) {
      const text2 = format(
        `rel:${locale}`,
        () => new Intl.RelativeTimeFormat(locale, { numeric: "auto" })
      ).format(-1, "day");
      return text2.charAt(0).toLocaleUpperCase(locale) + text2.slice(1);
    }
    if (days < 7)
      return format(
        `day:${locale}`,
        () => new Intl.DateTimeFormat(locale, { weekday: "long" })
      ).format(at);
    return format(
      `date:${locale}`,
      () => new Intl.DateTimeFormat(locale, { dateStyle: "short" })
    ).format(at);
  }
  function untilMidnight(now) {
    const next = new Date(now);
    next.setHours(24, 0, 0, 0);
    return next.getTime() - now;
  }
  async function watchThreads(load, onChange, active) {
    if (typeof load !== "function") return null;
    try {
      const singleton = load("LSDatabaseSingleton");
      const db = await singleton.LSDatabaseSingleton;
      if (!active()) return null;
      const off = db?.tables?.threads?.subscribe?.(
        (_key, change) => {
          const row = change?.value ?? change?.prevValue;
          const id = pageId(row?.threadKey, load);
          if (id) onChange(id);
        },
        void 0,
        ["lastReadWatermarkTimestampMs", "lastActivityTimestampMs"]
      );
      return typeof off === "function" ? off : null;
    } catch {
      return null;
    }
  }
  function readRowStates(ids, load, me, timeoutMs = 1500) {
    return readMessengerDatabase(
      load,
      async ({ db, i64, load: load2 }) => {
        const { isThreadUnreadForViewer } = load2("MWPIsThreadUnread");
        if (typeof isThreadUnreadForViewer !== "function") {
          throw new Error("Messenger thread APIs changed");
        }
        const q = load2("ReQL");
        const states = /* @__PURE__ */ new Map();
        for (const id of ids) {
          if (!/^\d+$/.test(id)) continue;
          const key = i64.of_string(id);
          const thread2 = await db.tables.threads.get(key);
          if (!thread2 || typeof thread2 !== "object") continue;
          const activity = messengerMillis(thread2.lastActivityTimestampMs, load2) || null;
          let unread = false;
          if (isThreadUnreadForViewer(thread2) === true) {
            const messages = await q.toArrayAsync(
              q.fromTableDescending(db.tables.messages).getKeyRange(key).take(2 * (COUNT_LIMIT + 1))
            );
            const read = Array.isArray(messages) ? messages : [];
            let whole = false;
            if (read.length < 2 * (COUNT_LIMIT + 1)) {
              try {
                const ranges = await q.toArrayAsync(
                  q.fromTableAscending(
                    db.tables.messages_ranges_v2__generated
                  ).getKeyRange(key)
                );
                whole = exportHistory(Array.isArray(ranges) ? ranges : [], false) === "complete";
              } catch {
              }
            }
            unread = countUnread(
              read.map((message) => ({
                sender: pageId(message.senderId, load2),
                at: messengerMillis(message.timestampMs, load2) ?? 0,
                admin: message.isAdminMessage === true
              })),
              messengerMillis(thread2.lastReadWatermarkTimestampMs, load2) ?? 0,
              me,
              whole
            );
          }
          states.set(id, { unread, activity });
        }
        return states;
      },
      timeoutMs
    );
  }

  // inject/src/messenger/lib/theme-marks.ts
  var UI_ATTR = "data-chatpane-ui";
  var RECORD_CANCEL = "M8 .5a7.5 7.5 0 1 0 0 15 7.5 7.5 0 0 0 0-15zm2.78 4.72";
  var COMPOSER_ICONS = [
    ["M102 926.75 102 929", "voice-clip"],
    ["M8 .5A3.5 3.5 0 0 0 4.5 4", "voice-clip"],
    ["M7 4.25a1.25 1.25 0 1 1-2.5 0", "attach"],
    ["M8.305 1h-.61c-1.368", "sticker"],
    ["M7.695 1h.61c1.367", "gif"],
    [RECORD_CANCEL, "record-cancel"],
    ["M16.6915026,12.4744748", "send"],
    // Replaying a recorded clip (its pause icon has no entry).
    ["M10 25.5v-15a1.5 1.5 0 012.17-1.34l15 7.5a1.5", "record-play"],
    ["M99.825 918.322", "attach"],
    ["M106.617 923.049", "sticker"],
    ["M460.25 1079a", "gif"],
    ["M210.5,405 C209.121", "emoji"]
  ];
  var THUMBS_UP = "M16,9.1c";
  function composerButtonMark(button) {
    const icon3 = COMPOSER_ICONS.find(([start2]) => button.path.startsWith(start2))?.[1];
    if (icon3) return icon3;
    if (!button.path && button.svg) return "record-stop";
    if (button.inTail) return button.picture || button.path.startsWith(THUMBS_UP) ? "like" : "send";
    if (button.inField) return null;
    return button.recording ? "record-play" : "more-actions";
  }
  var BUTTON = '[role="button"]';
  var pathOf = (button) => button.querySelector("svg path")?.getAttribute("d") ?? "";
  function composerMarks(composer2, marks) {
    marks.set(composer2, "composer");
    const bar = composer2.previousElementSibling;
    if (bar) marks.set(bar, "composer-bar");
    const reply = replyParts(bar);
    if (reply) {
      const { title, text: text2 } = reply;
      marks.set(text2, "reply-text");
      marks.set(title, "reply-title");
      if (title.nextElementSibling) marks.set(title.nextElementSibling, "reply-quote");
    }
    const parts = [...composer2.children];
    const field = parts.find((part) => part.querySelector('[role="textbox"]')) ?? null;
    if (field) marks.set(field, "composer-field");
    let tail = null;
    for (const part of parts) if (part.tagName === "SPAN") tail = part;
    const fieldAt = field ? parts.indexOf(field) : parts.length;
    parts.forEach((part, at) => {
      if (part === field || part === tail || at > fieldAt) return;
      if (part.querySelector('[role="timer"]')) marks.set(part, "record-bar");
      else if (part.querySelector(BUTTON)) marks.set(part, "composer-tools");
    });
    const buttons = [...composer2.querySelectorAll(BUTTON)];
    const recording = buttons.some((button) => pathOf(button).startsWith(RECORD_CANCEL));
    for (const button of buttons) {
      const name = composerButtonMark({
        path: pathOf(button),
        svg: Boolean(button.querySelector("svg")),
        picture: Boolean(button.querySelector("img")),
        inField: Boolean(field?.contains(button)),
        inTail: Boolean(tail?.contains(button)),
        recording
      });
      if (name) marks.set(button, name);
    }
  }
  function aroundWithButton(element2, log) {
    for (let box = element2.parentElement; box && !box.contains(log); box = box.parentElement) {
      for (const button of box.querySelectorAll(BUTTON)) if (!element2.contains(button)) return box;
    }
    return null;
  }
  function editMarks(textbox, log, marks) {
    const field = aroundWithButton(textbox, log);
    const row = field && aroundWithButton(field, log);
    const panel = row && aroundWithButton(row, log);
    if (!field || !panel || panel.children.length !== 2) return null;
    const box = [...panel.children].find((child) => child.contains(row)) ?? null;
    const bar = [...panel.children].find((child) => child !== box) ?? null;
    if (!box || !bar) return null;
    marks.set(panel, "edit-composer");
    marks.set(bar, "edit-bar");
    marks.set(box, "edit-box");
    marks.set(field, "edit-field");
    for (const button of panel.querySelectorAll(BUTTON)) {
      marks.set(
        button,
        field.contains(button) ? "edit-emoji" : box.contains(button) ? "edit-done" : "edit-cancel"
      );
    }
    return panel;
  }
  function headerMarks(info, log, marks) {
    let header = info;
    while (header.parentElement && !header.parentElement.contains(log)) header = header.parentElement;
    marks.set(header, "chat-header");
    marks.set(info, "info");
    const buttons = [...header.querySelectorAll(BUTTON)];
    const calls = buttons.slice(0, buttons.indexOf(info)).filter((button) => pathOf(button)).slice(-2);
    if (calls.length === 2) {
      marks.set(calls[0], "audio-call");
      marks.set(calls[1], "video-call");
    }
  }
  function listHeaderMarks(list, marks) {
    const title = list.querySelector("h1");
    let header = list.querySelector('a[href="/messages/new/"]');
    while (header && title && header !== list && !header.contains(title)) {
      header = header.parentElement;
    }
    if (!header || !title || header === list) return;
    while (header.parentElement && header.parentElement !== list && header.parentElement.children.length === 1) {
      header = header.parentElement;
    }
    marks.set(header, "list-header");
    const menu = header.querySelector(`${BUTTON}[aria-haspopup="menu"]`);
    if (menu) marks.set(menu, "list-menu");
  }
  function reactionMarks(root, marks) {
    for (const menu of root.querySelectorAll('[role="menu"]')) {
      if (!menu.querySelector('[role="menuitemradio"] img[alt]')) continue;
      marks.set(menu, "reactions");
      const more = menu.querySelector(BUTTON);
      if (more) marks.set(more, "more-emojis");
    }
  }
  function applyMarks(marks, marked) {
    for (const element2 of marked) if (!marks.has(element2)) element2.removeAttribute(UI_ATTR);
    for (const [element2, name] of marks) {
      if (element2.getAttribute(UI_ATTR) !== name) element2.setAttribute(UI_ATTR, name);
    }
  }

  // inject/src/messenger/features/theme-marks.ts
  var HOOKS_ATTR = "data-chatpane-theme-hooks";
  var LIST_ATTR = "data-chatpane-list";
  var FRAME_ATTR = "data-chatpane-frame";
  var WALLPAPER_ATTR = "data-chatpane-wallpaper";
  var PASS_MS = 1e3;
  var IDLE_PASS_MS = 5e3;
  var SETTLED_PASSES = 3;
  var LIST_CHANGED_EVENT = "chatpane:theme-list-changed";
  function initThemeMarks() {
    whenMessengerReady(startThemeMarks);
  }
  function startThemeMarks() {
    const root = document.documentElement;
    const hooked = () => root.hasAttribute(HOOKS_ATTR);
    let markedList = null;
    const markList = (list) => {
      const frame = list?.parentElement;
      for (const el of document.querySelectorAll(`[${LIST_ATTR}], [${FRAME_ATTR}]`)) {
        if (el !== list) el.removeAttribute(LIST_ATTR);
        if (el !== frame) el.removeAttribute(FRAME_ATTR);
      }
      list?.toggleAttribute(LIST_ATTR, true);
      frame?.toggleAttribute(FRAME_ATTR, true);
      if (list === markedList) return;
      markedList = list;
      document.dispatchEvent(new Event(LIST_CHANGED_EVENT));
    };
    let wallpapers = [];
    const markWallpapers = (log) => {
      const next = [];
      const zone = log?.parentElement?.closest("[data-mw-file-dropzone]");
      if (zone && log) {
        for (let el = log.parentElement; el && el !== zone; el = el.parentElement) {
          if (el.style.backgroundImage) next.push(el);
        }
      }
      for (const el of wallpapers) if (!next.includes(el)) el.removeAttribute(WALLPAPER_ATTR);
      for (const el of next) el.toggleAttribute(WALLPAPER_ATTR, true);
      wallpapers = next;
    };
    let clickShortTimer = 0;
    let clickLongTimer = 0;
    let typed = 0;
    const cancelPending = () => {
      if (clickShortTimer) {
        clearTimeout(clickShortTimer);
        clickShortTimer = 0;
      }
      if (clickLongTimer) {
        clearTimeout(clickLongTimer);
        clickLongTimer = 0;
      }
      if (typed) {
        cancelAnimationFrame(typed);
        typed = 0;
      }
    };
    const clear = () => {
      cancelPending();
      for (const element2 of document.querySelectorAll(`[${UI_ATTR}]`))
        element2.removeAttribute(UI_ATTR);
      markList(null);
      markWallpapers(null);
    };
    const pass = () => {
      if (document.hidden || !hooked()) return;
      const marks = /* @__PURE__ */ new Map();
      const main3 = document.querySelector('[role="main"]');
      const log = main3?.querySelector('[role="log"]') ?? null;
      markWallpapers(log);
      const list = main3?.parentElement?.querySelector(':scope > [role="navigation"]') ?? null;
      markList(list);
      if (list) listHeaderMarks(list, marks);
      const textbox = main3?.querySelector('[role="textbox"][contenteditable="true"]');
      const region = textbox?.closest('[role="region"]');
      const composer2 = region && !(log && region.contains(log)) ? region : null;
      if (composer2) composerMarks(composer2, marks);
      else if (textbox && log) editMarks(textbox, log, marks);
      const details = document.querySelector("[data-chatpane-chat-row]")?.children[1];
      if (details && log && !details.contains(log)) marks.set(details, "details");
      if (main3 && log) {
        const info = [...main3.querySelectorAll('[role="button"][aria-expanded]')].find(
          (button) => !log.contains(button) && !composer2?.contains(button) && !details?.contains(button)
        );
        if (info) headerMarks(info, log, marks);
      }
      reactionMarks(document, marks);
      applyMarks(marks, document.querySelectorAll(`[${UI_ATTR}]`));
    };
    let quietPasses = 0;
    let timer2 = 0;
    const stopTimer = () => {
      if (!timer2) return;
      clearTimeout(timer2);
      timer2 = 0;
    };
    const scheduleNext = () => {
      stopTimer();
      if (!hooked() || document.hidden) return;
      const delay = quietPasses >= SETTLED_PASSES ? IDLE_PASS_MS : PASS_MS;
      timer2 = setTimeout(periodicPass, delay);
    };
    const restartFast = () => {
      quietPasses = 0;
      scheduleNext();
    };
    const periodicPass = () => {
      timer2 = 0;
      if (!hooked() || document.hidden) return;
      if (isScrolling()) {
        afterScroll(() => {
          if (!hooked() || document.hidden) return;
          pass();
          scheduleNext();
        });
        return;
      }
      pass();
      quietPasses += 1;
      scheduleNext();
    };
    scheduleNext();
    onLayoutChange(() => {
      if (hooked() && !document.hidden) {
        pass();
        restartFast();
      }
    });
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) {
        stopTimer();
        cancelPending();
        if (markedList && !markedList.isConnected) markList(null);
        wallpapers = wallpapers.filter((el) => {
          if (el.isConnected) return true;
          el.removeAttribute(WALLPAPER_ATTR);
          return false;
        });
        return;
      }
      if (hooked()) {
        pass();
        restartFast();
      }
    });
    document.addEventListener(
      "click",
      () => {
        if (!hooked() || document.hidden) return;
        if (clickShortTimer) clearTimeout(clickShortTimer);
        if (clickLongTimer) clearTimeout(clickLongTimer);
        restartFast();
        clickShortTimer = setTimeout(() => {
          clickShortTimer = 0;
          pass();
        }, 60);
        clickLongTimer = setTimeout(() => {
          clickLongTimer = 0;
          pass();
        }, 400);
      },
      { capture: true, passive: true }
    );
    document.addEventListener(
      "input",
      (event) => {
        if (typed || !hooked() || document.hidden || !(event.target instanceof Element)) return;
        const composer2 = event.target.closest(`[${UI_ATTR}="composer"]`);
        if (!composer2) return;
        typed = requestAnimationFrame(() => {
          typed = 0;
          if (!hooked() || document.hidden || !composer2.isConnected) return;
          const marks = /* @__PURE__ */ new Map();
          composerMarks(composer2, marks);
          applyMarks(marks, composer2.querySelectorAll(`[${UI_ATTR}]`));
        });
      },
      { capture: true, passive: true }
    );
    new MutationObserver(() => {
      if (hooked()) {
        pass();
        restartFast();
      } else {
        stopTimer();
        clear();
      }
    }).observe(root, {
      attributes: true,
      attributeFilter: [HOOKS_ATTR]
    });
  }

  // inject/src/messenger/features/list-row-marks.ts
  var HOOKS_ATTR2 = "data-chatpane-theme-hooks";
  var LIST_ATTR2 = "data-chatpane-list";
  var COUNT_ATTR = "data-chatpane-unread-count";
  var TIME_VAR = "--chatpane-row-time";
  var ROW = '[role="row"]';
  var READ_WAIT_MS = 150;
  var RETRY_MS = 3e3;
  var RETRIES = 3;
  var KEEP = 500;
  function initListRowMarks() {
    whenMessengerReady(startListRowMarks);
  }
  function startListRowMarks() {
    const root = document.documentElement;
    const hooked = () => root.hasAttribute(HOOKS_ATTR2);
    const states = /* @__PURE__ */ new Map();
    const shown = /* @__PURE__ */ new Set();
    let unwatchThreads = null;
    let watchingThreads = false;
    let watchFailures = 0;
    let generation2 = 0;
    const pending = /* @__PURE__ */ new Set();
    const touched = /* @__PURE__ */ new Set();
    const marked = /* @__PURE__ */ new Set();
    let list = null;
    let fresh = false;
    let frame = 0;
    let readTimer = 0;
    let midnightTimer = 0;
    let reading = false;
    let failures2 = 0;
    const apply2 = (row, state3, now) => {
      const count = state3 ? unreadLabel(state3.unread) : null;
      const time = state3?.activity ? JSON.stringify(rowTime(state3.activity, now, formatLocale(), timeOfDay)) : null;
      if (count === null) row.removeAttribute(COUNT_ATTR);
      else if (row.getAttribute(COUNT_ATTR) !== count) row.setAttribute(COUNT_ATTR, count);
      if (time === null) row.style.removeProperty(TIME_VAR);
      else if (row.style.getPropertyValue(TIME_VAR) !== time) row.style.setProperty(TIME_VAR, time);
      if (count !== null || time !== null) marked.add(row);
      else marked.delete(row);
    };
    const read = () => {
      readTimer = 0;
      const load = pageRequire();
      if (reading || !pending.size || !hooked() || !load) return;
      const ids = [...pending];
      pending.clear();
      reading = true;
      readRowStates(ids, load, accountId(document.cookie)).then((found) => {
        if (!found) {
          if (++failures2 < RETRIES) {
            for (const id of ids) pending.add(id);
            readTimer = setTimeout(read, RETRY_MS);
          }
          return;
        }
        failures2 = 0;
        for (const id of ids) {
          states.delete(id);
          states.set(id, found.get(id) ?? null);
        }
        while (states.size > KEEP) states.delete(states.keys().next().value);
        schedule2();
      }).catch(() => {
      }).finally(() => {
        reading = false;
        if (pending.size && !readTimer) readTimer = setTimeout(read, READ_WAIT_MS);
      });
    };
    const mark = () => {
      frame = 0;
      if (!hooked() || !list?.isConnected) return;
      const now = Date.now();
      const seen = /* @__PURE__ */ new Set();
      shown.clear();
      for (const link of list.querySelectorAll('a[href*="/t/"]')) {
        const id = threadIdFromHref(link.getAttribute("href"));
        const row = link.closest(ROW) ?? link;
        if (!id || seen.has(row) || !list.contains(row)) continue;
        seen.add(row);
        shown.add(id);
        apply2(row, states.get(id) ?? void 0, now);
        if (!states.has(id) || touched.has(row) || fresh) pending.add(id);
      }
      touched.clear();
      fresh = false;
      for (const row of marked) if (!seen.has(row)) apply2(row, void 0, now);
      if (pending.size && !readTimer) readTimer = setTimeout(read, READ_WAIT_MS);
      const load = pageRequire();
      if (!watchingThreads && load && watchFailures < RETRIES) {
        watchingThreads = true;
        const started2 = generation2;
        watchThreads(
          load,
          (id) => {
            if (!shown.has(id) || !hooked()) return;
            pending.add(id);
            if (!readTimer) readTimer = setTimeout(read, READ_WAIT_MS);
          },
          () => started2 === generation2
        ).then((off) => {
          if (started2 !== generation2) off?.();
          else if (off) unwatchThreads = off;
          else {
            watchFailures++;
            watchingThreads = false;
          }
        });
      }
      if (marked.size && !midnightTimer)
        midnightTimer = setTimeout(() => {
          midnightTimer = 0;
          schedule2();
        }, untilMidnight(now) + 1e3);
    };
    const schedule2 = () => {
      if (!frame && hooked()) frame = requestAnimationFrame(mark);
    };
    const observer = new MutationObserver((records) => {
      if (document.hidden) {
        touched.clear();
        fresh = true;
        schedule2();
        return;
      }
      for (const record5 of records) {
        const target = record5.target instanceof Element ? record5.target : record5.target.parentElement;
        const row = target?.closest(ROW);
        if (row) touched.add(row);
        for (const node of record5.addedNodes) {
          if (!(node instanceof Element)) continue;
          if (node.matches(ROW)) touched.add(node);
          for (const inner of node.querySelectorAll(ROW)) touched.add(inner);
        }
      }
      schedule2();
    });
    const watch2 = () => {
      const next = hooked() ? document.querySelector(`[${LIST_ATTR2}]`) : null;
      if (next === list) return;
      observer.disconnect();
      list = next;
      if (!list) return;
      fresh = true;
      observer.observe(list, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
        attributeFilter: ["href"]
      });
      schedule2();
    };
    const clear = () => {
      observer.disconnect();
      list = null;
      const now = Date.now();
      for (const row of marked) apply2(row, void 0, now);
      states.clear();
      shown.clear();
      pending.clear();
      unwatchThreads?.();
      unwatchThreads = null;
      watchingThreads = false;
      watchFailures = 0;
      generation2++;
      touched.clear();
      clearTimeout(readTimer);
      clearTimeout(midnightTimer);
      readTimer = 0;
      midnightTimer = 0;
    };
    const sync2 = () => hooked() ? watch2() : clear();
    new MutationObserver(sync2).observe(root, { attributes: true, attributeFilter: [HOOKS_ATTR2] });
    document.addEventListener(LIST_CHANGED_EVENT, sync2);
    if (hooked()) watch2();
  }

  // inject/src/messenger/features/login-tidy.ts
  var HIDE = "data-chatpane-hide";
  var COL = "data-chatpane-login-col";
  var ANC = "data-chatpane-login-anc";
  var FORM = "data-chatpane-login-form";
  var CARD = "data-chatpane-login-card";
  var LIGHT_BG = "data-chatpane-login-light-bg";
  var REQUIRED = "data-chatpane-login-required";
  var FOOTER = "data-chatpane-login-footer";
  var FOOTER_KEEP = "data-chatpane-login-footer-keep";
  var FOOTER_LINKS = "data-chatpane-login-footer-links";
  var LANGUAGES = "data-chatpane-login-languages";
  var LANGUAGE_LINK = "data-chatpane-login-language-link";
  var LOGO = "data-chatpane-login-logo";
  var LOGIN_REDIRECT = "chatpane:login-redirect";
  var LOADING = "data-chatpane-login-loading";
  var LOADER_LIMIT_MS = 15e3;
  function returnToMessengerAfterLogin() {
    if (!onFacebookHost()) return "idle";
    const signedIn = /(?:^|;\s*)c_user=[^;]+/.test(document.cookie);
    const hasLoginFields = !!document.querySelector('input[name="email"], input[type="password"]');
    try {
      const messengerReady = /^\/messages(?:\/|$)/.test(location.pathname) && document.readyState === "complete" && document.querySelector('[role="navigation"] [role="grid"]');
      if (!signedIn || hasLoginFields || messengerReady) {
        sessionStorage.removeItem(LOGIN_REDIRECT);
        return messengerReady ? "settled" : "idle";
      }
      if (["/", "/home.php"].includes(location.pathname) && document.querySelector('[role="dialog"], [role="alertdialog"], [aria-modal="true"], form')) {
        sessionStorage.removeItem(LOGIN_REDIRECT);
        return "idle";
      }
      if (sessionStorage.getItem(LOGIN_REDIRECT)) {
        return ["/", "/home.php"].includes(location.pathname) ? "settled" : "pending";
      }
      if (document.readyState !== "complete" || !["/", "/home.php"].includes(location.pathname) || !document.querySelector('[role="feed"], [data-pagelet^="FeedUnit_"]') || document.querySelector('[role="dialog"], [role="alertdialog"], [aria-modal="true"], form'))
        return "idle";
      sessionStorage.setItem(LOGIN_REDIRECT, "1");
    } catch {
      return "settled";
    }
    location.replace("https://www.facebook.com/messages");
    return "settled";
  }
  function pageFonts() {
    const fonts = /* @__PURE__ */ new Set();
    for (const el of document.body?.querySelectorAll("*") ?? []) {
      if (fonts.size >= 8) break;
      if (![...el.childNodes].some(
        (node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim()
      ))
        continue;
      const style = getComputedStyle(el);
      fonts.add(`${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`);
    }
    return fonts;
  }
  function showLoaderUntilLoginRenders() {
    if (!onFacebookHost() || /(?:^|;\s*)c_user=/.test(document.cookie)) return;
    if (!/^\/(?:login(?:\.php)?\/?)?$/i.test(location.pathname)) return;
    const html = document.documentElement;
    html.setAttribute(LOADING, "");
    const started2 = performance.now();
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      if (performance.now() - started2 < 700) {
        html.removeAttribute(LOADING);
        return;
      }
      html.setAttribute(LOADING, "done");
      setTimeout(() => html.removeAttribute(LOADING), 300);
    };
    setTimeout(finish, LOADER_LIMIT_MS);
    const whenRendered = () => {
      if (done) return;
      if (!document.querySelector('input[name="pass"]')) {
        requestAnimationFrame(whenRendered);
        return;
      }
      Promise.all([...pageFonts()].map((font) => document.fonts.load(font).catch(() => []))).then(() => document.fonts.ready).then(() => requestAnimationFrame(() => requestAnimationFrame(finish)));
    };
    requestAnimationFrame(whenRendered);
  }
  function hasPendingLoginRedirect() {
    try {
      return !!sessionStorage.getItem(LOGIN_REDIRECT);
    } catch {
      return false;
    }
  }
  function initLoginTidy() {
    if (/(?:^|;\s*)c_user=[^;]+/.test(document.cookie) && /^\/messages(?:\/|$)/i.test(location.pathname) && !hasPendingLoginRedirect()) {
      return;
    }
    showLoaderUntilLoginRenders();
    let scheduled = false;
    let tidyObserver = null;
    const prefersDark = () => !!window.matchMedia?.("(prefers-color-scheme: dark)").matches;
    const wantDark = () => {
      const t2 = window.__CHATPANE_SETTINGS__?.theme;
      if (t2 === "dark") return true;
      if (t2 === "light") return false;
      return prefersDark();
    };
    const isRequiredLoginUi = (el) => {
      if (el?.nodeType !== 1) return false;
      if (el === document.documentElement || el === document.body) return false;
      const role = el.getAttribute("role");
      if (role === "dialog" || role === "alertdialog") return true;
      if (el.querySelector?.('[role="dialog"], [role="alertdialog"]')) return true;
      if (findOptionalCookieDeclineButton(el)) return true;
      return hasCookieConsentContext(el);
    };
    const copyLogo = (html) => {
      const logo = document.querySelector('[role="banner"] svg');
      if (!logo) return;
      const color = getComputedStyle(logo).color || "#0866ff";
      if (html.getAttribute(LOGO) === color) return;
      const copy = logo.cloneNode(true);
      copy.setAttribute("xmlns", "http://www.w3.org/2000/svg");
      copy.setAttribute("fill", color);
      copy.removeAttribute("class");
      const data = encodeURIComponent(new XMLSerializer().serializeToString(copy));
      html.style.setProperty("--chatpane-login-logo", `url("data:image/svg+xml,${data}")`);
      html.setAttribute(LOGO, color);
    };
    const restoreRequiredLoginUi = () => {
      for (const el of document.querySelectorAll(`[${HIDE}], [${REQUIRED}]`)) {
        if (isRequiredLoginUi(el)) {
          el.removeAttribute(HIDE);
          el.setAttribute(REQUIRED, "");
        } else {
          el.removeAttribute(REQUIRED);
        }
      }
    };
    const clearFooterMarks = () => {
      document.querySelectorAll(`[${FOOTER}]`).forEach((el) => el.removeAttribute(FOOTER));
      document.querySelectorAll(`[${FOOTER_KEEP}]`).forEach((el) => el.removeAttribute(FOOTER_KEEP));
      document.querySelectorAll(`[${FOOTER_LINKS}]`).forEach((el) => el.removeAttribute(FOOTER_LINKS));
      document.querySelectorAll(`[${LANGUAGES}]`).forEach((el) => el.removeAttribute(LANGUAGES));
      document.querySelectorAll(`[${LANGUAGE_LINK}]`).forEach((el) => el.removeAttribute(LANGUAGE_LINK));
    };
    const linkDescriptor = (link) => ({
      href: link.getAttribute("href") || "",
      text: link.textContent || ""
    });
    const isLanguageLink = (link) => link.hasAttribute(LANGUAGE_LINK) || isLanguageFooterLink(linkDescriptor(link));
    const topLanguageLinks = (links) => {
      return topLanguageLinkIndexes(links.map(linkDescriptor)).map((index) => links[index]);
    };
    const linksOutside = (root, inner) => [...root.querySelectorAll?.("a[href]") || []].filter((link) => !inner.contains(link));
    const isFooterContainer = (el, inner) => {
      if (!el?.querySelector) return false;
      if (el.querySelector("#pageFooter, .localeSelectorList")) return true;
      const links = linksOutside(el, inner);
      return links.length >= 6 && (topLanguageLinks(links).length >= 2 || links.filter(isLanguageLink).length >= 2);
    };
    const commonAncestor = (nodes) => {
      let root = nodes[0];
      while (root && !nodes.every((node) => root.contains(node))) root = root.parentElement;
      return root;
    };
    const keepLanguageStrip = (col, languageLinks) => {
      const languageRoot = commonAncestor(languageLinks);
      if (!languageRoot || languageRoot === document.body || languageRoot.contains(col)) return;
      let footer = languageRoot;
      while (footer.parentElement && footer.parentElement !== document.body && !footer.parentElement.contains(col)) {
        footer = footer.parentElement;
      }
      languageLinks.forEach((link) => link.setAttribute(LANGUAGE_LINK, ""));
      languageRoot.setAttribute(LANGUAGES, "");
      footer.setAttribute(FOOTER, "");
      for (let node = languageRoot; node; node = node.parentElement) {
        node.removeAttribute(HIDE);
        node.removeAttribute(FOOTER_LINKS);
        if (node !== footer && node !== languageRoot) node.setAttribute(FOOTER_KEEP, "");
        if (node === footer) break;
        for (const sibling of node.parentElement?.children || []) {
          if (sibling !== node && !isRequiredLoginUi(sibling)) sibling.setAttribute(FOOTER_LINKS, "");
        }
      }
    };
    const tidyFooter = (col) => {
      clearFooterMarks();
      const allLinks = [...document.querySelectorAll("a[href]")].filter(
        (link) => !col.contains(link)
      );
      const languageLinks = topLanguageLinks(allLinks);
      const languageSet = new Set(languageLinks);
      if (languageLinks.length >= 2) keepLanguageStrip(col, languageLinks);
      const inDialog = (el) => !!el.closest('[role="dialog"], [role="alertdialog"]');
      for (const link of allLinks) {
        if (languageSet.has(link) || link.hasAttribute(LANGUAGE_LINK) || inDialog(link)) continue;
        (link.closest("li") || link).setAttribute(FOOTER_LINKS, "");
      }
      for (const el of document.body.querySelectorAll("div, span")) {
        if (el.contains(col) || col.contains(el) || inDialog(el)) continue;
        if (languageLinks.some((link) => el.contains(link))) continue;
        if (/(\bMeta\s*©|\bMeta\s+\d{4}\b|©\s*\d{4})/i.test(el.textContent || "")) {
          el.setAttribute(FOOTER_LINKS, "");
        }
      }
    };
    function tidy() {
      const loginRecovery = returnToMessengerAfterLogin();
      const html = document.documentElement;
      document.querySelectorAll(`[${LIGHT_BG}]`).forEach((el) => el.removeAttribute(LIGHT_BG));
      if (onFacebookHost() && /^\/(?:auth_platform|checkpoint|two_factor|two_step|authentication|recover|confirmemail|device-based)/i.test(
        location.pathname
      )) {
        html.setAttribute("data-chatpane-authtext", "");
      } else {
        html.removeAttribute("data-chatpane-authtext");
      }
      const pass = document.querySelector('input[name="pass"]');
      const isLogin = onFacebookHost() && !!pass && !!document.querySelector('input[name="email"]');
      if (!isLogin) {
        if (html.hasAttribute("data-chatpane-login")) {
          html.removeAttribute("data-chatpane-login");
          document.querySelectorAll(`[${HIDE}]`).forEach((el) => el.removeAttribute(HIDE));
          document.querySelectorAll(`[${COL}]`).forEach((el) => el.removeAttribute(COL));
          document.querySelectorAll(`[${ANC}]`).forEach((el) => el.removeAttribute(ANC));
          document.querySelectorAll(`[${FORM}]`).forEach((el) => el.removeAttribute(FORM));
          document.querySelectorAll(`[${CARD}]`).forEach((el) => el.removeAttribute(CARD));
          document.querySelectorAll(`[${REQUIRED}]`).forEach((el) => el.removeAttribute(REQUIRED));
          html.removeAttribute(LOGO);
          html.style.removeProperty("--chatpane-login-logo");
          clearFooterMarks();
          html.removeAttribute("data-chatpane-login-dark");
        }
        if (tidyObserver && /\bc_user=/.test(document.cookie) && (loginRecovery === "settled" || loginRecovery === "idle" && !["/", "/home.php"].includes(location.pathname)) && !html.hasAttribute("data-chatpane-authtext") && document.readyState === "complete") {
          tidyObserver.disconnect();
          tidyObserver = null;
          window.removeEventListener("resize", schedule2);
        }
        return;
      }
      html.setAttribute("data-chatpane-login", "");
      html.toggleAttribute("data-chatpane-login-dark", wantDark());
      const form = pass.closest("form");
      if (!form) return;
      document.querySelectorAll(`[${FORM}]`).forEach((el) => {
        if (el !== form) el.removeAttribute(FORM);
      });
      form.setAttribute(FORM, "");
      let card = form;
      for (let i = 0; i < 4 && card.parentElement; i++) {
        const parent = card.parentElement;
        if (parent === document.body || parent.getBoundingClientRect().width >= window.innerWidth * 0.92)
          break;
        if (isFooterContainer(parent, form)) break;
        if (linksOutside(parent, form).length > 4) break;
        card = parent;
      }
      document.querySelectorAll(`[${CARD}]`).forEach((el) => {
        if (el !== card) el.removeAttribute(CARD);
      });
      card.setAttribute(CARD, "");
      let col = card;
      while (col.parentElement && col.parentElement !== document.body && col.parentElement.getBoundingClientRect().width < window.innerWidth * 0.92 && !isFooterContainer(col.parentElement, form) && linksOutside(col.parentElement, form).length <= 4) {
        col = col.parentElement;
      }
      document.querySelectorAll(`[${COL}]`).forEach((el) => {
        if (el !== col) el.removeAttribute(COL);
      });
      document.querySelectorAll(`[${ANC}]`).forEach((el) => el.removeAttribute(ANC));
      for (let node2 = col; node2 && node2 !== document.body; node2 = node2.parentElement) {
        node2.removeAttribute(HIDE);
        node2.removeAttribute(FOOTER_LINKS);
      }
      form.querySelectorAll(`[${HIDE}], [${FOOTER_LINKS}]`).forEach((el) => {
        el.removeAttribute(HIDE);
        el.removeAttribute(FOOTER_LINKS);
      });
      if (!col.hasAttribute(COL)) col.setAttribute(COL, "");
      html.setAttribute("data-chatpane-login-vw", String(Math.round(window.innerWidth)));
      html.setAttribute("data-chatpane-login-vh", String(Math.round(window.innerHeight)));
      html.setAttribute(
        "data-chatpane-login-col-w",
        String(Math.round(col.getBoundingClientRect().width))
      );
      html.setAttribute(
        "data-chatpane-login-card-w",
        String(Math.round(card.getBoundingClientRect().width))
      );
      html.setAttribute(
        "data-chatpane-login-form-w",
        String(Math.round(form.getBoundingClientRect().width))
      );
      restoreRequiredLoginUi();
      tidyFooter(col);
      copyLogo(html);
      let node = col;
      while (node?.parentElement && node !== document.body) {
        for (const sib of node.parentElement.children) {
          if (sib !== node && sib.hasAttribute(FOOTER)) {
            sib.removeAttribute(HIDE);
            continue;
          }
          if (sib !== node && isRequiredLoginUi(sib)) {
            sib.removeAttribute(HIDE);
            sib.setAttribute(REQUIRED, "");
            continue;
          }
          if (sib !== node && !sib.hasAttribute(HIDE) && !sib.hasAttribute(COL)) {
            sib.setAttribute(HIDE, "");
          }
        }
        if (node !== col && !node.hasAttribute(ANC)) node.setAttribute(ANC, "");
        node = node.parentElement;
      }
      if (wantDark()) {
        for (const el of col.querySelectorAll("*")) {
          if (isLightFill(getComputedStyle(el).backgroundColor)) el.setAttribute(LIGHT_BG, "");
        }
      }
    }
    const schedule2 = () => {
      if (scheduled) return;
      scheduled = true;
      requestAnimationFrame(() => {
        scheduled = false;
        try {
          tidy();
        } catch (_) {
        }
      });
    };
    schedule2();
    tidyObserver = new MutationObserver(schedule2);
    tidyObserver.observe(document.documentElement, { childList: true, subtree: true });
    window.addEventListener("chatpane:settings", schedule2);
    window.addEventListener("resize", schedule2);
    window.addEventListener("load", schedule2, { once: true });
    for (const delay of [300, 1200]) setTimeout(schedule2, delay);
    if (window.matchMedia) {
      window.matchMedia("(prefers-color-scheme: dark)").addEventListener?.("change", schedule2);
    }
  }

  // inject/src/messenger/lib/media-autoplay.ts
  var MEDIA_ACTIVATION_GRACE_MS = 1500;
  var VIDEO_EVICT_AFTER_MS = 6e4;
  var VIDEO_RESTORE_MARGIN = "300px 0px";
  function isRestorableVideoSource(src) {
    return typeof src === "string" && /^https?:\/\//i.test(src.trim());
  }
  function isOffscreenPausableVideo(video) {
    return video.muted === true && video.loop === true && video.srcObject == null;
  }
  function isVideoRectVisible(rect, viewportWidth, viewportHeight) {
    return rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.right > 0 && rect.top < viewportHeight && rect.left < viewportWidth;
  }
  function shouldSuppressMediaPlay(enabled3, lastActivationAt, now, graceMs = MEDIA_ACTIVATION_GRACE_MS) {
    if (!enabled3) return false;
    if (!Number.isFinite(lastActivationAt) || !Number.isFinite(now) || !Number.isFinite(graceMs) || graceMs < 0 || lastActivationAt > now) {
      return true;
    }
    return now - lastActivationAt > graceMs;
  }

  // inject/src/messenger/features/media-autoplay.ts
  var VIDEO_SELECTOR = "video";
  function initMediaAutoplay() {
    const on2 = () => window.__CHATPANE_SETTINGS__?.stop_media_autoplay === true;
    let lastActivationAt = Number.NEGATIVE_INFINITY;
    let observer = null;
    let autoPaused = /* @__PURE__ */ new WeakSet();
    const knownIntersection = /* @__PURE__ */ new WeakMap();
    const observedRefByVideo = /* @__PURE__ */ new WeakMap();
    const observedRefs = /* @__PURE__ */ new Set();
    const evictAt = /* @__PURE__ */ new Map();
    const evicted = /* @__PURE__ */ new WeakMap();
    const evictedRefs = /* @__PURE__ */ new Set();
    const awaitingReconnect = /* @__PURE__ */ new WeakSet();
    const reconnectRefs = /* @__PURE__ */ new Set();
    const nearViewport = /* @__PURE__ */ new WeakMap();
    let nearObserver = null;
    let evictTimer;
    let originalPlay = null;
    let patchedPlay = null;
    const noteActivation = (event) => {
      if (event.isTrusted) lastActivationAt = performance.now();
    };
    window.addEventListener("pointerdown", noteActivation, true);
    window.addEventListener("keydown", noteActivation, true);
    const shouldSuppress = () => shouldSuppressMediaPlay(on2(), lastActivationAt, performance.now());
    const ensureNearObserver = () => {
      if (nearObserver || typeof IntersectionObserver !== "function") return nearObserver;
      nearObserver = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            const video = entry.target;
            nearViewport.set(video, entry.isIntersecting);
            if (entry.isIntersecting && !document.hidden) restoreVideo(video);
          }
        },
        { rootMargin: VIDEO_RESTORE_MARGIN, threshold: 0 }
      );
      return nearObserver;
    };
    const scheduleEviction = () => {
      if (evictTimer !== void 0) {
        clearTimeout(evictTimer);
        evictTimer = void 0;
      }
      let next = Number.POSITIVE_INFINITY;
      for (const due of evictAt.values()) {
        if (due < next) next = due;
      }
      if (!Number.isFinite(next)) return;
      const delay = Math.max(0, Math.ceil(next - performance.now()));
      evictTimer = setTimeout(evictDue, delay);
    };
    const forgetVideo = (video) => {
      evictAt.delete(video);
      nearObserver?.unobserve(video);
      nearViewport.delete(video);
      if (evictAt.size === 0 && evictTimer !== void 0) {
        clearTimeout(evictTimer);
        evictTimer = void 0;
      }
    };
    const queueEviction = (video) => {
      if (evicted.has(video)) return;
      const src = video.getAttribute("src");
      if (!isRestorableVideoSource(src) || video.currentSrc !== video.src || video.querySelector("source") || video.closest('[role="dialog"]')) {
        return;
      }
      ensureNearObserver()?.observe(video);
      evictAt.set(video, performance.now() + VIDEO_EVICT_AFTER_MS);
      scheduleEviction();
    };
    const evictVideo = (video) => {
      const src = video.getAttribute("src");
      if (!isRestorableVideoSource(src) || video.currentSrc !== video.src || video.querySelector("source") || video.closest('[role="dialog"]')) {
        return false;
      }
      evicted.set(video, { src, time: video.currentTime, preload: video.getAttribute("preload") });
      evictedRefs.add(new WeakRef(video));
      video.setAttribute("preload", "none");
      video.removeAttribute("src");
      video.load();
      return true;
    };
    const pruneEvictedRefs = () => {
      for (const ref of evictedRefs) {
        const video = ref.deref();
        if (!video || !evicted.has(video)) evictedRefs.delete(ref);
      }
    };
    const pruneReconnectRefs = () => {
      for (const ref of reconnectRefs) {
        const video = ref.deref();
        if (!video || !awaitingReconnect.has(video) || !evicted.has(video)) {
          reconnectRefs.delete(ref);
        }
      }
      if (reconnectRefs.size === 0 && !on2()) stop();
    };
    const watchReconnect = (video) => {
      if (!evicted.has(video)) return;
      awaitingReconnect.add(video);
      reconnectRefs.add(new WeakRef(video));
      nearObserver?.unobserve(video);
      start2();
    };
    function evictDue() {
      evictTimer = void 0;
      const now = performance.now();
      for (const [video, due] of evictAt) {
        if (!video.isConnected || !autoPaused.has(video) || !video.paused) {
          forgetVideo(video);
          continue;
        }
        if (due > now) continue;
        evictAt.delete(video);
        const away = document.hidden || nearViewport.get(video) === false;
        if (!away || !isOffscreenPausableVideo(video) || !evictVideo(video)) forgetVideo(video);
      }
      pruneEvictedRefs();
      scheduleEviction();
    }
    function restoreVideo(video) {
      const stash = evicted.get(video);
      if (!stash) return;
      evicted.delete(video);
      awaitingReconnect.delete(video);
      nearObserver?.unobserve(video);
      if (video.getAttribute("preload") === "none") {
        if (stash.preload === null) video.removeAttribute("preload");
        else video.setAttribute("preload", stash.preload);
      }
      if (video.hasAttribute("src") || video.srcObject != null || video.querySelector("source"))
        return;
      if (stash.time > 0) {
        video.addEventListener(
          "loadedmetadata",
          () => {
            if (video.currentTime === 0 && Number.isFinite(video.duration)) {
              video.currentTime = Math.min(stash.time, video.duration);
            }
          },
          { once: true }
        );
      }
      video.setAttribute("src", stash.src);
    }
    const unobserveVideo = (video) => {
      intersectionObserver?.unobserve(video);
      const ref = observedRefByVideo.get(video);
      if (ref) {
        observedRefs.delete(ref);
        observedRefByVideo.delete(video);
      }
      knownIntersection.delete(video);
      autoPaused.delete(video);
      if (video.isConnected) restoreVideo(video);
      else watchReconnect(video);
      forgetVideo(video);
    };
    const pruneDisconnected = () => {
      for (const ref of observedRefs) {
        const video = ref.deref();
        if (!video) {
          observedRefs.delete(ref);
          continue;
        }
        if (!video.isConnected) {
          unobserveVideo(video);
        }
      }
      pruneEvictedRefs();
      pruneReconnectRefs();
    };
    const pauseForOffscreen = (video) => {
      if (!isOffscreenPausableVideo(video)) {
        unobserveVideo(video);
        return;
      }
      autoPaused.add(video);
      if (!video.paused) video.pause();
      queueEviction(video);
    };
    const resumeAutoPaused = (video) => {
      restoreVideo(video);
      forgetVideo(video);
      if (!autoPaused.has(video)) return;
      autoPaused.delete(video);
      if (document.hidden || !video.isConnected || !isOffscreenPausableVideo(video)) return;
      if (!video.paused) return;
      try {
        const play = video.play === patchedPlay && originalPlay ? originalPlay : video.play;
        void Promise.resolve(play.call(video)).catch(() => {
        });
      } catch (_) {
      }
    };
    const intersectionObserver = typeof IntersectionObserver === "function" ? new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const target = entry.target;
          if (!(target instanceof HTMLVideoElement)) continue;
          if (!target.isConnected) {
            unobserveVideo(target);
            continue;
          }
          if (entry.isIntersecting) {
            knownIntersection.set(target, true);
            if (!document.hidden && autoPaused.has(target)) {
              resumeAutoPaused(target);
            }
          } else {
            knownIntersection.set(target, false);
            if (!isOffscreenPausableVideo(target)) {
              unobserveVideo(target);
            } else if (!target.paused) {
              pauseForOffscreen(target);
            }
          }
        }
      },
      { threshold: 0 }
    ) : null;
    const observeVideo = (video) => {
      if (!intersectionObserver || !video.isConnected || observedRefByVideo.has(video)) return;
      const ref = new WeakRef(video);
      observedRefByVideo.set(video, ref);
      observedRefs.add(ref);
      intersectionObserver.observe(video);
    };
    const restoreReconnected = (video) => {
      if (!video.isConnected || !awaitingReconnect.has(video)) return;
      if (on2()) {
        video.autoplay = false;
        video.removeAttribute("autoplay");
      }
      restoreVideo(video);
    };
    const suppress = (video, force = false) => {
      restoreReconnected(video);
      if (!on2() || !force && !shouldSuppress()) return;
      autoPaused.delete(video);
      video.autoplay = false;
      video.removeAttribute("autoplay");
      if (video.isConnected) restoreVideo(video);
      else watchReconnect(video);
      forgetVideo(video);
      if (!video.paused) video.pause();
    };
    const scan = (root, force = false) => {
      if (!on2() && reconnectRefs.size === 0) return;
      if (root.nodeType === Node.ELEMENT_NODE) {
        const element2 = root;
        if (element2.matches(VIDEO_SELECTOR)) suppress(element2, force);
        element2.querySelectorAll(VIDEO_SELECTOR).forEach((video) => suppress(video, force));
      } else if (root === document) {
        document.querySelectorAll(VIDEO_SELECTOR).forEach((video) => suppress(video, force));
      }
    };
    try {
      originalPlay = HTMLMediaElement.prototype.play;
      const nativePlay = originalPlay;
      patchedPlay = function() {
        if (this instanceof HTMLVideoElement) {
          restoreVideo(this);
          if (shouldSuppress()) {
            autoPaused.delete(this);
            this.autoplay = false;
            this.removeAttribute("autoplay");
            this.pause();
            diag("media.autoplay", "automatic video or GIF playback suppressed");
            return Promise.resolve();
          }
          if (isOffscreenPausableVideo(this)) {
            pruneDisconnected();
            observeVideo(this);
            if (document.hidden || knownIntersection.get(this) === false) {
              pauseForOffscreen(this);
              return Promise.resolve();
            }
            autoPaused.delete(this);
          }
        }
        return nativePlay.call(this);
      };
      HTMLMediaElement.prototype.play = patchedPlay;
    } catch (_) {
      diag("media.autoplay.patch", "could not install media playback guard");
    }
    document.addEventListener(
      "play",
      (event) => {
        const target = event.target;
        if (!(target instanceof HTMLVideoElement) || target.paused || !isOffscreenPausableVideo(target))
          return;
        pruneDisconnected();
        observeVideo(target);
        if (document.hidden || knownIntersection.get(target) === false) {
          pauseForOffscreen(target);
        } else {
          autoPaused.delete(target);
        }
      },
      true
    );
    document.addEventListener("visibilitychange", () => {
      pruneDisconnected();
      const videos = document.querySelectorAll(VIDEO_SELECTOR);
      if (document.hidden) {
        for (const video of videos) {
          if (!isOffscreenPausableVideo(video) || video.paused) continue;
          observeVideo(video);
          pauseForOffscreen(video);
        }
        return;
      }
      for (const ref of evictedRefs) {
        const video = ref.deref();
        if (!video || !evicted.has(video)) {
          evictedRefs.delete(ref);
          continue;
        }
        if (!video.isConnected) {
          watchReconnect(video);
          continue;
        }
        if (nearViewport.get(video) !== false) restoreVideo(video);
      }
      for (const video of videos) {
        restoreReconnected(video);
        if (!autoPaused.has(video)) continue;
        if (!isOffscreenPausableVideo(video)) {
          autoPaused.delete(video);
          unobserveVideo(video);
          continue;
        }
        const visible = knownIntersection.get(video) ?? isVideoRectVisible(video.getBoundingClientRect(), window.innerWidth, window.innerHeight);
        if (visible) resumeAutoPaused(video);
      }
    });
    const start2 = () => {
      if (observer) return;
      observer = new MutationObserver((mutations) => {
        for (const mutation of mutations) {
          for (const node of mutation.addedNodes) scan(node);
        }
        pruneReconnectRefs();
      });
      observer.observe(document, { childList: true, subtree: true });
    };
    const stop = () => {
      observer?.disconnect();
      observer = null;
    };
    let enabled3 = false;
    const apply2 = () => {
      if (on2()) {
        start2();
        if (!enabled3) {
          autoPaused = /* @__PURE__ */ new WeakSet();
          for (const ref of evictedRefs) {
            const video = ref.deref();
            if (!video || !evicted.has(video)) {
              evictedRefs.delete(ref);
              continue;
            }
            if (video.isConnected) {
              video.autoplay = false;
              video.removeAttribute("autoplay");
              restoreVideo(video);
            } else {
              watchReconnect(video);
            }
          }
          for (const video of [...evictAt.keys()]) forgetVideo(video);
          scan(document, true);
        }
      } else {
        pruneReconnectRefs();
      }
      enabled3 = on2();
    };
    apply2();
    for (const video of document.querySelectorAll(VIDEO_SELECTOR)) {
      if (isOffscreenPausableVideo(video) && !video.paused) {
        observeVideo(video);
        if (document.hidden) pauseForOffscreen(video);
      }
    }
    window.addEventListener("chatpane:settings", apply2);
  }

  // inject/src/messenger/lib/media-permissions.ts
  function requestedMediaDevices(constraints) {
    const devices = [];
    if (constraints?.video) devices.push("camera");
    if (constraints?.audio) devices.push("microphone");
    return devices;
  }
  function forDevices(devices, text2) {
    const camera = devices.includes("camera");
    if (camera && devices.includes("microphone")) return text2.both;
    return camera ? text2.camera : text2.microphone;
  }
  function captureFailure(error) {
    const name = error && typeof error === "object" && "name" in error ? error.name : void 0;
    switch (name) {
      case "NotAllowedError":
      case "PermissionDeniedError":
        return "denied";
      case "NotFoundError":
      case "DevicesNotFoundError":
        return "missing";
      case "NotReadableError":
      case "TrackStartError":
        return "unavailable";
      case "OverconstrainedError":
        return "constraints";
      default:
        return "other";
    }
  }
  function mediaPrivacyGuidance(platform) {
    switch (platform) {
      case "macos":
        return t("page.media.guidance.macos");
      case "windows":
        return t("page.media.guidance.windows");
      case "linux":
        return t("page.media.guidance.linux");
    }
  }
  function captureFailureMessage(failure, devices) {
    switch (failure) {
      case "denied":
        return forDevices(devices, {
          camera: t("page.media.denied.camera"),
          microphone: t("page.media.denied.microphone"),
          both: t("page.media.denied.both")
        });
      case "missing":
        return forDevices(devices, {
          camera: t("page.media.missing.camera"),
          microphone: t("page.media.missing.microphone"),
          both: t("page.media.missing.both")
        });
      case "unavailable":
        return forDevices(devices, {
          camera: t("page.media.unavailable.camera"),
          microphone: t("page.media.unavailable.microphone"),
          both: t("page.media.unavailable.both")
        });
      case "constraints":
        return forDevices(devices, {
          camera: t("page.media.constraints.camera"),
          microphone: t("page.media.constraints.microphone"),
          both: t("page.media.constraints.both")
        });
      case "other":
        return forDevices(devices, {
          camera: t("page.media.other.camera"),
          microphone: t("page.media.other.microphone"),
          both: t("page.media.other.both")
        });
    }
  }
  function canActivateMediaPrivacy(isTrusted, isActive) {
    return isTrusted && isActive === true;
  }

  // inject/src/messenger/lib/media-tracks.ts
  var LiveMediaTrackCounter = class {
    constructor(onChange) {
      __publicField(this, "onChange", onChange);
      __publicField(this, "tracked", /* @__PURE__ */ new WeakSet());
      __publicField(this, "live", 0);
    }
    add(track2) {
      if (this.tracked.has(track2) || track2.readyState === "ended") return;
      this.tracked.add(track2);
      let active = true;
      const finish = () => {
        if (!active) return;
        active = false;
        this.live = Math.max(0, this.live - 1);
        this.onChange(this.live > 0);
      };
      this.live += 1;
      this.onChange(true);
      track2.addEventListener("ended", finish, { once: true });
      const originalStop = track2.stop.bind(track2);
      track2.stop = () => {
        try {
          originalStop();
        } finally {
          finish();
        }
      };
    }
    count() {
      return this.live;
    }
  };

  // inject/src/messenger/features/media-permission-card.ts
  var icons = {
    camera: '<rect x="3" y="6" width="12" height="12" rx="3"/><path d="m15 10 6-3v10l-6-3"/>',
    microphone: '<rect x="9" y="3" width="6" height="12" rx="3"/><path d="M6 10v2a6 6 0 0 0 12 0v-2M12 18v3m-3 0h6"/>'
  };
  function showMediaPermissionCard(failures2, dismiss, recovered) {
    const devices = [...failures2.keys()];
    const permissionOnly = [...failures2.values()].every((failure2) => failure2 === "denied");
    const hasDenial = [...failures2.values()].includes("denied");
    const failure = hasDenial ? "denied" : failures2.values().next().value ?? "other";
    const failureGroups = /* @__PURE__ */ new Map();
    for (const [device, reason] of failures2)
      failureGroups.set(reason, [...failureGroups.get(reason) ?? [], device]);
    const failureDescription = [...failureGroups].map(([reason, group]) => captureFailureMessage(reason, group)).join(" ");
    const platform = chatpaneMediaPlatform;
    const host = document.createElement("div");
    host.id = "chatpane-media-permission-banner";
    Object.assign(host, language());
    const root = host.attachShadow({ mode: "closed" });
    root.innerHTML = `<style>
    :host { all: initial; position: fixed; bottom: 68px; right: 20px; z-index: 2147483646;
      width: 380px; max-width: calc(100vw - 32px); color-scheme: light dark;
      --surface: #fff; --text: #1c1e21; --muted: #65676b; --border: #d8dbe1;
      --icon: #eef0f3; --amber: #845709; --green: #237644; --focus: #0866ff; }
    @media (prefers-color-scheme: dark) { :host { --surface: #303133; --text: #e4e6eb;
      --muted: #b0b3b8; --border: #4b4d53; --icon: #414347; --amber: #ecc47c; --green: #86d6a4; --focus: #83b2ff; } }
    :host([data-theme="dark"]) { --surface: #303133; --text: #e4e6eb; --muted: #b0b3b8;
      --border: #4b4d53; --icon: #414347; --amber: #ecc47c; --green: #86d6a4; --focus: #83b2ff; }
    :host([data-theme="light"]) { --surface: #fff; --text: #1c1e21; --muted: #65676b;
      --border: #d8dbe1; --icon: #eef0f3; --amber: #845709; --green: #237644; --focus: #0866ff; }
    * { box-sizing: border-box; } section { padding: 16px; border: 1px solid var(--border);
      border-radius: 12px; background: var(--surface); color: var(--text);
      box-shadow: 0 12px 30px #0004; font: 12px/1.5 system-ui, sans-serif;
      max-height: calc(100vh - 100px); overflow-y: auto; }
    h2 { margin: 0 0 5px; font-size: 15px; line-height: 1.4; } p { margin: 0; color: var(--muted); }
    header { display: flex; gap: 10px; align-items: center; margin-bottom: 14px; }
    .header-icon { color: var(--amber); }
    .device { display: flex; align-items: center; gap: 10px;
      padding: 12px 0; border-top: 1px solid var(--border); }
    .icon { width: 30px; height: 30px; flex-shrink: 0; background: var(--icon); border-radius: 8px;
      display: grid; place-items: center; } svg { width: 17px; height: 17px; fill: none;
      stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
    .info { flex: 1; min-width: 0; } strong { display: block; font-weight: 600; }
    .status { font-size: 11px; color: var(--muted); } .status[data-tone="warning"] { color: var(--amber); }
    .status[data-tone="good"], .check { color: var(--green); } .check { font-size: 18px; padding: 0 8px; }
    button { border: 0; border-radius: 6px; padding: 7px 10px; background: #0866ff; color: white;
      font: 600 11px/1.5 system-ui, sans-serif; cursor: pointer; flex-shrink: 0; }
    button:focus-visible { outline: 2px solid var(--focus); outline-offset: 3px; }
    button:disabled { opacity: .6; cursor: wait; } [hidden] { display: none !important; }
    footer { display: flex; justify-content: space-between; gap: 10px; align-items: center;
      border-top: 1px solid var(--border); padding-top: 10px; font-size: 10px; color: var(--muted); }
    footer button { color: var(--focus); background: transparent; padding-block: 5px; padding-inline: 8px 0; font-weight: 500; }
    .guidance { margin: 0 0 12px; font-size: 11px; }
  </style><section>
    <header><span class="icon header-icon" aria-hidden="true"><svg viewBox="0 0 24 24">${icons[devices.includes("camera") ? "camera" : "microphone"]}</svg></span>
      <div><h2 role="alert"></h2><p class="description"></p></div></header>
    <div class="devices"></div><p class="guidance"></p>
    <footer><span></span><button type="button"></button></footer>
  </section>`;
    root.querySelector("section").setAttribute("aria-label", t("page.media.card_label"));
    root.querySelector("footer button").textContent = t("page.media.dismiss");
    const title = root.querySelector("h2");
    const description = root.querySelector(".description");
    const guidance = root.querySelector(".guidance");
    const footer = root.querySelector("footer span");
    let disposed = false;
    let pending = false;
    let snapshot = { camera: "unknown", microphone: "unknown" };
    let confirmation;
    let actionError = "";
    const rows = ["camera", "microphone"].map((device) => {
      const row = document.createElement("div");
      row.className = "device";
      row.innerHTML = `<span class="icon" aria-hidden="true"><svg viewBox="0 0 24 24">${icons[device]}</svg></span>
      <div class="info"><strong></strong><span class="status"></span></div>
      <span class="check" aria-hidden="true" hidden>✓</span><button type="button" hidden></button>`;
      row.querySelector("strong").textContent = device === "camera" ? t("page.media.camera") : t("page.media.microphone");
      root.querySelector(".devices").append(row);
      const button = row.querySelector("button");
      button.addEventListener("click", async (event) => {
        if (!canActivateMediaPrivacy(event.isTrusted, navigator.userActivation?.isActive) || pending)
          return;
        const state3 = snapshot[device];
        pending = true;
        actionError = "";
        render();
        try {
          if (state3 === "not-determined" && platform === "macos") {
            accept(await chatpaneMediaPermissionStatus(device));
          } else {
            await chatpaneOpenMediaPrivacy(device);
          }
        } catch {
          actionError = t("page.media.action_failed", { guidance: mediaPrivacyGuidance(platform) });
        } finally {
          pending = false;
          if (!disposed) {
            render();
            void refresh();
          }
        }
      });
      return {
        device,
        button,
        status: row.querySelector(".status"),
        check: row.querySelector(".check")
      };
    });
    const render = () => {
      const blocked = devices.filter((device) => snapshot[device] === "denied");
      const restricted = devices.some((device) => snapshot[device] === "restricted");
      title.textContent = confirmation ? t("page.media.access_updated") : failure === "denied" ? blocked.length === 1 ? blocked[0] === "camera" ? t("page.media.blocked.camera") : t("page.media.blocked.microphone") : t("page.media.needs_attention") : t("page.media.call_failed");
      description.textContent = confirmation ? t("page.media.try_again") : permissionOnly && blocked.length ? forDevices(blocked, {
        camera: t("page.media.allow.camera"),
        microphone: t("page.media.allow.microphone"),
        both: t("page.media.allow.both")
      }) : failureDescription;
      guidance.textContent = actionError || (failure === "denied" && !confirmation ? restricted ? t("page.media.restricted_guidance") : devices.every((device) => snapshot[device] === "allowed") ? t("page.media.macos_allows") : mediaPrivacyGuidance(platform) : "");
      guidance.hidden = !guidance.textContent;
      for (const { device, button, status, check } of rows) {
        const state3 = snapshot[device];
        status.textContent = state3 === "allowed" ? t("page.media.status.allowed") : state3 === "denied" ? t("page.media.status.denied") : state3 === "restricted" ? t("page.media.status.restricted") : state3 === "not-determined" ? t("page.media.status.not_determined") : t("page.media.status.unknown");
        status.dataset.tone = state3 === "allowed" ? "good" : state3 === "denied" || state3 === "restricted" ? "warning" : "neutral";
        check.hidden = state3 !== "allowed";
        const allow = state3 === "not-determined" && platform === "macos" && failures2.get(device) === "denied" && devices.includes(device);
        const settings = state3 === "denied" && failures2.get(device) === "denied" || state3 === "unknown" && failures2.get(device) === "denied" && devices.includes(device) && platform !== "linux";
        button.hidden = !allow && !settings;
        button.textContent = allow ? t("page.media.allow_access") : t("page.media.open_settings");
        const camera = device === "camera";
        button.setAttribute(
          "aria-label",
          allow ? camera ? t("page.media.allow_access_to.camera") : t("page.media.allow_access_to.microphone") : camera ? t("page.media.open_settings_for.camera") : t("page.media.open_settings_for.microphone")
        );
        button.disabled = pending;
      }
      footer.textContent = pending ? t("page.media.checking") : platform === "macos" ? t("page.media.rechecks") : t("page.media.status_unavailable");
    };
    const accept = (next) => {
      if (disposed) return;
      const changed = devices.some(
        (device) => snapshot[device] === "denied" || snapshot[device] === "not-determined"
      );
      snapshot = next;
      if (!devices.every((device) => next[device] === "allowed")) {
        clearTimeout(confirmation);
        confirmation = void 0;
      }
      if (changed && devices.every((device) => next[device] === "allowed") && permissionOnly) {
        clearTimeout(confirmation);
        confirmation = setTimeout(recovered, 5e3);
      }
    };
    const refresh = async () => {
      if (disposed || pending || platform !== "macos" || document.visibilityState === "hidden")
        return;
      pending = true;
      render();
      try {
        accept(await chatpaneMediaPermissionStatus());
      } catch {
        accept({ camera: "unknown", microphone: "unknown" });
      } finally {
        pending = false;
        if (!disposed) render();
      }
    };
    const theme = () => {
      host.dataset.theme = window.__CHATPANE_SETTINGS__?.theme ?? "system";
    };
    const onFocus = () => {
      void refresh();
    };
    root.querySelector("footer button").addEventListener("click", dismiss);
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    window.addEventListener("chatpane:settings", theme);
    theme();
    render();
    (document.body ?? document.documentElement).append(host);
    void refresh();
    return () => {
      disposed = true;
      clearTimeout(confirmation);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
      window.removeEventListener("chatpane:settings", theme);
      host.remove();
    };
  }

  // inject/src/messenger/features/media-permissions.ts
  function initMediaPermissionWarning() {
    const md = navigator.mediaDevices;
    if (!md?.getUserMedia) return;
    const original = md.getUserMedia.bind(md);
    let removeCard;
    const failures2 = /* @__PURE__ */ new Map();
    let requestSerial = 0;
    let clearedThrough = 0;
    const remove = () => {
      removeCard?.();
      removeCard = void 0;
    };
    const hide = () => {
      remove();
      failures2.clear();
    };
    const dismissWarning = () => {
      clearedThrough = requestSerial;
      hide();
    };
    const render = () => {
      remove();
      if (failures2.size)
        removeCard = showMediaPermissionCard(new Map(failures2), dismissWarning, hide);
    };
    const liveTracks = new LiveMediaTrackCounter((inCall) => {
      window.__chatpaneInCall = inCall;
      window.dispatchEvent(new Event("chatpane:protection-change"));
    });
    md.getUserMedia = async (constraints) => {
      const serial = ++requestSerial;
      const devices = requestedMediaDevices(constraints);
      let stream;
      try {
        stream = await original(constraints);
      } catch (error) {
        if (devices.length && serial > clearedThrough) {
          try {
            for (const device of devices) failures2.set(device, captureFailure(error));
            render();
          } catch {
            diag("media-recovery", "could not display call recovery guidance");
          }
        }
        throw error;
      }
      stream.getTracks().forEach((track2) => liveTracks.add(track2));
      for (const device of devices) failures2.delete(device);
      try {
        render();
      } catch {
        diag("media-recovery", "could not update call recovery guidance");
      }
      return stream;
    };
  }

  // inject/src/messenger/lib/message-marks.ts
  var MESSAGE_ROW = '[data-scope="messages_table"]';
  var OWN_COLUMN = ':scope > [role="presentation"]:first-child > [role="presentation"] > [role="none"]';
  var SENDER_PICTURE = '[role="button"] > img[style*="border-radius: 50%"]';
  var REACTION_PILL = '[role="button"] > span > div[role="none"] > div > div > span > img';
  var BUBBLE = '[role="none"] > div:not([role]) > [role="presentation"]';
  function clock2(ms) {
    const at = new Date(ms);
    return `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;
  }
  function messageMarks(rows, context3) {
    const marks = rows.map((row) => ({
      sender: null,
      name: null,
      repeat: false,
      time: null,
      at: null,
      receipt: null,
      newestOwn: false,
      date: row.date,
      reactions: false,
      runStart: false,
      runEnd: false,
      picture: null
    }));
    const who = rows.map(() => null);
    let run2 = [];
    let runSender = null;
    let runs = 0;
    const close = () => {
      let sender = null;
      let own = false;
      let picture = null;
      for (const at of run2) {
        const row = rows[at];
        sender ?? (sender = row.id && context3.sent.get(row.id)?.sender || null);
        own || (own = row.own);
        picture = row.picture ?? picture;
      }
      if (sender !== null && context3.me !== null) own = sender === context3.me;
      const name = own ? context3.meName : (sender !== null ? context3.names.get(sender) : void 0) ?? picture?.name ?? null;
      const unknown = `run ${runs++}`;
      run2.forEach((at, index) => {
        const row = rows[at];
        const sent = row.id ? context3.sent.get(row.id) : void 0;
        who[at] = own ? "me" : sent?.sender ?? sender ?? unknown;
        Object.assign(marks[at], {
          sender: own ? "me" : "them",
          name: name || null,
          time: sent ? clock2(sent.at) : null,
          at: sent?.at ?? null,
          reactions: row.reactions,
          runStart: index === 0,
          runEnd: index === run2.length - 1,
          picture: index === 0 && !own ? picture?.src ?? null : null
        });
      });
      run2 = [];
      runSender = null;
    };
    rows.forEach((row, at) => {
      if (row.date || !row.id) {
        close();
        return;
      }
      const sender = context3.sent.get(row.id)?.sender ?? (row.own ? context3.me : null);
      if (row.heading || sender && runSender && sender !== runSender) close();
      run2.push(at);
      runSender ?? (runSender = sender);
    });
    close();
    rows.forEach((_, at) => {
      marks[at].repeat = at > 0 && who[at] !== null && who[at] === who[at - 1];
    });
    const receipts = context3.receipts;
    const oldestKnown = rows.findIndex((row) => row.id && context3.sent.has(row.id));
    let floor = null;
    let newest = true;
    for (let at = rows.length - 1; receipts && at >= 0; at--) {
      const mark = marks[at];
      if (mark.sender !== "me") continue;
      mark.newestOwn = newest;
      newest = false;
      const id = rows[at].id;
      const sent = id ? context3.sent.get(id) : void 0;
      mark.receipt = sent ? receiptFor(sent, receipts) : id && at < oldestKnown && context3.missing?.has(id) ? floor : null;
      if (RECEIPT_ORDER.indexOf(mark.receipt) > RECEIPT_ORDER.indexOf(floor)) floor = mark.receipt;
    }
    return marks;
  }
  var RECEIPT_ORDER = [null, "sent", "delivered", "read"];
  function receiptFor(sent, receipts) {
    if (sent.state === "sending" || sent.state === "failed" || sent.state === "none") return null;
    if (!receipts.off && sent.at <= receipts.read) return "read";
    if (sent.at <= Math.max(receipts.read, receipts.delivered)) return "delivered";
    return sent.state === "sent" ? "sent" : null;
  }
  function sendState(status) {
    if (status === 1) return "sending";
    if (status === 2 || status === 6) return "sent";
    if (status === 4 || status === 5) return "failed";
    return void 0;
  }
  function chatReceipts(members, me, memberCount, off) {
    const others = members.filter((member) => member.id !== me);
    if (me === null || !others.length) return null;
    if (memberCount !== null && members.length < memberCount) return null;
    return {
      read: Math.min(...others.map((member) => member.read)),
      delivered: Math.min(...others.map((member) => Math.max(member.read, member.delivered))),
      off
    };
  }
  function receiptsOff(chat, account4) {
    if (chat !== 0) return chat !== 2;
    return account4 !== 0 && account4 !== 2;
  }
  function chatKind(threadType, types) {
    if (threadType == null || !types) return null;
    try {
      if (types.isOneToOne?.(threadType) === true) return "direct";
      if (types.isGroup?.(threadType) === true) return "group";
    } catch {
    }
    return null;
  }
  function reactionBoxes(row) {
    const pill = row.querySelector(REACTION_PILL);
    const bubble = row.querySelector(BUBBLE);
    if (!pill || !bubble) return null;
    let box = pill;
    while (box.parentElement && box.parentElement !== row && !box.parentElement.contains(bubble))
      box = box.parentElement;
    const bubbleBox = box.parentElement;
    return bubbleBox && bubbleBox !== row ? { bubbleBox, reactionsBox: box } : null;
  }
  var MESSAGE_FETCH_TIERS = [120, 300, 1e3];
  var SENT_CACHE_LIMIT = 400;
  var TRIES_CACHE_LIMIT = 400;
  var MISSING_CACHE_LIMIT = 400;
  var SENT_WINDOW_HEADROOM = 60;
  function nextFetchTier(limit) {
    for (const tier of MESSAGE_FETCH_TIERS) {
      if (tier > limit) return tier;
    }
    return null;
  }
  function needsDeeperFetch(rows, sent, asked, oldestFetchedAt) {
    if (asked.size === 0) return false;
    let pastFloor = false;
    for (const row of rows) {
      if (!row.id) continue;
      if (asked.has(row.id) && !pastFloor) return true;
      if (oldestFetchedAt !== null) {
        const entry = sent.get(row.id);
        if (entry && entry.at > oldestFetchedAt) pastFloor = true;
      }
    }
    return false;
  }
  function selectFetchLimit(rows, sent, unknownIds, progress, messagesChanged = false) {
    const base = MESSAGE_FETCH_TIERS[0];
    if (progress.hydratedLimit === 0) return base;
    const asked = new Set(unknownIds);
    const olderThanBase = asked.size > 0 && needsDeeperFetch(rows, sent, asked, progress.tier0OldestAt);
    if (olderThanBase) {
      const exhausted = progress.exhaustedLimit !== null && progress.hydratedLimit >= progress.exhaustedLimit;
      if (!exhausted && needsDeeperFetch(rows, sent, asked, progress.hydratedOldestAt)) {
        return nextFetchTier(progress.hydratedLimit) ?? progress.hydratedLimit;
      }
      return progress.hydratedLimit;
    }
    if (messagesChanged && progress.hydratedLimit > base && progress.tier0OldestAt !== null) {
      let anyKnownAboveBase = false;
      for (const row of rows) {
        if (!row.id) continue;
        const entry = sent.get(row.id);
        if (!entry) continue;
        if (entry.at <= progress.tier0OldestAt) return progress.hydratedLimit;
        anyKnownAboveBase = true;
      }
      if (!anyKnownAboveBase && rows.some((row) => row.id !== null)) return progress.hydratedLimit;
    }
    return base;
  }
  function capMap(map, limit, keep2) {
    if (map.size <= limit) return;
    let toDrop = map.size - limit;
    for (const key of map.keys()) {
      if (toDrop <= 0) break;
      if (keep2?.has(key)) continue;
      map.delete(key);
      toDrop--;
    }
  }
  function capSet(set, limit, keep2) {
    if (set.size <= limit) return;
    let toDrop = set.size - limit;
    for (const key of set) {
      if (toDrop <= 0) break;
      if (keep2?.has(key)) continue;
      set.delete(key);
      toDrop--;
    }
  }
  function mergeSentEntries(sent, entries, visible, limit = SENT_CACHE_LIMIT, headroom = SENT_WINDOW_HEADROOM) {
    const maxKeep = Math.max(limit, visible.size);
    let selected = entries;
    if (entries.length > maxKeep) {
      let firstVisible = -1;
      let lastVisible = -1;
      for (let i = 0; i < entries.length; i++) {
        if (visible.has(entries[i][0])) {
          if (firstVisible === -1) firstVisible = i;
          lastVisible = i;
        }
      }
      const chosen = [];
      const picked = /* @__PURE__ */ new Set();
      const addIndex = (i) => {
        if (picked.size >= maxKeep || picked.has(i)) return;
        picked.add(i);
        chosen.push(entries[i]);
      };
      if (firstVisible !== -1) {
        for (let i = firstVisible; i <= lastVisible; i++) {
          if (visible.has(entries[i][0])) addIndex(i);
        }
        const winStart = Math.max(0, firstVisible - headroom);
        const winEnd = Math.min(entries.length - 1, lastVisible + headroom);
        for (let i = winStart; i <= winEnd; i++) addIndex(i);
      }
      for (let i = 0; i < entries.length && picked.size < maxKeep; i++) addIndex(i);
      selected = chosen;
    }
    for (let i = selected.length - 1; i >= 0; i--) {
      const [id, value] = selected[i];
      if (visible.has(id)) continue;
      sent.delete(id);
      sent.set(id, value);
    }
    for (let i = selected.length - 1; i >= 0; i--) {
      const [id, value] = selected[i];
      if (!visible.has(id)) continue;
      sent.delete(id);
      sent.set(id, value);
    }
    capMap(sent, maxKeep, visible);
  }
  function handleFor(username, name) {
    const plain = username && /^[\w.]+$/.test(username) ? username : null;
    const fromName = name?.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, "");
    return (plain ?? fromName)?.slice(0, 24) || null;
  }

  // inject/src/messenger/features/message-marks.ts
  var HOOKS_ATTR3 = "data-chatpane-theme-hooks";
  var HIDE_NAMES = "data-chatpane-hide-names";
  var HIDE_AVATARS = "data-chatpane-hide-avatars";
  var BUBBLE_BOX = "data-chatpane-bubble-box";
  var REACTIONS_BOX = "data-chatpane-reactions-box";
  var KIND_ATTR2 = "data-chatpane-chat-kind";
  var ME_VARS = [
    "--chatpane-me-name",
    "--chatpane-me-picture",
    "--chatpane-me-handle",
    "--chatpane-me-handle-length"
  ];
  var READ_EVERY_MS = 3e3;
  var READ_TRIES = 3;
  var RECEIPTS_WAIT_MS = 250;
  var RECEIPTS_POLL_MS = 1e4;
  var cssString = (text2) => JSON.stringify(text2);
  var receiptLabel = (receipt) => receipt === "read" ? t("page.receipt.read") : receipt === "delivered" ? t("page.receipt.delivered") : t("page.receipt.sent");
  var cssUrl = (url) => `url(${JSON.stringify(url)})`;
  var VAULTED2 = /\d{10}##\d{10}/;
  var NAMES_KEEP = 250;
  var TOOLBAR = '[role="toolbar"]';
  function sameAncestors(node, ancestors2) {
    let current2 = node.parentElement;
    for (let i = 0; i < ancestors2.length; i++) {
      if (current2 !== ancestors2[i]) return false;
      current2 = current2.parentElement;
    }
    return current2 === null;
  }
  var emptyProgress = () => ({
    hydratedLimit: 0,
    tier0OldestAt: null,
    hydratedOldestAt: null,
    exhaustedLimit: null
  });
  function readRowIds(scope) {
    return [...scope.querySelectorAll(MESSAGE_ROW)].map((element2) => ({
      id: element2.getAttribute("data-message-id")
    }));
  }
  function isToolbarNode(node) {
    while (node instanceof Element && !node.matches(MESSAGE_ROW)) {
      if (node.matches(TOOLBAR)) return true;
      if (node.childElementCount !== 1) return false;
      node = node.firstElementChild;
    }
    return false;
  }
  function sameMarks(previous, next) {
    for (const key in next) {
      const field = key;
      if (previous[field] !== next[field]) return false;
    }
    return true;
  }
  function readRow2(element2) {
    const picture = element2.querySelector(SENDER_PICTURE);
    return {
      id: element2.getAttribute("data-message-id"),
      date: Boolean(element2.querySelector('[data-scope="date_break"]')),
      heading: Boolean(element2.querySelector("h4")),
      own: [...element2.children].some((part) => part.querySelector(OWN_COLUMN)),
      picture: picture?.src ? { src: picture.src, name: picture.alt.trim() } : null,
      reactions: Boolean(element2.querySelector(REACTION_PILL))
    };
  }
  function put(element2, name, value) {
    if (value === null) {
      if (element2.hasAttribute(name)) element2.removeAttribute(name);
    } else if (element2.getAttribute(name) !== value) {
      element2.setAttribute(name, value);
    }
  }
  function putVar(element2, name, value) {
    if (value === null) {
      if (element2.style.getPropertyValue(name)) element2.style.removeProperty(name);
    } else if (element2.style.getPropertyValue(name) !== value) {
      element2.style.setProperty(name, value);
    }
  }
  function initMessageMarks() {
    whenMessengerReady(startMessageMarks);
  }
  function startMessageMarks() {
    const root = document.documentElement;
    const hooked = () => root.hasAttribute(HOOKS_ATTR3);
    let log = null;
    let scheduled = false;
    let frame = 0;
    let activeGen = 0;
    let chatGen = 0;
    let thread2 = null;
    const sent = /* @__PURE__ */ new Map();
    const tries = /* @__PURE__ */ new Map();
    const missing = /* @__PURE__ */ new Set();
    let progress = emptyProgress();
    let lastAttemptedLimit = 0;
    let readAt = 0;
    let readRetryTimer = 0;
    let reading = false;
    const names = /* @__PURE__ */ new Map();
    const namesAsked = /* @__PURE__ */ new Set();
    const nameTries = /* @__PURE__ */ new Map();
    const nameRetryPending = /* @__PURE__ */ new Set();
    let nameRetryTimer = 0;
    let me = { id: null, name: null, username: null, picture: null };
    let profileRead = false;
    let readingMe = false;
    let profileTries = 0;
    let profileRetryTimer = 0;
    let kind = null;
    let receipts = null;
    let kindAsked = false;
    let threadRetryTimer = 0;
    let threadRetryPending = false;
    let unwatch = [];
    let receiptsTimer = 0;
    let receiptsPending = false;
    let threadReads = 0;
    let threadReadsInFlight = 0;
    let messageNotices = 0;
    let messagesChanged = false;
    let hadSentBeforeHide = false;
    let rehydratingAfterHide = false;
    const cancelTimer = (id) => {
      if (id) clearTimeout(id);
      return 0;
    };
    const cancelPendingWork = () => {
      scheduled = false;
      if (frame) {
        cancelAnimationFrame(frame);
        frame = 0;
      }
      readRetryTimer = cancelTimer(readRetryTimer);
      nameRetryTimer = cancelTimer(nameRetryTimer);
      nameRetryPending.clear();
      profileRetryTimer = cancelTimer(profileRetryTimer);
      threadRetryTimer = cancelTimer(threadRetryTimer);
    };
    const clearTransientCaches = () => {
      sent.clear();
      tries.clear();
      missing.clear();
      names.clear();
      namesAsked.clear();
      nameTries.clear();
      nameRetryPending.clear();
      progress = emptyProgress();
      lastAttemptedLimit = 0;
      readAt = 0;
      reading = false;
      readingMe = false;
    };
    const contactOf = (load, id) => readMessengerDatabase(
      load,
      ({ db, i64 }) => db.tables.contacts.get(i64.of_string(id))
    );
    const scheduleReadRetry = (wait) => {
      if (readRetryTimer || !hooked() || document.hidden) return;
      readRetryTimer = setTimeout(() => {
        readRetryTimer = 0;
        schedule2();
      }, wait);
    };
    const scheduleNameRetry = (id) => {
      const attempt = (nameTries.get(id) ?? 0) + 1;
      nameTries.set(id, attempt);
      capMap(nameTries, NAMES_KEEP);
      if (attempt >= READ_TRIES) return;
      nameRetryPending.add(id);
      if (nameRetryTimer || !hooked() || document.hidden) return;
      nameRetryTimer = setTimeout(() => {
        nameRetryTimer = 0;
        if (!hooked() || document.hidden) return;
        for (const pendingId of nameRetryPending) namesAsked.delete(pendingId);
        nameRetryPending.clear();
        schedule2();
      }, READ_EVERY_MS);
    };
    const scheduleProfileRetry = () => {
      if (profileRetryTimer || !hooked() || document.hidden || profileRead || profileTries >= READ_TRIES)
        return;
      profileRetryTimer = setTimeout(() => {
        profileRetryTimer = 0;
        if (!hooked() || document.hidden || profileRead) return;
        watch2();
      }, READ_EVERY_MS);
    };
    const readChat = async (id, load, asked, visibleIds, limit) => {
      readRetryTimer = cancelTimer(readRetryTimer);
      reading = true;
      lastAttemptedLimit = Math.max(lastAttemptedLimit, limit);
      readAt = Date.now();
      const notices = messageNotices;
      const readGen = chatGen;
      try {
        const rows = await readMessengerDatabase(
          load,
          async ({ db, i64, load: load2 }) => {
            const q = load2("ReQL");
            const messages = db.tables.messages;
            return q.toArrayAsync(
              q.fromTableDescending(messages).getKeyRange(i64.of_string(id)).take(limit)
            );
          },
          3e3
        );
        if (readGen !== chatGen || thread2 !== id || notices !== messageNotices || !hooked() || document.hidden)
          return;
        if (!Array.isArray(rows)) return;
        const returned = /* @__PURE__ */ new Set();
        const validEntries = [];
        const baseTier = MESSAGE_FETCH_TIERS[0];
        let fetchedOldestAt = null;
        let baseOldestAt = null;
        const typedRows = rows;
        for (let i = 0; i < typedRows.length; i++) {
          const row = typedRows[i];
          const sender = pageId(row.senderId, load);
          const at = messengerMillis(row.timestampMs, load);
          const state3 = row.isAdminMessage === true || row.isUnsent === true ? "none" : sendState(messengerMillis(row.sendStatusV2, load));
          if (typeof row.messageId === "string") returned.add(row.messageId);
          if (typeof row.messageId === "string" && sender && at) {
            validEntries.push([row.messageId, { sender, at, state: state3 }]);
            if (fetchedOldestAt === null || at < fetchedOldestAt) fetchedOldestAt = at;
            if (i < baseTier && (baseOldestAt === null || at < baseOldestAt)) baseOldestAt = at;
          }
        }
        const liveRows = log?.isConnected ? readRowIds(log) : asked.map((mid) => ({ id: mid }));
        const liveVisible = new Set(visibleIds);
        for (const row of liveRows) if (row.id) liveVisible.add(row.id);
        mergeSentEntries(sent, validEntries, liveVisible);
        if (typedRows.length >= baseTier && baseOldestAt !== null) {
          progress.tier0OldestAt = baseOldestAt;
        } else if (typedRows.length < baseTier) {
          progress.tier0OldestAt = null;
        }
        if (limit >= progress.hydratedLimit) {
          progress.hydratedLimit = limit;
          progress.hydratedOldestAt = fetchedOldestAt;
        }
        if (typedRows.length < limit) {
          progress.exhaustedLimit = progress.exhaustedLimit === null ? limit : Math.min(progress.exhaustedLimit, limit);
        } else if (progress.exhaustedLimit !== null && limit >= progress.exhaustedLimit) {
          progress.exhaustedLimit = null;
        }
        const unreturned = asked.filter((message) => !returned.has(message));
        const canEscalate = unreturned.length > 0 && typedRows.length >= limit && nextFetchTier(limit) !== null && needsDeeperFetch(liveRows, sent, new Set(unreturned), fetchedOldestAt);
        if (!canEscalate) {
          for (const message of asked) {
            if (!returned.has(message)) missing.add(message);
            if (!sent.has(message) && (!returned.has(message) || liveVisible.has(message)))
              tries.set(message, (tries.get(message) ?? 0) + 1);
          }
          capSet(missing, MISSING_CACHE_LIMIT, liveVisible);
          capMap(tries, TRIES_CACHE_LIMIT, liveVisible);
        }
        if (!unwatch.length) refreshReceipts(id);
      } finally {
        if (readGen === chatGen) {
          reading = false;
          rehydratingAfterHide = false;
          schedule2();
        }
      }
    };
    const readNames = async (senders, load) => {
      const readGen = activeGen;
      let found = false;
      for (const id of senders) {
        if (readGen !== activeGen || !hooked() || document.hidden) return;
        const contact = await contactOf(load, id);
        if (readGen !== activeGen || !hooked() || document.hidden) return;
        if (contact === null) {
          scheduleNameRetry(id);
          continue;
        }
        nameTries.delete(id);
        const name = contact?.name;
        if (typeof name === "string" && name.trim() && !VAULTED2.test(name)) {
          names.delete(id);
          names.set(id, name.trim());
          capMap(names, NAMES_KEEP);
          found = true;
        }
      }
      if (found && readGen === activeGen && hooked() && !document.hidden) schedule2();
    };
    const readMe = async (load) => {
      const id = accountId(document.cookie);
      if (!id || readingMe || !hooked() || document.hidden) return;
      const readGen = activeGen;
      readingMe = true;
      try {
        const contact = await contactOf(load, id);
        if (readGen !== activeGen || !hooked() || document.hidden) return;
        let name = null;
        try {
          const current2 = load("CurrentUser").getName?.();
          if (typeof current2 === "string" && current2.trim()) name = current2.trim();
        } catch {
        }
        if (!name && typeof contact?.name === "string" && !VAULTED2.test(contact.name))
          name = contact.name;
        let picture = null;
        try {
          const pictureOf = defaultExport(load("getLSMediaContactProfilePictureUrl"));
          const url = contact && typeof pictureOf === "function" ? pictureOf(contact) : null;
          if (typeof url === "string" && url.startsWith("https://")) picture = url;
        } catch {
        }
        const next = {
          id,
          name,
          username: typeof contact?.username === "string" ? contact.username : null,
          picture
        };
        if (contact !== null) {
          profileRead = true;
          profileTries = 0;
        } else {
          profileTries++;
          scheduleProfileRetry();
        }
        if (JSON.stringify(next) === JSON.stringify(me)) return;
        me = next;
        showMe();
        schedule2();
      } finally {
        if (readGen === activeGen) readingMe = false;
      }
    };
    const readThread = async (id, load, attempt = 1) => {
      const reads = ++threadReads;
      const readGen = chatGen;
      threadReadsInFlight++;
      let read;
      try {
        read = await readMessengerDatabase(
          load,
          async ({ db, i64, load: load2 }) => {
            const key = i64.of_string(id);
            const found = await db.tables.threads.get(key);
            if (!found) return null;
            const q = load2("ReQL");
            const tables = db.tables;
            const members = await q.toArrayAsync(
              q.fromTableAscending(tables.participants).getKeyRange(key)
            );
            const int = (value) => messengerMillis(value, load2);
            const setting = (value) => {
              if (value == null) return 0;
              try {
                const number = load2("LSIntEnum").toNumber?.(value);
                if (typeof number === "number" && Number.isInteger(number)) return number;
              } catch {
              }
              return int(value);
            };
            const meKey = me.id ? i64.of_string(me.id) : null;
            let account4 = null;
            try {
              const settings = meKey ? await q.toArrayAsync(
                q.fromTableAscending(tables.messaging_privacy_settings).getKeyRange(meKey)
              ) : [];
              if (settings[0]) account4 = setting(settings[0].readReceiptsDisabled);
              else {
                const page2 = load2("MessengerWebPrivacySettings").read_receipts_disabled;
                account4 = typeof page2 === "number" ? page2 : null;
              }
            } catch {
            }
            if (!unwatch.length && thread2 === id && hooked()) {
              const watchTable = (table, bound, fields, onChange) => {
                try {
                  const off = table.subscribe?.(onChange, { gte: [bound], lte: [bound] }, fields);
                  if (typeof off === "function") unwatch.push(off);
                } catch {
                }
              };
              const receiptsMoved = () => {
                threadReads++;
                refreshReceipts(id);
              };
              const settingChanged = () => {
                withholdRead();
                receiptsMoved();
              };
              watchTable(
                tables.participants,
                key,
                ["readWatermarkTimestampMs", "deliveredWatermarkTimestampMs"],
                receiptsMoved
              );
              watchTable(tables.threads, key, ["readReceiptsDisabledV2"], settingChanged);
              if (meKey)
                watchTable(
                  tables.messaging_privacy_settings,
                  meKey,
                  ["readReceiptsDisabled"],
                  settingChanged
                );
              watchTable(tables.messages, key, ["sendStatusV2", "isUnsent"], (_key, change) => {
                const row = change?.value ?? change?.prevValue;
                if (typeof row?.messageId === "string") {
                  sent.delete(row.messageId);
                  tries.delete(row.messageId);
                  missing.delete(row.messageId);
                }
                messageNotices++;
                messagesChanged = true;
                schedule2();
              });
            }
            const participants = [];
            for (const member of Array.isArray(members) ? members : []) {
              const contact = pageId(member.contactId, load2);
              if (contact)
                participants.push({
                  id: contact,
                  read: int(member.readWatermarkTimestampMs) ?? 0,
                  delivered: int(member.deliveredWatermarkTimestampMs) ?? 0
                });
            }
            return {
              kind: chatKind(found.threadType, load2("LSMessagingThreadTypeUtil")),
              receipts: chatReceipts(
                participants,
                me.id,
                int(found.memberCount),
                receiptsOff(setting(found.readReceiptsDisabledV2), account4)
              )
            };
          },
          3e3
        );
      } finally {
        if (readGen === chatGen) threadReadsInFlight = Math.max(0, threadReadsInFlight - 1);
      }
      if (readGen !== chatGen || thread2 !== id || reads !== threadReads || !hooked() || document.hidden)
        return;
      if (read == null) {
        if (attempt < READ_TRIES) {
          threadRetryTimer = cancelTimer(threadRetryTimer);
          threadRetryTimer = setTimeout(() => {
            threadRetryTimer = 0;
            if (thread2 === id && reads === threadReads && hooked() && !document.hidden)
              readThread(id, load, attempt + 1).catch(() => {
              });
          }, READ_EVERY_MS);
        }
        withholdRead();
        return;
      }
      threadRetryPending = false;
      kind = read.kind;
      showKind();
      if (JSON.stringify(read.receipts) !== JSON.stringify(receipts)) {
        receipts = read.receipts;
        schedule2();
      }
    };
    const withholdRead = () => {
      if (!receipts || receipts.off) return;
      receipts = { ...receipts, off: true };
      schedule2();
    };
    const refreshReceipts = (id, wait = RECEIPTS_WAIT_MS) => {
      if (!hooked() || thread2 !== id) return;
      if (document.hidden) {
        receiptsPending = true;
        return;
      }
      if (receiptsTimer) return;
      receiptsTimer = setTimeout(() => {
        receiptsTimer = 0;
        if (document.hidden) {
          receiptsPending = true;
          return;
        }
        const load = pageRequire();
        if (!load || thread2 !== id || !hooked()) return;
        readThread(id, load).catch(() => {
        }).finally(() => {
          if (unwatch.length || thread2 !== id || !hooked()) return;
          if (document.hidden) {
            receiptsPending = true;
            return;
          }
          messagesChanged = true;
          schedule2();
          refreshReceipts(id, RECEIPTS_POLL_MS);
        });
      }, wait);
    };
    const unwatchThread = () => {
      for (const off of unwatch) {
        try {
          off();
        } catch {
        }
      }
      unwatch = [];
      receiptsTimer = cancelTimer(receiptsTimer);
      threadRetryTimer = cancelTimer(threadRetryTimer);
      threadReadsInFlight = 0;
      receiptsPending = false;
      threadRetryPending = false;
      receipts = null;
      messagesChanged = false;
    };
    const resetThread = (nextId) => {
      chatGen++;
      thread2 = nextId;
      sent.clear();
      tries.clear();
      missing.clear();
      progress = emptyProgress();
      lastAttemptedLimit = 0;
      readAt = 0;
      reading = false;
      rehydratingAfterHide = false;
      hadSentBeforeHide = false;
      readRetryTimer = cancelTimer(readRetryTimer);
      kind = null;
      kindAsked = false;
      unwatchThread();
    };
    const showKind = () => put(root, KIND_ATTR2, hooked() && log?.isConnected && kind ? kind : null);
    const showMe = () => {
      const on2 = hooked();
      const hideNames = root.hasAttribute(HIDE_NAMES);
      const handle = handleFor(me.username, me.name);
      putVar(root, "--chatpane-me-name", on2 && !hideNames && me.name ? cssString(me.name) : null);
      putVar(root, "--chatpane-me-handle", on2 && !hideNames && handle ? cssString(handle) : null);
      putVar(
        root,
        "--chatpane-me-handle-length",
        on2 && !hideNames && handle ? String(handle.length) : null
      );
      putVar(
        root,
        "--chatpane-me-picture",
        on2 && !root.hasAttribute(HIDE_AVATARS) && me.picture ? cssUrl(me.picture) : null
      );
    };
    const marked = /* @__PURE__ */ new Map();
    let elements = null;
    const boxes = /* @__PURE__ */ new WeakMap();
    const markBoxes = (element2, reactions) => {
      const found = reactions ? reactionBoxes(element2) : null;
      const next = found ? [found.bubbleBox, found.reactionsBox] : [];
      for (const box of boxes.get(element2) ?? []) {
        if (box !== found?.bubbleBox) box.removeAttribute(BUBBLE_BOX);
        if (box !== found?.reactionsBox) box.removeAttribute(REACTIONS_BOX);
      }
      if (found) {
        put(found.bubbleBox, BUBBLE_BOX, "");
        put(found.reactionsBox, REACTIONS_BOX, "");
        boxes.set(element2, next);
      } else boxes.delete(element2);
    };
    const apply2 = (element2, marks) => {
      if (!marks) marked.delete(element2);
      const hideNames = root.hasAttribute(HIDE_NAMES);
      const hideAvatars = root.hasAttribute(HIDE_AVATARS);
      put(element2, "data-chatpane-sender", marks?.sender ?? null);
      put(element2, "data-chatpane-sender-name", !hideNames ? marks?.name ?? null : null);
      put(element2, "data-chatpane-sender-repeat", marks?.repeat ? "" : null);
      put(element2, "data-chatpane-time", marks?.time ?? null);
      putVar(element2, "--chatpane-time", marks?.at ? cssString(timeOfDay(marks.at)) : null);
      put(element2, "data-chatpane-date", marks?.date ? "" : null);
      put(element2, "data-chatpane-reactions", marks?.reactions ? "" : null);
      markBoxes(element2, marks?.reactions ?? false);
      put(element2, "data-chatpane-receipt", marks?.receipt ?? null);
      putVar(
        element2,
        "--chatpane-receipt-label",
        marks?.newestOwn && marks.receipt ? cssString(receiptLabel(marks.receipt)) : null
      );
      put(element2, "data-chatpane-run-start", marks?.runStart ? "" : null);
      put(element2, "data-chatpane-run-end", marks?.runEnd ? "" : null);
      putVar(
        element2,
        "--chatpane-sender-picture",
        marks?.picture && !hideAvatars ? cssUrl(marks.picture) : null
      );
      putVar(
        element2,
        "--chatpane-sender-name",
        marks?.runStart && marks.name && !hideNames ? cssString(marks.name) : null
      );
    };
    const clearRows = () => {
      elements = null;
      for (const element2 of marked.keys()) apply2(element2, null);
    };
    const pruneDisconnectedMarked = () => {
      for (const element2 of marked.keys()) if (!element2.isConnected) apply2(element2, null);
    };
    const mark = () => {
      scheduled = false;
      frame = 0;
      if (!hooked() || document.hidden) return;
      pruneDisconnectedMarked();
      if (!log?.isConnected) return clearRows();
      const load = pageRequire();
      const id = threadIdFromHref(location.pathname);
      if (id !== thread2) {
        resetThread(id);
      } else if (rehydratingAfterHide) {
        return;
      }
      showKind();
      me.id ?? (me.id = accountId(document.cookie));
      if (!elements) {
        elements = [...log.querySelectorAll(MESSAGE_ROW)];
        const current2 = new Set(elements);
        for (const element2 of marked.keys()) if (!current2.has(element2)) apply2(element2, null);
      }
      const rows = elements.map((element2) => marked.get(element2)?.row ?? readRow2(element2));
      const marks = messageMarks(rows, {
        me: me.id,
        meName: me.name,
        sent,
        names,
        receipts,
        missing
      });
      elements.forEach((element2, at) => {
        const previous = marked.get(element2);
        const next = marks[at];
        if (previous?.row && sameMarks(previous.marks, next)) return;
        apply2(element2, next);
        marked.set(element2, { row: rows[at], marks: next });
      });
      if (!id || !load) return;
      if (!kindAsked) {
        kindAsked = true;
        readThread(id, load).catch(() => {
        });
      }
      const unknown = rows.filter(
        (row) => row.id && (sent.get(row.id)?.state === "sending" || !sent.has(row.id) && (tries.get(row.id) ?? 0) < READ_TRIES)
      );
      if ((unknown.length || messagesChanged) && !reading) {
        const askedIds = unknown.map((row) => row.id);
        const changed = messagesChanged;
        const limit = selectFetchLimit(rows, sent, askedIds, progress, changed);
        const escalating = limit > progress.hydratedLimit && limit > lastAttemptedLimit;
        const wait = changed || escalating ? 0 : READ_EVERY_MS - (Date.now() - readAt);
        messagesChanged = false;
        if (wait > 0) {
          scheduleReadRetry(wait);
        } else {
          const visibleIds = /* @__PURE__ */ new Set();
          for (const row of rows) if (row.id) visibleIds.add(row.id);
          readChat(id, load, askedIds, visibleIds, limit).catch(() => {
          });
        }
      }
      const senders = /* @__PURE__ */ new Set();
      for (const row of rows) {
        const sender = row.id ? sent.get(row.id)?.sender : void 0;
        if (sender && sender !== me.id && !namesAsked.has(sender)) senders.add(sender);
      }
      for (const sender of senders) namesAsked.add(sender);
      while (namesAsked.size > NAMES_KEEP) {
        const oldest = namesAsked.values().next().value;
        namesAsked.delete(oldest);
        names.delete(oldest);
        nameTries.delete(oldest);
      }
      if (senders.size) readNames([...senders], load).catch(() => {
      });
    };
    const schedule2 = () => {
      if (scheduled || !hooked() || document.hidden) return;
      scheduled = true;
      if (!elements) queueMicrotask(mark);
      else frame = requestAnimationFrame(mark);
    };
    const invalidate = (element2) => {
      const previous = marked.get(element2);
      if (previous) previous.row = null;
    };
    let observingLog = false;
    const observer = new MutationObserver((records) => {
      for (const record5 of records) {
        const target = record5.target;
        if (!(target instanceof Element)) continue;
        if (record5.attributeName === "style" && !(target instanceof HTMLImageElement)) continue;
        if (target.closest(TOOLBAR)) continue;
        if (record5.type === "childList" && [...record5.addedNodes, ...record5.removedNodes].every(isToolbarNode))
          continue;
        const row = target.closest(MESSAGE_ROW);
        if (row) invalidate(row);
        if (record5.attributeName === "data-scope" || !row && record5.type === "childList") {
          elements = null;
          for (const node of record5.addedNodes) {
            if (!(node instanceof HTMLElement)) continue;
            if (node.matches(MESSAGE_ROW)) invalidate(node);
            else {
              for (const child of node.querySelectorAll(MESSAGE_ROW)) invalidate(child);
            }
          }
        } else if (!row) continue;
        schedule2();
      }
    });
    const disconnectLogObserver = () => {
      if (!observingLog) return;
      observer.disconnect();
      observingLog = false;
    };
    const observeCurrentLog = (target) => {
      if (observingLog) return;
      observer.observe(target, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["data-message-id", "data-scope", "role", "src", "alt", "style"]
      });
      observingLog = true;
    };
    let watchedMain = null;
    let watchedLog = null;
    let watchedAncestors = [];
    let watchMode = "none";
    const syncStructureObserver = (main3, currentLog, force = false) => {
      const active = hooked() && !document.hidden;
      const nextMode = !active ? "none" : main3 && currentLog ? "attached" : main3 ? "await-log" : "await-main";
      if (!force && nextMode === watchMode && main3 === watchedMain && currentLog === watchedLog && (!main3 || main3.isConnected) && (!currentLog || currentLog.isConnected)) {
        return;
      }
      structureObserver.disconnect();
      watchedMain = main3;
      watchedLog = currentLog;
      watchedAncestors = [];
      watchMode = nextMode;
      if (nextMode === "none") return;
      if (nextMode === "await-main") {
        structureObserver.observe(document.documentElement, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ["role"]
        });
        return;
      }
      if (nextMode === "await-log" && main3) {
        structureObserver.observe(main3, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ["role"]
        });
        for (let el = main3.parentElement; el; el = el.parentElement) {
          structureObserver.observe(el, { childList: true });
        }
        return;
      }
      if (nextMode === "attached" && main3 && currentLog) {
        structureObserver.observe(currentLog, { attributes: true, attributeFilter: ["role"] });
        if (main3 !== currentLog) {
          structureObserver.observe(main3, { attributes: true, attributeFilter: ["role"] });
        }
        for (let el = currentLog.parentElement; el; el = el.parentElement) {
          watchedAncestors.push(el);
          structureObserver.observe(el, { childList: true });
        }
      }
    };
    const structureObserver = new MutationObserver((records) => {
      if (!hooked() || document.hidden) return;
      if (watchMode === "await-main") {
        let relevant = false;
        for (let i = 0; i < records.length; i++) {
          const record5 = records[i];
          if (record5.type === "attributes") {
            if (record5.target instanceof Element && record5.target.matches('[role="main"], [role="log"]')) {
              relevant = true;
              break;
            }
            continue;
          }
          for (let j = 0; j < record5.addedNodes.length; j++) {
            if (record5.addedNodes[j] instanceof Element) {
              relevant = true;
              break;
            }
          }
          if (relevant) break;
        }
        if (!relevant) return;
        watch2();
        return;
      }
      if (watchMode === "await-log") {
        if (!watchedMain?.isConnected) {
          watch2();
          return;
        }
        for (let i = 0; i < records.length; i++) {
          const record5 = records[i];
          if (record5.type === "attributes") {
            if (record5.target instanceof Element && (record5.target === watchedMain || record5.target.matches('[role="log"]'))) {
              watch2();
              return;
            }
            continue;
          }
          if (record5.target !== watchedMain && !watchedMain.contains(record5.target)) {
            watch2();
            return;
          }
          for (let j = 0; j < record5.addedNodes.length; j++) {
            const node = record5.addedNodes[j];
            if (node instanceof Element && (node.matches('[role="log"]') || node.querySelector('[role="log"]') !== null)) {
              watch2();
              return;
            }
          }
        }
        return;
      }
      if (watchedLog?.isConnected && watchedMain?.isConnected && watchedMain.contains(watchedLog) && watchedLog.getAttribute("role") === "log" && watchedMain.getAttribute("role") === "main" && sameAncestors(watchedLog, watchedAncestors)) {
        return;
      }
      watch2(true);
    });
    const watch2 = (forceRebind = false) => {
      if (!hooked()) return;
      if (document.hidden) {
        syncStructureObserver(null, null);
        return;
      }
      const load = pageRequire();
      const currentAccount = accountId(document.cookie);
      if (currentAccount && !profileRead && !readingMe && profileTries < READ_TRIES) {
        if (load) readMe(load).catch(() => {
        });
        else {
          profileTries++;
          scheduleProfileRetry();
        }
      }
      const main3 = document.querySelector('[role="main"]');
      const next = main3?.querySelector('[role="log"]') ?? null;
      syncStructureObserver(main3, next, forceRebind);
      if (next === log) {
        if (log) {
          observeCurrentLog(log);
          if (!elements) schedule2();
        }
        return;
      }
      disconnectLogObserver();
      clearRows();
      log = next;
      if (!log) {
        if (threadIdFromHref(location.pathname) !== thread2) resetThread(null);
        showKind();
      }
      if (log) {
        observeCurrentLog(log);
        schedule2();
      }
    };
    let unsubRoute = null;
    const onRoute2 = () => {
      if (!hooked() || document.hidden) return;
      if (!profileRead) profileTries = 0;
      watch2();
      if (log?.isConnected && threadIdFromHref(location.pathname) !== thread2) schedule2();
    };
    const onListChanged = () => {
      if (hooked() && !document.hidden) watch2();
    };
    const activateListeners = () => {
      if (unsubRoute) return;
      unsubRoute = onRouteChange(onRoute2);
      document.addEventListener(LIST_CHANGED_EVENT, onListChanged);
    };
    const deactivateListeners = () => {
      unsubRoute?.();
      unsubRoute = null;
      document.removeEventListener(LIST_CHANGED_EVENT, onListChanged);
    };
    const clear = () => {
      activeGen++;
      chatGen++;
      cancelPendingWork();
      deactivateListeners();
      disconnectLogObserver();
      syncStructureObserver(null, null);
      log = null;
      clearRows();
      for (const name of ME_VARS) root.style.removeProperty(name);
      root.removeAttribute(KIND_ATTR2);
      unwatchThread();
      clearTransientCaches();
      thread2 = null;
      kind = null;
      kindAsked = false;
      hadSentBeforeHide = false;
      rehydratingAfterHide = false;
      profileTries = 0;
    };
    if (hooked()) {
      activateListeners();
      watch2();
    }
    document.addEventListener("visibilitychange", () => {
      if (!hooked()) return;
      if (!document.hidden) {
        for (const previous of marked.values()) previous.row = null;
        profileTries = 0;
        watch2();
        if (log?.isConnected) {
          const id = threadIdFromHref(location.pathname);
          if (id && id === thread2) {
            const load = pageRequire();
            if (hadSentBeforeHide && load) {
              hadSentBeforeHide = false;
              const visibleIds = readRowIds(log).map((row) => row.id).filter((rowId) => rowId !== null);
              if (visibleIds.length) {
                rehydratingAfterHide = true;
                messagesChanged = false;
                readChat(id, load, visibleIds, new Set(visibleIds), MESSAGE_FETCH_TIERS[0]).catch(
                  () => {
                  }
                );
              } else {
                schedule2();
              }
            } else {
              hadSentBeforeHide = false;
              schedule2();
            }
            if (threadRetryPending && load) {
              threadRetryPending = false;
              receiptsPending = false;
              readThread(id, load).catch(() => {
              });
            } else if (receiptsPending || threadRetryPending || !unwatch.length && kindAsked) {
              receiptsPending = false;
              threadRetryPending = false;
              refreshReceipts(id, RECEIPTS_WAIT_MS);
            }
          } else {
            hadSentBeforeHide = false;
            rehydratingAfterHide = false;
            receiptsPending = false;
            threadRetryPending = false;
            schedule2();
          }
        } else {
          hadSentBeforeHide = false;
          rehydratingAfterHide = false;
          receiptsPending = false;
          threadRetryPending = false;
        }
        return;
      }
      const hadThreadReadInFlight = threadReadsInFlight > 0;
      threadReadsInFlight = 0;
      activeGen++;
      chatGen++;
      const hadThreadRetry = Boolean(threadRetryTimer);
      cancelPendingWork();
      if (hadThreadRetry || kindAsked && kind === null) threadRetryPending = true;
      syncStructureObserver(null, null);
      if (receiptsTimer || hadThreadReadInFlight || !unwatch.length && thread2 && kindAsked) {
        receiptsTimer = cancelTimer(receiptsTimer);
        receiptsPending = true;
      }
      disconnectLogObserver();
      if (log && !log.isConnected) {
        clearRows();
        log = null;
        showKind();
      }
      pruneDisconnectedMarked();
      elements = null;
      hadSentBeforeHide = hadSentBeforeHide || rehydratingAfterHide || sent.size > 0;
      rehydratingAfterHide = false;
      clearTransientCaches();
    });
    new MutationObserver(() => {
      if (!hooked()) return clear();
      profileTries = 0;
      activateListeners();
      showMe();
      for (const [element2, previous] of marked) {
        previous.row = null;
        if (root.hasAttribute(HIDE_NAMES)) {
          element2.removeAttribute("data-chatpane-sender-name");
          element2.style.removeProperty("--chatpane-sender-name");
        }
        if (root.hasAttribute(HIDE_AVATARS))
          element2.style.removeProperty("--chatpane-sender-picture");
      }
      if (!document.hidden) {
        watch2();
        schedule2();
      }
    }).observe(root, { attributes: true, attributeFilter: [HOOKS_ATTR3, HIDE_NAMES, HIDE_AVATARS] });
  }

  // inject/src/messenger/lib/message-reply.ts
  var REPLACED = /* @__PURE__ */ new Set(["img", "video", "svg", "canvas", "picture", "iframe"]);
  function isTransparent(color) {
    const value = color.trim().toLowerCase();
    if (value === "" || value === "transparent") return true;
    if (!value.startsWith("rgba") && !value.includes("/")) return false;
    const alpha = /([\d.]+%?)\s*\)$/.exec(value)?.[1];
    return alpha !== void 0 && Number.parseFloat(alpha) === 0;
  }
  function isInk(shape, backdrop = "") {
    return REPLACED.has(shape.tag.toLowerCase()) || !isTransparent(shape.backgroundColor) && shape.backgroundColor !== backdrop || shape.backgroundImage !== "" && shape.backgroundImage !== "none" || shape.radii.some((radius) => Number.parseFloat(radius) > 0);
  }
  function besideInk(x, boxes) {
    if (!boxes.length) return false;
    const left = Math.min(...boxes.map((box) => box.left));
    const right = Math.max(...boxes.map((box) => box.right));
    return x < left || x > right;
  }

  // inject/src/messenger/features/message-reply.ts
  var CONTROL = 'a, button, input, textarea, [role="button"], [role="link"], [contenteditable]';
  function shapeOf(element2, style) {
    return {
      tag: element2.tagName,
      backgroundColor: style.backgroundColor,
      backgroundImage: style.backgroundImage,
      radii: [
        style.borderTopLeftRadius,
        style.borderTopRightRadius,
        style.borderBottomRightRadius,
        style.borderBottomLeftRadius
      ]
    };
  }
  function backdropOf(message) {
    for (let node = message.parentElement; node; node = node.parentElement) {
      const color = getComputedStyle(node).backgroundColor;
      if (!isTransparent(color)) return color;
    }
    return "";
  }
  function inkBoxes(message) {
    const boxes = [];
    const backdrop = backdropOf(message);
    const add = (box) => {
      if (box.width > 1 && box.height > 1) boxes.push(box);
    };
    const walker = document.createTreeWalker(
      message,
      NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
      {
        acceptNode: (node) => node instanceof Element && node.matches('[role="toolbar"]') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT
      }
    );
    const range = document.createRange();
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node instanceof Element) {
        const style = getComputedStyle(node);
        if (style.visibility !== "hidden" && isInk(shapeOf(node, style), backdrop))
          add(node.getBoundingClientRect());
      } else if (node.nodeValue?.trim() && node.parentElement && getComputedStyle(node.parentElement).visibility !== "hidden") {
        range.selectNodeContents(node);
        add(range.getBoundingClientRect());
      }
    }
    return boxes;
  }
  function initMessageReply() {
    document.addEventListener(
      "dblclick",
      (event) => {
        if (event.button !== 0 || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey)
          return;
        const target = event.target instanceof Element ? event.target : null;
        const message = target && messageFor(target);
        if (!target || !message) return;
        const control = target.closest(CONTROL);
        if (control && message.contains(control)) return;
        const selection = getSelection();
        if (selection && !selection.isCollapsed && selection.rangeCount > 0 && selection.getRangeAt(0).intersectsNode(message))
          return;
        if (!besideInk(event.clientX, inkBoxes(message))) return;
        void pressMessageAction(message, "shared.context.reply").then((replied) => {
          if (!replied) return;
          focusComposer();
          requestAnimationFrame(() => {
            if (!document.activeElement?.closest('[contenteditable="true"]')) focusComposer();
          });
        });
      },
      { capture: true }
    );
  }

  // inject/src/messenger/features/messenger-dnd.ts
  var REFRESH_MS = 3e4;
  function initMessengerDnd() {
    let reading = false;
    let lastActive = null;
    let unavailableReported = false;
    const refresh = () => {
      const account4 = accountId(document.cookie);
      if (reading || !account4) return;
      reading = true;
      readMessengerDndUntil(account4, window.require).then((until) => {
        if (until === null) {
          if (!unavailableReported) {
            diag("notify.messenger-dnd-unreadable", "Do Not Disturb unreadable");
          }
          unavailableReported = true;
          lastActive = null;
          return;
        }
        unavailableReported = false;
        setMessengerDndUntil(until);
        const active = messengerDndActive();
        if (active !== lastActive) diag("notify.messenger-dnd", active ? "on" : "off");
        lastActive = active;
      }).finally(() => {
        reading = false;
      });
    };
    setInterval(refresh, REFRESH_MS);
    window.addEventListener("focus", refresh);
    if (document.readyState === "complete") refresh();
    else window.addEventListener("load", refresh, { once: true });
  }

  // inject/src/messenger/lib/action-target.ts
  function actionTargetFor(value, cookie) {
    if (typeof value !== "object" || value === null) return null;
    const { account: account4, message = "", reaction = "" } = value;
    if (typeof account4 !== "string" || typeof message !== "string" || typeof reaction !== "string")
      return null;
    return account4 !== "" && account4 === accountId(cookie) ? { account: account4, message, reaction } : null;
  }

  // inject/src/messenger/lib/notification-actions.ts
  var TRACE = "ChatpaneNotificationActions";
  var ENTRYPOINT = "notificationInThreadReply";
  function exported(load, name, member) {
    const mod = load(name);
    const value = member ? mod?.[member] : typeof mod === "function" ? mod : mod?.default;
    if (typeof value !== "function") throw new Error(`${name} changed`);
    return value;
  }
  async function database(load) {
    const singleton = load("LSDatabaseSingleton");
    const db = await singleton?.LSDatabaseSingleton;
    const i64 = load("I64");
    if (typeof db?.runInTransaction !== "function" || typeof db.tables?.threads?.get !== "function" || typeof i64?.of_string !== "function")
      throw new Error("Messenger database APIs changed");
    return { db, i64 };
  }
  var record4 = (value) => value && typeof value === "object" ? value : null;
  async function markThreadRead(load, threadId, deadline, wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))) {
    const { db, i64 } = await database(load);
    const key = i64.of_string(threadId);
    const markRead = exported(
      load,
      "MWLSMarkThreadAsRead"
    );
    if (Date.now() >= deadline) return "expired";
    await markRead(db, key);
    while (true) {
      const thread2 = record4(await db.tables.threads.get(key));
      if (!thread2) return "thread-missing";
      if (!i64.gt(thread2.lastActivityTimestampMs, thread2.lastReadWatermarkTimestampMs)) return "ok";
      if (Date.now() >= deadline) return "not-confirmed";
      await wait(200);
    }
  }
  var MESSENGER_MAILBOX = 0;
  function muteEnd(i64, thread2) {
    const value = thread2?.muteExpireTimeMs;
    if (value == null) return thread2 ? 0 : null;
    const ms = Number(i64.to_string(value));
    return Number.isFinite(ms) ? ms : null;
  }
  async function muteThread(load, threadId, untilMs, deadline, wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))) {
    const { db, i64 } = await database(load);
    const key = i64.of_string(threadId);
    const current2 = muteEnd(i64, record4(await db.tables.threads.get(key)));
    if (current2 === null) return "thread-missing";
    if (current2 === -1 || current2 >= untilMs) return "kept";
    const factory = exported(load, "LSFactory");
    const mute2 = exported(
      load,
      "LSOptimisticMuteThreadStoredProcedure"
    );
    const intEnum = load("LSIntEnum");
    if (typeof intEnum?.ofNumber !== "function") throw new Error("LSIntEnum changed");
    const outcome = await db.runInTransaction(
      async (tx) => {
        if (Date.now() >= deadline) return "expired";
        await mute2(factory(tx), {
          mailboxType: intEnum.ofNumber(MESSENGER_MAILBOX),
          muteExpireTimeMs: i64.of_float(untilMs),
          threadKey: key
        });
        return "ok";
      },
      "readwrite",
      void 0,
      void 0,
      TRACE
    );
    if (outcome !== "ok") return outcome;
    while (true) {
      const end = muteEnd(i64, record4(await db.tables.threads.get(key)));
      if (end === -1 || end !== null && end >= untilMs - 1e3) return "ok";
      if (Date.now() >= deadline) return "not-confirmed";
      await wait(200);
    }
  }
  async function reactToMessage(load, request3) {
    const { db, i64 } = await database(load);
    const message = record4(
      await db.runInTransaction(
        (tx) => tx.messages.index("messageId").get(request3.messageId),
        "readonly",
        void 0,
        void 0,
        TRACE
      )
    );
    if (!message) return "message-missing";
    const threadKey = message.threadKey;
    if (String(i64.to_string(threadKey)) !== request3.threadId) return "thread-mismatch";
    const sender = String(i64.to_string(message.senderId));
    if (sender === request3.account) return "own-message";
    const thread2 = record4(await db.tables.threads.get(threadKey));
    if (!thread2) return "thread-missing";
    const types = load("LSMessagingThreadTypeUtil");
    const attribution = exported(
      load,
      "LSThreadAttributionTypeUtil",
      "getSourceWithoutReset"
    );
    const source = attribution(threadKey, ENTRYPOINT);
    if (types.isArmadilloSecure(thread2.threadType)) {
      const msgId = exported(
        load,
        "MAWDbMsg",
        "toMsgId"
      )(request3.messageId);
      if (!msgId) return "message-id";
      const ready2 = await exported(load, "MAWMiActOnActThreadReady", "waitForACTThreadReady")(db.tables, threadKey, TRACE);
      const protocolId = await exported(
        load,
        "MAWGetProtocolMsgIdByMsgIdInUI",
        "getProtocolMsgIdByMsgIdUI"
      )(msgId);
      if (!ready2?.chatJid || !protocolId) return "protocol-id";
      if (Date.now() >= request3.deadline) return "expired";
      let qplEventType;
      try {
        qplEventType = exported(
          load,
          "qpl",
          "_"
        )(25313175, "1551");
      } catch (_) {
      }
      const result = await exported(load, "MAWBridgeSendAndReceive", "sendAndReceive")("backend", "sendReactionMsg", {
        args: {
          groupIndex: void 0,
          groupingKey: "",
          reaction: request3.reaction,
          reactToAuthor: sender,
          reactToProtocolMsgId: protocolId,
          source
        },
        chatJid: ready2.chatJid,
        externalId: exported(load, "MAWExternalId", "generateExternalId")(),
        qplEventType,
        qplInstanceKey: void 0
      });
      return record4(result)?.success === false ? "bridge-refused" : "ok";
    }
    const v2 = exported(
      load,
      "useIsReactionsV2Enabled",
      "isReactionsV2Enabled"
    );
    if (v2(thread2)) return "reactions-v2";
    const actorId = i64.of_string(request3.account);
    const mine = record4(
      await db.runInTransaction(
        (tx) => tx.reactions.get(threadKey, message.messageId, actorId),
        "readonly",
        void 0,
        void 0,
        TRACE
      )
    );
    if (mine?.reaction === request3.reaction) return "ok";
    const factory = exported(load, "LSFactory");
    const upsert = exported(
      load,
      "LSOptimisticUpsertReactionStoredProcedure"
    );
    return db.runInTransaction(
      async (tx) => {
        if (Date.now() >= request3.deadline) return "expired";
        await upsert(factory(tx), {
          actorId,
          messageId: message.messageId,
          reaction: request3.reaction,
          sendAttribution: source,
          threadKey,
          timestampMs: i64.of_float(Date.now())
        });
        return "ok";
      },
      "readwrite",
      void 0,
      void 0,
      TRACE
    );
  }

  // inject/src/messenger/features/notification-actions.ts
  var BUDGET_MS = 12e3;
  function pageAction(name, run2) {
    return (path, target, id, attempt, budgetMs) => {
      const report2 = (ok) => chatpaneReplyResult(id, attempt, ok).catch(
        () => diag(`${name}.ack`, `${name} acknowledgement emit failed`)
      );
      const thread2 = threadPathId(path);
      const notified = actionTargetFor(target, document.cookie);
      const load = window.require;
      if (!thread2 || !Number.isSafeInteger(id) || id <= 0 || !notified || typeof load !== "function") {
        void report2(false);
        return;
      }
      const budget = Math.min(Number(budgetMs) || 0, BUDGET_MS);
      if (budget <= 0) {
        void report2(false);
        return;
      }
      const deadline = Date.now() + budget;
      let timer2;
      void Promise.race([
        run2(load, thread2, notified, deadline),
        new Promise((resolve) => {
          timer2 = setTimeout(() => resolve("timed-out"), budget);
        })
      ]).catch(() => "exception").then((outcome) => {
        clearTimeout(timer2);
        if (outcome !== "ok") diag(`${name}.failed`, `${name} stopped: ${outcome}`);
        void report2(outcome === "ok");
      });
    };
  }
  function initNotificationActions() {
    window.__chatpaneMarkRead = pageAction(
      "mark-read",
      (load, thread2, _target, deadline) => markThreadRead(load, thread2, deadline)
    );
    window.__chatpaneQuickReact = pageAction(
      "react",
      async (load, thread2, target, deadline) => target.message && target.reaction ? reactToMessage(load, {
        threadId: thread2,
        messageId: target.message,
        account: target.account,
        reaction: target.reaction,
        deadline
      }) : "no-message"
    );
  }

  // inject/src/messenger/lib/chat-list-cache.ts
  var NAV_GRID_SEL = '[role="navigation"] [role="grid"]';
  var FALLBACK_GRID_SEL = '[role="grid"], [role="navigation"]';
  var THREAD_LINK_SEL = 'a[href*="/t/"]';
  var ROW_OR_LINK_SEL = '[role="row"], a[href*="/t/"]';
  var GRID_ATTR = "data-chatpane-grid";
  var CHAT_LIST_TOP_TOLERANCE = 8;
  var GRID_ATTRIBUTE_FILTER = [
    "class",
    "style",
    "src",
    "alt",
    "aria-label",
    "href",
    "hidden",
    "aria-hidden",
    "role",
    // Messenger can reuse an existing SVG for a changed mute status.
    "viewBox",
    "d",
    "points",
    "cx",
    "cy",
    "width",
    "height"
  ];
  var LIFECYCLE_ATTRIBUTE_FILTER = ["role", "hidden", "aria-hidden"];
  var PANE_ATTRIBUTE_FILTER = [...LIFECYCLE_ATTRIBUTE_FILTER, "class", "style"];
  function findRowContainer(node) {
    const el = node instanceof Element ? node : node.parentElement;
    if (!el) return null;
    return el.closest('[role="row"]') ?? el.closest(THREAD_LINK_SEL);
  }
  function nodeAffectsRowList(node) {
    if (!(node instanceof Element)) return false;
    return node.matches(ROW_OR_LINK_SEL) || node.querySelector(ROW_OR_LINK_SEL) !== null;
  }
  function inspectChangedLinks(node, changedKeys) {
    const el = node instanceof Element ? node : node.parentElement;
    if (!el) return false;
    const closest = el.closest(THREAD_LINK_SEL);
    if (closest) {
      const key = threadIdFromHref(closest.getAttribute("href"));
      if (key) changedKeys.add(key);
    }
    const descendants = el.querySelectorAll(THREAD_LINK_SEL);
    for (const link of descendants) {
      const key = threadIdFromHref(link.getAttribute("href"));
      if (key) changedKeys.add(key);
    }
    return descendants.length > 0;
  }
  function inspectMutatedRow(node, mutatedRows) {
    const el = node instanceof Element ? node : node.parentElement;
    if (!el) return;
    const link = el.closest(THREAD_LINK_SEL);
    if (link) {
      const key2 = threadIdFromHref(link.getAttribute("href"));
      if (key2) mutatedRows.add(key2);
      return;
    }
    const row = el.closest('[role="row"]');
    if (!row) return;
    const links = row.querySelectorAll(THREAD_LINK_SEL);
    if (links.length !== 1) return;
    const key = threadIdFromHref(links[0].getAttribute("href"));
    if (key) mutatedRows.add(key);
  }
  var ChatListCache = class {
    constructor(options = {}) {
      __publicField(this, "root");
      __publicField(this, "docEl");
      __publicField(this, "isContentPath");
      __publicField(this, "windowTarget");
      __publicField(this, "listeners", /* @__PURE__ */ new Set());
      __publicField(this, "observedGrid", null);
      __publicField(this, "navGridAttached", false);
      __publicField(this, "rowData", /* @__PURE__ */ new WeakMap());
      __publicField(this, "cachedRows", null);
      __publicField(this, "cachedRowElements", /* @__PURE__ */ new Set());
      __publicField(this, "rowsDirty", true);
      __publicField(this, "version", 0);
      __publicField(this, "disposed", false);
      __publicField(this, "gridObserver");
      __publicField(this, "ancestorObserver");
      __publicField(this, "observedChain", /* @__PURE__ */ new Set());
      __publicField(this, "waitObserver", null);
      __publicField(this, "waitRoot", null);
      __publicField(this, "pendingNotify", null);
      __publicField(this, "notifyQueued", false);
      __publicField(this, "onInvalidateEvent", () => {
        this.invalidateAll();
        if (!this.navGridAttached) this.reconcileGrid(true);
        this.enqueueChange([], /* @__PURE__ */ new Set(), /* @__PURE__ */ new Set(), false, false);
      });
      this.root = options.root ?? document;
      this.docEl = options.documentElement !== void 0 ? options.documentElement : this.root instanceof Document ? this.root.documentElement : null;
      this.isContentPath = options.isContentPath ?? (() => typeof location !== "undefined" && isMessengerContentPath(location.pathname));
      this.windowTarget = options.windowTarget !== void 0 ? options.windowTarget : typeof window !== "undefined" ? window : null;
      this.gridObserver = new MutationObserver((records) => this.handleGridRecords(records, true));
      this.ancestorObserver = new MutationObserver(
        (records) => this.handleAncestorRecords(records, true)
      );
      if (this.windowTarget) {
        this.windowTarget.addEventListener("resize", this.onInvalidateEvent, { passive: true });
        this.windowTarget.addEventListener("chatpane:settings", this.onInvalidateEvent);
      }
      this.reconcileGrid(false);
    }
    /** Subscribe to row mutations and grid attach/detach/replacement lifecycle events. */
    subscribe(listener) {
      this.listeners.add(listener);
      return () => {
        this.listeners.delete(listener);
      };
    }
    /** Re-check grid attachment (e.g. after SPA route changes or visibility restoration). */
    reconcile(notify = true) {
      if (this.disposed) return false;
      this.flushPendingMutations();
      return this.reconcileGrid(notify);
    }
    /** Clear cached row scrapes and force visible row re-enumeration on next snapshot. */
    invalidateAll() {
      this.rowData = /* @__PURE__ */ new WeakMap();
      this.cachedRows = null;
      this.cachedRowElements.clear();
      this.rowsDirty = true;
      this.version++;
    }
    /** Return the current shared snapshot, draining any synchronous pending mutations first. */
    snapshot() {
      this.flushPendingMutations();
      if (!this.observedGrid?.isConnected) {
        this.reconcileGrid(true);
      }
      const rows = this.getRows();
      const stopEl = this.root instanceof Document ? this.root.body : this.root;
      return {
        rows,
        scrolledContainer: () => {
          const first = rows[0]?.link;
          if (!first) return null;
          for (let el = first.parentElement; el && el !== stopEl; el = el.parentElement) {
            if (el.scrollHeight <= el.clientHeight + 16) continue;
            return el.scrollTop > CHAT_LIST_TOP_TOLERANCE ? el : null;
          }
          return null;
        },
        navGridAttached: this.navGridAttached,
        gridAttached: Boolean(this.observedGrid?.isConnected),
        version: this.version
      };
    }
    /** Disconnect all observers and listeners. */
    dispose() {
      if (this.disposed) return;
      this.disposed = true;
      this.gridObserver.disconnect();
      this.ancestorObserver.disconnect();
      this.observedChain.clear();
      this.stopWaiting();
      if (this.windowTarget) {
        this.windowTarget.removeEventListener("resize", this.onInvalidateEvent);
        this.windowTarget.removeEventListener("chatpane:settings", this.onInvalidateEvent);
      }
      this.listeners.clear();
      this.observedGrid = null;
      this.cachedRows = null;
      this.cachedRowElements.clear();
      this.rowData = /* @__PURE__ */ new WeakMap();
    }
    findNavGrid() {
      return this.root.querySelector(NAV_GRID_SEL);
    }
    findObservedGrid() {
      const navGrid = this.findNavGrid();
      if (navGrid) return { grid: navGrid, isNavGrid: true };
      const candidates = this.root.querySelectorAll(FALLBACK_GRID_SEL);
      if (candidates.length > 1) {
        for (const grid of candidates) {
          for (const link of grid.querySelectorAll(THREAD_LINK_SEL)) {
            if (!threadIdFromHref(link.getAttribute("href"))) continue;
            const rect = link.getBoundingClientRect();
            if (rect.width && rect.height) return { grid, isNavGrid: false };
          }
        }
      }
      return { grid: candidates[0] ?? null, isNavGrid: false };
    }
    syncGridAttr(present) {
      if (this.docEl && this.docEl.hasAttribute(GRID_ATTR) !== present) {
        this.docEl.toggleAttribute(GRID_ATTR, present);
      }
    }
    stopWaiting() {
      this.waitObserver?.disconnect();
      this.waitObserver = null;
      this.waitRoot = null;
    }
    ensureWaiting() {
      if (this.disposed || this.observedGrid?.isConnected && this.navGridAttached) {
        this.stopWaiting();
        return;
      }
      if (!this.isContentPath()) {
        this.stopWaiting();
        return;
      }
      const target = this.root instanceof Document ? this.root.body ?? this.root.documentElement : this.root;
      if (!target) return;
      if (this.waitObserver && this.waitRoot === target) return;
      this.stopWaiting();
      this.waitRoot = target;
      this.waitObserver = new MutationObserver(() => {
        this.reconcileGrid(true);
      });
      this.waitObserver.observe(target, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["role"]
      });
    }
    observeAncestors(grid) {
      this.ancestorObserver.disconnect();
      this.observedChain.clear();
      this.observedChain.add(grid);
      this.ancestorObserver.observe(grid, {
        attributes: true,
        attributeFilter: LIFECYCLE_ATTRIBUTE_FILTER
      });
      const stop = this.root instanceof Document ? this.root.documentElement : this.root;
      for (let el = grid.parentElement; el; el = el.parentElement) {
        this.observedChain.add(el);
        this.ancestorObserver.observe(el, {
          childList: true,
          attributes: true,
          // A pane wrapper can hide/show all rows without touching the grid.
          // Ignore unrelated style churn on the document and body.
          attributeFilter: el === stop || el === el.ownerDocument.body ? LIFECYCLE_ATTRIBUTE_FILTER : PANE_ATTRIBUTE_FILTER
        });
        if (el === stop) break;
      }
    }
    reconcileGrid(notify) {
      if (this.disposed) return false;
      const { grid, isNavGrid } = this.findObservedGrid();
      const connected = Boolean(grid?.isConnected);
      const nextGrid = connected ? grid : null;
      const nextNavGrid = connected && isNavGrid;
      this.syncGridAttr(nextNavGrid);
      if (nextGrid === this.observedGrid && nextNavGrid === this.navGridAttached) {
        if (!nextNavGrid) this.ensureWaiting();
        else this.stopWaiting();
        return nextGrid !== null;
      }
      const previousGrid = this.observedGrid;
      this.gridObserver.disconnect();
      this.ancestorObserver.disconnect();
      this.observedChain.clear();
      this.observedGrid = nextGrid;
      this.navGridAttached = nextNavGrid;
      this.rowData = /* @__PURE__ */ new WeakMap();
      this.cachedRows = null;
      this.cachedRowElements.clear();
      this.rowsDirty = true;
      this.version++;
      if (nextGrid) {
        if (nextNavGrid) this.stopWaiting();
        else this.ensureWaiting();
        this.gridObserver.observe(nextGrid, {
          childList: true,
          subtree: true,
          characterData: true,
          attributes: true,
          attributeFilter: GRID_ATTRIBUTE_FILTER
        });
        this.observeAncestors(nextGrid);
      } else {
        this.ensureWaiting();
      }
      if (notify && (previousGrid !== null || nextGrid !== null)) {
        this.enqueueChange([], /* @__PURE__ */ new Set(), /* @__PURE__ */ new Set(), true, false);
      }
      return nextGrid !== null;
    }
    flushPendingMutations() {
      if (this.disposed) return;
      const ancestorRecords = this.ancestorObserver.takeRecords();
      if (ancestorRecords.length > 0) {
        this.handleAncestorRecords(ancestorRecords, false);
      }
      const gridRecords = this.gridObserver.takeRecords();
      if (gridRecords.length > 0) {
        this.handleGridRecords(gridRecords, false);
      }
    }
    handleAncestorRecords(records, deliverNow) {
      if (this.disposed || records.length === 0) return;
      const before2 = this.observedGrid;
      const beforeNav = this.navGridAttached;
      this.reconcileGrid(false);
      const replaced = this.observedGrid !== before2 || this.navGridAttached !== beforeNav;
      if (replaced) {
        this.enqueueChange(records, /* @__PURE__ */ new Set(), /* @__PURE__ */ new Set(), true, deliverNow);
      } else if (this.observedGrid?.isConnected) {
        const moved = records.some(
          (record5) => [...record5.removedNodes].some((node) => this.observedChain.has(node))
        );
        if (moved) this.observeAncestors(this.observedGrid);
        if (moved || records.some((record5) => record5.type === "attributes")) {
          this.invalidateAll();
          this.enqueueChange(records, /* @__PURE__ */ new Set(), /* @__PURE__ */ new Set(), false, deliverNow);
        }
      }
    }
    handleGridRecords(records, deliverNow) {
      if (this.disposed || records.length === 0) return;
      if (!this.observedGrid?.isConnected) {
        this.reconcileGrid(false);
        this.enqueueChange(records, /* @__PURE__ */ new Set(), /* @__PURE__ */ new Set(), true, deliverNow);
        return;
      }
      const roleChanged = records.some(
        (record5) => record5.type === "attributes" && record5.attributeName === "role"
      );
      if (roleChanged || !this.navGridAttached && this.findNavGrid()) {
        const before2 = this.observedGrid;
        const beforeNav = this.navGridAttached;
        this.reconcileGrid(false);
        if (this.observedGrid !== before2 || this.navGridAttached !== beforeNav) {
          this.enqueueChange(records, /* @__PURE__ */ new Set(), /* @__PURE__ */ new Set(), true, deliverNow);
          return;
        }
      }
      const changedKeys = /* @__PURE__ */ new Set();
      const mutatedRows = /* @__PURE__ */ new Set();
      let structuralChange = false;
      let invalidateEverything = false;
      for (let index = 0; index < records.length; index++) {
        const record5 = records[index];
        const wrapsThreadLink = inspectChangedLinks(record5.target, changedKeys);
        inspectMutatedRow(record5.target, mutatedRows);
        const targetRow = findRowContainer(record5.target);
        if (targetRow) {
          this.rowData.delete(targetRow);
          if (!this.cachedRowElements.has(targetRow)) {
            structuralChange = true;
          }
        } else if (record5.type === "attributes") {
          invalidateEverything = true;
          structuralChange = true;
        } else if (record5.type === "childList") {
          structuralChange = true;
        }
        if (record5.type === "attributes" && (record5.attributeName === "href" || record5.attributeName === "hidden" || wrapsThreadLink && (record5.attributeName === "class" || record5.attributeName === "style" || record5.attributeName === "aria-hidden") || record5.target === targetRow || record5.target instanceof Element && record5.target.matches(THREAD_LINK_SEL))) {
          structuralChange = true;
        }
        for (let nodeIndex = 0; nodeIndex < record5.addedNodes.length; nodeIndex++) {
          const added = record5.addedNodes[nodeIndex];
          inspectChangedLinks(added, changedKeys);
          inspectMutatedRow(added, mutatedRows);
          const addedRow = findRowContainer(added);
          if (addedRow) this.rowData.delete(addedRow);
          if (nodeAffectsRowList(added)) structuralChange = true;
        }
        for (let nodeIndex = 0; nodeIndex < record5.removedNodes.length; nodeIndex++) {
          const removed = record5.removedNodes[nodeIndex];
          if (!(removed instanceof Element)) continue;
          if (removed.matches(ROW_OR_LINK_SEL)) {
            this.rowData.delete(removed);
            structuralChange = true;
          }
          for (const row of removed.querySelectorAll(ROW_OR_LINK_SEL)) {
            this.rowData.delete(row);
            structuralChange = true;
          }
        }
      }
      if (invalidateEverything) {
        this.rowData = /* @__PURE__ */ new WeakMap();
      }
      if (structuralChange) {
        this.cachedRows = null;
        this.rowsDirty = true;
      }
      this.version++;
      this.enqueueChange(records, changedKeys, mutatedRows, false, deliverNow);
    }
    enqueueChange(records, changedKeys, mutatedRows, gridReplaced, deliverNow) {
      if (this.listeners.size === 0) return;
      if (!this.pendingNotify) {
        this.pendingNotify = {
          records: [...records],
          changedKeys: new Set(changedKeys),
          mutatedRows: new Set(mutatedRows),
          gridReplaced
        };
      } else {
        for (const record5 of records) this.pendingNotify.records.push(record5);
        for (const key of changedKeys) this.pendingNotify.changedKeys.add(key);
        for (const key of mutatedRows) this.pendingNotify.mutatedRows.add(key);
        if (gridReplaced) this.pendingNotify.gridReplaced = true;
      }
      if (deliverNow && !this.notifyQueued) {
        this.deliverPending();
        return;
      }
      if (!this.notifyQueued) {
        this.notifyQueued = true;
        queueMicrotask(() => {
          this.notifyQueued = false;
          this.deliverPending();
        });
      }
    }
    deliverPending() {
      if (this.disposed || !this.pendingNotify) return;
      const pending = this.pendingNotify;
      this.pendingNotify = null;
      const change = {
        records: pending.records,
        changedKeys: pending.changedKeys,
        mutatedRows: pending.mutatedRows,
        gridReplaced: pending.gridReplaced,
        gridAttached: Boolean(this.observedGrid?.isConnected),
        navGridAttached: this.navGridAttached
      };
      for (const listener of this.listeners) {
        try {
          listener(change);
        } catch (_) {
        }
      }
    }
    getRows() {
      if (!this.rowsDirty && this.cachedRows !== null) {
        return this.cachedRows;
      }
      this.rowsDirty = false;
      const grid = this.observedGrid;
      if (!grid?.isConnected) {
        this.cachedRows = [];
        this.cachedRowElements.clear();
        return this.cachedRows;
      }
      const seen = /* @__PURE__ */ new Set();
      const entries = [];
      const nextRowElements = /* @__PURE__ */ new Set();
      const links = grid.querySelectorAll(THREAD_LINK_SEL);
      for (let index = 0; index < links.length; index++) {
        const link = links[index];
        const href = link.getAttribute("href");
        if (!href) continue;
        const id = threadIdFromHref(href);
        if (!id || seen.has(id)) continue;
        const rect = link.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) continue;
        seen.add(id);
        const row = link.closest('[role="row"]') || link;
        nextRowElements.add(row);
        const dataFor = () => {
          let entry = this.rowData.get(row);
          if (!entry) {
            entry = {};
            this.rowData.set(row, entry);
          }
          return entry;
        };
        entries.push({
          id,
          href,
          link,
          row,
          scrape: () => {
            const entry = dataFor();
            return entry.scraped ?? (entry.scraped = scrapeConversationRow(row));
          },
          icons: () => {
            const entry = dataFor();
            if (entry.icons === void 0) {
              const urls = [];
              for (const image of row.querySelectorAll("img[src]")) {
                const source = image.currentSrc || image.src;
                if (source && !EMOJI_SOURCE_RE.test(source)) urls.push(source);
              }
              entry.icons = urls;
            }
            return entry.icons;
          },
          hasMutedIcon: () => {
            const entry = dataFor();
            return entry.hasMutedIcon ?? (entry.hasMutedIcon = hasMutedRowIcon(row));
          }
        });
      }
      this.cachedRows = entries;
      this.cachedRowElements = nextRowElements;
      return entries;
    }
  };
  var shared2 = null;
  var sharedRouteHooked = false;
  function hookSharedLifecycle() {
    if (sharedRouteHooked || typeof window === "undefined") return;
    sharedRouteHooked = true;
    const reconcile = () => {
      shared2?.reconcile(true);
    };
    if (typeof history !== "undefined") {
      for (const method2 of ["pushState", "replaceState"]) {
        const original = history[method2];
        history[method2] = function(...args) {
          const result = original.apply(this, args);
          reconcile();
          return result;
        };
      }
    }
    window.addEventListener("popstate", reconcile);
    if (typeof document !== "undefined" && document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", reconcile, { once: true });
    }
  }
  function sharedChatListCache() {
    if (!shared2) {
      shared2 = new ChatListCache();
      hookSharedLifecycle();
    }
    return shared2;
  }

  // inject/src/messenger/lib/notification-fallback.ts
  var READ_SINCE_LIMIT = 500;
  var ConversationNotificationTracker = class {
    constructor() {
      __publicField(this, "signatures", /* @__PURE__ */ new Map());
      /**
       * Threads observed rendered-and-read, waiting for their next message. A read
       * row's signature is dropped below along with every other non-unread row, so
       * without this set the thread comes back as a first sighting and primes
       * silently — the first message after you read a conversation would never
       * notify, however different its preview text.
       */
      __publicField(this, "readSince", /* @__PURE__ */ new Set());
      __publicField(this, "primed", false);
    }
    /**
     * `confirmedRead` — threads the caller has observed hydrated-and-read across
     * scans spanning real time. Single-scan read state is not enough: mid-
     * hydration a row can render its text before its unread styling, and that
     * flap would otherwise report as a new message.
     */
    observe(current2, observedKeys, confirmedRead, readTransitions) {
      const currentKeys = /* @__PURE__ */ new Set();
      const changed = [];
      for (const conversation of current2) {
        currentKeys.add(conversation.key);
        const previous = this.signatures.get(conversation.key);
        const wasRead = this.readSince.delete(conversation.key);
        this.signatures.set(conversation.key, conversation.signature);
        if (!this.primed) continue;
        if (wasRead || previous !== void 0 && previous !== conversation.signature) {
          changed.push(conversation.key);
          if (wasRead) readTransitions?.add(conversation.key);
        }
      }
      for (const key of observedKeys || currentKeys) {
        if (!currentKeys.has(key)) this.signatures.delete(key);
      }
      for (const key of confirmedRead || []) {
        if (currentKeys.has(key) || this.readSince.has(key)) continue;
        this.readSince.add(key);
        if (this.readSince.size > READ_SINCE_LIMIT) {
          this.readSince.delete(this.readSince.keys().next().value);
        }
      }
      this.primed = true;
      return changed;
    }
  };
  var normalizeNotificationText = (value) => value.trim().replace(/\s+/g, " ").toLocaleLowerCase();
  var textEncoder = new TextEncoder();
  var FNV_OFFSET_HI = 3421674724;
  var FNV_OFFSET_LO = 2216829733;
  var FNV_PRIME_LO = 435;
  var fnv64Byte = (state3, byte) => {
    const lo = (state3.lo ^ byte) >>> 0;
    const prodLo = lo * FNV_PRIME_LO;
    state3.hi = Math.imul(state3.hi, FNV_PRIME_LO) + (lo << 8 >>> 0) + Math.floor(prodLo / 4294967296) >>> 0;
    state3.lo = prodLo >>> 0;
  };
  var fnv64Hex = (hi, lo) => hi.toString(16).padStart(8, "0") + lo.toString(16).padStart(8, "0");
  var hashText = (value) => {
    const state3 = { hi: FNV_OFFSET_HI, lo: FNV_OFFSET_LO };
    const bytes = textEncoder.encode(value);
    for (let i = 0; i < bytes.length; i++) {
      fnv64Byte(state3, bytes[i]);
    }
    return fnv64Hex(state3.hi, state3.lo);
  };
  var matchesExactOrTruncated = (left, right) => {
    if (left === right) return true;
    const [shorter, longer] = left.length <= right.length ? [left, right] : [right, left];
    return shorter.length >= 40 && longer.startsWith(shorter);
  };
  var splitGroupSender = (value) => {
    const separator = value.indexOf(": ");
    if (separator <= 0 || separator > 80) return { sender: null, message: value };
    return { sender: value.slice(0, separator), message: value.slice(separator + 2) };
  };
  function notificationDedupeKey(title, body) {
    const value = `${normalizeNotificationText(title)}\0${normalizeNotificationText(body)}`;
    return hashText(value);
  }
  function notificationDeliveryDedupeKey(fingerprint, generation2) {
    return generation2 === void 0 ? fingerprint : notificationDedupeKey(fingerprint, generation2);
  }
  var NOTIFIED_STORE_LIMIT = 300;
  var NOTIFIED_STORE_VERSION = 4;
  var NOTIFIED_STORE_RETIRED_VERSION = 3;
  var NOTIFIED_STORE_TEXT_VERSION = 2;
  var LEGACY_PLACEHOLDER_BODY = "New message";
  var STABLE_READ_MS = 3e4;
  var READ_DROP_CONFIRM_MS = 2e4;
  var READ_DROP_MIN_OBSERVATIONS = 3;
  var READ_TRANSITION_CONFIRM_MS = READ_DROP_CONFIRM_MS;
  var READ_TRANSITION_MIN_OBSERVATIONS = READ_DROP_MIN_OBSERVATIONS;
  var RETIRED_FINGERPRINT_TTL_MS = 3e4;
  var NotifiedSignatureStore = class {
    constructor(storage = null, storageKey2 = "__chatpane_notified_previews__") {
      __publicField(this, "storage", storage);
      __publicField(this, "storageKey", storageKey2);
      __publicField(this, "entries", /* @__PURE__ */ new Map());
      /**
       * Fingerprints retired by a confirmed read. These survive a prompt reload so
       * the next unread transition can identify an identical preview as a fresh
       * delivery while the native content-key dedupe is still active.
       */
      __publicField(this, "readFingerprints", /* @__PURE__ */ new Map());
      /**
       * In-memory only: when each continuously observed read state began, and how
       * many consecutive scans have seen it.
       */
      __publicField(this, "readStreaks", /* @__PURE__ */ new Map());
      /** Entries whose unread state has been established in this document. */
      __publicField(this, "observedUnread", /* @__PURE__ */ new Set());
      try {
        const raw = this.storage?.getItem(this.storageKey);
        if (!raw) return;
        const parsed = JSON.parse(raw);
        const legacy = Array.isArray(parsed);
        const version = !legacy && parsed && typeof parsed === "object" && "version" in parsed ? parsed.version : null;
        const persistedEntries = legacy || (version === NOTIFIED_STORE_VERSION || version === NOTIFIED_STORE_RETIRED_VERSION || version === NOTIFIED_STORE_TEXT_VERSION) && parsed && typeof parsed === "object" && "entries" in parsed && Array.isArray(parsed.entries) ? legacy ? parsed : parsed.entries ?? [] : [];
        for (const entry of persistedEntries) {
          if (Array.isArray(entry) && typeof entry[0] === "string" && typeof entry[1] === "string" && (legacy || typeof entry[2] === "boolean")) {
            this.entries.set(entry[0], {
              fingerprint: entry[1],
              legacy: legacy || entry[2],
              bodyHash: typeof entry[3] === "string" ? entry[3] : void 0,
              suppressed: version === NOTIFIED_STORE_VERSION && typeof entry[4] === "boolean" ? entry[4] : false
            });
          }
        }
        if ((version === NOTIFIED_STORE_VERSION || version === NOTIFIED_STORE_RETIRED_VERSION) && parsed && typeof parsed === "object" && "retired" in parsed && Array.isArray(parsed.retired)) {
          const now = Date.now();
          for (const retired of parsed.retired) {
            if (Array.isArray(retired) && typeof retired[0] === "string" && typeof retired[1] === "string" && typeof retired[2] === "number" && now - retired[2] <= RETIRED_FINGERPRINT_TTL_MS) {
              this.readFingerprints.set(retired[0], {
                fingerprint: retired[1],
                retiredAt: retired[2]
              });
            }
          }
        }
      } catch (_) {
      }
      let trimmed = false;
      while (this.entries.size > NOTIFIED_STORE_LIMIT) {
        this.entries.delete(this.entries.keys().next().value);
        trimmed = true;
      }
      while (this.readFingerprints.size > NOTIFIED_STORE_LIMIT) {
        this.readFingerprints.delete(this.readFingerprints.keys().next().value);
        trimmed = true;
      }
      if (trimmed) this.persist();
    }
    persist() {
      try {
        this.storage?.setItem(
          this.storageKey,
          JSON.stringify({
            version: NOTIFIED_STORE_VERSION,
            entries: [...this.entries].map(([key, entry]) => [
              key,
              entry.fingerprint,
              entry.legacy,
              entry.bodyHash ?? null,
              entry.suppressed
            ]),
            retired: [...this.readFingerprints].map(([key, retired]) => [
              key,
              retired.fingerprint,
              retired.retiredAt
            ])
          })
        );
      } catch (_) {
      }
    }
    alreadyNotified(conversationKey, fingerprint) {
      return this.entries.get(conversationKey)?.fingerprint === fingerprint;
    }
    /** When a confirmed read retired this conversation's preview, while remembered. */
    readAt(conversationKey) {
      const retired = this.readFingerprints.get(conversationKey);
      return retired && Date.now() - retired.retiredAt <= RETIRED_FINGERPRINT_TTL_MS ? retired.retiredAt : void 0;
    }
    /** The fingerprint last delivered or deliberately suppressed, if any. */
    notifiedFingerprint(conversationKey) {
      return this.entries.get(conversationKey)?.fingerprint;
    }
    /**
     * Compare a hydrated row with its persisted delivery. Old unversioned entries
     * may contain the synthetic "New message" body from pre-v2 hydration scans;
     * migrate only those proven-legacy placeholders, never a new-schema message
     * whose real text happens to be the same phrase.
     */
    reconcileFingerprint(conversationKey, title, fingerprint, bodyHash, confirmedReadTransition = false) {
      const entry = this.entries.get(conversationKey);
      const retired = this.readFingerprints.get(conversationKey);
      const retiredFingerprint = retired && Date.now() - retired.retiredAt <= RETIRED_FINGERPRINT_TTL_MS ? retired.fingerprint : void 0;
      if (confirmedReadTransition || retiredFingerprint !== void 0) {
        const deliveredFingerprint = entry?.fingerprint ?? retiredFingerprint;
        if (this.readFingerprints.delete(conversationKey)) this.persist();
        if (deliveredFingerprint === fingerprint || bodyHash !== void 0 && entry?.bodyHash === bodyHash) {
          return "repeated";
        }
      }
      if (!entry) return "missing";
      if (entry.fingerprint === fingerprint) {
        if (entry.legacy || bodyHash !== void 0 && entry.bodyHash === void 0) {
          entry.legacy = false;
          if (bodyHash !== void 0) entry.bodyHash = bodyHash;
          this.persist();
        }
        return entry.suppressed ? "suppressed" : "matched";
      }
      if (bodyHash !== void 0 && entry.bodyHash !== void 0 && entry.bodyHash === bodyHash) {
        entry.fingerprint = fingerprint;
        entry.legacy = false;
        this.persist();
        return entry.suppressed ? "suppressed" : "matched";
      }
      const legacyPlaceholder = entry.legacy && (entry.fingerprint === notificationDedupeKey(title, LEGACY_PLACEHOLDER_BODY) || entry.fingerprint === notificationDedupeKey("Messenger", LEGACY_PLACEHOLDER_BODY));
      if (!legacyPlaceholder) return "mismatched";
      entry.fingerprint = fingerprint;
      entry.legacy = false;
      entry.bodyHash = bodyHash;
      this.persist();
      return "migrated";
    }
    markNotified(conversationKey, fingerprint, bodyHash) {
      this.markHandled(conversationKey, fingerprint, bodyHash, false);
    }
    markSuppressed(conversationKey, fingerprint, bodyHash) {
      this.markHandled(conversationKey, fingerprint, bodyHash, true);
    }
    markHandled(conversationKey, fingerprint, bodyHash, suppressed) {
      this.readStreaks.delete(conversationKey);
      const retired = this.readFingerprints.delete(conversationKey);
      const current2 = this.entries.get(conversationKey);
      if (current2?.fingerprint === fingerprint && !current2.legacy) {
        let changed = false;
        if (bodyHash !== void 0 && current2.bodyHash !== bodyHash) {
          current2.bodyHash = bodyHash;
          changed = true;
        }
        if (current2.suppressed !== suppressed) {
          current2.suppressed = suppressed;
          changed = true;
        }
        if (changed || retired) this.persist();
        return;
      }
      this.entries.delete(conversationKey);
      this.entries.set(conversationKey, { fingerprint, legacy: false, bodyHash, suppressed });
      while (this.entries.size > NOTIFIED_STORE_LIMIT) {
        const oldest = this.entries.keys().next().value;
        this.entries.delete(oldest);
        this.readStreaks.delete(oldest);
        this.observedUnread.delete(oldest);
        this.readFingerprints.delete(oldest);
      }
      this.persist();
    }
    /**
     * Forget conversations that are rendered without an unread preview — the
     * user has read them, so an identical future preview must notify again.
     * Persisted entries must remain continuously observed read for
     * [[STABLE_READ_MS]] until this document has first established their unread
     * state. After that, [[READ_DROP_CONFIRM_MS]] and
     * [[READ_DROP_MIN_OBSERVATIONS]] together confirm a real unread-to-read
     * transition. An unread or missing observation resets the streak so
     * virtualized rows cannot accumulate read time off-screen.
     *
     * `listHydrated` — every rendered row currently carries preview text. A
     * partially hydrated list is precisely when a still-unread row renders its
     * text before its unread styling, so such a scan is treated as no evidence
     * either way: it neither advances nor is allowed to satisfy a streak.
     */
    observeRead(unreadKeys, observedKeys, observedAt = Date.now(), listHydrated = true) {
      let dropped = false;
      const observed = new Set(observedKeys);
      for (const key of this.readStreaks.keys()) {
        if (!observed.has(key)) this.readStreaks.delete(key);
      }
      for (const key of observed) {
        if (!listHydrated) {
          this.readStreaks.delete(key);
          continue;
        }
        if (unreadKeys.has(key)) {
          this.readStreaks.delete(key);
          if (this.entries.has(key)) this.observedUnread.add(key);
          continue;
        }
        if (!this.entries.has(key)) continue;
        const streak = this.readStreaks.get(key);
        if (streak === void 0 || observedAt < streak.since) {
          this.readStreaks.set(key, { since: observedAt, observations: 1 });
          continue;
        }
        streak.observations += 1;
        const confirmAfter = this.observedUnread.has(key) ? READ_DROP_CONFIRM_MS : STABLE_READ_MS;
        if (observedAt - streak.since < confirmAfter) continue;
        if (streak.observations < READ_DROP_MIN_OBSERVATIONS) continue;
        this.readStreaks.delete(key);
        this.observedUnread.delete(key);
        this.readFingerprints.delete(key);
        this.readFingerprints.set(key, {
          fingerprint: this.entries.get(key).fingerprint,
          retiredAt: Date.now()
        });
        while (this.readFingerprints.size > NOTIFIED_STORE_LIMIT) {
          this.readFingerprints.delete(this.readFingerprints.keys().next().value);
        }
        this.entries.delete(key);
        dropped = true;
      }
      if (dropped) this.persist();
    }
  };
  var HASH_RE = /^[0-9a-f]{16}$/;
  var MIN_TRUNCATED_MATCH_LENGTH = 40;
  var TITLE_PREFIX_LIMIT = 80;
  var BODY_PREFIX_LIMIT = 240;
  var PAGE_RECEIPT_LIMIT = 20;
  var PAGE_NOTIFICATION_RECEIPT_TTL_MS = 12e4;
  var DRAFT_RECEIPT_TTL_MS = 24 * 60 * 60 * 1e3;
  var receiptMatch = (receipt) => ({
    nativeId: receipt.nativeId,
    ...receipt.nativeDelivery === void 0 ? {} : { nativeDelivery: receipt.nativeDelivery },
    ...receipt.suppressedDraft ? { suppressedDraft: true } : {}
  });
  var feedUtf8Replacement = (state3) => {
    fnv64Byte(state3, 239);
    fnv64Byte(state3, 191);
    fnv64Byte(state3, 189);
  };
  var opaqueTextIdentity = (value, prefixLimit) => {
    const prefixes = [];
    const lastPrefix = Math.min(value.length - 1, prefixLimit);
    const state3 = { hi: FNV_OFFSET_HI, lo: FNV_OFFSET_LO };
    for (let i = 0; i < value.length; i++) {
      const unit = value.charCodeAt(i);
      if (unit < 128) {
        fnv64Byte(state3, unit);
      } else if (unit < 2048) {
        fnv64Byte(state3, 192 | unit >> 6);
        fnv64Byte(state3, 128 | unit & 63);
      } else if (unit >= 55296 && unit <= 56319) {
        const next = i + 1 < value.length ? value.charCodeAt(i + 1) : 0;
        if (next >= 56320 && next <= 57343) {
          const splitLength = i + 1;
          if (splitLength >= MIN_TRUNCATED_MATCH_LENGTH && splitLength <= lastPrefix) {
            const split = { hi: state3.hi, lo: state3.lo };
            feedUtf8Replacement(split);
            prefixes.push([splitLength, fnv64Hex(split.hi, split.lo)]);
          }
          const cp = 65536 + (unit - 55296 << 10) + (next - 56320);
          fnv64Byte(state3, 240 | cp >> 18);
          fnv64Byte(state3, 128 | cp >> 12 & 63);
          fnv64Byte(state3, 128 | cp >> 6 & 63);
          fnv64Byte(state3, 128 | cp & 63);
          i++;
        } else {
          feedUtf8Replacement(state3);
        }
      } else if (unit >= 56320 && unit <= 57343) {
        feedUtf8Replacement(state3);
      } else {
        fnv64Byte(state3, 224 | unit >> 12);
        fnv64Byte(state3, 128 | unit >> 6 & 63);
        fnv64Byte(state3, 128 | unit & 63);
      }
      const length = i + 1;
      if (length >= MIN_TRUNCATED_MATCH_LENGTH && length <= lastPrefix) {
        prefixes.push([length, fnv64Hex(state3.hi, state3.lo)]);
      }
    }
    return { length: value.length, full: fnv64Hex(state3.hi, state3.lo), prefixes };
  };
  var opaqueNotificationIdentity = (title, body) => {
    const normalizedTitle = normalizeNotificationText(title);
    const normalizedBody = normalizeNotificationText(body);
    const group = splitGroupSender(normalizedBody);
    return {
      title: opaqueTextIdentity(normalizedTitle, TITLE_PREFIX_LIMIT),
      body: opaqueTextIdentity(normalizedBody, BODY_PREFIX_LIMIT),
      sender: group.sender === null ? null : hashText(group.sender),
      message: opaqueTextIdentity(group.message, BODY_PREFIX_LIMIT)
    };
  };
  var opaqueTextMatches = (left, right) => {
    if (left.full === right.full) return true;
    const [shorter, longer] = left.length <= right.length ? [left, right] : [right, left];
    if (shorter.length < MIN_TRUNCATED_MATCH_LENGTH) return false;
    return longer.prefixes.some(
      ([length, fingerprint]) => length === shorter.length && fingerprint === shorter.full
    );
  };
  var opaqueNotificationMatches = (left, right) => {
    if (!opaqueTextMatches(left.title, right.title)) return false;
    return opaqueNotificationBodyMatches(left, right);
  };
  var opaqueNotificationBodyMatches = (left, right) => {
    if (left.body.length === 0 || right.body.length === 0) return true;
    if (opaqueTextMatches(left.body, right.body)) return true;
    const sendersCompatible = left.sender === null || right.sender === null || left.sender === right.sender;
    return sendersCompatible && opaqueTextMatches(left.message, right.message);
  };
  var receiptMatches = (receipt, identity) => receipt.thread || receipt.draftThread ? opaqueNotificationBodyMatches(receipt.identity, identity) || opaqueTextMatches(receipt.identity.body, identity.message) : opaqueNotificationMatches(receipt.identity, identity);
  var validOpaqueTextIdentity = (value, prefixLimit) => {
    if (!value || typeof value !== "object") return false;
    const identity = value;
    return Number.isSafeInteger(identity.length) && identity.length >= 0 && typeof identity.full === "string" && HASH_RE.test(identity.full) && Array.isArray(identity.prefixes) && identity.prefixes.length <= prefixLimit - MIN_TRUNCATED_MATCH_LENGTH + 1 && identity.prefixes.every(
      (prefix) => Array.isArray(prefix) && Number.isSafeInteger(prefix[0]) && prefix[0] >= MIN_TRUNCATED_MATCH_LENGTH && prefix[0] <= prefixLimit && prefix[0] < identity.length && typeof prefix[1] === "string" && HASH_RE.test(prefix[1])
    );
  };
  var validOpaqueNotificationIdentity = (value) => {
    if (!value || typeof value !== "object") return false;
    const identity = value;
    return validOpaqueTextIdentity(identity.title, TITLE_PREFIX_LIMIT) && validOpaqueTextIdentity(identity.body, BODY_PREFIX_LIMIT) && validOpaqueTextIdentity(identity.message, BODY_PREFIX_LIMIT) && (identity.sender === null || typeof identity.sender === "string" && HASH_RE.test(identity.sender));
  };
  var PendingPageNotificationStore = class {
    constructor(storage = null, storageKey2 = "__chatpane_pending_page_notifications__", ttlMs = PAGE_NOTIFICATION_RECEIPT_TTL_MS, now = Date.now()) {
      __publicField(this, "storage", storage);
      __publicField(this, "storageKey", storageKey2);
      __publicField(this, "ttlMs", ttlMs);
      __publicField(this, "receipts", []);
      try {
        const parsed = JSON.parse(this.storage?.getItem(this.storageKey) || "[]");
        if (Array.isArray(parsed)) {
          for (const receipt of parsed) {
            if (!receipt || typeof receipt !== "object") continue;
            const candidate = receipt;
            if (typeof candidate.at === "number" && Number.isFinite(candidate.at) && typeof candidate.id === "number" && Number.isSafeInteger(candidate.id) && candidate.id > 0 && validOpaqueNotificationIdentity(candidate.identity) && (candidate.thread === void 0 || typeof candidate.thread === "string" && HASH_RE.test(candidate.thread)) && now - candidate.at >= 0 && now - candidate.at <= this.ttlMs) {
              this.receipts.push(candidate);
            }
          }
        }
      } catch (_) {
      }
      if (this.receipts.length > PAGE_RECEIPT_LIMIT) {
        this.receipts.splice(0, this.receipts.length - PAGE_RECEIPT_LIMIT);
      }
      this.persist();
    }
    persist() {
      try {
        this.storage?.setItem(this.storageKey, JSON.stringify(this.receipts));
      } catch (_) {
      }
    }
    prune(now) {
      let changed = false;
      for (let index = this.receipts.length - 1; index >= 0; index--) {
        const age = now - this.receipts[index].at;
        if (age < 0 || age > this.ttlMs) {
          this.receipts.splice(index, 1);
          changed = true;
        }
      }
      if (changed) this.persist();
    }
    add(title, body, id, at = Date.now(), thread2) {
      this.prune(at);
      this.receipts.push({
        at,
        id,
        identity: opaqueNotificationIdentity(title, body),
        ...thread2 && { thread: hashText(thread2) }
      });
      if (this.receipts.length > PAGE_RECEIPT_LIMIT) this.receipts.shift();
      this.persist();
    }
    remove(id) {
      const index = this.receipts.findIndex((receipt) => receipt.id === id);
      if (index === -1) return;
      this.receipts.splice(index, 1);
      this.persist();
    }
    consumeUniquelyMatching(rows, now = Date.now()) {
      this.prune(now);
      const recovered = /* @__PURE__ */ new Set();
      if (!this.receipts.length) return recovered;
      const identities = /* @__PURE__ */ new Map();
      for (const row of rows) {
        if (!identities.has(row.key)) {
          identities.set(row.key, opaqueNotificationIdentity(row.title, row.body));
        }
      }
      const remove = [];
      for (let index = 0; index < this.receipts.length; index++) {
        const receipt = this.receipts[index];
        let match = null;
        let ambiguous = false;
        for (const [key, identity] of identities) {
          if (receipt.thread && receipt.thread !== hashText(key)) continue;
          if (!receiptMatches(receipt, identity)) continue;
          if (match !== null && match !== key) {
            ambiguous = true;
            break;
          }
          match = key;
        }
        if (match === null) continue;
        remove.push(index);
        if (!ambiguous) recovered.add(match);
      }
      for (let index = remove.length - 1; index >= 0; index--) {
        this.receipts.splice(remove[index], 1);
      }
      if (remove.length) this.persist();
      return recovered;
    }
    discardReadMatches(readRows, now = Date.now()) {
      this.prune(now);
      if (!this.receipts.length) return;
      const read = [...readRows].map((row) => ({
        key: row.key ? hashText(row.key) : null,
        identity: opaqueNotificationIdentity(row.title, row.body)
      }));
      if (!read.length) return;
      let changed = false;
      for (let index = this.receipts.length - 1; index >= 0; index--) {
        const receipt = this.receipts[index];
        if (!read.some(
          ({ key, identity }) => (!receipt.thread || receipt.thread === key) && receiptMatches(receipt, identity)
        )) {
          continue;
        }
        this.receipts.splice(index, 1);
        changed = true;
      }
      if (changed) this.persist();
    }
  };
  var PageNotificationReceiptStore = class {
    constructor(storage = null, storageKey2 = "__chatpane_page_notification_receipts__", ttlMs = PAGE_NOTIFICATION_RECEIPT_TTL_MS, now = Date.now()) {
      __publicField(this, "storage", storage);
      __publicField(this, "storageKey", storageKey2);
      __publicField(this, "ttlMs", ttlMs);
      __publicField(this, "receipts", []);
      __publicField(this, "draftMismatches", new StableMismatchTracker(1e3));
      try {
        const parsed = JSON.parse(this.storage?.getItem(this.storageKey) || "[]");
        if (Array.isArray(parsed)) {
          for (const receipt of parsed) {
            if (!receipt || typeof receipt !== "object") continue;
            const candidate = receipt;
            if (typeof candidate.at === "number" && Number.isFinite(candidate.at) && typeof candidate.nativeId === "number" && Number.isSafeInteger(candidate.nativeId) && candidate.nativeId > 0 && validOpaqueNotificationIdentity(candidate.identity) && (candidate.nativeDelivery === void 0 || candidate.nativeDelivery === "accepted" || candidate.nativeDelivery === "duplicate" || candidate.nativeDelivery === "suppressed") && (candidate.draftThread === void 0 || typeof candidate.draftThread === "string" && HASH_RE.test(candidate.draftThread)) && (candidate.thread === void 0 || typeof candidate.thread === "string" && HASH_RE.test(candidate.thread)) && (candidate.suppressedDraft === void 0 || candidate.suppressedDraft === true && candidate.draftThread !== void 0) && now - candidate.at >= 0 && now - candidate.at <= (candidate.draftThread === void 0 ? this.ttlMs : DRAFT_RECEIPT_TTL_MS)) {
              this.receipts.push(candidate);
            }
          }
        }
      } catch (_) {
      }
      this.trimReceipts();
      this.persist();
    }
    trimReceipts() {
      let ordinary = this.receipts.filter((receipt) => !receipt.draftThread).length;
      let drafts = this.receipts.length - ordinary;
      for (let index = 0; ordinary > PAGE_RECEIPT_LIMIT || drafts > PAGE_RECEIPT_LIMIT; ) {
        const draft = Boolean(this.receipts[index].draftThread);
        if ((draft ? drafts : ordinary) > PAGE_RECEIPT_LIMIT) {
          this.receipts.splice(index, 1);
          if (draft) drafts--;
          else ordinary--;
        } else {
          index++;
        }
      }
    }
    persist() {
      try {
        this.storage?.setItem(this.storageKey, JSON.stringify(this.receipts));
      } catch (_) {
      }
    }
    prune(now) {
      let changed = false;
      for (let index = this.receipts.length - 1; index >= 0; index--) {
        const age = now - this.receipts[index].at;
        const ttl = this.receipts[index].draftThread ? DRAFT_RECEIPT_TTL_MS : this.ttlMs;
        if (age < 0 || age > ttl) {
          this.receipts.splice(index, 1);
          changed = true;
        }
      }
      if (changed) this.persist();
    }
    add(title, body, nativeId, at = Date.now(), draft, thread2) {
      this.prune(at);
      this.receipts.push({
        at,
        nativeId,
        identity: opaqueNotificationIdentity(title, body),
        ...draft && { draftThread: hashText(draft.threadKey), suppressedDraft: draft.suppressed },
        ...thread2 && { thread: hashText(thread2) }
      });
      this.trimReceipts();
      this.persist();
    }
    recordDelivery(nativeId, delivery) {
      const receipt = this.receipts.find((candidate) => candidate.nativeId === nativeId);
      if (!receipt) return;
      receipt.nativeDelivery = delivery;
      this.persist();
    }
    retainForDraft(nativeId, threadKey) {
      const receipt = this.receipts.find((candidate) => candidate.nativeId === nativeId);
      if (!receipt) return;
      receipt.draftThread = hashText(threadKey);
      this.trimReceipts();
      this.persist();
    }
    retainSuppressedDraft(nativeId, threadKey) {
      const receipt = this.receipts.find((candidate) => candidate.nativeId === nativeId);
      if (!receipt) return;
      receipt.draftThread = hashText(threadKey);
      receipt.suppressedDraft = true;
      this.trimReceipts();
      this.persist();
    }
    retireDraftsWithDifferentPreview(rows, now = Date.now()) {
      this.prune(now);
      const draftThreads = /* @__PURE__ */ new Set();
      for (const receipt of this.receipts) {
        if (receipt.draftThread) draftThreads.add(receipt.draftThread);
      }
      if (!draftThreads.size) {
        this.draftMismatches.clear();
        return null;
      }
      const previews = /* @__PURE__ */ new Map();
      for (const row of rows) {
        const key = hashText(row.key);
        if (!draftThreads.has(key)) continue;
        const identities = previews.get(key) ?? [];
        identities.push(opaqueNotificationIdentity(row.title, row.body));
        previews.set(key, identities);
      }
      const mismatches = [];
      for (const receipt of this.receipts) {
        if (!receipt.draftThread) continue;
        const identities = previews.get(receipt.draftThread);
        if (!identities?.length || identities.some((identity) => opaqueNotificationBodyMatches(receipt.identity, identity)) || identities.some((identity) => identity.body.full !== identities[0].body.full))
          continue;
        mismatches.push([`${receipt.at}:${receipt.nativeId}`, identities[0].body.full]);
      }
      const observation = this.draftMismatches.observe(mismatches, now);
      if (!observation.recovered.length) return observation.confirmInMs;
      const retired = new Set(observation.recovered);
      const remaining = this.receipts.filter(
        (receipt) => !retired.has(`${receipt.at}:${receipt.nativeId}`)
      );
      this.receipts.splice(0, this.receipts.length, ...remaining);
      this.persist();
      return observation.confirmInMs;
    }
    consumeMatching(row, now = Date.now()) {
      this.prune(now);
      if (!this.receipts.length) return null;
      const identity = opaqueNotificationIdentity(row.title, row.body);
      for (let index = this.receipts.length - 1; index >= 0; index--) {
        const receipt = this.receipts[index];
        if (receipt.draftThread && receipt.draftThread !== hashText(row.key || "")) continue;
        if (receipt.thread && receipt.thread !== hashText(row.key || "")) continue;
        if (!receiptMatches(receipt, identity)) continue;
        this.receipts.splice(index, 1);
        this.persist();
        return receiptMatch(receipt);
      }
      return null;
    }
    /**
     * Consume receipts that match exactly one of the given rows, keyed by that
     * row's conversation key. A receipt is only title/body identity, so when
     * several visible threads share the same display text, guessing would route
     * the native click to the wrong conversation and mark it delivered — an
     * ambiguous receipt is DROPPED instead: Messenger virtualizes the list, so
     * waiting for a unique match could just as well settle it onto the wrong
     * twin once the other scrolls away. Duplicate anchors for one thread count
     * as a single row. A draft receipt also requires its known thread key.
     */
    consumeUniquelyMatching(rows, now = Date.now()) {
      this.prune(now);
      const consumed = /* @__PURE__ */ new Map();
      if (!this.receipts.length) return consumed;
      const identities = /* @__PURE__ */ new Map();
      for (const row of rows) {
        const matches = identities.get(row.key) ?? [];
        matches.push(opaqueNotificationIdentity(row.title, row.body));
        identities.set(row.key, matches);
      }
      const remove = [];
      for (let index = 0; index < this.receipts.length; index++) {
        const receipt = this.receipts[index];
        let match = null;
        let ambiguous = false;
        let defer = false;
        for (const [key, candidates] of identities) {
          if (receipt.draftThread && receipt.draftThread !== hashText(key)) continue;
          if (receipt.thread && receipt.thread !== hashText(key)) continue;
          if (!candidates.some((identity) => receiptMatches(receipt, identity))) continue;
          if (candidates.some((identity) => identity.body.full !== candidates[0].body.full)) {
            if (receipt.draftThread) defer = true;
            else ambiguous = true;
          }
          if (match !== null && match !== key) {
            ambiguous = true;
            break;
          }
          match = key;
        }
        if (match === null || defer) continue;
        remove.push(index);
        if (ambiguous || consumed.has(match)) continue;
        consumed.set(match, receiptMatch(receipt));
      }
      for (let i = remove.length - 1; i >= 0; i--) this.receipts.splice(remove[i], 1);
      if (remove.length) this.persist();
      return consumed;
    }
    /**
     * Drop receipts whose notification was evidently read: the receipt matches
     * a read rendered row. Left in place, it would survive up to its TTL and
     * later swallow the pairing for a NEW identical-text message, suppressing
     * that message's only notification. This drops even when an unread twin
     * shares the text — the receipt's true thread is unknowable then, and a
     * duplicate fallback (absorbed by the native dedupe) beats misrouting the
     * click or marking the wrong thread delivered. Draft receipts have a known
     * thread, so only that row can retire them.
     */
    discardReadMatches(readRows, now = Date.now()) {
      this.prune(now);
      if (!this.receipts.length) return;
      const read = [...readRows].map((row) => ({
        key: row.key ? hashText(row.key) : null,
        identity: opaqueNotificationIdentity(row.title, row.body)
      }));
      if (!read.length) return;
      let changed = false;
      for (let index = this.receipts.length - 1; index >= 0; index--) {
        const receipt = this.receipts[index];
        if (!read.some(
          ({ key, identity }) => (!receipt.draftThread || receipt.draftThread === key) && (!receipt.thread || receipt.thread === key) && receiptMatches(receipt, identity)
        )) {
          continue;
        }
        this.receipts.splice(index, 1);
        changed = true;
      }
      if (changed) this.persist();
    }
  };
  var PageNotificationQueue = class {
    constructor() {
      __publicField(this, "signals", []);
    }
    add(signal) {
      if (!signal.matchPromise) {
        signal.matchPromise = new Promise((resolve) => {
          signal.settleMatch = resolve;
        });
      }
      this.signals.push(signal);
      if (this.signals.length > 20) this.signals.shift();
      return signal;
    }
    /**
     * Return (and remove) the queued page signal that matches this row, or null.
     * Returning the signal — rather than a boolean — lets the caller reach its
     * `nativeId` and route the already-emitted page-first notification.
     */
    consumeMatching(row, rowChangeAt, matchWindowMs, candidateRows) {
      for (let index2 = this.signals.length - 1; index2 >= 0; index2--) {
        const signal2 = this.signals[index2];
        const age = rowChangeAt - signal2.at;
        if (age > matchWindowMs) {
          this.signals.splice(index2, 1);
        }
      }
      const matches = [];
      for (let index2 = this.signals.length - 1; index2 >= 0; index2--) {
        const signal2 = this.signals[index2];
        const age = rowChangeAt - signal2.at;
        if (signal2.thread !== void 0 && row.key !== void 0 && row.key !== signal2.thread)
          continue;
        if (age >= 0 && pageNotificationMatchesRow(signal2, row)) matches.push(index2);
      }
      if (matches.length !== 1) {
        for (const index2 of matches) this.signals.splice(index2, 1);
        return null;
      }
      const index = matches[0];
      const signal = this.signals[index];
      if (candidateRows) {
        const candidateKeys = /* @__PURE__ */ new Set();
        for (const candidate of candidateRows) {
          if (signal.thread !== void 0 && candidate.key !== signal.thread) continue;
          if (pageNotificationMatchesRow(signal, candidate)) candidateKeys.add(candidate.key);
        }
        if (candidateKeys.size !== 1 || row.key !== void 0 && !candidateKeys.has(row.key)) {
          this.signals.splice(index, 1);
          return null;
        }
      }
      this.signals.splice(index, 1);
      signal.matched = true;
      signal.settleMatch?.();
      return signal;
    }
    /** A unique draft title can route every concurrent signal for that thread. */
    consumeMatchingDraft(row, rowChangeAt, matchWindowMs, candidateRows) {
      const candidates = [...candidateRows];
      const matched = [];
      for (let index = this.signals.length - 1; index >= 0; index--) {
        const signal = this.signals[index];
        const age = rowChangeAt - signal.at;
        if (age > matchWindowMs) {
          this.signals.splice(index, 1);
          continue;
        }
        if (age < 0 || signal.draftTitleAmbiguous || signal.thread !== void 0 && signal.thread !== row.key || !notificationTextMatches(signal.title, "", row.title, ""))
          continue;
        const unique = uniqueNotificationTitleMatch(
          signal.title,
          signal.thread === void 0 ? candidates : candidates.filter((candidate) => candidate.key === signal.thread)
        );
        if (unique?.key !== row.key) {
          if (!unique) {
            if (signal.suppressedBeforeMatch) signal.draftTitleAmbiguous = true;
            else this.signals.splice(index, 1);
          }
          continue;
        }
        this.signals.splice(index, 1);
        signal.matched = true;
        signal.settleMatch?.();
        matched.push(signal);
      }
      return matched.reverse();
    }
    discard(signal) {
      const index = this.signals.indexOf(signal);
      if (index !== -1) this.signals.splice(index, 1);
    }
  };
  function waitForPageNotificationMatch(signal, timeoutMs, cancel) {
    if (signal.matched) return Promise.resolve("matched");
    if (!signal.matchPromise) return Promise.resolve("timeout");
    if (cancel?.aborted) return Promise.resolve("cancelled");
    return new Promise((resolve) => {
      let settled = false;
      const finish = (result) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer2);
        cancel?.removeEventListener("abort", onCancel);
        resolve(result);
      };
      const onCancel = () => finish("cancelled");
      const timer2 = setTimeout(() => finish("timeout"), timeoutMs);
      cancel?.addEventListener("abort", onCancel, { once: true });
      signal.matchPromise.then(() => finish("matched"));
    });
  }
  var NotificationCorrelationQueue = class {
    constructor(rowLimit = 50) {
      __publicField(this, "rowLimit", rowLimit);
      __publicField(this, "pages", new PageNotificationQueue());
      __publicField(this, "rows", /* @__PURE__ */ new Map());
    }
    addPage(signal) {
      return this.pages.add(signal);
    }
    consumePageForRow(row, rowChangeAt, matchWindowMs, candidateRows) {
      return this.pages.consumeMatching(row, rowChangeAt, matchWindowMs, candidateRows);
    }
    consumePagesForDraft(row, rowChangeAt, matchWindowMs, candidateRows) {
      return this.pages.consumeMatchingDraft(row, rowChangeAt, matchWindowMs, candidateRows);
    }
    discardPage(signal) {
      this.pages.discard(signal);
    }
    addRow(row) {
      const previous = this.rows.get(row.key);
      this.rows.delete(row.key);
      this.rows.set(row.key, row);
      if (this.rows.size > this.rowLimit) {
        const evicted = this.removeRow(this.rows.keys().next().value);
        if (evicted) return { row: evicted, reason: "capacity" };
      }
      return previous ? { row: previous, reason: "replaced" } : void 0;
    }
    getRow(key) {
      return this.rows.get(key);
    }
    removeRow(key) {
      const row = this.rows.get(key);
      this.rows.delete(key);
      return row;
    }
    consumeRowForPage(title, body, at, matchWindowMs, candidateRows, thread2) {
      const page2 = { title, body, thread: thread2 };
      const matches = [...this.rows.values()].filter((row) => {
        const age = at - row.at;
        return (thread2 === void 0 || row.key === thread2) && age >= 0 && age <= matchWindowMs && pageNotificationMatchesRow(page2, row);
      });
      if (matches.length !== 1) return null;
      if (candidateRows) {
        const candidateKeys = /* @__PURE__ */ new Set();
        for (const candidate of candidateRows) {
          if (thread2 !== void 0 && candidate.key !== thread2) continue;
          if (pageNotificationMatchesRow(page2, candidate)) candidateKeys.add(candidate.key);
        }
        if (candidateKeys.size !== 1 || !candidateKeys.has(matches[0].key)) return null;
      }
      return this.removeRow(matches[0].key) ?? null;
    }
  };
  var UnreadArrivalTracker = class {
    constructor() {
      __publicField(this, "changedAt", /* @__PURE__ */ new Map());
      __publicField(this, "unreadCount", null);
      __publicField(this, "sawUncorroboratedZero", false);
    }
    markRowsChanged(keys, at) {
      for (const key of keys) {
        this.changedAt.set(key, { changedAt: at, eligibleUntil: at, deferred: false });
      }
    }
    /**
     * `zeroCorroborated` — the caller observed a fully hydrated conversation
     * list containing no unread rows, so a zero count is the inbox's real
     * state rather than a still-unstamped title. Only a corroborated zero can
     * establish an all-read baseline; elapsed time cannot prove hydration.
     *
     * `readObservedKeys` — threads this document has already seen rendered
     * hydrated-and-read. A mutated row from that set turning up in a first
     * count increase is a real read→unread transition, never title hydration
     * (hydrating rows are never observed read first), so it can be reported
     * after an uncorroborated zero.
     */
    observeUnreadCount(count, at, maxMutationAgeMs, zeroCorroborated = false, readObservedKeys, currentUnreadKeys, blockedUnreadKeys) {
      for (const [key, candidate] of this.changedAt) {
        candidate.eligibleUntil = Math.max(
          candidate.eligibleUntil,
          candidate.changedAt + maxMutationAgeMs
        );
        if (at > candidate.eligibleUntil) this.changedAt.delete(key);
      }
      if (this.unreadCount === null && count === 0 && !zeroCorroborated) {
        this.sawUncorroboratedZero = true;
        return [];
      }
      const previous = this.unreadCount;
      this.unreadCount = count;
      if (previous === null) {
        if (this.sawUncorroboratedZero && count > 0 && readObservedKeys) {
          const eligibleTransitions = [...this.changedAt].filter(([key]) => readObservedKeys.has(key)).sort((left, right) => right[1].changedAt - left[1].changedAt);
          const blockedTransitions = eligibleTransitions.filter(([key]) => blockedUnreadKeys?.has(key)).slice(0, count).length;
          const transitions = eligibleTransitions.filter(
            ([key]) => !blockedUnreadKeys?.has(key) && (currentUnreadKeys === void 0 || currentUnreadKeys.has(key))
          ).slice(0, Math.max(0, count - blockedTransitions)).map(([key]) => key);
          if (transitions.length) {
            this.changedAt.clear();
            return transitions;
          }
        }
        this.changedAt.clear();
        return [];
      }
      const delta = Math.max(0, count - previous);
      const eligible = [...this.changedAt].sort(
        (left, right) => right[1].changedAt - left[1].changedAt
      );
      if (delta === 0) {
        for (const [, candidate] of eligible) candidate.deferred = true;
        return [];
      }
      const attributable = eligible.filter(
        ([key]) => blockedUnreadKeys?.has(key) || currentUnreadKeys === void 0 || currentUnreadKeys.has(key)
      );
      const fresh = attributable.filter(([, candidate]) => !candidate.deferred);
      const attributionPool = fresh.length > 0 ? fresh : attributable;
      if (fresh.length > 0) {
        for (const [key, candidate] of attributable) {
          if (candidate.deferred) this.changedAt.delete(key);
        }
      }
      const blocked = attributionPool.filter(([key]) => blockedUnreadKeys?.has(key));
      if (blocked.length > 0) {
        for (const [key] of attributionPool) this.changedAt.delete(key);
        return [];
      }
      const candidates = attributionPool.filter(
        ([key]) => !blockedUnreadKeys?.has(key) && (currentUnreadKeys === void 0 || currentUnreadKeys.has(key))
      ).slice(0, delta).map(([key]) => key);
      for (const key of candidates) this.changedAt.delete(key);
      for (const [, candidate] of attributionPool) candidate.deferred = true;
      return candidates;
    }
  };
  var StableMismatchTracker = class {
    constructor(stableMs) {
      __publicField(this, "stableMs", stableMs);
      __publicField(this, "streaks", /* @__PURE__ */ new Map());
    }
    clear() {
      this.streaks.clear();
    }
    observe(mismatches, at = Date.now()) {
      const seen = /* @__PURE__ */ new Set();
      const recovered = [];
      let confirmInMs = null;
      for (const [key, fingerprint] of mismatches) {
        if (seen.has(key)) continue;
        seen.add(key);
        const streak = this.streaks.get(key);
        if (streak?.fingerprint === fingerprint) {
          if (at < streak.since) {
            streak.since = at;
            streak.reported = false;
          }
          const remaining = Math.max(0, this.stableMs - (at - streak.since));
          if (!streak.reported && remaining === 0) {
            streak.reported = true;
            recovered.push(key);
          } else if (!streak.reported) {
            confirmInMs = confirmInMs === null ? remaining : Math.min(confirmInMs, remaining);
          }
          continue;
        }
        const reported = this.stableMs === 0;
        this.streaks.set(key, { fingerprint, since: at, reported });
        if (reported) {
          recovered.push(key);
        } else {
          confirmInMs = confirmInMs === null ? this.stableMs : Math.min(confirmInMs, this.stableMs);
        }
      }
      for (const key of this.streaks.keys()) {
        if (!seen.has(key)) this.streaks.delete(key);
      }
      return { recovered, confirmInMs };
    }
  };
  function groupPreviewSender(value) {
    return splitGroupSender(value.replace(/\s+/g, " ").trim()).sender || "";
  }
  function notificationPresentation(title, body, isGroup, photos) {
    const { sender, message } = splitGroupSender(body);
    if (isGroup && sender && message.trim() && (photos.sender || !photos.thread)) {
      return { title: sender, subtitle: title, body: message, icon: photos.sender };
    }
    return { title, subtitle: "", body, icon: photos.thread };
  }
  function notificationTextMatches(pageTitle, pageBody, rowTitle, rowBody) {
    const normalizedPageTitle = normalizeNotificationText(pageTitle);
    const normalizedRowTitle = normalizeNotificationText(rowTitle);
    const titlesMatch = matchesExactOrTruncated(normalizedPageTitle, normalizedRowTitle);
    const normalizedPageBody = normalizeNotificationText(pageBody);
    const normalizedRowBody = normalizeNotificationText(rowBody);
    const page2 = splitGroupSender(normalizedPageBody);
    const row = splitGroupSender(normalizedRowBody);
    const sendersCompatible = page2.sender === null || row.sender === null || page2.sender === row.sender;
    return titlesMatch && (!normalizedPageBody || !normalizedRowBody || matchesExactOrTruncated(normalizedPageBody, normalizedRowBody) || sendersCompatible && matchesExactOrTruncated(page2.message, row.message));
  }
  function pageNotificationMatchesRow(page2, row) {
    if (page2.thread === void 0 || page2.thread !== row.key) {
      return notificationTextMatches(page2.title, page2.body, row.title, row.body);
    }
    return notificationTextMatches("", page2.body, "", row.body) || matchesExactOrTruncated(
      normalizeNotificationText(page2.body),
      splitGroupSender(normalizeNotificationText(row.body)).message
    );
  }
  function uniqueNotificationTitleMatch(title, rows) {
    let match = null;
    for (const row of rows) {
      if (!notificationTextMatches(title, "", row.title, "")) continue;
      if (match && match.key !== row.key) return null;
      match = row;
    }
    return match;
  }

  // inject/src/messenger/lib/notification-links.ts
  function linkTarget(value) {
    if (!/^https?:\/\/\S+$/i.test(value)) return null;
    try {
      const url = new URL(stripFacebookTracking(value, value));
      if (!/^https?:$/.test(url.protocol)) return null;
      const host = url.hostname.toLowerCase().replace(/^www\./, "");
      const youtube = ["youtube.com", "m.youtube.com", "youtu.be"].includes(host);
      const spotify = ["spotify.com", "open.spotify.com", "spotify.link"].includes(host);
      const video = youtube ? host === "youtu.be" ? url.pathname.slice(1) : url.pathname === "/watch" ? url.searchParams.get("v") : /^\/(?:shorts|live)\/([^/]+)$/.exec(url.pathname)?.[1] : null;
      const spotifyItem = host === "open.spotify.com" ? /^\/(?:intl-[a-z]{2}\/)?(track|album|artist|playlist|episode|show)\/([A-Za-z0-9]{22})\/?$/.exec(
        url.pathname
      ) : null;
      let key = url.href;
      if (video && /^[\w-]{11}$/.test(video)) key = `youtube:${video}`;
      else if (spotifyItem) key = `spotify:${spotifyItem[1]}:${spotifyItem[2]}`;
      return {
        key,
        host,
        provider: youtube ? "YouTube" : spotify ? "Spotify" : host
      };
    } catch {
      return null;
    }
  }
  function notificationLinkCards(root) {
    const cards = [];
    for (const link of root.querySelectorAll('[role="article"] a[href]')) {
      const target = linkTarget(link.href);
      if (!target || link.closest('[aria-hidden="true"]')) continue;
      const leaves = [...link.querySelectorAll("span")].filter(
        (span) => !span.closest('[aria-hidden="true"]') && !hasCandidateTextChild(span)
      );
      const labels = (leaves.length ? leaves.map(conversationNodeText) : [conversationNodeText(link)]).map((text2) => text2.replace(/\s+/g, " ").trim()).filter((text2) => {
        const label = text2.toLowerCase().replace(/^www\./, "");
        return text2 && !linkTarget(text2) && label !== target.host && label !== target.provider.toLowerCase();
      });
      const title = labels[0] || "";
      const image = [...link.querySelectorAll("img")].find((image2) => {
        const rect = image2.getBoundingClientRect();
        return !image2.closest('[aria-hidden="true"]') && !EMOJI_SOURCE_RE.test(image2.currentSrc || image2.src) && rect.width >= 96 && rect.height >= 96;
      });
      if (title || image) cards.push({ href: link.href, title, image });
    }
    return cards;
  }
  function notificationLinkImage(body, cards) {
    const target = linkTarget(body.trim());
    if (!target) return "";
    const sources2 = new Set(
      cards.filter((card) => linkTarget(card.href)?.key === target.key).map((card) => card.image?.currentSrc || card.image?.src || "").filter(Boolean)
    );
    return sources2.size === 1 ? [...sources2][0] : "";
  }
  function notificationLinkBody(body, cards = []) {
    const target = linkTarget(body.trim());
    if (!target) return body;
    const titles = new Set(
      cards.filter((card) => linkTarget(card.href)?.key === target.key).map((card) => card.title.replace(/\s+/g, " ").trim()).filter(Boolean)
    );
    const title = titles.size === 1 ? [...titles][0] : "";
    if (target.provider === "YouTube" || target.provider === "Spotify") {
      const { provider } = target;
      return title ? t("page.notification.sent_provider_link_titled", { provider, title }).slice(0, 240) : t("page.notification.sent_provider_link", { provider });
    }
    return title ? t("page.notification.sent_link", { title, host: target.host }).slice(0, 240) : body;
  }

  // inject/src/messenger/lib/reaction-notifications.ts
  function changedReaction(change, load) {
    if (!change || typeof change !== "object") return null;
    const { operation, value } = change;
    if (operation !== "add" && operation !== "put" || !value || typeof value !== "object") {
      return null;
    }
    const row = value;
    const thread2 = pageId(row.threadKey, load);
    const actor = pageId(row.actorId, load);
    const message = typeof row.messageId === "string" ? row.messageId : "";
    const emoji = typeof row.reaction === "string" ? row.reaction.trim() : "";
    if (!thread2 || !actor || !message || !emoji) return null;
    const at = messengerMillis(row.reactionCreationTimestampMs, load) || messengerMillis(row.timestampMs, load) || null;
    return { thread: thread2, message, actor, emoji, at };
  }
  var reactionKey = (reaction) => `${reaction.thread}:${reaction.message}:${reaction.actor}:${reaction.emoji}:${reaction.at}`;
  var ANNOUNCED_LIMIT = 200;
  var ReactionAnnouncements = class {
    /** `since`: when watching began, on Facebook's clock. */
    constructor(since) {
      __publicField(this, "since", since);
      __publicField(this, "announced", /* @__PURE__ */ new Set());
    }
    /**
     * Whether `reaction` is news to `account`: someone else's, made since
     * watching began and not caught up late (after sleep), and not announced
     * already. Whose message it reacts to is for the caller to check.
     */
    first(reaction, account4, now) {
      if (reaction.actor === account4 || reaction.at === null || reaction.at < this.since) {
        return false;
      }
      if (isOldNews(reaction.at, now, null)) return false;
      const key = reactionKey(reaction);
      if (this.announced.has(key)) return false;
      this.announced.add(key);
      if (this.announced.size > ANNOUNCED_LIMIT) {
        this.announced.delete(this.announced.values().next().value);
      }
      return true;
    }
  };

  // inject/src/messenger/lib/reload-safe-storage.ts
  function reloadSafeStorage(local, session) {
    if (!local && !session) return null;
    const read = (storage, key) => {
      try {
        return storage?.getItem(key) ?? null;
      } catch (_) {
        return null;
      }
    };
    const remove = (storage, key) => {
      try {
        storage?.removeItem(key);
      } catch (_) {
      }
    };
    return {
      getItem: (key) => read(local, key) ?? read(session, key),
      setItem: (key, value) => {
        try {
          local?.setItem(key, value);
        } catch (_) {
          remove(local, key);
        }
        try {
          session?.setItem(key, value);
        } catch (_) {
        }
      },
      removeItem: (key) => {
        remove(local, key);
        remove(session, key);
      }
    };
  }
  function pageReloadSafeStorage() {
    const storage = (name) => {
      try {
        return window[name];
      } catch (_) {
        return null;
      }
    };
    return reloadSafeStorage(storage("localStorage"), storage("sessionStorage"));
  }

  // inject/src/messenger/lib/thread-kind.ts
  async function readThreadIsGroup(threadId, load, timeoutMs = 750) {
    if (!/^\d+$/.test(threadId) || typeof load !== "function") return null;
    let timer2;
    const read = async () => {
      const singleton = load("LSDatabaseSingleton");
      const db = await singleton.LSDatabaseSingleton;
      const i64 = load("I64");
      const types = load("LSMessagingThreadTypeUtil");
      const threads = db?.tables?.threads;
      if (typeof threads?.get !== "function" || typeof i64?.of_string !== "function" || typeof types?.isGroup !== "function" || typeof types.isOneToOne !== "function") {
        return null;
      }
      const thread2 = await threads.get(i64.of_string(threadId));
      if (!thread2 || typeof thread2 !== "object" || !("threadType" in thread2)) return null;
      if (types.isGroup(thread2.threadType) === true) return true;
      if (types.isOneToOne(thread2.threadType) === true) return false;
      return null;
    };
    try {
      return await Promise.race([
        read().catch(() => null),
        new Promise((resolve) => {
          timer2 = setTimeout(() => resolve(null), timeoutMs);
        })
      ]);
    } finally {
      clearTimeout(timer2);
    }
  }
  var KIND_LIMIT = 500;
  var ThreadKindCache = class {
    constructor(read) {
      __publicField(this, "read", read);
      __publicField(this, "kinds", /* @__PURE__ */ new Map());
      __publicField(this, "pending", /* @__PURE__ */ new Map());
    }
    /** true for a known group chat, false for a known one-to-one, undefined if unknown. */
    isGroup(threadId) {
      return this.kinds.get(threadId);
    }
    /** Read the kind once; concurrent callers share the read. */
    ensure(threadId) {
      const known = this.kinds.get(threadId);
      if (known !== void 0) return Promise.resolve(known);
      let read = this.pending.get(threadId);
      if (!read) {
        read = this.read(threadId).catch(() => null).then((isGroup) => {
          this.pending.delete(threadId);
          if (isGroup !== null) {
            this.kinds.set(threadId, isGroup);
            if (this.kinds.size > KIND_LIMIT) this.kinds.delete(this.kinds.keys().next().value);
          }
          return isGroup;
        });
        this.pending.set(threadId, read);
      }
      return read;
    }
  };
  function suppressGroupChat(settings, isGroup) {
    return settings?.notify_group_chats === false && isGroup === true;
  }

  // inject/src/messenger/lib/thread-state.ts
  function parseMuteExpiry(raw, i64ToString) {
    try {
      if (typeof raw === "bigint") return raw;
      if (typeof raw === "number" && Number.isFinite(raw)) return BigInt(Math.trunc(raw));
      if (typeof raw === "string" && /^-?\d+$/.test(raw)) return BigInt(raw);
      if (raw != null && i64ToString) {
        const text2 = i64ToString(raw);
        if (typeof text2 !== "string" || !/^-?\d+$/.test(text2)) return null;
        return BigInt(text2);
      }
      return null;
    } catch {
      return null;
    }
  }
  function stateReader({ i64, load }, now) {
    const { isThreadUnreadForViewer } = load("MWPIsThreadUnread");
    if (typeof isThreadUnreadForViewer !== "function")
      throw new Error("Messenger thread APIs changed");
    const nowBig = BigInt(Math.floor(now));
    const i64ToString = i64.to_string?.bind(i64);
    return (thread2) => {
      if (!thread2 || typeof thread2 !== "object") return null;
      const unread = isThreadUnreadForViewer(thread2);
      const expiry = parseMuteExpiry(
        thread2.muteExpireTimeMs ?? 0,
        i64ToString
      );
      if (typeof unread !== "boolean" || expiry === null) return null;
      const state3 = { unread, muted: expiry === -1n || expiry > nowBig };
      if (expiry > nowBig && expiry <= BigInt(Number.MAX_SAFE_INTEGER))
        state3.muteUntil = Number(expiry);
      return state3;
    };
  }
  function createInboxReader(onChange) {
    let watched;
    let unsubscribe;
    let generation2 = 0;
    let cached = null;
    return (load, now) => readMessengerDatabase(load, async (access) => {
      const { db, i64, load: load2 } = access;
      const table = db.tables.threads;
      if (watched === table && cached) return cached;
      const q = load2("ReQL");
      const types = load2("LSMessagingThreadTypeUtil");
      if (typeof types?.isMessengerOrE2EEInbox !== "function" || typeof types.isArmadilloSecure !== "function" || !i64.to_string)
        return null;
      const read = stateReader(access, now);
      const query = q.fromTableAscending(table);
      if (watched !== table) {
        cached = null;
        watched = void 0;
        if (typeof unsubscribe === "function") unsubscribe();
        unsubscribe = void 0;
        if (query.subscribe) {
          try {
            unsubscribe = query.subscribe(() => {
              if (watched !== table) return;
              cached = null;
              generation2++;
              onChange();
            });
            watched = table;
          } catch {
          }
        }
      }
      const started2 = generation2;
      const rows = await q.toArrayAsync(query);
      if (!Array.isArray(rows)) return null;
      const states = /* @__PURE__ */ new Map();
      const excluded = /* @__PURE__ */ new Set();
      const unread = /* @__PURE__ */ new Map();
      for (const row of rows) {
        if (!row || typeof row !== "object") continue;
        try {
          const thread2 = row;
          const id = i64.to_string(thread2.threadKey);
          if (typeof id !== "string" || !/^\d+$/.test(id)) continue;
          if (!isInboxThread(thread2, types)) {
            if (thread2.folderName != null) excluded.add(id);
            continue;
          }
          const state3 = read(thread2);
          if (!state3) continue;
          states.set(id, state3);
          if (state3.unread) unread.set(id, state3);
        } catch {
        }
      }
      if (!states.size || started2 !== generation2) return null;
      const snapshot = { states, excluded, unread };
      if (watched === table) cached = snapshot;
      return snapshot;
    });
  }
  function readThreadStates(ids, load, now, timeoutMs = 750) {
    return readMessengerDatabase(
      load,
      async (access) => {
        const { db, i64 } = access;
        const read = stateReader(access, now);
        const states = /* @__PURE__ */ new Map();
        for (const id of ids) {
          if (!/^\d+$/.test(id)) continue;
          const state3 = read(await db.tables.threads.get(i64.of_string(id)));
          if (state3) states.set(id, state3);
        }
        return states;
      },
      timeoutMs
    );
  }
  async function readNewestMessage(id, load, timeoutMs = 750) {
    if (!/^\d+$/.test(id)) return null;
    const newest = await readMessengerDatabase(
      load,
      async ({ db, i64, load: load2 }) => {
        const q = load2("ReQL");
        const messages = db.tables.messages;
        const rows = await q.toArrayAsync(
          q.fromTableDescending(messages).getKeyRange(i64.of_string(id)).take(1)
        );
        const row = Array.isArray(rows) ? rows[0] : void 0;
        const messageId = row?.messageId;
        return typeof messageId === "string" && messageId ? { id: messageId, sender: pageId(row?.senderId, load2) } : null;
      },
      timeoutMs
    );
    return newest ?? null;
  }
  async function readMessageCall(threadId, messageId, load, timeoutMs = 750) {
    if (!/^\d+$/.test(threadId)) return null;
    const call = await readMessengerDatabase(
      load,
      async ({ db, i64, load: load2 }) => {
        const q = load2("ReQL");
        const attachments = db.tables.attachments;
        const rows = await q.toArrayAsync(
          q.fromTableAscending(attachments).getKeyRange(i64.of_string(threadId), messageId)
        );
        const unvault = messengerUnvault(load2);
        for (const row of Array.isArray(rows) ? rows : []) {
          if (!row || typeof row !== "object") continue;
          const found = callFromAttachment(row, unvault);
          if (found) return found;
        }
        return null;
      },
      timeoutMs
    );
    return call ?? null;
  }

  // inject/src/messenger/lib/unread.ts
  function unreadCountFromTitle(title) {
    const m = (title || "").match(/^\s*\((\d+)\)/);
    return m ? parseInt(m[1], 10) : 0;
  }
  function didMutedFilterPolicyChange(previous, current2) {
    return previous !== null && previous !== current2;
  }
  var UnreadListReadiness = class {
    constructor() {
      __publicField(this, "signature", "");
      __publicField(this, "since", 0);
      __publicField(this, "observations", 0);
      __publicField(this, "settling", false);
    }
    observe(rows, now = Date.now()) {
      const signature = JSON.stringify(rows);
      if (signature !== this.signature || now < this.since) {
        this.signature = signature;
        this.since = now;
        this.observations = 0;
      }
      this.observations++;
      if (rows.length === 0 || rows.some((row) => !row.hasTitle)) {
        this.settling = false;
        return false;
      }
      if (rows.every((row) => row.hydrated)) {
        this.settling = false;
        return true;
      }
      const ready2 = now - this.since >= 2e4 && this.observations >= 3;
      this.settling = !ready2;
      return ready2;
    }
    /**
     * Milliseconds until the next settling confirmation pass is useful for
     * title-only rows, or null once settled or when no list is ready to settle.
     */
    nextSettleDelay(now = Date.now()) {
      if (!this.settling) return null;
      const elapsed2 = Math.max(0, now - this.since);
      const remaining = 2e4 - elapsed2;
      if (remaining <= 0) return 1e3;
      if (this.observations < 2) {
        return Math.max(1e3, elapsed2 < 1e4 ? 1e4 - elapsed2 : remaining);
      }
      return Math.max(1e3, remaining);
    }
  };
  var MUTED_UNREAD_STORE_VERSION = 1;
  var MUTED_UNREAD_STORE_LIMIT = 500;
  var VALID_THREAD_ID_RE = /^\d{1,32}$/;
  var MUTED_UNREAD_CLEAR_CONFIRM_MS = 2e4;
  var MUTED_UNREAD_CLEAR_MIN_OBSERVATIONS = 3;
  function mutedUnreadStorageKey(cookie) {
    return accountScopedStorageKey("__chatpane_muted_unreads__", cookie);
  }
  var MutedUnreadStore = class {
    constructor(storage = null, storageKey2 = "__chatpane_muted_unreads__") {
      __publicField(this, "storage", storage);
      __publicField(this, "storageKey", storageKey2);
      __publicField(this, "ids", /* @__PURE__ */ new Set());
      __publicField(this, "clearCandidates", /* @__PURE__ */ new Map());
      try {
        const parsed = JSON.parse(this.storage?.getItem(this.storageKey) || "null");
        if (parsed && typeof parsed === "object" && "version" in parsed && parsed.version === MUTED_UNREAD_STORE_VERSION && "ids" in parsed && Array.isArray(parsed.ids)) {
          for (const id of parsed.ids.slice(-MUTED_UNREAD_STORE_LIMIT)) {
            if (typeof id === "string" && VALID_THREAD_ID_RE.test(id)) this.ids.add(id);
          }
        }
      } catch (_) {
      }
      this.persist();
    }
    get size() {
      return this.ids.size;
    }
    /** Whether any persisted muted-unread id is awaiting read/unmute confirmation. */
    get hasPendingClear() {
      return this.clearCandidates.size > 0;
    }
    /**
     * Milliseconds until the next confirmation pass for a pending clear on a
     * mounted row, or null when nothing mounted is pending. Spreads the three
     * required observations across the 20 s confirmation window so an idle list
     * confirms and stops polling.
     */
    nextClearCheckDelay(now = Date.now(), mountedIds) {
      if (this.clearCandidates.size === 0) return null;
      let soonest = Number.POSITIVE_INFINITY;
      const midpoint = Math.ceil(MUTED_UNREAD_CLEAR_CONFIRM_MS / 2);
      for (const [id, candidate] of this.clearCandidates) {
        if (mountedIds && !mountedIds.has(id)) continue;
        const elapsed2 = Math.max(0, now - candidate.since);
        const remaining = MUTED_UNREAD_CLEAR_CONFIRM_MS - elapsed2;
        if (remaining <= 0) {
          soonest = Math.min(soonest, 1e3);
        } else if (candidate.observations < MUTED_UNREAD_CLEAR_MIN_OBSERVATIONS - 1) {
          soonest = Math.min(soonest, elapsed2 < midpoint ? midpoint - elapsed2 : remaining);
        } else {
          soonest = Math.min(soonest, remaining);
        }
      }
      return Number.isFinite(soonest) ? Math.max(1e3, soonest) : null;
    }
    reconcile(observed, observedAt = Date.now()) {
      const rows = [...observed].filter(({ id }) => VALID_THREAD_ID_RE.test(id));
      const observedIds = new Set(rows.map(({ id }) => id));
      for (const id of this.clearCandidates.keys()) {
        if (!observedIds.has(id)) this.clearCandidates.delete(id);
      }
      let changed = false;
      for (const thread2 of rows) {
        if (thread2.unread && thread2.muted) {
          this.clearCandidates.delete(thread2.id);
          if (!this.ids.has(thread2.id)) {
            this.ids.add(thread2.id);
            changed = true;
          }
          continue;
        }
        if (thread2.hydrated === false) {
          this.clearCandidates.delete(thread2.id);
          continue;
        }
        if (!this.ids.has(thread2.id)) {
          this.clearCandidates.delete(thread2.id);
          continue;
        }
        const candidate = this.clearCandidates.get(thread2.id);
        if (candidate === void 0 || observedAt < candidate.since) {
          this.clearCandidates.set(thread2.id, { since: observedAt, observations: 1 });
          continue;
        }
        candidate.observations += 1;
        if (observedAt - candidate.since >= MUTED_UNREAD_CLEAR_CONFIRM_MS && candidate.observations >= MUTED_UNREAD_CLEAR_MIN_OBSERVATIONS) {
          this.clearCandidates.delete(thread2.id);
          this.ids.delete(thread2.id);
          changed = true;
        }
      }
      while (this.ids.size > MUTED_UNREAD_STORE_LIMIT) {
        const oldest = this.ids.values().next().value;
        this.ids.delete(oldest);
        this.clearCandidates.delete(oldest);
        changed = true;
      }
      if (changed) this.persist();
    }
    invalidate(id) {
      this.clearCandidates.delete(id);
      if (!this.ids.delete(id)) return;
      this.persist();
    }
    persist() {
      try {
        this.storage?.setItem(
          this.storageKey,
          JSON.stringify({ version: MUTED_UNREAD_STORE_VERSION, ids: [...this.ids] })
        );
      } catch (_) {
      }
    }
  };
  function reconcileUnreadMessageCount(titleCount, unreadConversations, conversationListTrustworthy, mutedUnreadKnown = false, previousFilteredCount = null) {
    if (mutedUnreadKnown) {
      return conversationListTrustworthy ? unreadConversations : previousFilteredCount;
    }
    if (!conversationListTrustworthy) return titleCount;
    if (unreadConversations === 0) return 0;
    return Math.max(titleCount, unreadConversations);
  }
  function reconcileUnreadConversationCount(unreadConversations, conversationListTrustworthy, ignoresMuted, previousFilteredCount) {
    return ignoresMuted && !conversationListTrustworthy ? previousFilteredCount : unreadConversations;
  }

  // inject/src/messenger/features/reaction-notifications.ts
  var TRACE2 = "ChatpaneReactionNotifications";
  var LIST_POLL_MS = 1e3;
  var LIST_POLL_MAX_MS = 3e4;
  function watchReactions(announce2) {
    if (window.opener) return;
    let wait = LIST_POLL_MS;
    const waitForList = () => {
      if (!isMessengerContentPath(location.pathname)) {
        wait = Math.min(wait * 2, LIST_POLL_MAX_MS);
        setTimeout(waitForList, wait);
        return;
      }
      wait = LIST_POLL_MS;
      if (!chatRows().length) {
        setTimeout(waitForList, wait);
        return;
      }
      subscribe(announce2);
    };
    setTimeout(waitForList, LIST_POLL_MS);
  }
  function subscribe(announce2) {
    loadFacebookModules(pageRequire(), ["ReQL", "LSDatabaseSingleton", "I64"]).then(async ([q, singleton]) => {
      const load = pageRequire();
      const db = await singleton?.LSDatabaseSingleton;
      const table = db?.tables?.reactions;
      const reactions = table ? q.fromTableAscending(table) : void 0;
      if (typeof reactions?.subscribe !== "function" || typeof db?.runInTransaction !== "function") {
        diag("notify.reactions", "Messenger's reaction APIs changed");
        return;
      }
      const now = () => serverNowMs(load) ?? Date.now();
      const announcements = new ReactionAnnouncements(now());
      reactions.subscribe((_event, change) => {
        const reaction = changedReaction(change, load);
        const account4 = accountId(document.cookie);
        if (!reaction || !account4 || !announcements.first(reaction, account4, now())) return;
        ownMessageText(db, load, reaction, account4).then((text2) => {
          if (text2 !== void 0) announce2(reaction, text2);
        }).catch(() => {
        });
      });
    }).catch(() => diag("notify.reactions", "Messenger's reaction APIs did not load"));
  }
  async function ownMessageText(db, load, reaction, account4) {
    const message = await db.runInTransaction?.(
      (tx) => tx.messages.index("messageId").get(reaction.message),
      "readonly",
      void 0,
      void 0,
      TRACE2
    );
    if (!message || typeof message !== "object") return void 0;
    const row = message;
    if (messageThreadId(row, load) !== reaction.thread) return void 0;
    if (pageId(row.senderId, load) !== account4) return void 0;
    let unvault;
    try {
      const vault = load("MAWVault");
      if (typeof vault?.unvault === "function") {
        unvault = (value) => vault.unvault(value);
      }
    } catch {
    }
    return revealText(row.text, unvault).text;
  }

  // inject/src/messenger/features/notifications.ts
  var FALLBACK_DELAY_MS = 2500;
  var PAGE_NOTIFICATION_MATCH_MS = 3e3;
  var FALLBACK_POLL_VISIBLE_MS = 1e4;
  var FALLBACK_POLL_VISIBLE_ATTACHED_MS = 3e4;
  var FALLBACK_POLL_HIDDEN_MS = 6e4;
  var PAGE_NOTIFICATION_RECOVERY_MS = FALLBACK_POLL_HIDDEN_MS + PAGE_NOTIFICATION_MATCH_MS;
  var ROW_MUTATION_MATCH_MS = 2e3;
  var MISMATCH_STABLE_MS = 1e3;
  function initNotificationBridge() {
    if (!window.__TAURI_INTERNALS__) return;
    const isMac4 = /mac/i.test(navigator.platform);
    const groupPicture2 = (names) => isMac4 ? names.then(
      (group) => group?.isGroup && group.picture ? avatarToDataUrl(group.picture) : ""
    ) : Promise.resolve("");
    const withGroupPicture = (sender, picture) => sender?.group && picture ? { ...sender, group_picture: picture } : sender;
    const notificationStorage = pageReloadSafeStorage();
    const pageReceiptKey = accountScopedStorageKey(
      "__chatpane_page_notification_receipts__",
      document.cookie
    );
    const pendingPageKey = accountScopedStorageKey(
      "__chatpane_pending_page_notifications__",
      document.cookie
    );
    const pageNotificationReceipts = new PageNotificationReceiptStore(
      pageReceiptKey ? notificationStorage : null,
      pageReceiptKey || "__chatpane_page_notification_receipts_anonymous__"
    );
    const pendingPageNotifications = new PendingPageNotificationStore(
      pendingPageKey ? notificationStorage : null,
      pendingPageKey || "__chatpane_pending_page_notifications_anonymous__"
    );
    let notifySeq = Date.now() * 1e3 + Math.floor(Math.random() * 1e3);
    const notifyHandlers = /* @__PURE__ */ new Map();
    const deliveryHandlers = /* @__PURE__ */ new Map();
    window.__chatpaneNotifyClick = (id) => {
      noteExplicitAction();
      const handler = notifyHandlers.get(id);
      notifyHandlers.delete(id);
      try {
        window.focus();
      } catch (_) {
      }
      try {
        handler?.();
      } catch (_) {
      }
      return handler !== void 0;
    };
    window.__chatpaneNotifyResult = (id, delivery) => {
      if (delivery !== "accepted" && delivery !== "duplicate" && delivery !== "suppressed") return;
      pageNotificationReceipts.recordDelivery(id, delivery);
      const handler = deliveryHandlers.get(id);
      deliveryHandlers.delete(id);
      handler?.(delivery);
    };
    const emitNotification = (id, title, body, icon3, dedupeKey, onClick, threadPath, onDelivery, subtitle = "", image = "", messageId = "", row, sender) => {
      notifyHandlers.set(id, onClick);
      if (notifyHandlers.size > 50) notifyHandlers.delete(notifyHandlers.keys().next().value);
      if (onDelivery) {
        deliveryHandlers.set(id, onDelivery);
        if (deliveryHandlers.size > 50) {
          deliveryHandlers.delete(deliveryHandlers.keys().next().value);
        }
      }
      invoke("plugin:event|emit", {
        event: "chatpane:notify",
        payload: {
          id,
          title,
          subtitle,
          body,
          icon: icon3,
          image,
          dedupe_key: dedupeKey,
          thread_path: threadPath || "",
          message_id: messageId,
          account: accountId(document.cookie) || "",
          row,
          sender,
          // The in-front message sound just rang for this message (see messenger-sounds).
          silent: messageSoundJustPlayed(threadIdFromHref(threadPath), messageId)
        }
      })?.catch?.(() => {
        notifyHandlers.delete(id);
        deliveryHandlers.delete(id);
        diag("notify.emit", "chatpane:notify emit failed");
      });
    };
    const updateNotificationRoute = (id, threadPath) => {
      invoke("plugin:event|emit", {
        event: "chatpane:notify-route",
        payload: { id, thread_path: threadPath }
      })?.catch?.(() => diag("notify.route", "chatpane:notify-route emit failed"));
    };
    const notifiedStore = new NotifiedSignatureStore(notificationStorage);
    const markNotified = (key, fingerprint, bodyHash) => {
      notifiedStore.markNotified(key, fingerprint, bodyHash);
      invoke("plugin:event|emit", {
        event: "chatpane:notify-handled",
        payload: {
          account: accountId(document.cookie) || "",
          thread: key,
          fingerprint,
          body_hash: bodyHash ?? ""
        }
      })?.catch?.(() => {
      });
    };
    const senderAvatars = new SenderAvatarStore(notificationStorage);
    const threadKinds = new ThreadKindCache(
      (thread2) => readThreadIsGroup(thread2, window.require)
    );
    const groupFiltering = () => window.__CHATPANE_SETTINGS__?.notify_group_chats === false;
    const groupSuppressed = (thread2) => !!thread2 && suppressGroupChat(window.__CHATPANE_SETTINGS__, threadKinds.isGroup(thread2));
    const learnThreadKind = (thread2) => groupFiltering() && thread2 ? threadKinds.ensure(thread2).then(() => {
    }) : Promise.resolve();
    const conversationNames = (threadId) => readConversationNotificationNames(
      threadId,
      window.require
    );
    const rowTitles = /* @__PURE__ */ new Map();
    const ROW_TITLE_LIMIT = 300;
    const rememberRowTitle = (key, title) => {
      if (!key || !title) return;
      rowTitles.delete(key);
      rowTitles.set(key, title);
      if (rowTitles.size > ROW_TITLE_LIMIT) rowTitles.delete(rowTitles.keys().next().value);
    };
    window.__chatpaneSenderAvatarStats = (thread2, sender) => thread2 === void 0 ? senderAvatars.stats : { resolves: senderAvatars.describe(thread2, sender || "") };
    const notificationCorrelations = new NotificationCorrelationQueue();
    const cancelFallbackForDraftReceipt = (threadId, body) => {
      if (!body) return;
      const pending = notificationCorrelations.getRow(threadId);
      if (!pending || pending.confirmedRepeat || !notificationTextMatches("", body, "", pending.body))
        return;
      clearTimeout(pending.timer);
      notificationCorrelations.removeRow(threadId);
    };
    let currentPageRouteCandidates = () => [];
    const waitForPageMatchWhileFiltering = (signal) => {
      const cancel = new AbortController();
      const cancelWhenFilteringIsDisabled = () => {
        if (!ignoresMutedConversations(window.__CHATPANE_SETTINGS__) && !groupFiltering()) {
          cancel.abort();
        }
      };
      window.addEventListener("chatpane:settings", cancelWhenFilteringIsDisabled);
      cancelWhenFilteringIsDisabled();
      return waitForPageNotificationMatch(
        signal,
        PAGE_NOTIFICATION_RECOVERY_MS,
        cancel.signal
      ).finally(() => {
        window.removeEventListener("chatpane:settings", cancelWhenFilteringIsDisabled);
      });
    };
    const markPageNotification = (title, body, thread2) => {
      const match = notificationCorrelations.consumeRowForPage(
        title,
        body,
        Date.now(),
        PAGE_NOTIFICATION_MATCH_MS,
        currentPageRouteCandidates(),
        thread2
      );
      if (match) {
        clearTimeout(match.timer);
        if (!match.deliverable) {
          return {
            threadPath: match.threadPath,
            suppressed: {
              key: match.key,
              fingerprint: match.fingerprint,
              bodyHash: notificationDedupeKey("", match.body)
            },
            dedupeKey: match.dedupeKey
          };
        }
        return {
          threadPath: match.threadPath,
          threadMuted: mutedThreads.isMuted(match.key),
          deliver: {
            key: match.key,
            fingerprint: match.fingerprint,
            bodyHash: notificationDedupeKey("", match.body),
            expect: notifiedStore.notifiedFingerprint(match.key)
          },
          dedupeKey: match.dedupeKey
        };
      }
      return {
        signal: notificationCorrelations.addPage({
          at: Date.now(),
          title,
          body,
          ...thread2 ? { thread: thread2, threadPath: `/t/${thread2}/` } : {}
        })
      };
    };
    function ChatpaneNotification(title, options = {}) {
      const opts = options || {};
      this.title = title;
      this.onclick = null;
      this.close = () => {
      };
      if (pageMessages.repeats(opts.tag)) return;
      const s = window.__CHATPANE_SETTINGS__ || {};
      diag(
        "notify.fired",
        `page constructed a Notification (visibility: ${document.visibilityState})`
      );
      const taggedThread = pageMessages.threadFor(opts.tag);
      if (taggedThread) diag("notify.identity", "page notification carried its exact conversation");
      const stale = pageMessages.isStale(opts.tag);
      if (stale) diag("notify.stale", "suppressed a notification for an old or already-read message");
      const pageMatch = markPageNotification(
        String(title || "Messenger"),
        String(opts.body || ""),
        taggedThread
      );
      const retainSuppressedDraft = (id) => {
        const threadId = threadPathId(pageMatch.threadPath ?? pageMatch.signal?.threadPath ?? "");
        if (!pageMatch.signal?.matchedDraft || !threadId) return;
        pageNotificationReceipts.add(
          String(title || "Messenger"),
          String(opts.body || ""),
          id,
          Date.now(),
          {
            threadKey: threadId,
            suppressed: true
          }
        );
        cancelFallbackForDraftReceipt(threadId, String(opts.body || ""));
      };
      if (!notificationsGloballyMuted(s)) {
        const hidePreviewAtConstruction = s.hide_notification_preview === true;
        const originalTitle = String(title || "Messenger");
        const originalBody = String(opts.body || "");
        const id = ++notifySeq;
        if (pageMatch.signal) {
          pageMatch.signal.nativeId = id;
          pendingPageNotifications.add(
            originalTitle,
            originalBody,
            id,
            Date.now(),
            pageMatch.signal.thread
          );
        }
        const matchWait = pageMatch.signal?.matchPromise && !taggedThread && (ignoresMutedConversations(s) || groupFiltering()) ? waitForPageMatchWhileFiltering(pageMatch.signal) : Promise.resolve();
        const identityMatchWait = pageMatch.signal && !taggedThread && !hidePreviewAtConstruction ? waitForPageNotificationMatch(pageMatch.signal, 1e3) : Promise.resolve();
        const names = Promise.all([matchWait, identityMatchWait]).then(
          () => hidePreviewAtConstruction || window.__CHATPANE_SETTINGS__?.hide_notification_preview ? null : conversationNames(
            threadPathId(pageMatch.threadPath ?? pageMatch.signal?.threadPath ?? "") || ""
          )
        );
        const imageDeadline = Date.now() + 3500;
        const thumbnail = opts.image ? notificationThumbnail(hidePreviewAtConstruction ? "" : opts.image) : Promise.all([matchWait, identityMatchWait]).then(() => {
          if (hidePreviewAtConstruction || window.__CHATPANE_SETTINGS__?.hide_notification_preview) {
            return "";
          }
          const route = pageMatch.threadPath ?? pageMatch.signal?.threadPath;
          const source = notificationLinkImage(
            originalBody,
            messageLinkCards(originalBody, route)
          );
          return notificationThumbnail(source, imageDeadline - Date.now());
        });
        const kindWait = matchWait.then(
          () => learnThreadKind(
            threadPathId(pageMatch.threadPath ?? pageMatch.signal?.threadPath ?? "") || null
          )
        );
        const addressedSender = names.then(async (group) => {
          const person = addressedGroupSender(originalTitle, group, groupTitleTemplates);
          return person && { person, photo: await avatarToDataUrl(person.avatar) };
        });
        const photo = taggedThread && typeof opts.tag === "string" && pageMessages.isTextless(opts.tag) ? readSinglePhoto(pageRequire(), taggedThread, opts.tag) : false;
        Promise.all([
          avatarToDataUrl(hidePreviewAtConstruction ? "" : opts.icon),
          kindWait,
          thumbnail,
          names,
          groupPicture2(names),
          addressedSender,
          photo
        ]).then(([icon3, , image, group, picture, addressed, singlePhoto]) => {
          const signal = pageMatch.signal;
          const unresolvedIdentity = signal !== void 0 && !signal.matched && !signal.threadPath;
          const deliverySettings = window.__CHATPANE_SETTINGS__ || {};
          if (notificationsGloballyMuted(deliverySettings)) {
            pendingPageNotifications.remove(id);
          }
          if (unresolvedIdentity && ignoresMutedConversations(deliverySettings)) {
            diag("notify.unresolved", "page notification had no correlated thread identity");
            if (signal) notificationCorrelations.discardPage(signal);
            return;
          }
          pendingPageNotifications.remove(id);
          if (pageMatch.suppressed) {
            notifiedStore.markSuppressed(
              pageMatch.suppressed.key,
              pageMatch.suppressed.fingerprint,
              pageMatch.suppressed.bodyHash
            );
            return;
          }
          const threadPath = pageMatch.threadPath ?? pageMatch.signal?.threadPath;
          const threadId = threadPathId(threadPath || "");
          const threadMuted = threadId ? mutedThreads.isMuted(threadId) : pageMatch.threadMuted ?? pageMatch.signal?.threadMuted ?? false;
          if (stale || suppressNotificationDelivery(threadMuted, deliverySettings) || groupSuppressed(threadId)) {
            if (signal && !signal.matched) signal.suppressedBeforeMatch = true;
            retainSuppressedDraft(id);
            const suppressed = pageMatch.deliver ?? pageMatch.signal?.pendingDelivery;
            if (suppressed && notifiedStore.notifiedFingerprint(suppressed.key) === suppressed.expect) {
              notifiedStore.markSuppressed(
                suppressed.key,
                suppressed.fingerprint,
                suppressed.bodyHash
              );
            } else if (threadId && !suppressed) {
              notifiedStore.markSuppressed(
                threadId,
                notificationDedupeKey(originalTitle, originalBody),
                notificationDedupeKey("", originalBody)
              );
            }
            if (pageMatch.signal) pageMatch.signal.pendingDelivery = void 0;
            return;
          }
          const hidePreview = deliverySettings.hide_notification_preview === true;
          if (pageMatch.signal && (!pageMatch.signal.matched || pageMatch.signal.matchedDraft)) {
            const draftThread = pageMatch.signal?.matchedDraft && threadId ? threadId : void 0;
            pageNotificationReceipts.add(
              originalTitle,
              originalBody,
              id,
              Date.now(),
              draftThread ? { threadKey: draftThread } : void 0,
              pageMatch.signal.thread
            );
            if (draftThread) {
              cancelFallbackForDraftReceipt(draftThread, originalBody);
            }
          }
          const displayTitle = nativeThreadTitles.displayed(threadId || "", originalTitle, "");
          const nicknames = showNicknames(nicknameMode(deliverySettings), group?.isGroup);
          const senderTitle = addressed?.person.name ?? originalTitle;
          const subtitle = addressed && group ? nativeThreadTitles.displayed(threadId || "", group.title) : "";
          const titleKind = addressed ? "sender" : group?.isGroup && displayTitle ? "group" : "unknown";
          const named = notificationNames(senderTitle, originalBody, group, nicknames, titleKind);
          const text2 = notificationPhotoText(
            displayTitle || named.title,
            richMessageBody(named.body, threadPath),
            Boolean(image),
            singlePhoto
          );
          const sender = hidePreview ? void 0 : withGroupPicture(
            communicationSender(
              senderTitle,
              originalBody,
              group,
              accountId(document.cookie),
              nicknames,
              titleKind,
              displayTitle,
              Boolean(addressed?.photo)
            ),
            picture
          );
          emitNotification(
            id,
            hidePreview ? "Messenger" : text2.title,
            hidePreview ? t("page.notification.hidden_body") : text2.body,
            hidePreview ? "" : addressed?.photo || icon3,
            pageMatch.dedupeKey ?? pageMatch.signal?.dedupeKey ?? notificationDedupeKey(originalTitle, originalBody),
            () => {
              this.onclick?.(new Event("click"));
            },
            threadPath,
            pageMatch.signal ? (delivery) => {
              pageMatch.signal.nativeDelivery = delivery;
              const handler = pageMatch.signal.onNativeDelivery;
              pageMatch.signal.onNativeDelivery = void 0;
              handler?.(delivery);
            } : void 0,
            hidePreview ? "" : subtitle,
            hidePreview ? "" : image,
            // Messenger tags its notification with the message's id.
            taggedThread && typeof opts.tag === "string" ? opts.tag : "",
            void 0,
            sender
          );
          if (pageMatch.deliver && notifiedStore.notifiedFingerprint(pageMatch.deliver.key) === pageMatch.deliver.expect) {
            markNotified(
              pageMatch.deliver.key,
              pageMatch.deliver.fingerprint,
              pageMatch.deliver.bodyHash
            );
          }
          if (pageMatch.signal) {
            pageMatch.signal.emitted = true;
            const delivery = pageMatch.signal.pendingDelivery;
            if (delivery && notifiedStore.notifiedFingerprint(delivery.key) === delivery.expect) {
              markNotified(delivery.key, delivery.fingerprint, delivery.bodyHash);
            }
          }
        });
      } else {
        if (pageMatch.deliver && notifiedStore.notifiedFingerprint(pageMatch.deliver.key) === pageMatch.deliver.expect) {
          notifiedStore.markSuppressed(
            pageMatch.deliver.key,
            pageMatch.deliver.fingerprint,
            pageMatch.deliver.bodyHash
          );
        }
        if (pageMatch.signal) pageMatch.signal.suppressedBeforeMatch = true;
      }
      try {
        window.__chatpaneOnNotification?.();
      } catch (_) {
      }
      queueMicrotask(scanUnreadConversations);
    }
    ChatpaneNotification.permission = "granted";
    ChatpaneNotification.requestPermission = (cb) => {
      if (cb) cb("granted");
      return Promise.resolve("granted");
    };
    try {
      Object.defineProperty(window, "Notification", {
        value: ChatpaneNotification,
        writable: true,
        configurable: true
      });
    } catch (_) {
    }
    const conversationTracker = new ConversationNotificationTracker();
    const HARVEST_SEL = '[role="main"], [role="complementary"]';
    const HARVEST_THROTTLE_MS = 5e3;
    let lastHarvestAt = 0;
    let settlingRoute = "";
    const staleRoutes = /* @__PURE__ */ new Set();
    const SETTLE_ATTEMPT_LIMIT = 6;
    let settleAttempts = 0;
    const normalizedText = (value) => (value || "").replace(/\s+/g, " ").trim();
    const isPersonName = (value) => value.length > 0 && value.length <= 60 && value.split(" ").length <= 5 && /\p{Letter}/u.test(value);
    const isAvatarImage = (image) => isAvatarSize(image.naturalWidth, image.naturalHeight);
    const paneShowsThread = (title, leaving = []) => {
      const needle = title.replace(/[…\s]+$/, "").toLowerCase();
      if (needle.length < 3) return "unknown";
      const log = document.querySelector('[role="main"] [role="log"][aria-label]');
      if (!log) return "no";
      const label = normalizedText(log.getAttribute("aria-label")).toLowerCase();
      if (!label.includes(needle)) return "no";
      for (const previous of leaving) {
        const other = previous.replace(/[…\s]+$/, "").toLowerCase();
        if (other && (other === needle || label.includes(other))) return "unknown";
      }
      return "yes";
    };
    const messageLinkCards = (body, threadPath) => {
      if (!/^https?:\/\/\S+$/i.test(body.trim())) return [];
      const thread2 = threadPathId(threadPath || "");
      const title = thread2 ? rowTitles.get(thread2) : void 0;
      const otherTitles = [...rowTitles].filter(([key]) => key !== thread2).map(([, value]) => value);
      const paneMatches = title && thread2 === threadIdFromHref(location.pathname) && paneShowsThread(title, otherTitles) === "yes";
      const log = paneMatches ? document.querySelector('[role="main"] [role="log"]') : null;
      return log ? notificationLinkCards(log) : [];
    };
    const richMessageBody = (body, threadPath) => notificationLinkBody(body, messageLinkCards(body, threadPath));
    const harvestSenderAvatars = (now) => {
      if (now - lastHarvestAt < HARVEST_THROTTLE_MS) return;
      const openThread = threadIdFromHref(location.pathname);
      if (!openThread) return;
      if (openThread !== settlingRoute) {
        if (settlingRoute) staleRoutes.add(settlingRoute);
        settlingRoute = openThread;
        settleAttempts = 0;
      }
      const leaving = [];
      for (const route of staleRoutes) {
        if (route === openThread) continue;
        const title = rowTitles.get(route);
        if (title) leaving.push(title);
      }
      const shown = paneShowsThread(rowTitles.get(openThread) || "", leaving);
      if (shown !== "yes") {
        if (settleAttempts < SETTLE_ATTEMPT_LIMIT) {
          settleAttempts++;
          scheduleHarvest(500);
        }
        return;
      }
      staleRoutes.clear();
      settleAttempts = 0;
      lastHarvestAt = now;
      const pass = /* @__PURE__ */ new Map();
      const note2 = (name, url, owner) => {
        const seen = pass.get(name.toLowerCase());
        if (seen === void 0) {
          pass.set(name.toLowerCase(), { name, url, owner, photo: avatarPhotoId(url) });
          return;
        }
        if (seen && seen.photo !== avatarPhotoId(url)) pass.set(name.toLowerCase(), null);
      };
      for (const container of document.querySelectorAll(HARVEST_SEL)) {
        for (const image of container.querySelectorAll("img[alt]")) {
          const source = image.currentSrc || image.src || "";
          if (!source || EMOJI_SOURCE_RE.test(source)) continue;
          const name = normalizedText(image.getAttribute("alt"));
          if (!isPersonName(name) || !isAvatarImage(image)) continue;
          note2(name, source, name);
          const heading = normalizedText(
            image.closest('[role="article"]')?.querySelector("h3, h4")?.textContent
          );
          if (isPersonName(heading) && (heading === name || name.startsWith(`${heading} `))) {
            senderAvatars.rememberGroupThread(openThread);
            if (heading !== name) note2(heading, source, name);
          }
        }
      }
      for (const [key, face] of pass) {
        if (face) senderAvatars.remember(openThread, face.name, face.url, face.owner, now);
        else senderAvatars.markAmbiguous(openThread, key);
      }
    };
    let harvestScheduled = false;
    const scheduleHarvest = (delay = 300) => {
      if (harvestScheduled) return;
      harvestScheduled = true;
      setTimeout(() => {
        harvestScheduled = false;
        attachHarvestObserver();
        const wait = HARVEST_THROTTLE_MS - (Date.now() - lastHarvestAt);
        if (wait > 0) {
          scheduleHarvest(wait);
          return;
        }
        if (isScrolling()) {
          afterScroll(() => scheduleHarvest(0));
          return;
        }
        harvestSenderAvatars(Date.now());
      }, delay);
    };
    const HARVEST_ADDED_SEL = 'img, [role="article"], [role="complementary"], [role="main"]';
    const hasHarvestRelevantAddition = (records) => {
      for (let index = 0; index < records.length; index++) {
        const added = records[index].addedNodes;
        for (let nodeIndex = 0; nodeIndex < added.length; nodeIndex++) {
          const node = added[nodeIndex];
          if (!(node instanceof Element)) continue;
          if (node.tagName === "IMG" || node.matches(HARVEST_ADDED_SEL) || node.querySelector(HARVEST_ADDED_SEL) !== null) {
            return true;
          }
        }
      }
      return false;
    };
    let harvestRoots = [];
    let harvestAttached = false;
    const harvestObserver = new MutationObserver((records) => {
      if (!harvestAttached || harvestRoots.some((root) => !root.isConnected)) {
        attachHarvestObserver();
      }
      if (harvestScheduled) return;
      if (hasHarvestRelevantAddition(records)) scheduleHarvest();
    });
    const attachHarvestObserver = () => {
      const roots = [...document.querySelectorAll(HARVEST_SEL)];
      if (harvestAttached && harvestRoots.length === roots.length && roots.every((root, index) => root === harvestRoots[index] && root.isConnected)) {
        return;
      }
      harvestObserver.disconnect();
      harvestRoots = roots;
      for (const root of roots) harvestObserver.observe(root, { childList: true, subtree: true });
      if (document.body) {
        harvestObserver.observe(document.body, { childList: true });
        harvestAttached = true;
      } else {
        harvestObserver.observe(document.documentElement, { childList: true });
        harvestAttached = false;
      }
    };
    const chatList = sharedChatListCache();
    const conversationFromEntry = (entry) => {
      const id = entry.id;
      const { candidates: surfaces, unread } = entry.scrape();
      let displayBody = "";
      const text2 = conversationTextParts(surfaces, (body) => {
        displayBody = body.slice(0, 240);
        return nativeSnippetPrefixes.original(id, body);
      });
      const icons2 = entry.icons();
      const muted = observeConversationMuteSignal(id, entry.hasMutedIcon());
      return {
        key: id,
        threadPath: `/t/${id}/`,
        title: nativeThreadTitles.original(id, text2.title),
        displayTitle: text2.title,
        body: text2.body,
        displayBody,
        draft: nativeSnippetPrefixes.isDraft(id, displayBody),
        // Every face the row draws, in render order. A photo-less group renders
        // several member images side by side, and no individual one of them is a
        // valid thread icon — taking just the first labelled every message in
        // the thread with whichever member happened to sort first. They are all
        // kept so they can be drawn together, which is a valid picture of the
        // group even though none of them is a picture of it alone.
        icons: icons2,
        // A photo-less group draws its members side by side; one with a photo is
        // only known as a group once its thread has been read.
        isGroup: icons2.length > 1 || senderAvatars.isGroupThread(id),
        unread,
        muted
      };
    };
    const rowStillShows = (conversation) => {
      const row = chatList.snapshot().rows.find((entry) => entry.id === conversation.key);
      return row !== void 0 && conversationFromEntry(row).body === conversation.body;
    };
    currentPageRouteCandidates = () => chatList.snapshot().rows.map(conversationFromEntry).map((conversation) => ({
      ...conversation,
      body: conversation.draft ? "" : conversation.body
    }));
    function pairPendingPageNotification(conversation, detectedAt, confirmedRepeat, routeCandidates) {
      const pageSignal = notificationCorrelations.consumePageForRow(
        conversation,
        detectedAt,
        PAGE_NOTIFICATION_RECOVERY_MS,
        routeCandidates
      );
      if (!pageSignal) return false;
      const fingerprint = notificationDedupeKey(conversation.title, conversation.body);
      const dedupeKey = notificationDeliveryDedupeKey(
        fingerprint,
        confirmedRepeat ? `${conversation.key}:${detectedAt}` : void 0
      );
      const bodyHash = notificationDedupeKey("", conversation.body);
      const previous = notificationCorrelations.removeRow(conversation.key);
      if (previous) clearTimeout(previous.timer);
      if (pageSignal.suppressedBeforeMatch) {
        notifiedStore.markSuppressed(conversation.key, fingerprint, bodyHash);
        return true;
      }
      pageSignal.threadMuted = mutedThreads.isMuted(conversation.key);
      if (!pageSignal.emitted) pageSignal.dedupeKey = dedupeKey;
      if (!pageSignal.emitted && !pageSignal.thread) pageSignal.threadPath = conversation.threadPath;
      if (pageSignal.emitted && pageSignal.nativeId !== void 0 && conversation.threadPath) {
        updateNotificationRoute(pageSignal.nativeId, conversation.threadPath);
      }
      if (suppressMutedDelivery(pageSignal.threadMuted, window.__CHATPANE_SETTINGS__) || groupSuppressed(conversation.key)) {
        notifiedStore.markSuppressed(conversation.key, fingerprint, bodyHash);
        pageSignal.pendingDelivery = void 0;
      } else if (pageSignal.emitted) {
        const finishDelivery = (delivery) => {
          if (confirmedRepeat && delivery === "duplicate") {
            scheduleFallback(conversation, detectedAt, true, routeCandidates);
            return;
          }
          markNotified(conversation.key, fingerprint, bodyHash);
        };
        if (pageSignal.nativeDelivery) {
          finishDelivery(pageSignal.nativeDelivery);
        } else {
          pageSignal.onNativeDelivery = finishDelivery;
        }
      } else {
        pageSignal.pendingDelivery = {
          key: conversation.key,
          fingerprint,
          bodyHash,
          expect: notifiedStore.notifiedFingerprint(conversation.key)
        };
      }
      pageNotificationReceipts.consumeMatching(conversation, detectedAt);
      return true;
    }
    const completeCapacityEviction = async (fallback2) => {
      if (!fallback2.deliverable) return;
      if (groupFiltering()) await learnThreadKind(fallback2.key);
      const settings = window.__CHATPANE_SETTINGS__ || {};
      if (suppressNotificationDelivery(mutedThreads.isMuted(fallback2.key), settings) || groupSuppressed(fallback2.key)) {
        notifiedStore.markSuppressed(
          fallback2.key,
          fallback2.fingerprint,
          notificationDedupeKey("", fallback2.body)
        );
        return;
      }
      const hidePreview = settings.hide_notification_preview === true;
      notifiedStore.markNotified(
        fallback2.key,
        fallback2.fingerprint,
        notificationDedupeKey("", fallback2.body)
      );
      diag("notify.capacity", "completed a row fallback displaced by the correlation bound");
      emitNotification(
        ++notifySeq,
        hidePreview ? "Messenger" : nativeThreadTitles.displayed(fallback2.key, fallback2.title, fallback2.displayTitle),
        hidePreview ? t("page.notification.hidden_body") : fallback2.displayBody,
        "",
        fallback2.dedupeKey,
        () => window.__chatpaneOpenThread?.(fallback2.threadPath),
        fallback2.threadPath,
        void 0,
        "",
        "",
        "",
        {
          thread: fallback2.key,
          fingerprint: fallback2.fingerprint,
          body_hash: notificationDedupeKey("", fallback2.body),
          read_at: fallback2.readAt
        }
      );
    };
    const retainPendingFallback = (fallback2) => {
      const displaced = notificationCorrelations.addRow(fallback2);
      if (!displaced) return;
      clearTimeout(displaced.row.timer);
      if (displaced.reason === "capacity") void completeCapacityEviction(displaced.row);
    };
    const scheduleFallback = (conversation, detectedAt, confirmedRepeat = false, routeCandidates, readAt = confirmedRepeat ? detectedAt : 0) => {
      const fingerprint = notificationDedupeKey(conversation.title, conversation.body);
      const dedupeKey = notificationDeliveryDedupeKey(
        fingerprint,
        confirmedRepeat ? `${conversation.key}:${detectedAt}` : void 0
      );
      const bodyHash = notificationDedupeKey("", conversation.body);
      const previous = notificationCorrelations.removeRow(conversation.key);
      if (previous) clearTimeout(previous.timer);
      if (pairPendingPageNotification(conversation, detectedAt, confirmedRepeat, routeCandidates))
        return;
      if (suppressMutedDelivery(conversation.muted, window.__CHATPANE_SETTINGS__) || groupSuppressed(conversation.key)) {
        notifiedStore.markSuppressed(conversation.key, fingerprint, bodyHash);
        const timer3 = setTimeout(() => {
          if (notificationCorrelations.getRow(conversation.key)?.timer === timer3) {
            notificationCorrelations.removeRow(conversation.key);
          }
        }, PAGE_NOTIFICATION_MATCH_MS);
        retainPendingFallback({
          key: conversation.key,
          at: detectedAt,
          timer: timer3,
          title: conversation.title,
          displayTitle: conversation.displayTitle,
          body: conversation.body,
          displayBody: conversation.displayBody,
          threadPath: conversation.threadPath,
          fingerprint,
          dedupeKey,
          confirmedRepeat,
          readAt,
          deliverable: false
        });
        return;
      }
      const content = notificationPresentation(
        conversation.title,
        conversation.body,
        conversation.isGroup,
        { sender: "", thread: "" }
      );
      const senderIcon = conversation.isGroup ? senderAvatars.lookup(conversation.key, groupPreviewSender(conversation.body)) : "";
      const hiddenAtConstruction = window.__CHATPANE_SETTINGS__?.hide_notification_preview === true;
      const names = hiddenAtConstruction ? Promise.resolve(null) : conversationNames(conversation.key);
      const senderAvatar = hiddenAtConstruction ? Promise.resolve("") : names.then((group) => {
        const person = notificationSender(conversation.body, group);
        return avatarToDataUrl(person ? person.avatar || senderIcon : group ? "" : senderIcon);
      });
      const threadAvatar = hiddenAtConstruction ? Promise.resolve("") : facesToDataUrl(conversation.icons);
      const thumbnail = notificationThumbnail(
        hiddenAtConstruction ? "" : notificationLinkImage(
          content.body,
          messageLinkCards(content.body, conversation.threadPath)
        )
      );
      const rang = callRangJustNow();
      const timer2 = setTimeout(async () => {
        await learnThreadKind(conversation.key);
        const [states, newest] = await Promise.all([
          readThreadStates([conversation.key], pageRequire(), Date.now()),
          readNewestMessage(conversation.key, pageRequire())
        ]);
        const fresh = states?.get(conversation.key);
        if (fresh) observeDatabaseMute(conversation.key, fresh.muted);
        const announced = newest !== null && (pageMessages.wasRaised(newest.id) || pageMessages.isStale(newest.id) || newest.sender !== null && newest.sender === accountId(document.cookie));
        const call = newest !== null && rowStillShows(conversation) ? await readMessageCall(conversation.key, newest.id, pageRequire()) : null;
        const callEntry = callEntryNeedsNoNotification(call, rang || callRangJustNow());
        if (notificationCorrelations.getRow(conversation.key)?.timer !== timer2) return;
        if (callEntry) diag("notify.call-entry", "left a call's own chat entry unannounced");
        const settings = window.__CHATPANE_SETTINGS__ || {};
        if (fresh?.unread === false || announced || callEntry || suppressNotificationDelivery(mutedThreads.isMuted(conversation.key), settings) || groupSuppressed(conversation.key)) {
          notifiedStore.markSuppressed(conversation.key, fingerprint, bodyHash);
          if (notificationCorrelations.getRow(conversation.key)?.timer === timer2) {
            notificationCorrelations.removeRow(conversation.key);
          }
          return;
        }
        const hiddenBeforeImages = settings.hide_notification_preview === true;
        const [sender, thread2, image, group, picture] = hiddenBeforeImages ? ["", "", "", null, ""] : await Promise.all([senderAvatar, threadAvatar, thumbnail, names, groupPicture2(names)]);
        const presentation = notificationPresentation(
          nativeThreadTitles.displayed(
            conversation.key,
            conversation.title,
            conversation.displayTitle
          ),
          conversation.body,
          conversation.isGroup,
          { sender, thread: thread2 }
        );
        const { icon: icon3 } = presentation;
        if (!hiddenBeforeImages && !icon3 && !image && conversation.isGroup) {
          diag("notify.avatar", "group notification has no photo for its displayed identity");
        }
        if (notificationCorrelations.getRow(conversation.key)?.timer !== timer2) return;
        const deliverySettings = window.__CHATPANE_SETTINGS__ || {};
        const hidePreview = deliverySettings.hide_notification_preview === true;
        if (suppressNotificationDelivery(mutedThreads.isMuted(conversation.key), deliverySettings) || groupSuppressed(conversation.key)) {
          notifiedStore.markSuppressed(conversation.key, fingerprint, bodyHash);
          notificationCorrelations.removeRow(conversation.key);
          return;
        }
        notificationCorrelations.removeRow(conversation.key);
        notifiedStore.markNotified(conversation.key, fingerprint, bodyHash);
        diag(
          "notify.fallback",
          `unread row changed without a page Notification (visibility: ${document.visibilityState})`
        );
        const visibleContent = group ? content : notificationPresentation(
          conversation.displayTitle,
          conversation.displayBody,
          conversation.isGroup,
          {
            sender: "",
            thread: ""
          }
        );
        const visiblePresentation = group ? presentation : notificationPresentation(
          nativeThreadTitles.displayed(
            conversation.key,
            conversation.title,
            conversation.displayTitle
          ),
          conversation.displayBody,
          conversation.isGroup,
          { sender, thread: thread2 }
        );
        const richBody = richMessageBody(visibleContent.body, conversation.threadPath);
        const named = notificationNames(
          visiblePresentation.title,
          visibleContent.subtitle && !visiblePresentation.subtitle ? `${visibleContent.title}: ${richBody}` : richBody,
          group,
          showNicknames(nicknameMode(deliverySettings), group?.isGroup),
          visiblePresentation.subtitle ? "sender" : "group"
        );
        const text2 = notificationPhotoText(named.title, named.body, Boolean(image), false);
        emitNotification(
          ++notifySeq,
          hidePreview ? "Messenger" : text2.title,
          hidePreview ? t("page.notification.hidden_body") : text2.body,
          hidePreview ? "" : icon3,
          dedupeKey,
          () => {
            window.__chatpaneOpenThread?.(conversation.threadPath);
          },
          conversation.threadPath,
          void 0,
          hidePreview ? "" : visiblePresentation.subtitle,
          hidePreview ? "" : image,
          "",
          { thread: conversation.key, fingerprint, body_hash: bodyHash, read_at: readAt },
          hidePreview ? void 0 : withGroupPicture(
            communicationSender(
              // Identity comes from the row's original "Name: message"
              // preview through the full-prefix matcher, which refuses
              // ambiguous prefixes; shortened display text must not decide.
              conversation.title,
              conversation.body,
              group,
              accountId(document.cookie),
              showNicknames(nicknameMode(deliverySettings), group?.isGroup),
              "group",
              visiblePresentation.subtitle || visiblePresentation.title,
              // In a group the icon is the sender's only when their photo won.
              Boolean(sender) && icon3 === sender
            ),
            picture
          )
        );
      }, FALLBACK_DELAY_MS);
      retainPendingFallback({
        key: conversation.key,
        at: detectedAt,
        timer: timer2,
        title: conversation.title,
        displayTitle: conversation.displayTitle,
        body: conversation.body,
        displayBody: conversation.displayBody,
        threadPath: conversation.threadPath,
        fingerprint,
        dedupeKey,
        confirmedRepeat,
        readAt,
        deliverable: true
      });
    };
    let scanRunning = false;
    let scanPending = false;
    let mismatchConfirmationTimer;
    let readConfirmationTimer;
    const unreadArrivals = new UnreadArrivalTracker();
    const mismatchTracker = new StableMismatchTracker(MISMATCH_STABLE_MS);
    const pendingArrivalKeys = /* @__PURE__ */ new Set();
    const READ_OBSERVED_LIMIT = 500;
    const readObservedKeys = /* @__PURE__ */ new Set();
    const readConfirmedAt = /* @__PURE__ */ new Map();
    const readCandidates = /* @__PURE__ */ new Map();
    let lastScanAt = 0;
    const MAX_MUTATION_GRACE_MS = 9e4;
    const rowMutationAt = /* @__PURE__ */ new Map();
    const scanUnreadConversations = () => {
      if (scanRunning) {
        scanPending = true;
        return;
      }
      scanRunning = true;
      try {
        harvestSenderAvatars(Date.now());
        const snapshot = chatList.snapshot();
        if (!snapshot.rows.length) return;
        const observed = snapshot.rows.map(conversationFromEntry);
        for (const conversation of observed) rememberRowTitle(conversation.key, conversation.title);
        const conversations = observed.filter(
          (conversation) => conversation.unread && !conversation.draft
        );
        for (const conversation of conversations) void learnThreadKind(conversation.key);
        const ignoreMuted = ignoresMutedConversations(window.__CHATPANE_SETTINGS__);
        const silenced = (conversation) => ignoreMuted && conversation.muted || groupSuppressed(conversation.key);
        const notifyKeys = new Set(
          conversations.filter((conversation) => !silenced(conversation)).map(({ key }) => key)
        );
        const mutedUnreadKeys = new Set(
          conversations.filter((conversation) => silenced(conversation)).map(({ key }) => key)
        );
        const detectedAt = Date.now();
        const mutationGrace = lastScanAt ? Math.min(MAX_MUTATION_GRACE_MS, Math.max(0, detectedAt - lastScanAt)) : 0;
        lastScanAt = detectedAt;
        const listHydrated = observed.length > 0 && observed.every(({ body }) => body.length > 0);
        notifiedStore.observeRead(
          new Set(observed.filter(({ unread }) => unread).map(({ key }) => key)),
          observed.map(({ key }) => key),
          detectedAt,
          listHydrated
        );
        const hydrated = conversations.filter(({ body }) => body.length > 0);
        const routeCandidates = observed.filter(({ body, draft }) => body.length > 0 && !draft);
        const pageRouteCandidates = observed.map((conversation) => ({
          ...conversation,
          body: conversation.draft ? "" : conversation.body
        }));
        const hydratedReadKeys = new Set(
          listHydrated ? observed.filter(({ unread }) => !unread).map(({ key }) => key) : []
        );
        clearTimeout(readConfirmationTimer);
        readConfirmationTimer = void 0;
        let nextReadConfirmationIn = null;
        const confirmedReads = [];
        for (const key of readCandidates.keys()) {
          if (!hydratedReadKeys.has(key)) readCandidates.delete(key);
        }
        for (const conversation of observed) {
          if (!hydratedReadKeys.has(conversation.key)) continue;
          if (readObservedKeys.has(conversation.key)) continue;
          const candidate = readCandidates.get(conversation.key);
          if (candidate === void 0 || detectedAt < candidate.since) {
            readCandidates.set(conversation.key, { since: detectedAt, observations: 1 });
            if (readCandidates.size > READ_OBSERVED_LIMIT) {
              readCandidates.delete(readCandidates.keys().next().value);
            }
            nextReadConfirmationIn = nextReadConfirmationIn === null ? READ_TRANSITION_CONFIRM_MS : Math.min(nextReadConfirmationIn, READ_TRANSITION_CONFIRM_MS);
            continue;
          }
          candidate.observations += 1;
          const elapsed2 = detectedAt - candidate.since;
          if (elapsed2 >= READ_TRANSITION_CONFIRM_MS && candidate.observations >= READ_TRANSITION_MIN_OBSERVATIONS) {
            readCandidates.delete(conversation.key);
            readObservedKeys.add(conversation.key);
            if (readObservedKeys.size > READ_OBSERVED_LIMIT) {
              readObservedKeys.delete(readObservedKeys.keys().next().value);
            }
            readConfirmedAt.delete(conversation.key);
            readConfirmedAt.set(conversation.key, detectedAt);
            if (readConfirmedAt.size > READ_OBSERVED_LIMIT) {
              readConfirmedAt.delete(readConfirmedAt.keys().next().value);
            }
            confirmedReads.push({ thread: conversation.key, since: candidate.since });
          } else {
            const remaining = Math.max(1, READ_TRANSITION_CONFIRM_MS - elapsed2);
            nextReadConfirmationIn = nextReadConfirmationIn === null ? remaining : Math.min(nextReadConfirmationIn, remaining);
          }
        }
        if (confirmedReads.length > 0) {
          invoke("plugin:event|emit", {
            event: "chatpane:notify-read",
            payload: { account: accountId(document.cookie) || "", reads: confirmedReads }
          })?.catch?.(() => {
          });
        }
        if (nextReadConfirmationIn !== null) {
          readConfirmationTimer = setTimeout(
            scanUnreadConversations,
            Math.max(1, nextReadConfirmationIn)
          );
        }
        const readTransitions = /* @__PURE__ */ new Set();
        const recoveredReadAt = /* @__PURE__ */ new Map();
        const readAtFor = (key, repeat) => readTransitions.has(key) ? readConfirmedAt.get(key) ?? detectedAt : repeat ? recoveredReadAt.get(key) ?? detectedAt : 0;
        const changed = new Set(
          conversationTracker.observe(
            hydrated.map(({ key, body }) => ({ key, signature: body })),
            routeCandidates.map(({ key }) => key),
            readObservedKeys,
            readTransitions
          )
        );
        for (const key of unreadArrivals.observeUnreadCount(
          unreadCountFromTitle(document.title || ""),
          detectedAt,
          ROW_MUTATION_MATCH_MS + mutationGrace,
          // A fully hydrated list with no unread rows corroborates a zero
          // title: it is the inbox's real state, not a still-unstamped title,
          // so a first arrival can report as soon as the list is ready.
          listHydrated && !observed.some(({ unread }) => unread),
          readObservedKeys,
          notifyKeys,
          mutedUnreadKeys
        )) {
          changed.add(key);
        }
        for (const { key, unread } of observed) {
          if (unread) readObservedKeys.delete(key);
        }
        for (const conversation of hydrated) {
          if (pendingArrivalKeys.delete(conversation.key)) changed.add(conversation.key);
        }
        for (const key of pendingArrivalKeys) {
          const row = observed.find((conversation) => conversation.key === key);
          if (row && !row.unread) {
            pendingArrivalKeys.delete(key);
          }
        }
        pageNotificationReceipts.discardReadMatches(
          observed.filter(({ unread, body, draft }) => !unread && body.length > 0 && !draft),
          detectedAt
        );
        pendingPageNotifications.discardReadMatches(
          observed.filter(({ unread, body, draft }) => !unread && body.length > 0 && !draft),
          detectedAt
        );
        for (const conversation of pageRouteCandidates) {
          if (!conversation.draft) continue;
          const mutationAt = rowMutationAt.get(conversation.key);
          if (mutationAt === void 0 || detectedAt - mutationAt > PAGE_NOTIFICATION_RECOVERY_MS)
            continue;
          rowMutationAt.delete(conversation.key);
          const signals = notificationCorrelations.consumePagesForDraft(
            conversation,
            mutationAt,
            PAGE_NOTIFICATION_RECOVERY_MS,
            pageRouteCandidates.map((row) => ({ ...row, body: "" }))
          );
          for (const signal of signals) {
            if (signal.suppressedBeforeMatch) {
              pageNotificationReceipts.add(signal.title, signal.body, ++notifySeq, detectedAt, {
                threadKey: conversation.key,
                suppressed: true
              });
              cancelFallbackForDraftReceipt(conversation.key, signal.body);
              continue;
            }
            signal.matchedDraft = true;
            if (!signal.thread) signal.threadPath = conversation.threadPath;
            signal.threadMuted = conversation.muted;
            if (signal.nativeId !== void 0) {
              pageNotificationReceipts.retainForDraft(signal.nativeId, conversation.key);
            }
            if (signal.emitted && signal.nativeId !== void 0) {
              updateNotificationRoute(signal.nativeId, conversation.threadPath);
            }
          }
        }
        const draftConfirmInMs = pageNotificationReceipts.retireDraftsWithDifferentPreview(
          observed.filter(({ body, draft }) => body.length > 0 && !draft),
          detectedAt
        );
        const pageReceipts = pageNotificationReceipts.consumeUniquelyMatching(hydrated, detectedAt);
        const pendingPageArrivals = pendingPageNotifications.consumeUniquelyMatching(
          hydrated,
          detectedAt
        );
        for (const key of pendingPageArrivals) changed.add(key);
        const mismatches = [];
        const stale = /* @__PURE__ */ new Set();
        const unhydrated = /* @__PURE__ */ new Set();
        const confirmedRepeats = /* @__PURE__ */ new Set();
        for (const conversation of conversations) {
          if (!conversation.body) {
            if (changed.has(conversation.key)) {
              unhydrated.add(conversation.key);
              pendingArrivalKeys.add(conversation.key);
              if (pendingArrivalKeys.size > 50) {
                pendingArrivalKeys.delete(pendingArrivalKeys.keys().next().value);
              }
            }
            continue;
          }
          const fingerprint = notificationDedupeKey(conversation.title, conversation.body);
          const bodyHash = notificationDedupeKey("", conversation.body);
          const pageReceipt = pageReceipts.get(conversation.key);
          const pageSignal = pageReceipt ? notificationCorrelations.consumePageForRow(
            conversation,
            detectedAt,
            PAGE_NOTIFICATION_RECOVERY_MS,
            routeCandidates
          ) : null;
          const retiredReadAt = notifiedStore.readAt(conversation.key);
          if (retiredReadAt !== void 0) recoveredReadAt.set(conversation.key, retiredReadAt);
          let reconciliation = notifiedStore.reconcileFingerprint(
            conversation.key,
            conversation.title,
            fingerprint,
            bodyHash,
            readTransitions.has(conversation.key) && !pageReceipt
          );
          const repeatedDelivery = readTransitions.has(conversation.key) || reconciliation === "repeated";
          if (!pageReceipt && pairPendingPageNotification(conversation, detectedAt, repeatedDelivery, routeCandidates)) {
            changed.delete(conversation.key);
            continue;
          }
          const receiptSuppressedRepeat = pageReceipt !== void 0 && repeatedDelivery && (pageSignal?.nativeDelivery ?? pageReceipt.nativeDelivery) === "duplicate";
          const receiptPendingRepeat = pageReceipt !== void 0 && repeatedDelivery && pageSignal !== null && pageSignal.nativeDelivery === void 0;
          if (receiptPendingRepeat) {
            const pending = notificationCorrelations.getRow(conversation.key);
            if (pending) clearTimeout(pending.timer);
            notificationCorrelations.removeRow(conversation.key);
            updateNotificationRoute(pageReceipt.nativeId, conversation.threadPath);
            pageSignal.onNativeDelivery = (delivery) => {
              if (delivery === "duplicate") {
                scheduleFallback(
                  conversation,
                  detectedAt,
                  true,
                  routeCandidates,
                  readAtFor(conversation.key, true)
                );
                return;
              }
              markNotified(conversation.key, fingerprint, bodyHash);
            };
            changed.delete(conversation.key);
            continue;
          }
          if (receiptSuppressedRepeat) {
            scheduleFallback(
              conversation,
              detectedAt,
              true,
              routeCandidates,
              readAtFor(conversation.key, true)
            );
            changed.delete(conversation.key);
            continue;
          }
          if (pageReceipt) {
            const pending = notificationCorrelations.getRow(conversation.key);
            if (pending) clearTimeout(pending.timer);
            notificationCorrelations.removeRow(conversation.key);
            if (pageReceipt.suppressedDraft) {
              notifiedStore.markSuppressed(conversation.key, fingerprint, bodyHash);
              changed.delete(conversation.key);
            } else {
              markNotified(conversation.key, fingerprint, bodyHash);
              updateNotificationRoute(pageReceipt.nativeId, conversation.threadPath);
            }
            reconciliation = pageReceipt.suppressedDraft ? "suppressed" : "matched";
          }
          if (reconciliation === "repeated") {
            confirmedRepeats.add(conversation.key);
            changed.add(conversation.key);
          }
          if (reconciliation === "matched" || reconciliation === "migrated") {
            if (changed.has(conversation.key)) stale.add(conversation.key);
            const pending = notificationCorrelations.getRow(conversation.key);
            if (pending && !pending.confirmedRepeat) {
              clearTimeout(pending.timer);
              notificationCorrelations.removeRow(conversation.key);
            }
          } else if (reconciliation === "mismatched") {
            changed.delete(conversation.key);
            mismatches.push([conversation.key, fingerprint]);
            const pending = notificationCorrelations.getRow(conversation.key);
            if (pending && pending.fingerprint !== fingerprint) {
              clearTimeout(pending.timer);
              notificationCorrelations.removeRow(conversation.key);
            }
          }
        }
        const mismatchObservation = mismatchTracker.observe(mismatches, detectedAt);
        clearTimeout(mismatchConfirmationTimer);
        mismatchConfirmationTimer = void 0;
        const confirmInMs = draftConfirmInMs === null ? mismatchObservation.confirmInMs : mismatchObservation.confirmInMs === null ? draftConfirmInMs : Math.min(draftConfirmInMs, mismatchObservation.confirmInMs);
        if (confirmInMs !== null) {
          mismatchConfirmationTimer = setTimeout(scanUnreadConversations, Math.max(1, confirmInMs));
        }
        const recovered = mismatchObservation.recovered;
        if (recovered.length) {
          diag("notify.recovered", "unread preview diverged from its delivered fingerprint");
          for (const key of recovered) changed.add(key);
        }
        if (!changed.size) return;
        if (stale.size) {
          diag("notify.stale", "suppressed replay of an already-delivered preview");
        }
        if ([...changed].every((key) => stale.has(key) || unhydrated.has(key))) return;
        try {
          window.__chatpaneOnNotification?.();
        } catch (_) {
        }
        for (const conversation of conversations) {
          if (changed.has(conversation.key) && !stale.has(conversation.key) && !unhydrated.has(conversation.key)) {
            scheduleFallback(
              conversation,
              detectedAt,
              confirmedRepeats.has(conversation.key),
              routeCandidates,
              readAtFor(conversation.key, confirmedRepeats.has(conversation.key))
            );
          }
        }
      } finally {
        scanRunning = false;
        if (scanPending) {
          scanPending = false;
          queueMicrotask(scanUnreadConversations);
        }
      }
    };
    const recordRowChanges = (change) => {
      const changedAt = Date.now();
      if (change.changedKeys.size > 0) {
        unreadArrivals.markRowsChanged(change.changedKeys, changedAt);
      }
      for (const key of change.mutatedRows) {
        rowMutationAt.delete(key);
        rowMutationAt.set(key, changedAt);
      }
      while (rowMutationAt.size > 300) rowMutationAt.delete(rowMutationAt.keys().next().value);
    };
    let scanScheduled = false;
    const scheduleScan = (change) => {
      if (change) recordRowChanges(change);
      if (scanScheduled) return;
      scanScheduled = true;
      setTimeout(() => {
        scanScheduled = false;
        scanUnreadConversations();
      }, 120);
    };
    let pollTimer;
    let currentPollMs = 0;
    let gridAttached = chatList.snapshot().gridAttached;
    const desiredPollMs = () => document.hidden ? FALLBACK_POLL_HIDDEN_MS : gridAttached ? FALLBACK_POLL_VISIBLE_ATTACHED_MS : FALLBACK_POLL_VISIBLE_MS;
    const syncPollInterval = () => {
      const nextMs = desiredPollMs();
      if (pollTimer !== void 0 && nextMs === currentPollMs) return;
      clearInterval(pollTimer);
      currentPollMs = nextMs;
      pollTimer = setInterval(poll, nextMs);
    };
    chatList.subscribe((change) => {
      gridAttached = change.gridAttached;
      syncPollInterval();
      if (change.gridReplaced && change.gridAttached) {
        recordRowChanges(change);
        scanUnreadConversations();
      } else if (change.gridAttached) {
        scheduleScan(change);
      }
    });
    const poll = () => {
      gridAttached = chatList.reconcile(false);
      syncPollInterval();
      attachHarvestObserver();
      scanUnreadConversations();
    };
    if (gridAttached) scanUnreadConversations();
    document.addEventListener("visibilitychange", () => {
      syncPollInterval();
      attachHarvestObserver();
      if (!document.hidden) poll();
    });
    attachHarvestObserver();
    syncPollInterval();
    watchReactions(async (reaction, text2) => {
      const deliverable = () => {
        const current2 = window.__CHATPANE_SETTINGS__ || {};
        return (document.hidden || !document.hasFocus()) && current2.notify_reactions !== false && !suppressNotificationDelivery(mutedThreads.isMuted(reaction.thread), current2) && !groupSuppressed(reaction.thread);
      };
      await threadKinds.ensure(reaction.thread);
      if (!deliverable()) return;
      const settings = window.__CHATPANE_SETTINGS__ || {};
      const hidePreview = settings.hide_notification_preview === true;
      const names = hidePreview ? Promise.resolve(null) : conversationNames(reaction.thread);
      const group = await names;
      const actor = group?.participants.find((person) => person.id === reaction.actor);
      const name = actor && (showNicknames(nicknameMode(settings), group?.isGroup) && actor.nickname || actor.name) || "";
      const groupName = group?.isGroup ? group.title : "";
      const subtitle = groupName ? nativeThreadTitles.displayed(reaction.thread, groupName) : "";
      const [icon3, picture] = await Promise.all([
        avatarToDataUrl(actor?.avatar),
        groupPicture2(names)
      ]);
      if (!deliverable()) return;
      const threadPath = `/t/${reaction.thread}/`;
      const emoji = reactionLabel(reaction.emoji);
      const body = text2 ? t("page.notification.reacted_to", { emoji, message: text2 }) : t("page.notification.reacted", { emoji });
      emitNotification(
        ++notifySeq,
        hidePreview ? "Messenger" : name || subtitle || "Messenger",
        hidePreview ? t("page.notification.hidden_body") : body,
        hidePreview ? "" : icon3,
        notificationDedupeKey("reaction", reactionKey(reaction)),
        () => {
          window.__chatpaneOpenThread?.(threadPath);
        },
        threadPath,
        void 0,
        hidePreview || !name ? "" : subtitle,
        "",
        "",
        void 0,
        hidePreview || !name ? void 0 : withGroupPicture(
          { id: reaction.actor, name, group: groupName, photo: Boolean(icon3) },
          picture
        )
      );
    });
  }

  // inject/src/messenger/lib/pane-resize.ts
  var PANE_WIDTH_MIN = 160;
  var PANE_WIDTH_MAX = 1600;
  var MIN_CHAT_WIDTH = 360;
  var MIN_DETAILS_WIDTH = 300;
  var MIN_LIST_WIDTH = 200;
  var width = (value) => {
    if (typeof value !== "number" || !Number.isFinite(value)) return null;
    return Math.min(PANE_WIDTH_MAX, Math.max(PANE_WIDTH_MIN, Math.round(value)));
  };
  function sanitizePaneWidths(value) {
    const record5 = value && typeof value === "object" && !Array.isArray(value) ? value : {};
    return { list: width(record5.list), details: width(record5.details) };
  }
  function edgeSide(pane, other) {
    return pane.left + pane.right <= other.left + other.right ? "right" : "left";
  }
  function dragWidth({ startWidth, startX, x, side, min, max }) {
    const delta = side === "right" ? x - startX : startX - x;
    return Math.round(Math.min(Math.max(min, max), Math.max(min, startWidth + delta)));
  }
  function dragBounds(pane, startWidth, chatWidth, facebookMin) {
    const floor = pane === "list" ? MIN_LIST_WIDTH : MIN_DETAILS_WIDTH;
    const min = Math.max(floor, Number.isFinite(facebookMin) ? facebookMin : 0);
    const max = Math.max(min, startWidth + Math.max(0, chatWidth - MIN_CHAT_WIDTH));
    return { min, max: Math.min(max, PANE_WIDTH_MAX) };
  }
  function paneCap(pane) {
    return pane === "list" ? `calc(100% - ${MIN_CHAT_WIDTH + MIN_DETAILS_WIDTH}px)` : `calc(100% - ${MIN_CHAT_WIDTH}px)`;
  }
  function paneWidthCss(widths, selectors) {
    return ["list", "details"].filter((pane) => widths[pane] !== null).map(
      (pane) => `${selectors[pane]} { flex: 0 0 ${widths[pane]}px !important; width: ${widths[pane]}px !important; max-width: ${paneCap(pane)} !important; }`
    ).join("\n");
  }

  // inject/src/messenger/features/pane-resize.ts
  var PANE_ATTR = "data-chatpane-pane";
  var CHAT_ROW_ATTR = "data-chatpane-chat-row";
  var RESIZING_ATTR = "data-chatpane-resizing";
  var EDGE_CLASS = "chatpane-pane-edge";
  var ALONE = `:is([role="main"][aria-hidden="true"] ~ [role="navigation"], :has(~ [role="main"][aria-hidden="true"]))`;
  var SELECTORS = {
    // By its place beside the chat, so the width holds from the first paint,
    // for the skeleton Messenger shows while loading too.
    list: `:is([role="main"] ~ [role="navigation"], [role="navigation"]:has(~ [role="main"])):not(${ALONE})`,
    details: `[${CHAT_ROW_ATTR}] > :nth-child(2)`
  };
  var EDGE_CSS = `
  :where([${PANE_ATTR}="list"], [${CHAT_ROW_ATTR}] > :nth-child(2)) { position: relative; }
  .${EDGE_CLASS} { position: absolute; top: 0; bottom: 0; width: 9px; z-index: 5; cursor: col-resize; touch-action: none; }
  [${PANE_ATTR}="list"]${ALONE} > .${EDGE_CLASS} { display: none; }
  /* The list's edge sits half over the chat (the list's scroll bar is at its
     own edge); the details' edge sits inside them (the chat's scroll bar is
     at theirs). */
  .${EDGE_CLASS}[data-pane="list"][data-side="right"] { right: -6px; }
  .${EDGE_CLASS}[data-pane="list"][data-side="left"] { left: -6px; }
  .${EDGE_CLASS}[data-pane="details"][data-side="left"] { left: 0; }
  .${EDGE_CLASS}[data-pane="details"][data-side="right"] { right: 0; }
  .${EDGE_CLASS}::after {
    content: ""; position: absolute; top: 0; bottom: 0; left: 3px; width: 2px;
    background: var(--primary-button-background, #0866ff);
    opacity: 0; transition: opacity 0.15s;
  }
  .${EDGE_CLASS}[data-pane="details"][data-side="left"]::after { left: 0; }
  .${EDGE_CLASS}[data-pane="details"][data-side="right"]::after { left: auto; right: 0; }
  .${EDGE_CLASS}:hover::after { opacity: 0.6; transition-delay: 0.15s; }
  .${EDGE_CLASS}.dragging::after { opacity: 0.6; transition-delay: 0s; }
  html[${RESIZING_ATTR}], html[${RESIZING_ATTR}] * { cursor: col-resize !important; -webkit-user-select: none !important; user-select: none !important; }
`;
  function storedWidths() {
    return sanitizePaneWidths(window.__CHATPANE_SETTINGS__?.pane_widths);
  }
  function rememberLocally(widths) {
    try {
      const settings = window.__CHATPANE_SETTINGS__;
      if (settings && typeof settings === "object") settings.pane_widths = { ...widths };
      const cached = JSON.parse(
        localStorage.getItem("__chatpane_settings") || "null"
      );
      if (cached && typeof cached === "object" && !Array.isArray(cached)) {
        cached.pane_widths = { ...widths };
        localStorage.setItem("__chatpane_settings", JSON.stringify(cached));
      }
    } catch (_) {
    }
  }
  function findChatRow(log, main3) {
    for (let el = log; el && el !== main3; el = el.parentElement) {
      const row = el.parentElement;
      if (!row || row.children.length < 2 || row.firstElementChild !== el) continue;
      const details = el.nextElementSibling;
      if (!details) continue;
      const style = getComputedStyle(row);
      if (style.display === "flex" && style.flexDirection.startsWith("row") && Number.parseFloat(getComputedStyle(details).minWidth) >= 200) {
        return row;
      }
    }
    return null;
  }
  var SIZE_PROPS = ["flex", "width", "max-width"];
  function initPaneResize() {
    let widths = storedWidths();
    const widthStyle = document.createElement("style");
    widthStyle.setAttribute("data-chatpane-pane-widths", "");
    const edgeStyle = document.createElement("style");
    edgeStyle.textContent = EDGE_CSS;
    const showWidths = () => {
      widthStyle.textContent = paneWidthCss(widths, SELECTORS);
    };
    showWidths();
    const attachStyles = () => {
      const root = document.documentElement;
      if (!root) return false;
      if (!edgeStyle.isConnected) root.append(edgeStyle);
      if (!widthStyle.isConnected) root.append(widthStyle);
      return true;
    };
    attachStyles();
    const save = () => {
      showWidths();
      rememberLocally(widths);
      invoke("plugin:event|emit", {
        event: "chatpane:pane-widths",
        payload: { list: widths.list, details: widths.details }
      })?.catch?.(() => {
      });
    };
    const followSettings = () => {
      const next = storedWidths();
      if (next.list === widths.list && next.details === widths.details) return;
      widths = next;
      showWidths();
    };
    window.addEventListener("chatpane:settings", followSettings);
    window.addEventListener("chatpane:pane-widths", followSettings);
    const chatRow = () => document.querySelector(`[${CHAT_ROW_ATTR}]`);
    const chatBox = () => chatRow()?.firstElementChild ?? document.querySelector('[role="main"]') ?? null;
    const startDrag = (event, edge) => {
      if (event.button !== 0) return;
      const pane = edge.dataset.pane;
      const el = edge.parentElement;
      const chat = chatBox();
      if (!el || !chat) return;
      event.preventDefault();
      event.stopPropagation();
      try {
        edge.setPointerCapture(event.pointerId);
      } catch (_) {
      }
      const startX = event.clientX;
      const startWidth = el.getBoundingClientRect().width;
      const side = edgeSide(el.getBoundingClientRect(), chat.getBoundingClientRect());
      const { min, max } = dragBounds(
        pane,
        startWidth,
        chat.getBoundingClientRect().width,
        Number.parseFloat(getComputedStyle(el).minWidth)
      );
      let width2 = Math.round(startWidth);
      let frame = 0;
      const inline = SIZE_PROPS.map(
        (prop) => [prop, el.style.getPropertyValue(prop), el.style.getPropertyPriority(prop)]
      );
      document.documentElement.setAttribute(RESIZING_ATTR, "");
      edge.classList.add("dragging");
      const move = (moveEvent) => {
        width2 = dragWidth({ startWidth, startX, x: moveEvent.clientX, side, min, max });
        frame || (frame = requestAnimationFrame(() => {
          frame = 0;
          el.style.setProperty("flex", `0 0 ${width2}px`, "important");
          el.style.setProperty("width", `${width2}px`, "important");
          el.style.setProperty("max-width", paneCap(pane), "important");
        }));
      };
      const end = (endEvent) => {
        if (endEvent.pointerId !== event.pointerId) return;
        document.removeEventListener("pointerup", end, true);
        document.removeEventListener("pointercancel", end, true);
        edge.removeEventListener("pointermove", move);
        edge.removeEventListener("lostpointercapture", end);
        cancelAnimationFrame(frame);
        document.documentElement.removeAttribute(RESIZING_ATTR);
        edge.classList.remove("dragging");
        if (width2 !== Math.round(startWidth)) {
          widths = { ...widths, [pane]: width2 };
          save();
        }
        for (const [prop, value, priority] of inline) {
          if (value) el.style.setProperty(prop, value, priority);
          else el.style.removeProperty(prop);
        }
      };
      edge.addEventListener("pointermove", move);
      edge.addEventListener("lostpointercapture", end);
      document.addEventListener("pointerup", end, true);
      document.addEventListener("pointercancel", end, true);
    };
    const makeEdge = (pane) => {
      const edge = document.createElement("div");
      edge.className = EDGE_CLASS;
      edge.dataset.pane = pane;
      edge.setAttribute("aria-hidden", "true");
      edge.addEventListener("pointerdown", (event) => startDrag(event, edge));
      edge.addEventListener("dblclick", (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (widths[pane] === null) return;
        widths = { ...widths, [pane]: null };
        save();
      });
      return edge;
    };
    const edges = { list: makeEdge("list"), details: makeEdge("details") };
    const placeEdge = (pane, host, chat) => {
      const edge = edges[pane];
      if (!host || !chat) {
        edge.remove();
        return;
      }
      if (edge.parentElement !== host) host.append(edge);
      const side = edgeSide(host.getBoundingClientRect(), chat.getBoundingClientRect());
      if (edge.dataset.side !== side) edge.dataset.side = side;
    };
    let searchedLog = null;
    let sidesStale = true;
    let observedMain2 = null;
    let observedLog = null;
    let observedLogAncestors = null;
    let mainWatchMode = "none";
    let syncTimer;
    const syncSoon = (delay = 50) => {
      if (syncTimer !== void 0) return;
      syncTimer = setTimeout(() => {
        syncTimer = void 0;
        sync2();
      }, delay);
    };
    const logObserver = new ResizeObserver(() => {
      if (observedLog && !chatRow()?.contains(observedLog)) searchedLog = null;
      sidesStale = true;
      syncSoon();
    });
    const mainLogObserver = new MutationObserver((records) => {
      if (mainWatchMode === "await-log") {
        for (let index = 0; index < records.length; index++) {
          const record5 = records[index];
          if (record5.type === "attributes") {
            if (record5.target instanceof Element && record5.target.matches('[role="log"]')) {
              sidesStale = true;
              syncSoon();
              return;
            }
            continue;
          }
          const added = record5.addedNodes;
          for (let nodeIndex = 0; nodeIndex < added.length; nodeIndex++) {
            const node = added[nodeIndex];
            if (node instanceof Element && (node.matches('[role="log"]') || node.querySelector('[role="log"]') !== null)) {
              sidesStale = true;
              syncSoon();
              return;
            }
          }
        }
        return;
      }
      observedLogAncestors = null;
      if (observedLog && !chatRow()?.contains(observedLog)) searchedLog = null;
      sidesStale = true;
      syncSoon();
    });
    const watchMainForLog = (main3, log) => {
      const nextMode = !main3 ? "none" : log ? "ancestors" : "await-log";
      if (main3 === observedMain2 && log === observedLogAncestors && nextMode === mainWatchMode && (!main3 || main3.isConnected) && (!log || log.isConnected)) {
        return;
      }
      mainLogObserver.disconnect();
      observedMain2 = main3;
      observedLogAncestors = log;
      mainWatchMode = nextMode;
      if (!main3) return;
      if (nextMode === "await-log") {
        mainLogObserver.observe(main3, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ["role"]
        });
        return;
      }
      if (log) {
        mainLogObserver.observe(log, { attributes: true, attributeFilter: ["role"] });
        for (let el = log.parentElement; el; el = el.parentElement) {
          mainLogObserver.observe(el, { childList: true });
          if (el === main3) break;
        }
      }
    };
    const observeLog = (main3, log) => {
      const connectedLog = log?.isConnected ? log : null;
      if (connectedLog !== observedLog) {
        if (observedLog) logObserver.unobserve(observedLog);
        observedLog = connectedLog;
        if (connectedLog) logObserver.observe(connectedLog);
      }
      watchMainForLog(main3?.isConnected ? main3 : null, connectedLog);
    };
    const sync2 = () => {
      if (searchedLog && !searchedLog.isConnected) searchedLog = null;
      if (document.hidden || !attachStyles()) return;
      if (!isMessengerContentPath(location.pathname)) {
        edges.list.remove();
        edges.details.remove();
        observeLog(null, null);
        return;
      }
      const main3 = document.querySelector('[role="main"]');
      const list = main3?.parentElement?.querySelector(':scope > [role="navigation"]') ?? null;
      if (list && list.getAttribute(PANE_ATTR) !== "list") {
        for (const old of document.querySelectorAll(`[${PANE_ATTR}="list"]`)) {
          old.removeAttribute(PANE_ATTR);
        }
        list.setAttribute(PANE_ATTR, "list");
        sidesStale = true;
      }
      const log = main3?.querySelector('[role="log"]') ?? null;
      observeLog(main3, log);
      let row = chatRow();
      if (main3 && log && !row?.contains(log) && log !== searchedLog) {
        searchedLog = log;
        const found = findChatRow(log, main3);
        if (found && found !== row) {
          row?.removeAttribute(CHAT_ROW_ATTR);
          found.setAttribute(CHAT_ROW_ATTR, "");
          row = found;
          sidesStale = true;
        }
      }
      const details = row && log && row.contains(log) && row.children.length > 1 ? row.children[1] : null;
      const listMoved = list !== null && edges.list.parentElement !== list;
      const detailsMoved = details !== null && edges.details.parentElement !== details;
      if (!sidesStale && !listMoved && !detailsMoved && details !== null === edges.details.isConnected) {
        return;
      }
      sidesStale = false;
      placeEdge("list", list, main3);
      placeEdge("details", details, row?.firstElementChild ?? null);
    };
    onLayoutChange(() => {
      sidesStale = true;
      sync2();
    });
    window.addEventListener(
      "resize",
      () => {
        searchedLog = null;
        sidesStale = true;
      },
      { passive: true }
    );
  }

  // inject/src/messenger/lib/passkey-login.ts
  function passkeysCanWork(platform, hasPublicKeyCredential) {
    return platform !== "macos" && hasPublicKeyCredential;
  }
  function isTwoStepVerificationPath(pathname) {
    return /^\/two_step_verification(?:\/|$)/i.test(pathname);
  }
  function isPasskeyAssertFrame(src) {
    try {
      const url = new URL(src);
      return url.protocol === "https:" && url.hostname === "accounts.meta.com" && /^\/passkey\/iframe\/assert(?:\/|$)/.test(url.pathname);
    } catch {
      return false;
    }
  }

  // inject/src/messenger/features/passkey-login-notice.ts
  var ACCOUNTS_CENTER_URL = "https://accountscenter.facebook.com/password_and_security/two_factor";
  var onPasskeyStep = () => isTwoStepVerificationPath(location.pathname) && [...document.querySelectorAll("iframe")].some((frame) => isPasskeyAssertFrame(frame.src));
  var hasAuthCookie = () => /(?:^|;\s*)c_user=[^;]+/.test(document.cookie);
  function initPasskeyLoginNotice() {
    if (!onFacebookHost()) return;
    if (passkeysCanWork(chatpaneMediaPlatform, typeof PublicKeyCredential !== "undefined")) return;
    if (hasAuthCookie() && !isTwoStepVerificationPath(location.pathname)) return;
    let host = null;
    let dismissed = false;
    const ensureHost = () => {
      if (host) return host;
      host = document.createElement("chatpane-passkey-notice");
      Object.assign(host, language());
      const root = host.attachShadow({ mode: "closed" });
      root.innerHTML = `<style>
      :host { all: initial; display: block; position: relative; z-index: 2147483646;
        box-sizing: border-box; width: min(440px, calc(100% - 24px)); margin: 12px auto;
        color-scheme: light dark; --surface: #fff; --text: #1c1e21; --muted: #65676b;
        --border: #dddfe2; --link: #0866ff; }
      @media (prefers-color-scheme: dark) { :host { --surface: #242526; --text: #f3f4f5;
        --muted: #a1a4a8; --border: #525456; --link: #58a7ff; } }
      :host([data-theme="dark"]) { --surface: #242526; --text: #f3f4f5; --muted: #a1a4a8;
        --border: #525456; --link: #58a7ff; }
      :host([data-theme="light"]) { --surface: #fff; --text: #1c1e21; --muted: #65676b;
        --border: #dddfe2; --link: #0866ff; }
      section { position: relative; padding: 14px 40px 14px 16px; border: 1px solid var(--border);
        border-radius: 12px; background: var(--surface); color: var(--text);
        box-shadow: 0 4px 16px #0002; font: 13px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; }
      :host([dir="rtl"]) section { padding: 14px 16px 14px 40px; }
      strong { display: block; margin-bottom: 4px; font-size: 15px; font-weight: 600; }
      p { margin: 0 0 8px; color: var(--muted); }
      button { all: unset; cursor: pointer; }
      button:focus-visible { outline: 2px solid var(--link); outline-offset: 2px; border-radius: 4px; }
      .open { color: var(--link); font-weight: 600; }
      .open:hover { text-decoration: underline; }
      .close { position: absolute; top: 8px; inset-inline-end: 8px; width: 24px; height: 24px;
        border-radius: 50%; text-align: center; font-size: 18px; line-height: 24px; color: var(--muted); }
      .close:hover { background: color-mix(in srgb, var(--muted) 18%, transparent); }
    </style><section role="note"><strong></strong><p></p>
      <button class="open" type="button"></button><button class="close" type="button">×</button></section>`;
      root.querySelector("strong").textContent = t("page.passkey_login.title");
      root.querySelector("p").textContent = t("page.passkey_login.body");
      const open = root.querySelector(".open");
      open.textContent = t("page.passkey_login.open");
      open.addEventListener("click", () => openUrl(ACCOUNTS_CENTER_URL));
      const close = root.querySelector(".close");
      close.setAttribute("aria-label", t("page.media.dismiss"));
      close.addEventListener("click", () => {
        dismissed = true;
        host?.remove();
      });
      return host;
    };
    let scheduled = false;
    const scan = () => {
      scheduled = false;
      if (!onPasskeyStep()) {
        dismissed = false;
        host?.remove();
        if (hasAuthCookie() && !isTwoStepVerificationPath(location.pathname)) {
          observer.disconnect();
        }
        return;
      }
      if (dismissed || host?.isConnected || !document.body) return;
      const notice = ensureHost();
      notice.dataset.theme = window.__CHATPANE_SETTINGS__?.theme ?? "system";
      document.body.prepend(notice);
      diag("passkey-login", "showed the passkey two-factor notice");
    };
    const schedule2 = () => {
      if (scheduled) return;
      scheduled = true;
      requestAnimationFrame(scan);
    };
    const observer = new MutationObserver(schedule2);
    observer.observe(document.documentElement, { childList: true, subtree: true });
    window.addEventListener("chatpane:settings", () => {
      if (host?.isConnected) host.dataset.theme = window.__CHATPANE_SETTINGS__?.theme ?? "system";
    });
    schedule2();
  }

  // inject/src/messenger/features/quick-mute.ts
  var QUICK_MUTE_MS = 8 * 60 * 60 * 1e3;
  var MUTE_BUDGET_MS = 12e3;
  var muteExpiries = /* @__PURE__ */ new Map();
  function serverNow() {
    try {
      const time = pageRequire()?.("ServerTime");
      const now = time?.getMillis?.();
      if (typeof now === "number" && Number.isFinite(now)) return now;
    } catch {
    }
    return Date.now();
  }
  async function mute(path, deadline) {
    const thread2 = threadPathId(path);
    if (!thread2 || Date.now() >= deadline) return false;
    const load = pageRequire();
    if (!load) return false;
    const procedure = "LSOptimisticMuteThreadStoredProcedure";
    try {
      load(procedure);
    } catch {
      await loadFacebookModules(load, ["MWThreadListHoverButtonDropdownMenu.react"], 5e3).catch(
        () => {
        }
      );
    }
    await loadFacebookModules(load, ["LSFactory", "LSIntEnum", procedure], 5e3);
    const outcome = await muteThread(load, thread2, serverNow() + QUICK_MUTE_MS, deadline);
    if (outcome !== "ok" && outcome !== "kept") {
      diag("quick-mute.delivery", `mute stopped: ${outcome}`);
      return false;
    }
    mutedThreads.observe(thread2, true);
    window.dispatchEvent(
      new CustomEvent("chatpane:thread-mute", { detail: { id: thread2, muted: true } })
    );
    if (outcome === "kept") return true;
    muteExpiries.set(
      thread2,
      setTimeout(() => {
        muteExpiries.delete(thread2);
        mutedThreads.invalidateMute(thread2);
        window.dispatchEvent(
          new CustomEvent("chatpane:thread-mute", { detail: { id: thread2, muted: false } })
        );
      }, QUICK_MUTE_MS)
    );
    return true;
  }
  function initQuickMute() {
    window.addEventListener("chatpane:thread-mute", (event) => {
      const id = event.detail?.id;
      if (typeof id !== "string") return;
      clearTimeout(muteExpiries.get(id));
      muteExpiries.delete(id);
    });
    window.__chatpaneQuickMute = (path, target, id, attempt, budgetMs) => {
      noteExplicitAction();
      const report2 = (ok) => chatpaneReplyResult(id, attempt, ok).catch(
        () => diag("quick-mute.ack", "mute acknowledgement emit failed")
      );
      if (threadPathId(path) === null || !Number.isSafeInteger(id) || id <= 0 || !actionTargetFor(target, document.cookie)) {
        void report2(false);
        return;
      }
      const deadline = Date.now() + Math.min(Number(budgetMs) || 0, MUTE_BUDGET_MS);
      void mute(path, deadline).then((ok) => report2(ok)).catch(() => {
        diag("quick-mute.exception", "mute flow raised an exception");
        void report2(false);
      });
    };
  }

  // inject/src/messenger/lib/quick-reply.ts
  function decideQuickReply(phase, snapshot, expired) {
    if (phase === "waiting") {
      if (expired) return { action: "failure", phase };
      if (!snapshot.threadMatches || !snapshot.composerReady) {
        return { action: "wait", phase };
      }
      if (!snapshot.composerEmpty) return { action: "failure", phase };
      return { action: "insert", phase: "inserted" };
    }
    if (!snapshot.threadMatches || !snapshot.composerReady) {
      return { action: "failure", phase };
    }
    if (phase === "inserted") {
      if (snapshot.manualSubmitted) {
        if (snapshot.composerEmpty) return { action: "success", phase: "confirming" };
        return expired ? { action: "failure", phase } : { action: "wait", phase };
      }
      if (expired || !snapshot.draftMatches) {
        return { action: "failure", phase };
      }
      if (!snapshot.sendAvailable) return { action: "wait", phase };
      return { action: "send", phase: "confirming" };
    }
    if (snapshot.composerEmpty) return { action: "success", phase };
    if (expired) return { action: "failure", phase };
    return { action: "wait", phase };
  }
  var composerContainsReply = (content, reply) => reply.length > 0 && (content || "").replace(/\r\n/g, "\n") === reply.replace(/\r\n/g, "\n");
  var composerIncludesReply = (content, reply) => reply.length > 0 && (content || "").replace(/\r\n/g, "\n").includes(reply.replace(/\r\n/g, "\n"));

  // inject/src/messenger/features/quick-reply.ts
  var POLL_MS2 = 250;
  var DELIVERY_BUDGET_MS = 12e3;
  var MAX_REPLY_CHARS = 2e3;
  var COMPOSER_SELECTOR3 = '[role="main"] [contenteditable="true"][role="textbox"], [contenteditable="true"][data-lexical-editor="true"]';
  var replyAttempts = /* @__PURE__ */ new Map();
  var pause = () => new Promise((resolve) => setTimeout(resolve, POLL_MS2));
  var currentThreadId = () => threadIdFromHref(location.pathname);
  var composer = () => firstShown(COMPOSER_SELECTOR3);
  var emitReplyResult = (id, attempt, ok) => {
    chatpaneReplyResult(id, attempt, ok).catch(
      () => diag("quick-reply.ack", "reply acknowledgement emit failed")
    );
  };
  var validRequest = (path, text2, id, attempt) => threadPathId(path) !== null && text2.trim().length > 0 && [...text2].length <= MAX_REPLY_CHARS && Number.isSafeInteger(id) && id > 0 && Number.isSafeInteger(attempt) && attempt > 0;
  async function deliver(path, text2, state3) {
    const wantedThread = threadPathId(path);
    if (!wantedThread || currentThreadId() !== wantedThread && window.__chatpaneOpenThread?.(path) !== true) {
      diag("quick-reply.open", "validated thread could not be opened");
      return false;
    }
    const deadline = Date.now() + DELIVERY_BUDGET_MS;
    let phase = "waiting";
    let controls = /* @__PURE__ */ new Map();
    let manualSubmitted = false;
    const onKeydown = (event) => {
      if (event.isTrusted && event.key === "Enter" && !event.shiftKey && !event.isComposing && phase === "inserted" && composer()?.contains(event.target))
        manualSubmitted = true;
    };
    const onClick = (event) => {
      const box = composer();
      if (event.isTrusted && phase === "inserted" && box && event.target instanceof Node && findSendButton(box, controls)?.contains(event.target))
        manualSubmitted = true;
    };
    document.addEventListener("keydown", onKeydown, true);
    document.addEventListener("click", onClick, true);
    try {
      while (true) {
        if (state3.cancelled) return false;
        const box = composer();
        if (box && hasComposerMedia(box)) return false;
        const button = phase === "inserted" && box ? findSendButton(box, controls) : null;
        const snapshot = {
          threadMatches: currentThreadId() === wantedThread,
          composerReady: box !== null,
          draftMatches: composerContainsReply(box ? composerText(box) : null, text2),
          sendAvailable: button !== null,
          composerEmpty: !box || !composerText(box).trim(),
          manualSubmitted
        };
        const decision = decideQuickReply(phase, snapshot, Date.now() >= deadline);
        phase = decision.phase;
        switch (decision.action) {
          case "wait":
            await pause();
            break;
          case "insert": {
            if (!box) return false;
            controls = composerControls(box);
            box.focus();
            if (!document.execCommand("insertText", false, text2)) {
              diag("quick-reply.insert", "composer rejected insertText");
              return false;
            }
            state3.inserted = { path, text: text2 };
            await pause();
            break;
          }
          case "send":
            if (state3.cancelled) return false;
            state3.clicked = true;
            delete state3.inserted;
            button?.click();
            await pause();
            break;
          case "success":
            delete state3.inserted;
            return true;
          case "failure":
            diag("quick-reply.delivery", `reply flow stopped in ${phase}`);
            return false;
        }
      }
    } finally {
      document.removeEventListener("keydown", onKeydown, true);
      document.removeEventListener("click", onClick, true);
    }
  }
  async function preserveDraft(path, text2, inserted) {
    const wantedThread = threadPathId(path);
    if (!wantedThread || currentThreadId() !== wantedThread && window.__chatpaneOpenThread?.(path) !== true) {
      return false;
    }
    const deadline = Date.now() + DELIVERY_BUDGET_MS;
    while (Date.now() < deadline) {
      const box = composer();
      if (currentThreadId() === wantedThread && box) {
        box.focus();
        if (!text2) return true;
        const current2 = composerText(box);
        if (composerContainsReply(current2, text2) || inserted?.path === path && inserted.text === text2 && composerIncludesReply(current2, text2)) {
          return true;
        }
        if (current2.trim()) {
          const selection = window.getSelection();
          const range = document.createRange();
          range.selectNodeContents(box);
          range.collapse(false);
          selection?.removeAllRanges();
          selection?.addRange(range);
          if (!document.execCommand("insertText", false, `

${text2}`)) {
            diag("quick-reply.draft", "fallback append failed");
            return false;
          }
          return true;
        }
        if (!document.execCommand("insertText", false, text2)) {
          diag("quick-reply.draft", "fallback insertText failed");
          return false;
        }
        return true;
      }
      await pause();
    }
    diag("quick-reply.draft", "fallback composer did not become ready");
    return false;
  }
  function initQuickReply() {
    window.__chatpaneQuickReply = (path, rawText, id, attempt) => {
      noteExplicitAction();
      const text2 = String(rawText);
      if (!validRequest(path, text2, id, attempt)) {
        emitReplyResult(id, attempt, false);
        return;
      }
      const previous = replyAttempts.get(id);
      if (previous && previous.attempt >= attempt) return;
      const state3 = { attempt, cancelled: false, clicked: false, sent: false };
      replyAttempts.set(id, state3);
      if (replyAttempts.size > 128) replyAttempts.delete(replyAttempts.keys().next().value);
      void withComposerDelivery(async () => {
        const ok = await deliver(path, text2, state3);
        state3.sent = ok;
        return ok;
      }).then((ok) => emitReplyResult(id, attempt, ok === true)).catch(() => {
        diag("quick-reply.exception", "reply flow raised an exception");
        emitReplyResult(id, attempt, false);
      });
    };
    window.__chatpaneQuickReplyDraft = (path, rawText, id, attempt) => {
      noteExplicitAction();
      const text2 = String(rawText);
      if (threadPathId(path) === null || !Number.isSafeInteger(id) || id <= 0 || !Number.isSafeInteger(attempt) || attempt <= 0) {
        emitReplyResult(id, attempt, false);
        return;
      }
      let state3 = replyAttempts.get(id);
      if (state3 && state3.attempt > attempt) return;
      if (!state3 || state3.attempt < attempt) {
        if (state3) {
          state3.cancelled = true;
          state3.attempt = attempt;
        } else {
          state3 = { attempt, cancelled: true, clicked: false, sent: false };
          replyAttempts.set(id, state3);
          if (replyAttempts.size > 128) replyAttempts.delete(replyAttempts.keys().next().value);
        }
      }
      void withComposerDeliveryWhenAvailable(async () => {
        if (state3.clicked || state3.sent) return true;
        const inserted = state3.inserted;
        delete state3.inserted;
        return preserveDraft(path, text2, inserted);
      }).then((ok) => emitReplyResult(id, attempt, ok === true)).catch(() => {
        diag("quick-reply.draft", "fallback draft flow raised an exception");
        emitReplyResult(id, attempt, false);
      });
    };
  }

  // inject/src/messenger/lib/read-ahead.ts
  /*! Includes code adapted from fMess (https://github.com/toanbku/fmess).
   *
   * MIT License
   *
   * Copyright (c) 2026 fMess contributors
   *
   * Permission is hereby granted, free of charge, to any person obtaining a copy
   * of this software and associated documentation files (the "Software"), to deal
   * in the Software without restriction, including without limitation the rights
   * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
   * copies of the Software, and to permit persons to whom the Software is
   * furnished to do so, subject to the following conditions:
   *
   * The above copyright notice and this permission notice shall be included in all
   * copies or substantial portions of the Software.
   *
   * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
   * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
   * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
   * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
   * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
   * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
   * SOFTWARE.
   */
  var READ_AHEAD = {
    /** Chats read ahead per round. */
    chats: 4,
    /** Rows read from the thread index to find them (some are plain or archived). */
    rowsRead: 36,
    /** Messages per chat. Messenger also preloads the row under the pointer. */
    messages: 15,
    /** Rounds start at most this often, however often they are asked for. */
    minGapMs: 2e4,
    /** Between chats; the worker reads its own store. */
    chatGapMs: 200,
    /** One chat's preload may take this long before the round moves on. */
    chatTimeoutMs: 15e3,
    /** Initial delay before checking whether the chat list has mounted. */
    startupBaseDelayMs: 1e3,
    /** Maximum backoff delay while waiting for initial chat rows. */
    startupMaxDelayMs: 3e4,
    /** Stop startup polling after this many attempts until visibility/focus/online retries. */
    startupMaxAttempts: 12
  };
  var AUTHORITATIVE = "80";
  function parseActivityTimestampMs(value, toId) {
    if (typeof value === "number") return Number.isSafeInteger(value) ? value : null;
    if (typeof value === "string") {
      if (!/^-?\d+$/.test(value)) return null;
      const parsed2 = Number(value);
      return Number.isSafeInteger(parsed2) ? parsed2 : null;
    }
    if (value == null) return null;
    const raw = toId(value);
    if (!raw || !/^-?\d+$/.test(raw)) return null;
    const parsed = Number(raw);
    return Number.isSafeInteger(parsed) ? parsed : null;
  }
  function selectReadAheadThreads(rows, types, toId, openThreadId, limit = READ_AHEAD.chats) {
    const out = [];
    const seen = /* @__PURE__ */ new Set();
    for (const row of rows) {
      if (out.length >= limit) break;
      if (!row || typeof row !== "object") continue;
      const thread2 = row;
      if (types.isMessengerOrE2EEInbox(thread2.folderName) !== true) continue;
      if (types.isArmadilloSecure(thread2.threadType) !== true) continue;
      if (types.isOpenOrArmadilloFnFThread(thread2) !== true) continue;
      if (thread2.isDisappearingMode === true) continue;
      if (toId(thread2.authorityLevel) !== AUTHORITATIVE) continue;
      const id = toId(thread2.threadKey);
      if (!id || !/^\d+$/.test(id) || id === openThreadId || seen.has(id)) continue;
      seen.add(id);
      out.push({
        id,
        threadKey: thread2.threadKey,
        authorityLevel: thread2.authorityLevel,
        lastActivityTimestampMs: parseActivityTimestampMs(thread2.lastActivityTimestampMs, toId)
      });
    }
    return out;
  }
  function shouldPreloadThread(preloadedAt, thread2) {
    if (thread2.lastActivityTimestampMs === null) return true;
    return preloadedAt.get(thread2.id) !== thread2.lastActivityTimestampMs;
  }
  function prunePreloadedThreads(preloadedAt, activeThreadIds) {
    for (const id of preloadedAt.keys()) {
      if (!activeThreadIds.has(id)) preloadedAt.delete(id);
    }
  }
  function readAheadStartupDelay(attempt) {
    if (!Number.isInteger(attempt) || attempt < 0 || attempt >= READ_AHEAD.startupMaxAttempts) {
      return null;
    }
    return Math.min(
      READ_AHEAD.startupMaxDelayMs,
      READ_AHEAD.startupBaseDelayMs * 2 ** Math.min(attempt, 5)
    );
  }
  function readAheadWait(lastRunAt, now) {
    return lastRunAt === null ? 0 : Math.max(0, lastRunAt + READ_AHEAD.minGapMs - now);
  }

  // inject/src/messenger/features/read-ahead.ts
  var MODULES = [
    "ReQL",
    "LSDatabaseSingleton",
    "LSMessagingThreadTypeUtil",
    "I64",
    "MAWPreloadSecureMessages"
  ];
  function pageAccountMatches(account4) {
    try {
      const user = defaultExport(pageRequire()?.("CurrentUserInitialData"));
      return [user?.ACCOUNT_ID, user?.USER_ID].every((value) => {
        const id = String(value ?? "").trim();
        return !id || id === "0" || id === account4;
      });
    } catch {
      return true;
    }
  }
  function initReadAhead() {
    if (window.opener) return;
    let unloading = false;
    let recoveryFailed = false;
    let timer2 = 0;
    let startTimer = 0;
    let chatListReady = false;
    let subscriptionStarted = false;
    let startupAttempt = 0;
    let lastRunAt = null;
    let account4 = accountId(document.cookie);
    let generation2 = new AbortController();
    const dbOwner = /* @__PURE__ */ new WeakMap();
    const dbSeenForAccount = /* @__PURE__ */ new Set();
    const unobservedAccounts = /* @__PURE__ */ new Set();
    let subscription;
    let running = false;
    let rerun = false;
    const preloadedAt = /* @__PURE__ */ new Map();
    let cancelWait;
    const wait = (ms) => new Promise((resolve) => {
      const id = setTimeout(() => resolve(false), ms);
      cancelWait = () => {
        clearTimeout(id);
        resolve(false);
      };
    });
    const cancelPending = () => {
      if (!timer2) return;
      clearTimeout(timer2);
      timer2 = 0;
    };
    const cancelStartup = () => {
      if (!startTimer) return;
      clearTimeout(startTimer);
      startTimer = 0;
    };
    const reset = () => {
      generation2.abort();
      generation2 = new AbortController();
      cancelPending();
      cancelStartup();
      cancelWait?.();
      cancelWait = void 0;
      preloadedAt.clear();
      lastRunAt = null;
      running = false;
      rerun = false;
      subscriptionStarted = false;
      chatListReady = false;
      startupAttempt = 0;
      try {
        if (typeof subscription === "function") subscription();
        else if (typeof subscription?.unsubscribe === "function") subscription.unsubscribe();
        else subscription?.dispose?.();
      } catch {
      }
      subscription = void 0;
    };
    const stop = () => {
      unloading = true;
      window.cookieStore?.removeEventListener?.("change", onCookieChange);
      reset();
    };
    window.addEventListener("pagehide", stop);
    window.addEventListener("pageshow", (event) => {
      if (!event.persisted) return;
      unloading = false;
      window.cookieStore?.addEventListener?.("change", onCookieChange);
      onVisibleOrActive();
    });
    window.addEventListener(SILENT_RECOVERY_RELOAD_EVENT, stop);
    const syncAccount = () => {
      const current2 = accountId(document.cookie);
      if (account4 === current2) return;
      if (account4 && !dbSeenForAccount.has(account4)) unobservedAccounts.add(account4);
      reset();
      account4 = current2;
      if (account4) scheduleStartup();
    };
    const onCookieChange = (event) => {
      if (event.changed?.some((c) => c.name === "c_user") || event.deleted?.some((c) => c.name === "c_user")) {
        syncAccount();
      }
    };
    window.cookieStore?.addEventListener?.("change", onCookieChange);
    const hasUnobservedOtherAccount = (owner) => {
      for (const previous of unobservedAccounts) {
        if (previous !== owner) return true;
      }
      return false;
    };
    const ownsDatabase = (db, owner) => {
      if (!db || typeof db !== "object") return false;
      const existing = dbOwner.get(db);
      if (existing !== void 0) return existing === owner;
      if (hasUnobservedOtherAccount(owner) || !pageAccountMatches(owner)) return false;
      dbOwner.set(db, owner);
      dbSeenForAccount.add(owner);
      if (unobservedAccounts.delete(owner) && account4 && account4 !== owner && canStart()) {
        scheduleStartup();
      }
      return true;
    };
    const allowed = () => account4 !== null && !hasUnobservedOtherAccount(account4) && !unloading && !recoveryFailed && !document.hidden && navigator.onLine && !hasRateLimitEpisode() && isMessengerContentPath(location.pathname);
    let reported = false;
    const report2 = (detail) => {
      if (reported) return;
      reported = true;
      diag("read-ahead", detail);
    };
    const openThreadId = () => threadIdFromHref(location.pathname);
    const round = async () => {
      if (!account4) return;
      running = true;
      const started2 = generation2;
      const owner = account4;
      const startedAt = Date.now();
      const stillAllowed = () => {
        syncAccount();
        return started2 === generation2 && allowed();
      };
      try {
        const [q, singleton, types, i64, secure] = await loadFacebookModules(
          pageRequire(),
          MODULES,
          void 0,
          started2.signal
        );
        const preload = secure?.preloadSecureMessages ?? defaultExport(secure)?.preloadSecureMessages;
        const db = await singleton?.LSDatabaseSingleton;
        const owned = ownsDatabase(db, owner);
        if (!stillAllowed() || !owned || !pageAccountMatches(owner)) return;
        lastRunAt = startedAt;
        if (typeof preload !== "function" || typeof q?.toArrayAsync !== "function" || typeof q.firstAsync !== "function" || typeof i64?.to_string !== "function" || typeof types?.isOpenOrArmadilloFnFThread !== "function" || typeof db?.tables?.threads?.index !== "function" || !db.tables.mi_act_mapping_table) {
          report2("Messenger's preload APIs changed");
          return;
        }
        const toId = (value) => {
          try {
            const id = i64.to_string(value);
            return typeof id === "string" ? id : null;
          } catch {
            return null;
          }
        };
        const rows = await q.toArrayAsync(
          q.fromTableDescending(db.tables.threads.index("lastActivityTimestampMs")).take(READ_AHEAD.rowsRead)
        );
        if (!stillAllowed()) return;
        if (!Array.isArray(rows)) return report2("Messenger's thread APIs changed");
        const currentOpen = openThreadId();
        const threads = selectReadAheadThreads(rows, types, toId, currentOpen);
        const activeIds = new Set(threads.map((thread2) => thread2.id));
        if (currentOpen) activeIds.add(currentOpen);
        prunePreloadedThreads(preloadedAt, activeIds);
        const pending = threads.filter((thread2) => shouldPreloadThread(preloadedAt, thread2));
        for (let i = 0; i < pending.length; i += 1) {
          const thread2 = pending[i];
          if (!stillAllowed()) break;
          if (thread2.id === openThreadId()) continue;
          const mapped = await q.firstAsync(
            q.fromTableAscending(db.tables.mi_act_mapping_table).getKeyRange(thread2.threadKey)
          );
          if (!mapped) continue;
          if (!stillAllowed() || !pageAccountMatches(owner)) break;
          if (thread2.id === openThreadId()) continue;
          const done = await Promise.race([
            Promise.resolve(
              preload(db, thread2.threadKey, READ_AHEAD.messages, thread2.authorityLevel)
            ).then(
              () => true,
              () => false
            ),
            wait(READ_AHEAD.chatTimeoutMs)
          ]);
          if (!stillAllowed()) break;
          cancelWait?.();
          cancelWait = void 0;
          if (done && thread2.lastActivityTimestampMs !== null) {
            preloadedAt.set(thread2.id, thread2.lastActivityTimestampMs);
          }
          if (i + 1 < pending.length) await wait(READ_AHEAD.chatGapMs);
        }
      } catch (error) {
        if (!started2.signal.aborted)
          report2(error instanceof Error ? error.message.slice(0, 200) : "round failed");
      } finally {
        if (started2 === generation2) {
          cancelWait?.();
          cancelWait = void 0;
          running = false;
          if (rerun) {
            rerun = false;
            schedule2(0);
          }
        }
      }
    };
    const schedule2 = (delay) => {
      if (timer2 || rerun || !allowed()) return;
      timer2 = setTimeout(() => {
        timer2 = 0;
        syncAccount();
        if (!chatListReady || !allowed()) return;
        if (running) {
          rerun = true;
          return;
        }
        const wait2 = readAheadWait(lastRunAt, Date.now());
        if (wait2 > 0) return schedule2(wait2);
        void round();
      }, delay);
    };
    const activate = () => {
      syncAccount();
      if (!canStart()) return;
      const started2 = generation2;
      const owner = account4;
      subscriptionStarted = true;
      cancelStartup();
      const retry = chatListReady;
      chatListReady = true;
      if (!retry) {
        startupAttempt = 0;
        schedule2(8e3);
      }
      loadFacebookModules(pageRequire(), ["ReQL", "LSDatabaseSingleton"], void 0, started2.signal).then(async ([q, singleton]) => {
        const db = await singleton?.LSDatabaseSingleton;
        const owned = ownsDatabase(db, owner);
        syncAccount();
        if (started2 !== generation2) return;
        if (!owned || !pageAccountMatches(owner)) {
          throw new Error("Waiting for the current account's database");
        }
        const threads = q.fromTableAscending(db.tables.threads);
        if (typeof threads?.subscribe !== "function") {
          throw new Error("Messenger's thread subscription is unavailable");
        }
        subscription = threads.subscribe(() => {
          if (started2 !== generation2) return;
          syncAccount();
          if (started2 === generation2) schedule2(5e3);
        });
        if (retry) schedule2(2e3);
      }).catch(() => {
        if (started2 !== generation2) return;
        subscriptionStarted = false;
        scheduleStartup();
      });
    };
    const canStart = () => account4 !== null && !hasUnobservedOtherAccount(account4) && !subscriptionStarted && !unloading && !document.hidden && isMessengerContentPath(location.pathname);
    const scheduleStartup = () => {
      if (startTimer || !canStart()) return;
      const delay = readAheadStartupDelay(startupAttempt);
      if (delay === null) return;
      startupAttempt += 1;
      startTimer = setTimeout(() => {
        startTimer = 0;
        if (!canStart()) return;
        if (chatListReady || chatRows().length > 0) {
          activate();
          return;
        }
        scheduleStartup();
      }, delay);
    };
    const onVisibleOrActive = () => {
      if (document.hidden || unloading) return;
      syncAccount();
      if (chatListReady) schedule2(2e3);
      if (!startTimer && canStart()) {
        startupAttempt = 0;
        scheduleStartup();
      }
    };
    let lastMessengerRoute = isMessengerContentPath(location.pathname);
    onRouteChange(() => {
      syncAccount();
      const isMessengerRoute = isMessengerContentPath(location.pathname);
      const enteredMessengerRoute = !lastMessengerRoute && isMessengerRoute;
      lastMessengerRoute = isMessengerRoute;
      if (unloading || document.hidden) return;
      if (!isMessengerRoute) {
        cancelPending();
        cancelStartup();
        return;
      }
      if (enteredMessengerRoute && !startTimer) {
        if (!chatListReady && chatRows().length > 0) activate();
        else onVisibleOrActive();
      }
    });
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) {
        cancelPending();
        cancelStartup();
        return;
      }
      onVisibleOrActive();
    });
    window.addEventListener("focus", onVisibleOrActive);
    window.addEventListener("online", onVisibleOrActive);
    window.addEventListener(RATE_LIMIT_EVENT, () => {
      if (chatListReady && !hasRateLimitEpisode()) schedule2(2e3);
    });
    window.addEventListener(SILENT_RECOVERY_EVENT, (event) => {
      recoveryFailed = event.detail === true;
      if (chatListReady && !recoveryFailed) schedule2(2e3);
    });
    if (!document.hidden && isMessengerContentPath(location.pathname)) {
      if (chatRows().length > 0) activate();
      else scheduleStartup();
    }
  }

  // inject/src/messenger/lib/recent-threads.ts
  var MAX_NAME_CHARS = 60;
  function conversationTitle2(names, viewer, mode) {
    const nicknames = showNicknames(mode, names.isGroup);
    const others = names.participants.filter((person) => person.id !== viewer);
    if (!names.isGroup) {
      const [person, extra] = others;
      return person && !extra ? nicknames && person.nickname || person.name : "";
    }
    if (names.title.trim()) return names.title;
    return others.map((person) => nicknames && person.nickname || participantFirstName(person)).filter(Boolean).join(", ");
  }
  var MAX_ROWS_READ = 576;
  var recentThreadsCache = /* @__PURE__ */ new WeakMap();
  var nameTableTrackers = /* @__PURE__ */ new WeakMap();
  function watchNameTables(db, q) {
    const existing = nameTableTrackers.get(db);
    if (existing) return existing.subscribed ? existing : null;
    if (typeof q.fromTableAscending !== "function" || !db.tables.participants || !db.tables.contacts) {
      nameTableTrackers.set(db, { generation: 0, subscribed: false });
      return null;
    }
    const tracker3 = { generation: 0, subscribed: true };
    const invalidate = () => {
      tracker3.generation += 1;
      recentThreadsCache.delete(db);
    };
    let unsubParticipants;
    try {
      const participants = q.fromTableAscending(db.tables.participants);
      const contacts = q.fromTableAscending(db.tables.contacts);
      if (typeof participants?.subscribe !== "function" || typeof contacts?.subscribe !== "function") {
        nameTableTrackers.set(db, { generation: 0, subscribed: false });
        return null;
      }
      unsubParticipants = participants.subscribe(invalidate);
      contacts.subscribe(invalidate);
    } catch (_) {
      if (typeof unsubParticipants === "function") {
        try {
          unsubParticipants();
        } catch (_2) {
        }
      }
      nameTableTrackers.set(db, { generation: 0, subscribed: false });
      return null;
    }
    nameTableTrackers.set(db, tracker3);
    return tracker3;
  }
  function readRecentThreads(load, options, timeoutMs = 2e3) {
    const { viewer, mode, limit, fallbackName } = options;
    let stopped = false;
    return readMessengerDatabase(
      load,
      async ({ db, i64, load: load2 }) => {
        const q = load2("ReQL");
        const types = load2("LSMessagingThreadTypeUtil");
        if (typeof q?.toArrayAsync !== "function" || typeof types?.isMessengerOrE2EEInbox !== "function" || typeof types.isArmadilloSecure !== "function" || typeof types.isGroup !== "function" || typeof i64.to_string !== "function") {
          throw new Error("Messenger thread APIs changed");
        }
        const idString = i64.to_string;
        const seen = /* @__PURE__ */ new Set();
        const toCandidate = (row) => {
          if (!row || typeof row !== "object") return null;
          const thread2 = row;
          if (!isInboxThread(thread2, types)) return null;
          const id = idString(thread2.threadKey);
          if (typeof id !== "string" || !/^\d+$/.test(id) || seen.has(id)) return null;
          seen.add(id);
          const activity = thread2.lastActivityTimestampMs == null ? "" : String(idString(thread2.lastActivityTimestampMs));
          const groupName = types.isGroup(thread2.threadType) === true && typeof thread2.threadName === "string" ? thread2.threadName.trim() : "";
          return { id, activity, groupName };
        };
        const candidates = [];
        let want = limit * 4;
        let checked = 0;
        let rows = [];
        let rowIndex = 0;
        let exhausted = false;
        for (; ; ) {
          if (stopped) return [];
          const fetched = await q.toArrayAsync(
            q.fromTableDescending(db.tables.threads.index("lastActivityTimestampMs")).take(want)
          );
          if (!Array.isArray(fetched)) throw new Error("Messenger thread APIs changed");
          rows = fetched;
          rowIndex = checked;
          for (; rowIndex < rows.length && candidates.length < limit; rowIndex++) {
            const candidate = toCandidate(rows[rowIndex]);
            if (candidate) candidates.push(candidate);
          }
          checked = rows.length;
          if (rows.length < want || want >= MAX_ROWS_READ) exhausted = true;
          if (candidates.length >= limit || exhausted) break;
          want *= 4;
        }
        if (stopped) return [];
        const nameTracker = watchNameTables(db, q);
        const signature = nameTracker ? JSON.stringify([viewer, mode, limit, candidates]) : "";
        const startGeneration = nameTracker?.generation ?? 0;
        const cached = nameTracker ? recentThreadsCache.get(db) : void 0;
        if (cached && cached.signature === signature && cached.generation === startGeneration) {
          return cached.threads.map((item) => ({ ...item }));
        }
        const out = [];
        let usedFallback = false;
        const hydrate = async (candidate) => {
          let name = candidate.groupName;
          if (!name) {
            const names = await readConversationNotificationNames(candidate.id, load2);
            if (stopped) return;
            name = names ? conversationTitle2(names, viewer, mode).trim() : "";
          }
          if (!name) {
            usedFallback = true;
            name = fallbackName?.(candidate.id) ?? "";
          }
          if (!name) return;
          out.push({ name: name.slice(0, MAX_NAME_CHARS), href: `/t/${candidate.id}/` });
        };
        for (const candidate of candidates) {
          if (stopped || out.length >= limit) break;
          await hydrate(candidate);
        }
        while (!stopped && out.length < limit) {
          for (; rowIndex < rows.length && out.length < limit; rowIndex++) {
            if (stopped) return out;
            const candidate = toCandidate(rows[rowIndex]);
            if (candidate) await hydrate(candidate);
          }
          if (stopped || out.length >= limit || exhausted) break;
          want *= 4;
          const fetched = await q.toArrayAsync(
            q.fromTableDescending(db.tables.threads.index("lastActivityTimestampMs")).take(want)
          );
          if (!Array.isArray(fetched)) throw new Error("Messenger thread APIs changed");
          rows = fetched;
          rowIndex = checked;
          checked = rows.length;
          if (rows.length < want || want >= MAX_ROWS_READ) exhausted = true;
        }
        if (!stopped) {
          if (nameTracker && !usedFallback && nameTracker.generation === startGeneration) {
            recentThreadsCache.set(db, {
              signature,
              generation: startGeneration,
              threads: out.map((item) => ({ ...item }))
            });
          } else {
            recentThreadsCache.delete(db);
          }
        }
        return out;
      },
      timeoutMs
    ).finally(() => {
      stopped = true;
    });
  }

  // inject/src/messenger/features/recent-threads.ts
  function initRecentThreads() {
    if (!window.__TAURI_INTERNALS__) return;
    const MAX_THREADS = 9;
    const EMPTY_GRACE_MS = 15e3;
    const chatList = sharedChatListCache();
    const rowNames = () => {
      const names = /* @__PURE__ */ new Map();
      for (const entry of chatList.snapshot().rows) {
        if (!names.has(entry.id)) names.set(entry.id, entry.scrape().name);
      }
      return names;
    };
    const readDatabase = (viewer) => {
      let names;
      return readRecentThreads(window.require, {
        viewer,
        mode: nicknameMode(window.__CHATPANE_SETTINGS__),
        limit: MAX_THREADS,
        fallbackName: (id) => (names ?? (names = rowNames())).get(id) ?? ""
      });
    };
    const scan = () => {
      const snapshot = chatList.snapshot();
      if (snapshot.scrolledContainer()) return null;
      const seen = /* @__PURE__ */ new Set();
      const out = [];
      for (const entry of snapshot.rows) {
        if (seen.has(entry.id)) continue;
        const name = entry.scrape().name;
        if (!name) continue;
        seen.add(entry.id);
        out.push({ name, href: `/t/${entry.id}/` });
        if (out.length >= MAX_THREADS) break;
      }
      return out;
    };
    let lastSent = null;
    let emptySince = 0;
    let pushing = false;
    let pushAgain = false;
    const hidden = () => hidesNames(window.__CHATPANE_SETTINGS__);
    const push = async () => {
      if (pushing) {
        pushAgain = true;
        return;
      }
      pushing = true;
      try {
        do {
          pushAgain = false;
          await send();
        } while (pushAgain);
      } finally {
        pushing = false;
      }
    };
    const send = async () => {
      const viewer = accountId(document.cookie);
      let threads = !viewer || hidden() ? [] : await readDatabase(viewer) ?? scan();
      const clear = !viewer || hidden() || accountId(document.cookie) !== viewer;
      if (clear) threads = [];
      if (threads === null) return;
      if (!clear && threads.length === 0) {
        const now = Date.now();
        if (!emptySince) emptySince = now;
        if (now - emptySince < EMPTY_GRACE_MS) return;
      } else {
        emptySince = 0;
      }
      const key = JSON.stringify(threads);
      if (key === lastSent) return;
      lastSent = key;
      invoke("plugin:event|emit", { event: "chatpane:recent-threads", payload: threads })?.catch?.(
        () => {
        }
      );
    };
    let pushTimer;
    const flushPush = () => {
      void push();
    };
    const schedulePush = () => {
      if (pushTimer !== void 0) return;
      pushTimer = setTimeout(() => {
        pushTimer = void 0;
        if (isScrolling()) afterScroll(flushPush);
        else flushPush();
      }, 500);
    };
    chatList.subscribe(schedulePush);
    let timer2;
    const startPoll = () => {
      clearInterval(timer2);
      timer2 = setInterval(push, 6e4);
    };
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) void push();
    });
    window.addEventListener("chatpane:settings", () => void push());
    startPoll();
    setTimeout(push, 1500);
    setTimeout(push, 4e3);
  }

  // inject/src/messenger/features/scheduled-send.ts
  var COMPOSER_INPUT_SCOPE = '[role="main"] [role="region"], [role="main"] form, [role="main"] [contenteditable="true"][role="textbox"]';
  var MEDIA_OR_CONTROL_SEL = 'img, video, [contenteditable="false"], button, [role="button"], input, [role="progressbar"]';
  var REGION_VISIBILITY_ATTRS = ["style", "hidden", "aria-hidden", "class"];
  var account3 = () => accountScopedStorageKey("schedule", document.cookie)?.split(":")[1] ?? null;
  var thread = () => {
    const id = threadIdFromHref(location.pathname);
    return id ? `/t/${id}/` : null;
  };
  var loadedThread = thread();
  var trackedThread = loadedThread;
  var routeChanged = false;
  var routeListeners2 = /* @__PURE__ */ new Set();
  onRouteChange((kind) => {
    const current2 = thread();
    if (kind === "popstate" || current2 !== trackedThread) {
      trackedThread = current2;
      routeChanged = true;
      for (const listener of routeListeners2) {
        try {
          listener();
        } catch (_) {
        }
      }
    }
  });
  var pause2 = () => new Promise((resolve) => setTimeout(resolve, 100));
  var ready = () => scheduledSendConnectionReady() && rateLimitRemainingMs() <= 0 && !window.__chatpaneInCall;
  var activeTextInput = () => document.hasFocus() && document.activeElement?.matches('input, textarea, [contenteditable="true"][role="textbox"]');
  var paneThread = () => {
    const pane = document.querySelector('[role="main"] [role="log"]');
    if (!pane) return null;
    const paneId = pane.getAttribute("data-thread-id");
    if (paneId && /^\d+$/.test(paneId)) return `/t/${paneId}/`;
    return !routeChanged && loadedThread === thread() ? loadedThread : null;
  };
  async function deliverScheduledMessage(message, connectionReady = ready) {
    if (!connectionReady() || account3() !== message.account || sendWindow(message.due, Date.now()) !== "due")
      return "defer";
    const existing = findComposer();
    if (existing && (composerText(existing).trim() || hasComposerMedia(existing))) return "defer";
    if (thread() !== message.thread && activeTextInput()) return "defer";
    if (thread() !== message.thread) {
      const link = [...document.querySelectorAll('a[href*="/t/"]')].find(
        (a) => threadIdFromHref(a.getAttribute("href")) === threadIdFromHref(message.thread)
      );
      if (!link) return "defer";
      link.click();
      return "defer";
    }
    const deadline = Math.min(message.due + SEND_GRACE_MS, Date.now() + 12e3);
    let box = null;
    let inserted = false;
    let clicked = false;
    let cleared = false;
    let interrupted = false;
    let controls = /* @__PURE__ */ new Map();
    const onInput = (event) => {
      if (event.isTrusted) interrupted = true;
    };
    document.addEventListener("pointerdown", onInput, true);
    document.addEventListener("keydown", onInput, true);
    try {
      while (Date.now() <= deadline) {
        if (interrupted || account3() !== message.account || !connectionReady()) break;
        const current2 = findComposer();
        if (thread() !== message.thread) {
          if (inserted) break;
          await pause2();
          continue;
        }
        if (!current2 || hasComposerMedia(current2)) {
          if (inserted) break;
          await pause2();
          continue;
        }
        if (paneThread() !== message.thread) return "defer";
        if (!inserted) {
          if (composerText(current2).trim()) return "defer";
          box = current2;
          controls = composerControls(box);
          if (!replaceComposerText(box, message.text)) break;
          inserted = true;
          await pause2();
          continue;
        }
        if (current2 !== box || composerText(current2) !== message.text) break;
        const send = findSendButton(current2, controls);
        if (!send) {
          await pause2();
          continue;
        }
        if (Date.now() > message.due + SEND_GRACE_MS || account3() !== message.account || !connectionReady())
          break;
        clicked = true;
        send.click();
        const confirmUntil = Date.now() + 5e3;
        while (Date.now() < confirmUntil) {
          if (thread() !== message.thread || account3() !== message.account || !box.isConnected)
            return "uncertain";
          if (!composerText(box).trim()) return "sent";
          await pause2();
        }
        return "uncertain";
      }
    } finally {
      document.removeEventListener("pointerdown", onInput, true);
      document.removeEventListener("keydown", onInput, true);
      if (!clicked && inserted && box?.isConnected && thread() === message.thread && account3() === message.account && composerText(box) === message.text)
        cleared = replaceComposerText(box, "");
    }
    if (clicked) return "uncertain";
    if (inserted && !cleared && (!box?.isConnected || !composerText(box).trim())) return "uncertain";
    if (inserted && box?.isConnected && composerText(box).trim()) return "missed";
    return sendWindow(message.due, Date.now()) === "missed" ? "missed" : "defer";
  }
  function element(tag, className, text2) {
    const el = document.createElement(tag);
    el.className = className;
    if (text2 !== void 0) el.textContent = text2;
    return el;
  }
  var action = (label, run2, className = "chatpane-schedule-action") => {
    const button = element("button", className, label);
    button.type = "button";
    button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      run2();
    });
    return button;
  };
  var ICONS = {
    soon: '<circle cx="12" cy="13.5" r="7.5"/><path d="M12 10v3.5l2.5 2M10 3h4M12 3v3"/>',
    hour: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
    evening: '<path d="M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10Z"/>',
    morning: '<path d="M3 18h18M7 18a5 5 0 0 1 10 0M12 6v3M5.6 11.6l1.8 1.8M18.4 11.6l-1.8 1.8"/>',
    calendar: '<rect x="3.5" y="5" width="17" height="15" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
    list: '<path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01"/>',
    next: '<path d="m9 6 6 6-6 6"/>',
    back: '<path d="m15 6-6 6 6 6"/>',
    close: '<path d="M7 7l10 10M17 7 7 17"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
    zone: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
    warning: '<path d="M12 4 2.5 20h19Z"/><path d="M12 10v4M12 17h.01"/>'
  };
  var icon = (name, className = "") => {
    const wrapper = element("span", `chatpane-schedule-icon ${className}`.trim());
    wrapper.setAttribute("aria-hidden", "true");
    wrapper.innerHTML = `<svg viewBox="0 0 24 24">${ICONS[name]}</svg>`;
    return wrapper;
  };
  var note = (name, text2) => {
    const paragraph = element("p", "chatpane-schedule-note");
    paragraph.append(icon(name), element("span", "", text2));
    return paragraph;
  };
  var menuRow = (name, label, run2, ...trailing) => {
    const row = action("", run2, "chatpane-schedule-row");
    row.append(icon(name), element("span", "chatpane-schedule-label", label), ...trailing);
    return row;
  };
  function initScheduledSend() {
    whenMessengerReady(startScheduledSend);
  }
  function startScheduledSend() {
    let rows = [];
    let owner = account3();
    let syncedAccount = null;
    let consecutivePollFailures = 0;
    let retryDelayMs = SCHEDULE_POLL_DUE_RETRY_MS;
    let pollTimer;
    let pollQueued = false;
    let mutationVersion = 0;
    let polling = false;
    let opening = false;
    let busy2 = false;
    let panel = null;
    let panelAccount = null;
    let panelThread = null;
    let page2 = "main";
    let editing = null;
    let sourceBox = null;
    let sourceText = "";
    let button = null;
    let emoji = null;
    let cachedBox = null;
    let observedRegion = null;
    let mountedThread = null;
    let framePending = false;
    let needsColorSync = true;
    let canDeliver = false;
    let started2 = false;
    const SYNC_CHANNEL_NAME = "chatpane:scheduled-send-sync";
    const SYNC_STORAGE_KEY = "__chatpane_scheduled_send_sync__";
    let syncChannel = null;
    try {
      if (typeof BroadcastChannel === "function") {
        syncChannel = new BroadcastChannel(SYNC_CHANNEL_NAME);
      }
    } catch (_) {
      syncChannel = null;
    }
    const notifySiblingWindows = (currentAccount) => {
      const stamp = `${currentAccount}:${Date.now()}:${mutationVersion}`;
      try {
        syncChannel?.postMessage(stamp);
      } catch (_) {
      }
      try {
        localStorage.setItem(SYNC_STORAGE_KEY, stamp);
      } catch (_) {
      }
    };
    const onSiblingChange = () => {
      mutationVersion++;
      void poll();
    };
    const clearPollTimer = () => {
      if (pollTimer !== void 0) {
        clearTimeout(pollTimer);
        pollTimer = void 0;
      }
    };
    const scheduleNextPoll = () => {
      clearPollTimer();
      const current2 = account3();
      if (!current2 || window.__CHATPANE_SCHEDULED_SEND_AVAILABLE__ === false) return;
      const delay = nextScheduledPollDelay(rows, Date.now(), {
        synced: syncedAccount === current2,
        retryDelayMs,
        canDeliver,
        hidden: document.hidden
      });
      if (delay === null) return;
      pollTimer = setTimeout(() => {
        pollTimer = void 0;
        void poll();
      }, delay);
    };
    const close = (focus = false) => {
      if (panel) scheduleMount();
      panel?.remove();
      panel = null;
      editing = null;
      sourceBox = null;
      sourceText = "";
      panelThread = null;
      panelAccount = null;
      button?.setAttribute("aria-expanded", "false");
      if (focus) button?.focus();
    };
    const resetChangedAccount = (current2) => {
      if (panel && panelAccount !== current2) close();
      if (owner === current2) return;
      mutationVersion++;
      if (rows.length && button?.isConnected) scheduleMount();
      rows = [];
      owner = current2;
      canDeliver = false;
      syncedAccount = null;
      consecutivePollFailures = 0;
      retryDelayMs = SCHEDULE_POLL_DUE_RETRY_MS;
      clearPollTimer();
    };
    const request3 = async (operation) => {
      const current2 = account3();
      resetChangedAccount(current2);
      if (!current2) throw new Error(t("page.schedule.sign_in"));
      const version = mutationVersion;
      let response;
      try {
        response = await chatpaneScheduledSend({ ...operation, account: current2 });
      } catch (error) {
        if (operation.op !== "list") {
          mutationVersion++;
          syncedAccount = null;
          scheduleNextPoll();
          notifySiblingWindows(current2);
        }
        throw error;
      }
      if (account3() !== current2) throw new Error(t("page.schedule.account_changed"));
      if (response.error) throw new Error(response.error);
      if (operation.op === "list" && version !== mutationVersion) {
        return { ...response, items: rows, can_deliver: canDeliver };
      }
      const prevCount = rows.length;
      syncedAccount = version === mutationVersion ? current2 : null;
      consecutivePollFailures = 0;
      retryDelayMs = SCHEDULE_POLL_DUE_RETRY_MS;
      rows = response.items;
      canDeliver = response.can_deliver;
      if (operation.op !== "list") {
        mutationVersion++;
        if (operation.op !== "claim" && operation.op !== "defer") notifySiblingWindows(current2);
      }
      if (prevCount !== rows.length || panel && rows.length === 0) {
        ensureButton();
      }
      scheduleNextPoll();
      return response;
    };
    const failed = (error) => {
      toast(error instanceof Error ? error.message : t("page.schedule.update_failed"));
      diag("scheduled-send.action", "schedule operation failed");
    };
    const warning = async () => {
      if (document.hidden || !window.__chatpaneToast) return;
      const missed = rows.filter(
        (row) => (row.status === "missed" || row.status === "missed_draft" || row.status === "uncertain") && !row.toast_seen
      );
      if (!missed.length) return;
      toast(
        missed.some((row) => row.status === "uncertain") ? t("page.schedule.unconfirmed_warning") : t("page.schedule.missed_warning"),
        void 0,
        { warning: true }
      );
      for (const row of missed) await request3({ op: "seen", id: row.id });
    };
    const positionPanel = () => {
      if (!panel || !button) return;
      const anchor = button.getBoundingClientRect();
      panel.style.left = `${Math.max(8, Math.min(innerWidth - panel.offsetWidth - 8, anchor.right - panel.offsetWidth))}px`;
      panel.style.bottom = `${Math.max(8, innerHeight - anchor.top + 10)}px`;
      panel.style.maxHeight = `${Math.max(120, anchor.top - 20)}px`;
    };
    const syncColors = () => {
      if (!button || !emoji) return;
      const glyph = emoji.querySelector("svg path") || emoji.querySelector("svg");
      const fill2 = glyph ? getComputedStyle(glyph).fill : "";
      const accent = fill2 && CSS.supports("color", fill2) ? fill2 : getComputedStyle(emoji).color;
      button.style.color = accent;
      if (!panel) return;
      panel.style.setProperty("--schedule-accent", accent);
    };
    const save = async (due) => {
      if (busy2) return;
      const current2 = account3();
      if (!current2 || current2 !== panelAccount || current2 !== owner || thread() !== panelThread) {
        close();
        return;
      }
      const text2 = editing?.text ?? sourceText;
      if (!text2.trim() || [...text2].length > MAX_SCHEDULED_CHARS) {
        toast(t("page.schedule.length", { max: MAX_SCHEDULED_CHARS }));
        return;
      }
      if (!editing && (!sourceBox?.isConnected || composerText(sourceBox) !== sourceText || hasComposerMedia(sourceBox))) {
        toast(t("page.schedule.draft_changed_reopen"));
        close();
        return;
      }
      if (due <= Date.now()) {
        toast(t("page.schedule.future_time"));
        return;
      }
      busy2 = true;
      const editingItem = editing;
      const expectedBox = sourceBox;
      const expectedThread = panelThread;
      const expectedText = sourceText;
      const recoveredDraft = editingItem?.status === "draft" || editingItem?.status === "missed_draft";
      if (recoveredDraft && (editingItem.thread !== expectedThread || !expectedBox?.isConnected || composerText(expectedBox) !== editingItem.text || hasComposerMedia(expectedBox))) {
        busy2 = false;
        toast(t("page.schedule.open_original"));
        return;
      }
      try {
        let result;
        try {
          result = await request3({
            op: "save",
            ...editingItem ? { id: editingItem.id } : {},
            thread: editingItem?.thread ?? expectedThread ?? void 0,
            text: text2,
            due
          });
        } catch (error) {
          if (!editingItem || recoveredDraft) throw error;
          let saved;
          try {
            saved = (await request3({ op: "list" })).items.find((row) => row.id === editingItem.id);
          } catch {
          }
          if (saved?.status !== "scheduled" || saved.account !== current2 || saved.thread !== editingItem.thread || saved.text !== text2 || saved.due !== due) {
            if (saved && (saved.due !== due || saved.status !== "scheduled")) throw error;
            throw new Error(t("page.schedule.unconfirmed"));
          }
          result = {
            items: rows,
            saved: saved.id,
            claimed: null,
            error: null,
            can_deliver: canDeliver
          };
        }
        if (!result.saved) throw new Error(t("page.schedule.not_saved"));
        if (!editingItem || recoveredDraft) {
          const textToClear = recoveredDraft ? editingItem?.text ?? "" : expectedText;
          const unchanged = expectedBox?.isConnected && thread() === expectedThread && account3() === current2 && composerText(expectedBox) === textToClear && !hasComposerMedia(expectedBox);
          if (!unchanged || !expectedBox) {
            if (!editingItem) await request3({ op: "cancel", id: result.saved });
            throw new Error(t("page.schedule.draft_changed"));
          }
          const sameComposer = () => expectedBox.isConnected && findComposer() === expectedBox && thread() === expectedThread && account3() === current2 && !hasComposerMedia(expectedBox);
          replaceComposerText(expectedBox, "");
          for (let attempt = 0; attempt < 10; attempt++) {
            await pause2();
            if (!sameComposer() || composerText(expectedBox) !== textToClear) break;
          }
          if (!sameComposer() || composerText(expectedBox).trim()) {
            close();
            throw new Error(t("page.schedule.clear_unconfirmed"));
          }
        }
        if (!editingItem || recoveredDraft) {
          try {
            await request3({ op: "arm", id: result.saved });
          } catch (error) {
            let status;
            try {
              status = (await request3({ op: "list" })).items.find(
                (row) => row.id === result.saved
              )?.status;
            } catch {
            }
            if (status !== "scheduled") {
              if (status === "draft" || status === "missed_draft") throw error;
              throw new Error(t("page.schedule.unconfirmed"));
            }
          }
        }
        close();
        toast(t("page.schedule.scheduled", { time: formatScheduleTime(due) }));
      } catch (error) {
        failed(error);
      } finally {
        busy2 = false;
        if (pollQueued) {
          pollQueued = false;
          void poll();
        } else {
          scheduleNextPoll();
        }
      }
    };
    const hasDraft = () => sourceText.trim() !== "";
    const show = (next, item = null, returnTo) => {
      page2 = next;
      editing = item;
      render();
      if (!panel) return;
      const target = returnTo && panel.querySelector(`[data-chatpane-schedule-page="${returnTo}"]`) || panel.querySelector("[data-autofocus]") || panel.querySelector("button");
      target?.focus();
    };
    const back = () => {
      if (editing) show("list");
      else if (page2 !== "main" && hasDraft()) show("main", null, page2);
      else return false;
      return true;
    };
    const heading = (title, canGoBack) => {
      const row = element("div", "chatpane-schedule-heading");
      if (canGoBack) {
        const backButton = action("", back, "chatpane-schedule-icon-button chatpane-schedule-back");
        backButton.setAttribute("aria-label", t("page.schedule.back"));
        backButton.append(icon("back"));
        row.append(backButton);
      }
      const closeButton = action(
        "",
        () => close(true),
        "chatpane-schedule-icon-button chatpane-schedule-close"
      );
      closeButton.setAttribute("aria-label", t("page.schedule.close"));
      closeButton.append(icon("close"));
      row.append(element("h2", "", title), closeButton);
      return row;
    };
    const pageRow = (name, label, target, count = 0) => {
      const row = menuRow(
        name,
        label,
        () => show(target),
        ...count ? [element("span", "chatpane-schedule-count", count.toLocaleString(formatLocale()))] : [],
        icon("next", "chatpane-schedule-chevron")
      );
      row.dataset.chatpaneSchedulePage = target;
      return row;
    };
    const mainPage = (container) => {
      container.append(heading(t("page.schedule.schedule_send"), false));
      const now = Date.now();
      for (const preset of schedulePresets(now)) {
        const choice = menuRow(
          preset.id,
          preset.label,
          () => {
            const current2 = schedulePresets(Date.now()).find((p) => p.id === preset.id);
            if (current2) void save(current2.due);
          },
          element("span", "chatpane-schedule-time", formatScheduleTime(preset.due, now))
        );
        choice.classList.add("chatpane-schedule-preset");
        container.append(choice);
      }
      container.querySelector(".chatpane-schedule-preset")?.setAttribute("data-autofocus", "");
      container.append(
        element("div", "chatpane-schedule-separator"),
        pageRow("calendar", t("page.schedule.choose_date_time"), "custom")
      );
      if (rows.length)
        container.append(pageRow("list", t("page.schedule.scheduled_messages"), "list", rows.length));
      container.append(note("info", t("page.schedule.sends_while_running")));
    };
    const customPage = (container) => {
      const item = editing;
      container.append(
        heading(
          item ? t("page.schedule.reschedule_message") : t("page.schedule.choose_date_time"),
          true
        )
      );
      if (item) {
        container.append(element("p", "chatpane-schedule-preview", item.text));
        if (item.status === "uncertain")
          container.append(
            element("p", "chatpane-schedule-warning", t("page.schedule.uncertain_note"))
          );
      }
      const due = item ? Math.max(item.due, Date.now() + 15 * 6e4) : Date.now() + 10 * 6e4;
      const fields = element("div", "chatpane-schedule-fields");
      const dateLabel = element("label", "", t("page.schedule.date"));
      const date = element("input", "");
      date.type = "date";
      date.value = localDateValue(due);
      date.min = localDateValue(Date.now());
      date.required = true;
      date.dataset.autofocus = "";
      const timeLabel = element("label", "", t("page.schedule.time_24h"));
      const time = element("input", "");
      time.type = "text";
      time.inputMode = "numeric";
      time.placeholder = "HH:mm";
      time.pattern = "([01][0-9]|2[0-3]):[0-5][0-9]";
      time.required = true;
      const local = new Date(due);
      time.value = `${String(local.getHours()).padStart(2, "0")}:${String(local.getMinutes()).padStart(2, "0")}`;
      dateLabel.append(date);
      timeLabel.append(time);
      fields.append(dateLabel, timeLabel);
      const confirm = action(
        "",
        () => {
          if (!date.reportValidity() || !time.reportValidity()) return;
          const value = localScheduleTime(date.value, time.value);
          if (value === null) {
            toast(t("page.schedule.invalid_time"));
            return;
          }
          void save(value);
        },
        "chatpane-schedule-primary"
      );
      const label = () => {
        const value = localScheduleTime(date.value, time.value);
        confirm.textContent = value !== null && value > Date.now() ? t("page.schedule.schedule_for", { time: formatScheduleTime(value) }) : item ? t("page.schedule.reschedule_message") : t("page.schedule.schedule_message");
      };
      for (const field of [date, time])
        for (const type of ["input", "change"]) field.addEventListener(type, label);
      label();
      container.append(fields, note("zone", timeZoneLabel()), confirm);
    };
    const listPage = (container) => {
      container.append(heading(t("page.schedule.scheduled_messages"), hasDraft()));
      for (const row of [...rows].sort((a, b) => a.due - b.due)) {
        const item = element("div", "chatpane-schedule-item");
        const time = formatScheduleTime(row.due);
        const problem = row.status === "missed" || row.status === "missed_draft" || row.status === "uncertain";
        const status = problem ? row.status === "uncertain" ? t("page.schedule.status.unconfirmed", { time }) : t("page.schedule.status.not_sent", { time }) : row.status === "sending" ? t("page.schedule.status.submitting", { time }) : row.status === "draft" ? t("page.schedule.status.not_scheduled", { time }) : t("page.schedule.status.scheduled", { time });
        const meta = element("div", "chatpane-schedule-meta");
        if (problem) meta.append(icon("warning", "chatpane-schedule-warning"));
        meta.append(element("strong", problem ? "chatpane-schedule-warning" : "", status));
        item.append(
          meta,
          element(
            "span",
            "chatpane-schedule-conversation",
            row.thread === thread() ? t("page.schedule.this_conversation") : t("page.schedule.another_conversation")
          ),
          element("p", "chatpane-schedule-preview", row.text)
        );
        const actions = element("div", "chatpane-schedule-item-actions");
        if (row.status !== "sending")
          actions.append(
            action(
              row.status === "scheduled" ? t("page.schedule.edit_time") : t("page.schedule.reschedule"),
              () => show("custom", row)
            )
          );
        actions.append(
          action(t("page.schedule.copy_text"), () => {
            void navigator.clipboard.writeText(row.text).then(() => toast(t("page.schedule.copied"))).catch(() => toast(t("page.schedule.copy_failed")));
          })
        );
        if (row.status !== "sending")
          actions.append(
            action(t("page.schedule.cancel"), () => {
              void request3({ op: "cancel", id: row.id }).then(() => {
                if (page2 === "list") show("list");
              }).catch(failed);
            })
          );
        item.append(actions);
        container.append(item);
      }
      if (!hasDraft()) container.append(note("info", t("page.schedule.write_text")));
    };
    const render = () => {
      if (!panel) return;
      if (page2 === "list" && !rows.length) {
        if (!hasDraft()) {
          close(true);
          return;
        }
        page2 = "main";
      }
      panel.replaceChildren();
      if (page2 === "custom") customPage(panel);
      else if (page2 === "list") listPage(panel);
      else mainPage(panel);
      syncColors();
      positionPanel();
    };
    const open = async () => {
      if (opening) return;
      if (panel) {
        close(true);
        return;
      }
      if (window.__CHATPANE_SCHEDULED_SEND_AVAILABLE__ === false) {
        toast(t("page.schedule.unavailable"));
        return;
      }
      const box = findComposer();
      const current2 = account3();
      const currentThread = thread();
      if (!box || hasComposerMedia(box) || !currentThread || !current2) return;
      const draft = composerText(box);
      opening = true;
      try {
        await request3({ op: "list" });
      } catch (error) {
        failed(error);
        return;
      } finally {
        opening = false;
      }
      if (account3() !== current2 || findComposer() !== box || thread() !== currentThread || hasComposerMedia(box))
        return;
      sourceBox = box;
      sourceText = draft;
      panelThread = currentThread;
      panelAccount = current2;
      panel = element("div", "chatpane-schedule-panel");
      panel.id = "chatpane-schedule-panel";
      panel.setAttribute("role", "dialog");
      panel.setAttribute("aria-label", t("page.schedule.schedule_send"));
      Object.assign(panel, language());
      document.body.append(panel);
      button?.setAttribute("aria-expanded", "true");
      show(hasDraft() ? "main" : "list");
    };
    const isOwnNode = (node) => node === button || node === panel || node instanceof Element && !!node.closest(".chatpane-schedule-panel");
    const hasMediaOrControl = (node) => {
      if (node.nodeType !== Node.ELEMENT_NODE) return false;
      const el = node;
      return el.matches(MEDIA_OR_CONTROL_SEL) || !!el.querySelector(MEDIA_OR_CONTROL_SEL);
    };
    const isMountedNonEmptyComposer = () => !!cachedBox?.isConnected && !!button?.isConnected && !!emoji?.isConnected && !!observedRegion?.isConnected && observedRegion.contains(button) && observedRegion.contains(emoji) && !panel && mountedThread === thread() && owner === account3() && hasComposerText(cachedBox) && !cachedBox.querySelector('img, video, [contenteditable="false"]');
    const isTextOnlyComposerMutation = (record5) => {
      if (!cachedBox?.contains(record5.target)) return false;
      if (record5.type === "characterData") return true;
      if (record5.type !== "childList") return false;
      for (const node of record5.addedNodes) if (hasMediaOrControl(node)) return false;
      for (const node of record5.removedNodes) if (hasMediaOrControl(node)) return false;
      return true;
    };
    const regionObserver = new MutationObserver((records) => {
      let sawTextOnly = false;
      for (const r of records) {
        if (isOwnNode(r.target)) continue;
        if (r.type === "childList" && observedRegion && !observedRegion.contains(r.target)) {
          const region = observedRegion;
          if (region.isConnected && ![...r.removedNodes].some((node) => node.contains(region)))
            continue;
          watchRegion(null);
          scheduleMount(true);
          return;
        }
        if (r.type === "childList" && (!mountedThread || button?.isConnected) && r.addedNodes.length + r.removedNodes.length > 0 && [...r.addedNodes, ...r.removedNodes].every((n) => n === button || n === panel)) {
          continue;
        }
        if (isTextOnlyComposerMutation(r)) {
          sawTextOnly = true;
          continue;
        }
        scheduleMount(true);
        return;
      }
      if (sawTextOnly && !isMountedNonEmptyComposer()) {
        scheduleMount();
      }
    });
    const watchRegion = (region) => {
      if (region === observedRegion) return;
      regionObserver.disconnect();
      observedRegion = region;
      if (!region) return;
      regionObserver.observe(region, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
        attributeFilter: ["aria-label", "aria-disabled", "src", "fill", ...REGION_VISIBILITY_ATTRS]
      });
      for (let ancestor = region.parentElement; ancestor && ancestor !== document.documentElement; ancestor = ancestor.parentElement) {
        regionObserver.observe(ancestor, {
          childList: true,
          attributes: true,
          attributeFilter: REGION_VISIBILITY_ATTRS
        });
        if (ancestor === document.body) break;
      }
    };
    function ensureButton() {
      if (emoji && !emoji.isConnected) emoji = null;
      if (cachedBox && !cachedBox.isConnected) cachedBox = null;
      if (observedRegion && !observedRegion.isConnected) watchRegion(null);
      const current2 = account3();
      resetChangedAccount(current2);
      if (started2 && current2 && syncedAccount !== current2 && !polling && !busy2 && pollTimer === void 0) {
        void poll();
      }
      const currentThread = thread();
      if (!currentThread) {
        mountedThread = null;
        watchRegion(null);
        if (panel) close();
        button?.remove();
        return;
      }
      const box = cachedBox && isShown(cachedBox) ? cachedBox : findComposer();
      cachedBox = box;
      const region = box && composerRegion(box);
      if (region) {
        watchRegion(region);
      } else if (!observedRegion?.isConnected) {
        const hiddenBox = document.querySelector(COMPOSER_SELECTOR);
        const hiddenRegion = hiddenBox && composerRegion(hiddenBox);
        watchRegion(hiddenRegion);
      }
      if (!box || !region) {
        mountedThread = null;
        if (panel) close();
        button?.remove();
        return;
      }
      if (panel && (currentThread !== panelThread || hasComposerMedia(box))) close();
      if (!hasComposerText(box) && !rows.length && !panel) {
        mountedThread = null;
        button?.remove();
        return;
      }
      if (hasComposerMedia(box)) {
        mountedThread = null;
        button?.remove();
        return;
      }
      const nextEmoji = emoji?.isConnected && region.contains(emoji) ? emoji : componentButton(EMOJI_BUTTONS, region) ?? [
        ...box.parentElement?.querySelectorAll('button, [role="button"]') ?? []
      ].find(
        (candidate) => candidate !== button && (box.compareDocumentPosition(candidate) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0 && isShown(candidate) && !!candidate.querySelector("svg")
      );
      if (!nextEmoji) {
        emoji = null;
        mountedThread = null;
        button?.remove();
        return;
      }
      const emojiChanged = emoji !== nextEmoji;
      emoji = nextEmoji;
      let before2 = emoji;
      while (before2.parentElement && !before2.parentElement.contains(box))
        before2 = before2.parentElement;
      const parent = before2.parentElement;
      if (!parent || parent === region) {
        mountedThread = null;
        button?.remove();
        return;
      }
      if (!button) {
        button = action(
          "",
          () => {
            void open();
          },
          "chatpane-schedule-button"
        );
        button.setAttribute("data-chatpane-schedule", "");
        button.setAttribute("aria-label", t("page.schedule.schedule_send"));
        button.setAttribute("aria-haspopup", "dialog");
        button.setAttribute("aria-expanded", "false");
        button.setAttribute("aria-controls", "chatpane-schedule-panel");
        button.title = t("page.schedule.schedule_send");
        button.innerHTML = '<svg viewBox="2 2 20 20" aria-hidden="true"><path fill="currentColor" fill-rule="evenodd" d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm-1 4h2v5.4l3.5 2-.9 1.8L11 12.6Z"/></svg>';
      }
      const inserted = button.parentElement !== parent || button.nextElementSibling !== before2;
      if (inserted) parent.insertBefore(button, before2);
      mountedThread = currentThread;
      button.dataset.queued = String(rows.length > 0);
      button.title = rows.length ? tn("page.schedule.button_saved", rows.length) : t("page.schedule.schedule_send");
      if (inserted || emojiChanged || needsColorSync) {
        needsColorSync = false;
        syncColors();
      }
    }
    const poll = async () => {
      if (window.__CHATPANE_SCHEDULED_SEND_AVAILABLE__ === false) {
        clearPollTimer();
        return;
      }
      const current2 = account3();
      resetChangedAccount(current2);
      if (!current2) {
        clearPollTimer();
        return;
      }
      if (busy2 || polling) {
        pollQueued = true;
        return;
      }
      clearPollTimer();
      polling = true;
      try {
        await request3({ op: "list" });
        if (busy2 || pollQueued) return;
        await warning();
        while (canDeliver && ready()) {
          const due = nextDueMessage(rows, Date.now());
          if (!due) break;
          const finished = await withComposerDelivery(async () => {
            const box = findComposer();
            if (box && (composerText(box).trim() || hasComposerMedia(box))) return false;
            if (thread() !== due.thread && activeTextInput() && !panel?.contains(document.activeElement))
              return false;
            if (routeChanged || loadedThread !== due.thread) {
              if (activeTextInput() && !panel?.contains(document.activeElement)) return false;
              location.href = `https://www.facebook.com/messages${due.thread}`;
              return false;
            }
            const claimed = await request3({ op: "claim", id: due.id });
            if (claimed.claimed !== due.id) return false;
            const job = claimed.items.find((row) => row.id === due.id && row.status === "sending");
            if (!job) return false;
            if (panel) close();
            let outcome = "uncertain";
            try {
              outcome = await deliverScheduledMessage(job);
            } finally {
              if (account3() === job.account) await request3({ op: outcome, id: job.id, due: job.due });
            }
            return outcome !== "defer";
          });
          if (!finished) break;
        }
      } catch {
        syncedAccount = null;
        consecutivePollFailures++;
        retryDelayMs = Math.min(
          SCHEDULE_POLL_MAX_SLEEP_MS,
          SCHEDULE_POLL_DUE_RETRY_MS * 2 ** (consecutivePollFailures - 1)
        );
        diag("scheduled-send.poll", "schedule check failed");
      } finally {
        polling = false;
        if (pollQueued && !busy2) {
          pollQueued = false;
          void poll();
        } else {
          scheduleNextPoll();
        }
      }
    };
    const scheduleMount = (refreshColors = false) => {
      if (refreshColors) needsColorSync = true;
      if (framePending) return;
      framePending = true;
      requestAnimationFrame(() => {
        framePending = false;
        ensureButton();
      });
    };
    const onComposerInput = (event) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (!(cachedBox?.contains(target) || observedRegion?.contains(target) || target.closest(COMPOSER_INPUT_SCOPE)))
        return;
      if (event.type === "input" && cachedBox?.contains(target) && isMountedNonEmptyComposer())
        return;
      scheduleMount();
    };
    const start2 = () => {
      ensureButton();
      registerAddedNodeSweep(() => {
        if (observedRegion?.isConnected && cachedBox?.isConnected) return;
        if (!thread()) return;
        scheduleMount();
      });
      routeListeners2.add(() => {
        scheduleMount(true);
        const current2 = account3();
        if (location.pathname.startsWith("/messages") && (rows.length > 0 || syncedAccount !== current2))
          void poll();
      });
      document.addEventListener("change", onComposerInput, true);
      document.addEventListener("input", onComposerInput, true);
      document.addEventListener(
        "keydown",
        (event) => {
          if (event.key === "Escape" && panel) {
            event.stopPropagation();
            if (!back()) close(true);
          }
        },
        true
      );
      document.addEventListener(
        "pointerdown",
        (event) => {
          if (panel && event.target instanceof Node && !panel.contains(event.target) && !button?.contains(event.target))
            close();
        },
        true
      );
      window.addEventListener("resize", positionPanel);
      window.addEventListener("online", () => {
        void poll();
      });
      window.addEventListener("focus", () => {
        void poll();
      });
      document.addEventListener("visibilitychange", () => {
        if (document.hidden) {
          if (cachedBox && !cachedBox.isConnected) cachedBox = null;
          if (emoji && !emoji.isConnected) emoji = null;
          if (observedRegion && !observedRegion.isConnected) watchRegion(null);
          if (owner !== account3()) void poll();
          return;
        }
        if (!observedRegion?.isConnected || !cachedBox?.isConnected) scheduleMount();
        void poll();
      });
      window.addEventListener("storage", (event) => {
        if (event.key === SYNC_STORAGE_KEY) onSiblingChange();
      });
      syncChannel?.addEventListener("message", onSiblingChange);
      window.addEventListener("chatpane:protection-change", () => {
        if (!polling && nextDueMessage(rows, Date.now())) void poll();
      });
      window.addEventListener("chatpane:settings", () => scheduleMount(true));
      new MutationObserver(() => {
        if (button?.isConnected || panel) scheduleMount(true);
      }).observe(document.documentElement, {
        attributes: true,
        attributeFilter: ["class", "style"]
      });
      started2 = true;
      void poll();
    };
    if (document.readyState === "loading")
      document.addEventListener("DOMContentLoaded", start2, { once: true });
    else start2();
  }

  // inject/src/messenger/features/selection.ts
  var CHATS_ATTR2 = "data-chatpane-chats";
  var onChatsPath = (path) => isMessengerContentPath(path) || path === "/messenger_media" || path.startsWith("/messenger_media/");
  function initSelection() {
    const html = document.documentElement;
    const sync2 = () => {
      const onChats = onChatsPath(location.pathname);
      if (html.hasAttribute(CHATS_ATTR2) !== onChats) html.toggleAttribute(CHATS_ATTR2, onChats);
    };
    for (const method2 of ["pushState", "replaceState"]) {
      const original = history[method2];
      history[method2] = function(...args) {
        const result = original.apply(this, args);
        sync2();
        return result;
      };
    }
    window.addEventListener("popstate", sync2);
    sync2();
    const pageSelectAll = (target) => html.hasAttribute(CHATS_ATTR2) && !html.hasAttribute("data-chatpane-login") && (target === document.body || target === html);
    document.addEventListener(
      "selectstart",
      (event) => {
        if (pageSelectAll(event.target)) event.preventDefault();
      },
      true
    );
    document.addEventListener(
      "keydown",
      (event) => {
        if (event.code !== "KeyA" || event.altKey || event.shiftKey) return;
        if (!(event.metaKey || event.ctrlKey) || event.metaKey && event.ctrlKey) return;
        const active = document.activeElement;
        if (active instanceof HTMLElement && (active.isContentEditable || active.closest("input, textarea")))
          return;
        if (pageSelectAll(document.body)) event.preventDefault();
      },
      true
    );
  }

  // inject/src/messenger/features/selector-health.ts
  var WATCHED_SELECTORS = [
    // The notification MutationObserver is intentionally scoped to this exact
    // grid. A looser chat-link selector can stay green while the scanner is dead.
    { key: "notification-grid", sel: '[role="navigation"] [role="grid"]' },
    // Conversation list links: Cmd/Ctrl+1–9, unread-conversations badge,
    // recent threads, hide-names blur.
    { key: "chat-list", sel: '[role="grid"] a[href*="/t/"], [role="navigation"] a[href*="/t/"]' },
    // The conversation pane: media viewer, hide-names header blur.
    { key: "main-region", sel: '[role="main"]' },
    // The injected Settings gear depends on Messenger's localized overflow
    // control/icon. Watch the actual output rather than testing a copied icon
    // path constant against itself.
    // Mounted from a requestAnimationFrame callback, which a hidden webview
    // never runs — so a hidden window says nothing about whether the selector
    // still works, and checking one would report a break every interval for as
    // long as Chatpane sits in the background.
    { key: "settings-button", sel: "[data-chatpane-settings-button]", needsVisible: true }
  ];
  function initSelectorHealth() {
    if (!window.__TAURI_INTERNALS__) return;
    let warnedUser = false;
    const misses = /* @__PURE__ */ new Map();
    const check = () => {
      if (!location.pathname.startsWith("/messages")) return;
      if (document.querySelector('input[name="pass"]')) return;
      for (const { key, sel, needsVisible } of WATCHED_SELECTORS) {
        if (needsVisible && document.hidden) {
          misses.set(key, 0);
          continue;
        }
        if (document.querySelector(sel)) {
          misses.set(key, 0);
          continue;
        }
        const n = (misses.get(key) || 0) + 1;
        misses.set(key, n);
        if (n < 2) continue;
        diag(`selector.${key}`, "core selector matched nothing on a logged-in Messenger page");
        if (!warnedUser) {
          warnedUser = true;
          toast(t("page.selector_health.broken"));
        }
      }
    };
    setTimeout(check, 45e3);
    setInterval(check, 3e5);
  }

  // inject/src/messenger/lib/settings-button.ts
  var MESSENGER_OVERFLOW_PATH_PREFIX = "M2.25 10a1.75 1.75";
  function isMessengerHeaderOverflowControl(iconPath) {
    return iconPath.trim().startsWith(MESSENGER_OVERFLOW_PATH_PREFIX);
  }

  // inject/src/messenger/features/settings-button.ts
  var SLOT_ATTR = "data-chatpane-settings-slot";
  var BUTTON_ATTR = "data-chatpane-settings-button";
  function isOverflowButton(button) {
    return button.matches('button, [role="button"]') && isMessengerHeaderOverflowControl(button.querySelector("svg path")?.getAttribute("d") || "");
  }
  function findOverflowButton() {
    const buttons = document.querySelectorAll(
      `[role="button"]:not([${BUTTON_ATTR}]), button:not([${BUTTON_ATTR}])`
    );
    let iconFallback = null;
    let iconFallbackTop = Number.POSITIVE_INFINITY;
    for (const button of buttons) {
      if (!isOverflowButton(button)) continue;
      const rect = button.getBoundingClientRect();
      if (rect.width < 28 || rect.height < 28) continue;
      if (!iconFallback || rect.top < iconFallbackTop) {
        iconFallback = button;
        iconFallbackTop = rect.top;
      }
    }
    return iconFallback;
  }
  function placementFor(button) {
    let wrapper = button.parentElement;
    for (let depth = 0; wrapper && depth < 4; depth += 1) {
      const row = wrapper.parentElement;
      if (!row) return null;
      if (row.children.length > 1) return { row, before: wrapper };
      wrapper = row;
    }
    return null;
  }
  function createGearIcon() {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "2");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    const circle = document.createElementNS(ns, "circle");
    circle.setAttribute("cx", "12");
    circle.setAttribute("cy", "12");
    circle.setAttribute("r", "3");
    svg.appendChild(circle);
    const path = document.createElementNS(ns, "path");
    path.setAttribute(
      "d",
      "M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1.08-1.5 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.6 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.6h.08a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9v.08a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09A1.65 1.65 0 0 0 19.4 15z"
    );
    svg.appendChild(path);
    return svg;
  }
  function createSettingsSlot() {
    const slot = document.createElement("div");
    slot.setAttribute(SLOT_ATTR, "");
    const button = document.createElement("button");
    button.type = "button";
    button.setAttribute(BUTTON_ATTR, "");
    button.setAttribute("aria-label", t("page.settings_button"));
    button.title = t("page.settings_button");
    button.appendChild(createGearIcon());
    button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      window.__chatpaneToggleSettings?.();
    });
    slot.appendChild(button);
    return slot;
  }
  function initSettingsButton() {
    whenMessengerReady(startSettingsButton);
  }
  function startSettingsButton() {
    let scheduled = false;
    let mounted;
    let watchingUnmounted = false;
    const schedule2 = () => {
      if (scheduled) return;
      scheduled = true;
      requestAnimationFrame(ensureButton);
    };
    const mountedObserver = new MutationObserver((records) => {
      if (!mounted) return;
      const { slot, overflow, row } = mounted;
      if (!slot.isConnected || !overflow.isConnected || !row.isConnected) {
        schedule2();
        return;
      }
      for (const record5 of records) {
        if (record5.target === slot || record5.target instanceof Element && slot.contains(record5.target))
          continue;
        if (row.contains(record5.target) || record5.type === "attributes") {
          schedule2();
          return;
        }
      }
    });
    const unmountedAttrObserver = new MutationObserver(schedule2);
    const stopWatchingUnmounted = () => {
      if (!watchingUnmounted) return;
      watchingUnmounted = false;
      unmountedAttrObserver.disconnect();
    };
    const startWatchingUnmounted = () => {
      if (watchingUnmounted || !location.pathname.startsWith("/messages")) return;
      watchingUnmounted = true;
      unmountedAttrObserver.observe(document.documentElement, {
        subtree: true,
        attributes: true,
        attributeFilter: ["role", "d"]
      });
    };
    const watchMounted = (row) => {
      stopWatchingUnmounted();
      mountedObserver.disconnect();
      mountedObserver.observe(row, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["role", "d", "hidden", "aria-hidden", "style", "class"]
      });
      for (let ancestor = row.parentElement; ancestor && ancestor !== document.documentElement; ancestor = ancestor.parentElement) {
        mountedObserver.observe(ancestor, {
          childList: true,
          attributes: true,
          attributeFilter: ["hidden", "aria-hidden", "style", "class"]
        });
        if (ancestor === document.body) break;
      }
    };
    const ensureButton = () => {
      scheduled = false;
      if (!location.pathname.startsWith("/messages")) {
        mounted = void 0;
        mountedObserver.disconnect();
        stopWatchingUnmounted();
        return;
      }
      if (mounted?.slot.isConnected && mounted.overflow.isConnected && isOverflowButton(mounted.overflow)) {
        const placement2 = placementFor(mounted.overflow);
        const rect = mounted.overflow.getBoundingClientRect();
        if (placement2 && rect.width >= 28 && rect.height >= 28 && mounted.slot.parentElement === placement2.row && mounted.slot.nextElementSibling === placement2.before) {
          if (watchingUnmounted || mounted.row !== placement2.row) {
            mounted.row = placement2.row;
            watchMounted(placement2.row);
          }
          return;
        }
      }
      if (mounted && !mounted.row.isConnected) {
        mounted = void 0;
        mountedObserver.disconnect();
      }
      const overflow = findOverflowButton();
      if (!overflow) {
        startWatchingUnmounted();
        return;
      }
      const placement = placementFor(overflow);
      if (!placement) {
        startWatchingUnmounted();
        return;
      }
      const slots = Array.from(document.querySelectorAll(`[${SLOT_ATTR}]`));
      const slot = slots.shift() || createSettingsSlot();
      for (const duplicate of slots) duplicate.remove();
      if (slot.parentElement !== placement.row || slot.nextElementSibling !== placement.before) {
        placement.row.insertBefore(slot, placement.before);
      }
      mounted = { slot, overflow, row: placement.row };
      watchMounted(placement.row);
    };
    const start2 = () => {
      schedule2();
      registerAddedNodeSweep(() => {
        if (!watchingUnmounted && mounted?.slot.isConnected && mounted.overflow.isConnected && mounted.row.isConnected)
          return;
        if (location.pathname.startsWith("/messages")) schedule2();
      });
      document.addEventListener("visibilitychange", () => {
        if (document.hidden) {
          if (mounted && (!mounted.slot.isConnected || !mounted.overflow.isConnected || !mounted.row.isConnected)) {
            mounted = void 0;
            mountedObserver.disconnect();
          }
        } else if (!mounted && location.pathname.startsWith("/messages")) {
          schedule2();
        }
      });
    };
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", start2, { once: true });
    } else {
      start2();
    }
  }

  // inject/src/messenger/features/share-intake.ts
  var COMPOSER_SELECTOR4 = '[role="main"] div[role="textbox"][contenteditable="true"]';
  var COMPOSER_POLL_MS = 1e3;
  function attachToComposer(composer2, files) {
    try {
      const transfer = new DataTransfer();
      for (const file of files) transfer.items.add(file);
      composer2.focus();
      const paste = new ClipboardEvent("paste", {
        bubbles: true,
        cancelable: true
      });
      const pasted = dispatchTransferEvent(composer2, paste, "clipboardData", transfer);
      if (pasted.acknowledged) return "attached";
      if (pasted.payloadRead) return "uncertain";
      const drop = new DragEvent("drop", {
        bubbles: true,
        cancelable: true
      });
      const dropped = dispatchTransferEvent(composer2, drop, "dataTransfer", transfer);
      if (dropped.acknowledged) return "attached";
      return dropped.payloadRead ? "uncertain" : "retry";
    } catch {
      return "retry";
    }
  }
  function initShareIntake() {
    let pending = null;
    const tryDeliver = () => {
      if (!pending) return true;
      if (!shareIsDeliverable(pending.parkedAt, Date.now())) {
        clearTimeout(pending.timer);
        pending = null;
        toast(t("page.share.expired"));
        return true;
      }
      const composer2 = firstShown(COMPOSER_SELECTOR4);
      if (!composer2) return false;
      const { files, timer: timer2 } = pending;
      const result = attachToComposer(composer2, files);
      if (result === "retry") return false;
      clearTimeout(timer2);
      pending = null;
      if (result === "attached") {
        diag("share.attached", `${files.length}`);
      } else {
        diag("share.attach-failed", `${files.length}`);
        toast(t("page.share.attach_failed"));
      }
      return true;
    };
    const poll = () => {
      if (tryDeliver()) return;
      if (pending) {
        pending.timer = setTimeout(poll, COMPOSER_POLL_MS);
      }
    };
    Object.defineProperty(window, "__chatpaneShareMedia", {
      value: (payload) => {
        const entries = sanitizeSharedFiles(payload);
        const { files, failures: failures2 } = decodeSharedFiles(entries);
        if (failures2) {
          diag("share.partial-decode", `${failures2}`);
        }
        if (!files.length) {
          diag("share.empty-payload", "0");
          return;
        }
        const receivedAt = Date.now();
        if (pending && !shareIsDeliverable(pending.parkedAt, receivedAt)) {
          clearTimeout(pending.timer);
          pending = null;
        }
        if (pending) {
          if (pending.files.length + files.length > MAX_SHARED_FILES) {
            diag("share.busy", `${pending.files.length}`);
            toast(t("page.share.busy"));
            return;
          }
          clearTimeout(pending.timer);
          pending.files.push(...files);
          pending.parkedAt = receivedAt;
        } else {
          pending = { files, parkedAt: receivedAt };
        }
        if (!tryDeliver()) {
          diag("share.waiting-for-composer", `${pending.files.length}`);
          toast(t("page.share.open_conversation"));
          pending.timer = setTimeout(poll, COMPOSER_POLL_MS);
        }
      },
      writable: false,
      configurable: false
    });
  }

  // inject/src/messenger/lib/thread-restore.ts
  var THREAD_RESTORE_WAIT_MS = 3e4;
  function threadRestoreStep(input) {
    if (input.done || input.onThread) return "done";
    if (input.waitedMs >= THREAD_RESTORE_WAIT_MS) return "load";
    return input.rowFound ? "click" : "wait";
  }

  // inject/src/messenger/lib/thread-viewed.ts
  var initialThreadViewedState = () => ({
    visible: false,
    threadPath: null,
    lastReportedAt: null
  });
  var THREAD_VIEW_RECHECK_MS = 5e3;
  function advanceThreadViewed(previous, threadPath, visible, now) {
    const active = visible && threadPath !== null;
    const changed = !previous.visible || previous.threadPath !== threadPath;
    const recheckDue = active && previous.lastReportedAt !== null && Number.isFinite(now) && now >= previous.lastReportedAt + THREAD_VIEW_RECHECK_MS;
    const emit = active && (changed || recheckDue) ? threadPath : null;
    return {
      state: {
        visible,
        threadPath,
        lastReportedAt: emit ? now : active ? previous.lastReportedAt : null
      },
      emit
    };
  }

  // inject/src/messenger/features/thread-nav.ts
  var RESTORED_THREAD_KEY = "chatpane-restored-thread";
  var cancelThreadRestore = () => {
  };
  function conversationInfoButton() {
    const load = pageRequire();
    const icon3 = moduleExport(load, "MWChatRTCInfoButtonIcon.react");
    if (icon3 == null) return null;
    for (const svg of document.querySelectorAll('[role="button"] svg')) {
      if (isRenderedBy(svg, icon3, load, 2)) return svg.closest('[role="button"]');
    }
    return null;
  }
  function stopThreadRestore() {
    cancelThreadRestore();
  }
  function restoreRecycledThread(id) {
    const startedAt = Date.now();
    let cancelled = false;
    let lastThread = threadIdFromHref(location.pathname);
    let retryTimer;
    const markDone = () => {
      try {
        sessionStorage.setItem(RESTORED_THREAD_KEY, id);
      } catch (_) {
      }
    };
    const onUserInput = (event) => {
      if (event.isTrusted) cancelThreadRestore();
    };
    const cleanup = () => {
      if (retryTimer !== void 0) {
        clearTimeout(retryTimer);
        retryTimer = void 0;
      }
      for (const type of ["pointerdown", "keydown"]) {
        window.removeEventListener(type, onUserInput, true);
      }
    };
    cancelThreadRestore = () => {
      if (cancelled) return;
      cancelled = true;
      cleanup();
      markDone();
    };
    for (const type of ["pointerdown", "keydown"]) {
      window.addEventListener(type, onUserInput, true);
    }
    const attempt = () => {
      retryTimer = void 0;
      if (cancelled) return;
      const current2 = threadIdFromHref(location.pathname);
      if (lastThread && current2 !== lastThread && current2 !== id) {
        cancelThreadRestore();
        return;
      }
      lastThread = current2 ?? lastThread;
      let done = false;
      try {
        done = sessionStorage.getItem(RESTORED_THREAD_KEY) === id;
      } catch (_) {
      }
      const row = [
        ...document.querySelectorAll('[role="navigation"] a[href*="/t/"]')
      ].find((a) => threadIdFromHref(a.getAttribute("href")) === id);
      const step = threadRestoreStep({
        done,
        onThread: current2 === id,
        rowFound: !!row,
        waitedMs: Date.now() - startedAt
      });
      if (step === "done") {
        cleanup();
        if (!done) markDone();
        return;
      }
      if (step === "load") {
        cleanup();
        markDone();
        location.href = `https://www.facebook.com/messages/t/${id}/`;
        return;
      }
      if (step === "click") row?.click();
      retryTimer = setTimeout(attempt, 500);
    };
    attempt();
  }
  function initThreadNav() {
    setTimeout(() => {
      const restoreId = window.__CHATPANE_RESTORE_THREAD__;
      if (typeof restoreId === "string" && /^\d{1,32}$/.test(restoreId)) {
        restoreRecycledThread(restoreId);
      }
    }, 0);
    window.__chatpaneOpenThread = (href) => {
      noteExplicitAction();
      const id = threadPathId(href);
      if (!id) return false;
      cancelThreadRestore();
      for (const a of document.querySelectorAll('a[href*="/t/"]')) {
        if (threadIdFromHref(a.getAttribute("href")) === id) {
          a.click();
          return true;
        }
      }
      location.href = `https://www.facebook.com/messages/t/${id}/`;
      return true;
    };
    let viewed = initialThreadViewedState();
    let recheckTimer;
    const clearRecheck = () => {
      if (recheckTimer !== void 0) {
        clearTimeout(recheckTimer);
        recheckTimer = void 0;
      }
    };
    const reportViewedThread = () => {
      clearRecheck();
      const id = threadIdFromHref(location.pathname);
      const path = id ? `/t/${id}/` : null;
      const visible = document.hasFocus() && !document.hidden;
      const now = performance.now();
      const next = advanceThreadViewed(viewed, path, visible, now);
      viewed = next.state;
      if (next.emit) {
        invoke("plugin:event|emit", {
          event: "chatpane:thread-viewed",
          payload: { thread_path: next.emit }
        })?.catch?.(() => diag("thread-viewed.emit", "thread view emit failed"));
      }
      if (visible && path !== null && viewed.lastReportedAt !== null) {
        const delay = Math.max(1, Math.ceil(viewed.lastReportedAt + THREAD_VIEW_RECHECK_MS - now));
        recheckTimer = setTimeout(reportViewedThread, delay);
      }
    };
    for (const method2 of ["pushState", "replaceState"]) {
      const original = history[method2];
      history[method2] = function(...args) {
        const result = original.apply(this, args);
        reportViewedThread();
        return result;
      };
    }
    window.addEventListener("popstate", reportViewedThread);
    document.addEventListener("visibilitychange", reportViewedThread);
    window.addEventListener("focus", reportViewedThread);
    window.addEventListener("blur", reportViewedThread);
    reportViewedThread();
    window.__chatpaneToggleInfo = () => {
      const btn = conversationInfoButton();
      if (btn) {
        window.__chatpaneWakeMediaRestore?.(btn);
        btn.click();
        return true;
      }
      toast(t("page.thread.open_first"));
      return false;
    };
  }

  // inject/src/messenger/lib/list-column.ts
  function listColumn(navigation, childrenOf) {
    let node = navigation;
    let children = childrenOf(node);
    while (children.length === 1 && children[0]) {
      node = children[0];
      children = childrenOf(node);
    }
    return node !== navigation && children.length > 1 ? node : null;
  }

  // inject/src/messenger/lib/strip-controls.ts
  var MAX_CONTROLS = 64;
  function visibleEdge(inside2, outside, hits) {
    if (hits(outside)) return outside;
    let shown = inside2;
    let hidden = outside;
    while (Math.abs(hidden - shown) > 1) {
      const middle = Math.trunc((shown + hidden) / 2);
      if (hits(middle)) shown = middle;
      else hidden = middle;
    }
    return shown;
  }
  function stripControlRects(elements, inset, width2, topmost) {
    const rects = [];
    for (const element2 of elements) {
      const r = element2.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0 || r.top >= inset || r.bottom <= 0 || r.right <= 0 || r.left >= width2) {
        continue;
      }
      const left = Math.max(0, Math.floor(r.left));
      const right = Math.min(width2, Math.ceil(r.right));
      const top = Math.max(0, Math.floor(r.top));
      const bottom = Math.min(inset, Math.ceil(r.bottom));
      if (right <= left || bottom <= top) continue;
      const hits = (x2, y2) => {
        const hit = topmost(x2, y2);
        return hit !== null && element2.contains(hit);
      };
      const column = Math.trunc((left + right - 1) / 2);
      const row = Math.trunc((top + bottom - 1) / 2);
      const x = column + 0.5;
      const y = row + 0.5;
      if (!hits(x, y)) continue;
      const first = visibleEdge(column, left, (c) => hits(c + 0.5, y));
      const last = visibleEdge(column, right - 1, (c) => hits(c + 0.5, y));
      const firstRow = visibleEdge(row, top, (r2) => hits(x, r2 + 0.5));
      const lastRow = visibleEdge(row, bottom - 1, (r2) => hits(x, r2 + 0.5));
      rects.push([first, firstRow, last + 1 - first, lastRow + 1 - firstRow]);
      if (rects.length >= MAX_CONTROLS) break;
    }
    return rects;
  }

  // inject/src/messenger/features/title-bar.ts
  var INSET_VAR = "--chatpane-title-bar-inset";
  var KIND_ATTR3 = "data-chatpane-title-bar";
  var STRIP_CLICKS_ATTR = "data-chatpane-strip-clicks";
  var COLUMN_ATTR = "data-chatpane-list-column";
  var HAS_COLUMN_ATTR = "data-chatpane-has-list-column";
  var STRIP_ID = "chatpane-title-strip";
  var CONTROLS_ID = "chatpane-window-controls";
  var FALLBACK_INTERVAL_MS = 1e4;
  var state2 = null;
  var CONTROL_SELECTOR = 'a[href], button, input, textarea, select, [role="button"], [role="link"], [role="tab"], [role="switch"], [role="checkbox"], [contenteditable="true"]';
  var reportedControls = "";
  var REPORT_GAP_MS = 250;
  var reporting = false;
  var reportAgain = false;
  function reportStripControls() {
    if (!state2 || state2.controls || state2.inset <= 0 || document.hidden) return;
    if (reporting) {
      reportAgain = true;
      return;
    }
    const width2 = window.innerWidth;
    const excludedContainers = [];
    for (const container of document.querySelectorAll('[role="log"], [role="grid"]')) {
      if (container.getBoundingClientRect().top >= state2.inset) {
        excludedContainers.push(container);
      }
    }
    const candidates = excludedContainers.length > 0 ? [...document.querySelectorAll(CONTROL_SELECTOR)].filter(
      (control) => !excludedContainers.some((container) => container.contains(control))
    ) : document.querySelectorAll(CONTROL_SELECTOR);
    const rects = stripControlRects(
      candidates,
      state2.inset,
      width2,
      (x, y) => document.elementFromPoint(x, y)
    );
    const key = `${width2}:${JSON.stringify(rects)}`;
    if (key === reportedControls) return;
    reportedControls = key;
    reporting = true;
    const done = () => setTimeout(() => {
      reporting = false;
      if (reportAgain) {
        reportAgain = false;
        reportStripControls();
      }
    }, REPORT_GAP_MS);
    const failed = () => {
      reportedControls = "";
      diag("title-bar.controls", "chatpane:strip-controls emit failed");
      done();
    };
    const sent = chatpaneStripControls(width2, rects);
    if (sent) sent.then(done, failed);
    else failed();
  }
  var SCAN_GAP_MS = 100;
  var scanTimer;
  var lastScan = 0;
  function reportStripControlsSoon() {
    if (scanTimer) return;
    const wait = Math.max(0, lastScan + SCAN_GAP_MS - performance.now());
    scanTimer = setTimeout(() => {
      scanTimer = void 0;
      lastScan = performance.now();
      reportStripControls();
    }, wait);
  }
  function windowControl(action2) {
    chatpaneWindowControl(action2)?.catch?.(
      () => diag("title-bar.control", "chatpane:window-control emit failed")
    );
  }
  var ICONS2 = {
    minimize: '<path d="M2 6h8" />',
    maximize: '<rect x="2" y="2" width="8" height="8" rx="1" />',
    restore: '<rect x="2" y="4" width="6" height="6" rx="1" /><path d="M4.5 4V3a1 1 0 0 1 1-1H9a1 1 0 0 1 1 1v3.5a1 1 0 0 1-1 1H8" />',
    close: '<path d="M2.5 2.5l7 7M9.5 2.5l-7 7" />'
  };
  var GLYPHS = {
    minimize: "",
    maximize: "",
    restore: "",
    close: ""
  };
  function icon2(name, controls) {
    return controls === "windows" ? `<span aria-hidden="true">${GLYPHS[name]}</span>` : `<svg viewBox="0 0 12 12" aria-hidden="true">${ICONS2[name]}</svg>`;
  }
  function buildControls() {
    const box = document.createElement("div");
    box.id = CONTROLS_ID;
    box.setAttribute("role", "group");
    box.setAttribute("aria-label", t("page.window.controls"));
    const button = (name, label, action2) => {
      const b = document.createElement("button");
      b.type = "button";
      b.dataset.control = name;
      b.setAttribute("aria-label", label);
      b.title = label;
      b.addEventListener("click", () => windowControl(action2));
      return b;
    };
    box.append(
      button("minimize", t("page.window.minimize"), "minimize"),
      button("maximize", t("page.window.maximize"), "toggle-maximize"),
      button("close", t("page.window.close"), "close")
    );
    return box;
  }
  function buildStrip() {
    const strip = document.createElement("div");
    strip.id = STRIP_ID;
    strip.setAttribute("aria-hidden", "true");
    strip.addEventListener("mousedown", (event) => {
      if (event.button !== 0 || !state2?.controls) return;
      event.preventDefault();
      windowControl(event.detail === 2 && state2.maximize ? "toggle-maximize" : "drag");
    });
    return strip;
  }
  var stripObserver = null;
  var observedMain = null;
  function placeStrip() {
    const strip = document.getElementById(STRIP_ID);
    if (!strip) return;
    const main3 = document.querySelector('[role="main"]');
    const left = main3 ? Math.max(0, Math.round(main3.getBoundingClientRect().left)) : 0;
    strip.style.left = `${left}px`;
    if (main3 !== observedMain) {
      stripObserver?.disconnect();
      observedMain = main3;
      if (main3) {
        stripObserver ?? (stripObserver = new ResizeObserver(placeStrip));
        stripObserver.observe(main3);
      }
    }
  }
  var markedColumn = null;
  var markedNavigation = null;
  var headerObserver = null;
  var observedHeader = null;
  function observeListHeader(column) {
    const header = state2 && state2.inset > 0 && !state2.controls ? column?.firstElementChild ?? null : null;
    if (header === observedHeader && (!header || header.isConnected)) return;
    headerObserver?.disconnect();
    observedHeader = header;
    if (!header) return;
    headerObserver ?? (headerObserver = new MutationObserver(reportStripControlsSoon));
    headerObserver.observe(header, { childList: true, subtree: true });
  }
  function markListColumn() {
    const wanted = !!state2 && state2.inset > 0 && !state2.controls;
    const main3 = wanted ? document.querySelector('[role="main"]') : null;
    const navigation = main3?.parentElement?.querySelector(':scope > [role="navigation"]') ?? null;
    const column = navigation && listColumn(
      navigation,
      (node) => [...node.children].filter((child) => !/(^|\s)chatpane-/.test(child.className))
    );
    const nextNavigation = column ? navigation : null;
    if (markedNavigation && (markedNavigation !== nextNavigation || !markedNavigation.isConnected)) {
      markedNavigation.removeAttribute(HAS_COLUMN_ATTR);
      markedNavigation = null;
    }
    if (nextNavigation !== markedNavigation) {
      for (const marked of document.querySelectorAll(`[${HAS_COLUMN_ATTR}]`)) {
        if (marked !== nextNavigation) marked.removeAttribute(HAS_COLUMN_ATTR);
      }
      if (nextNavigation && !nextNavigation.hasAttribute(HAS_COLUMN_ATTR)) {
        nextNavigation.setAttribute(HAS_COLUMN_ATTR, "");
      }
      markedNavigation = nextNavigation;
    }
    if (markedColumn && (markedColumn !== column || !markedColumn.isConnected)) {
      markedColumn.removeAttribute(COLUMN_ATTR);
      markedColumn = null;
    }
    if (column !== markedColumn) {
      for (const marked of document.querySelectorAll(`[${COLUMN_ATTR}]`)) {
        if (marked !== column) marked.removeAttribute(COLUMN_ATTR);
      }
      if (column && !column.hasAttribute(COLUMN_ATTR)) column.setAttribute(COLUMN_ATTR, "");
      markedColumn = column ?? null;
    }
    observeListHeader(markedColumn);
  }
  var fallbackTimer;
  function syncFallbackTimer() {
    const needsFallback = !document.hidden && !!state2 && state2.inset > 0;
    if (!needsFallback) {
      if (fallbackTimer !== void 0) {
        clearInterval(fallbackTimer);
        fallbackTimer = void 0;
      }
      return;
    }
    if (fallbackTimer !== void 0) return;
    fallbackTimer = setInterval(syncLayout, FALLBACK_INTERVAL_MS);
  }
  function syncLayout() {
    if (document.hidden || !state2 || state2.inset <= 0) return;
    if (!state2.controls) {
      markListColumn();
      reportStripControls();
      return;
    }
    if (!document.getElementById(STRIP_ID)?.isConnected) apply(state2);
    else if (!observedMain?.isConnected || document.querySelector('[role="main"]') !== observedMain) {
      placeStrip();
    }
  }
  var layoutTimer;
  function scheduleSyncLayout(delay = 150) {
    if (layoutTimer !== void 0) return;
    layoutTimer = setTimeout(() => {
      layoutTimer = void 0;
      syncLayout();
    }, delay);
  }
  function apply(next) {
    state2 = next;
    const root = document.documentElement;
    if (!root) return;
    root.style.setProperty(INSET_VAR, `${next.inset}px`);
    const kind = next.inset > 0 ? next.controls ?? "macos" : null;
    if (kind) root.setAttribute(KIND_ATTR3, kind);
    else root.removeAttribute(KIND_ATTR3);
    root.toggleAttribute(STRIP_CLICKS_ATTR, kind === "macos");
    markListColumn();
    reportStripControls();
    syncFallbackTimer();
    const drawn = next.inset > 0 ? next.controls : null;
    let controls = document.getElementById(CONTROLS_ID);
    let strip = document.getElementById(STRIP_ID);
    if (!drawn) {
      controls?.remove();
      strip?.remove();
      stripObserver?.disconnect();
      observedMain = null;
      return;
    }
    if (!controls) controls = buildControls();
    if (!strip) strip = buildStrip();
    if (!strip.isConnected || !controls.isConnected) root.append(strip, controls);
    const maximize = controls.querySelector('[data-control="maximize"]');
    const minimize = controls.querySelector('[data-control="minimize"]');
    const close = controls.querySelector('[data-control="close"]');
    if (minimize && !minimize.innerHTML) minimize.innerHTML = icon2("minimize", drawn);
    if (close && !close.innerHTML) close.innerHTML = icon2("close", drawn);
    if (minimize) minimize.hidden = !next.minimize;
    if (maximize) maximize.hidden = !next.maximize;
    if (maximize) {
      const name = next.maximized ? "restore" : "maximize";
      if (maximize.dataset.icon !== name) {
        maximize.dataset.icon = name;
        maximize.innerHTML = icon2(name, drawn);
        const label = next.maximized ? t("page.window.restore") : t("page.window.maximize");
        maximize.setAttribute("aria-label", label);
        maximize.title = label;
      }
    }
    placeStrip();
  }
  function windowControlsInset() {
    return state2?.controls && state2.inset > 0 ? state2.inset : 0;
  }
  function initTitleBar() {
    const initial = window.__CHATPANE_TITLE_BAR__;
    if (!initial) return;
    window.__chatpaneTitleBar = (next) => apply(next);
    const root = document.documentElement;
    if (root) {
      root.style.setProperty(INSET_VAR, `${initial.inset}px`);
      if (initial.inset > 0) root.setAttribute(KIND_ATTR3, initial.controls ?? "macos");
      root.toggleAttribute(STRIP_CLICKS_ATTR, initial.inset > 0 && !initial.controls);
    }
    const start2 = () => apply(state2 ?? initial);
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", start2, { once: true });
    } else start2();
    window.addEventListener("resize", placeStrip, { passive: true });
    if (!initial.controls) {
      window.addEventListener("resize", reportStripControlsSoon, { passive: true });
      document.addEventListener(
        "pointermove",
        (event) => {
          if (state2 && state2.inset > 0 && event.clientY < state2.inset + 48) {
            reportStripControlsSoon();
          }
        },
        { passive: true }
      );
      if (root) {
        new MutationObserver(() => scheduleSyncLayout(100)).observe(root, {
          attributes: true,
          attributeFilter: ["class", "data-chatpane-media", "data-chatpane-chats"]
        });
      }
    }
    onLayoutChange(syncLayout);
    window.addEventListener("chatpane:settings", () => scheduleSyncLayout(100));
    document.addEventListener("visibilitychange", syncFallbackTimer);
    syncFallbackTimer();
  }
  var viewerReported = null;
  function reportMediaViewer(open) {
    if (!/Mac/.test(navigator.platform) || !window.__CHATPANE_TITLE_BAR__) return;
    if (open === viewerReported) return;
    viewerReported = open;
    chatpaneMediaViewer(open)?.catch?.(
      () => diag("title-bar.viewer", "chatpane:media-viewer emit failed")
    );
  }

  // inject/src/messenger/lib/zoom.ts
  var clampZoom = (p) => Math.min(200, Math.max(30, Math.round(p) || 100));

  // inject/src/messenger/features/zoom.ts
  var LEGACY_ZOOM_KEY = "carrier:zoom";
  var zoomLevel = 100;
  function setZoomLevel(percent, fromSettings) {
    const clamped = clampZoom(percent);
    const changed = clamped !== zoomLevel;
    zoomLevel = clamped;
    try {
      const settings = window.__CHATPANE_SETTINGS__ && typeof window.__CHATPANE_SETTINGS__ === "object" && !Array.isArray(window.__CHATPANE_SETTINGS__) ? window.__CHATPANE_SETTINGS__ : null;
      if (settings) settings.zoom = clamped;
      const cached = JSON.parse(
        localStorage.getItem("__chatpane_settings") || "null"
      );
      const nextSettings = cached && typeof cached === "object" && !Array.isArray(cached) ? cached : settings ? Object.assign({}, settings) : null;
      if (nextSettings) {
        nextSettings.zoom = clamped;
        localStorage.setItem("__chatpane_settings", JSON.stringify(nextSettings));
      }
    } catch (_) {
    }
    if (changed && !fromSettings) {
      invoke("plugin:event|emit", { event: "chatpane:zoom", payload: clamped })?.catch?.(() => {
      });
    }
  }
  var zoomIn = () => setZoomLevel(zoomLevel + 10);
  var zoomOut = () => setZoomLevel(zoomLevel - 10);
  var zoomReset = () => setZoomLevel(100);
  function syncZoomFromSettings() {
    const s = window.__CHATPANE_SETTINGS__ || {};
    const z = typeof s.zoom === "number" && Number.isFinite(s.zoom) ? clampZoom(s.zoom) : 100;
    if (z !== zoomLevel) setZoomLevel(z, true);
  }
  function initZoomLevel() {
    const s = window.__CHATPANE_SETTINGS__ || {};
    let z = typeof s.zoom === "number" && Number.isFinite(s.zoom) ? clampZoom(s.zoom) : 100;
    const stored = parseInt(localStorage.getItem(LEGACY_ZOOM_KEY) || "", 10);
    localStorage.removeItem(LEGACY_ZOOM_KEY);
    if (z === 100 && Number.isFinite(stored) && clampZoom(stored) !== 100) {
      z = clampZoom(stored);
      invoke("plugin:event|emit", { event: "chatpane:zoom", payload: z })?.catch?.(() => {
      });
    }
    if (z !== zoomLevel) setZoomLevel(z, true);
    window.addEventListener("chatpane:settings", syncZoomFromSettings);
  }
  function initZoom() {
    window.__chatpaneZoomIn = zoomIn;
    window.__chatpaneZoomOut = zoomOut;
    window.__chatpaneZoomReset = zoomReset;
    if (document.readyState === "loading")
      document.addEventListener("DOMContentLoaded", initZoomLevel, { once: true });
    else initZoomLevel();
  }

  // inject/src/messenger/features/shortcuts.ts
  var isMac3 = /mac/i.test(navigator.platform) || /mac/i.test(navigator.userAgent);
  var accel = (e) => !e.altKey && (isMac3 ? e.metaKey : e.ctrlKey);
  var shortcuts = {
    "[": () => stepConversation(-1),
    "]": () => stepConversation(1),
    "-": zoomOut,
    "=": zoomIn,
    "+": zoomIn,
    "0": zoomReset,
    r: () => location.reload(),
    k: () => focusChatSearch(),
    f: () => searchInConversation(),
    l: () => focusComposer(),
    e: () => openEmojiPicker(),
    g: () => openGifPicker(),
    t: () => attachFiles(),
    "/": () => window.__chatpaneToggleShortcuts?.()
  };
  function initShortcuts() {
    document.addEventListener(
      "keydown",
      (e) => {
        if (e.key === "Tab" && e.ctrlKey && !e.metaKey && !e.altKey) {
          e.preventDefault();
          stepConversation(e.shiftKey ? -1 : 1);
          return;
        }
        if (!accel(e)) return;
        const fn = shortcuts[e.key];
        if (fn) {
          e.preventDefault();
          fn();
        }
      },
      true
    );
  }
  function initFunctionKeys() {
    document.addEventListener(
      "keydown",
      (e) => {
        if (e.key === "F1") {
          e.preventDefault();
          window.__chatpaneToggleShortcuts?.();
        } else if (e.key === "F5") {
          e.preventDefault();
          location.reload();
        } else if (e.key === "F3") {
          e.preventDefault();
          window.__chatpaneToggleSettings?.();
        } else if (e.key === "F2") {
          e.preventDefault();
          window.__chatpaneCheckUpdates?.();
        } else if (e.key === "F11" && !isMac3) {
          e.preventDefault();
          if (!e.repeat) windowControl("toggle-fullscreen");
        } else if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && /^[1-9]$/.test(e.key)) {
          const target = chatRows()[Number(e.key) - 1];
          if (target) {
            e.preventDefault();
            target.click();
          }
        }
      },
      true
    );
  }
  function initShortcutRegistry() {
    const actions = {
      nextConversation: () => stepConversation(1),
      prevConversation: () => stepConversation(-1),
      focusChatSearch,
      focusComposer,
      searchInConversation,
      openEmojiPicker,
      openGifPicker,
      attachFiles,
      newConversation
    };
    window.__chatpaneShortcuts = Object.fromEntries(
      Object.entries(actions).map(([name, action2]) => [
        name,
        () => {
          noteExplicitAction();
          stopThreadRestore();
          return action2();
        }
      ])
    );
  }

  // inject/src/messenger/features/spellcheck.ts
  var SPELL_SEL = '[contenteditable="true"], textarea, input[type="text"], input[type="search"]';
  function applySpellcheckNow() {
    const on2 = window.__CHATPANE_SETTINGS__?.spellcheck === true;
    document.querySelectorAll(SPELL_SEL).forEach((el) => {
      el.setAttribute?.("spellcheck", on2 ? "true" : "false");
    });
  }
  function applySpellcheck() {
    applySpellcheckNow();
    document.addEventListener(
      "focusin",
      (event) => {
        const target = event.target;
        if (!(target instanceof Element) || !target.matches?.(SPELL_SEL)) return;
        const want = window.__CHATPANE_SETTINGS__?.spellcheck === true ? "true" : "false";
        if (target.getAttribute("spellcheck") !== want) target.setAttribute("spellcheck", want);
      },
      true
    );
    registerAddedNodeSweep((root) => {
      const on2 = window.__CHATPANE_SETTINGS__?.spellcheck === true;
      const want = on2 ? "true" : "false";
      const set = (el) => {
        if (el.getAttribute?.("spellcheck") !== want) el.setAttribute?.("spellcheck", want);
      };
      if (root.matches?.(SPELL_SEL)) set(root);
      root.querySelectorAll?.(SPELL_SEL).forEach(set);
    });
  }
  function initSpellcheck() {
    window.addEventListener("chatpane:settings", applySpellcheckNow);
    if (document.readyState === "loading")
      document.addEventListener("DOMContentLoaded", applySpellcheck);
    else applySpellcheck();
  }

  // inject/src/messenger/features/sync-health.ts
  var SYNC_CHECK_INTERVAL_MS = 1e4;
  function initSyncHealth() {
    const tracker3 = new SyncHealthTracker();
    const serverDelays = new RetryAfterWindow();
    const emitSyncAlert = (kind) => invoke("plugin:event|emit", { event: "chatpane:sync-alert", payload: { kind } })?.catch?.(
      () => {
      }
    );
    let sawRateLimit = false;
    let recoveryFailed = false;
    let recoveryObservedAt = null;
    const observeResponse = (id, status, retryHeader, syncOperation) => {
      const now = Date.now();
      const delay = status === 429 && navigator.onLine ? serverDelays.observe(retryHeader, now) : void 0;
      if (tracker3.response(id, status, now, navigator.onLine)) {
        reportRateLimit("http-429", delay);
      } else if (syncOperation && syncResponseSucceeded(status) && rateLimitRemainingMs() <= 0 && !tracker3.degraded(now)) {
        recoveryObservedAt ?? (recoveryObservedAt = now);
      } else if (!syncResponseSucceeded(status)) {
        recoveryObservedAt = null;
      }
    };
    try {
      const nativeFetch = window.fetch;
      const wrappedFetch = new Proxy(nativeFetch, {
        apply(target, thisArg, args) {
          let tracked;
          let syncOperation = false;
          try {
            const input = args[0];
            const url = typeof input === "string" || input instanceof URL ? String(input) : input instanceof Request ? input.url : "";
            if (url && isMessengerContentPath(location.pathname) && isMessengerSyncRequest(url, location.href)) {
              tracked = tracker3.started(Date.now());
              const headers = new Headers(
                args[1]?.headers ?? (input instanceof Request ? input.headers : void 0)
              );
              syncOperation = isMessengerSyncOperation(
                args[1]?.body,
                headers.get("x-fb-friendly-name")
              );
            }
          } catch (_) {
          }
          const result = Reflect.apply(target, thisArg, args);
          if (tracked !== void 0) {
            const id = tracked;
            result.then(
              (response) => {
                observeResponse(
                  id,
                  response.status,
                  response.status === 429 ? response.headers.get("Retry-After") : null,
                  syncOperation
                );
              },
              (error) => {
                const aborted = error?.name === "AbortError";
                if (navigator.onLine && !aborted) tracker3.failed(id, Date.now());
                else tracker3.abandoned(id);
              }
            );
          }
          return result;
        }
      });
      Object.defineProperty(window, "fetch", {
        value: wrappedFetch,
        writable: true,
        configurable: true
      });
    } catch (_) {
      diag("sync.requests", "could not observe Messenger sync fetches");
    }
    try {
      const xhrUrls = /* @__PURE__ */ new WeakMap();
      const nativeOpen = XMLHttpRequest.prototype.open;
      const nativeSend = XMLHttpRequest.prototype.send;
      XMLHttpRequest.prototype.open = function(...args) {
        try {
          xhrUrls.set(this, String(args[1]));
        } catch (_) {
        }
        return nativeOpen.apply(this, args);
      };
      XMLHttpRequest.prototype.send = function(...args) {
        try {
          const url = xhrUrls.get(this);
          if (url && isMessengerContentPath(location.pathname) && isMessengerSyncRequest(url, location.href)) {
            const id = tracker3.started(Date.now());
            const syncOperation = isMessengerSyncOperation(args[0]);
            this.addEventListener("abort", () => tracker3.abandoned(id), { once: true });
            this.addEventListener(
              "loadend",
              () => {
                observeResponse(
                  id,
                  this.status,
                  this.status === 429 ? this.getResponseHeader("Retry-After") : null,
                  syncOperation
                );
              },
              { once: true }
            );
          }
        } catch (_) {
        }
        return nativeSend.apply(this, args);
      };
    } catch (_) {
      diag("sync.requests", "could not observe Messenger sync XHRs");
    }
    const stuckLoading = new SampledPersistence(STUCK_LOADING_SAMPLES);
    const hasRunningAnimation = (root) => {
      const nodes = [root, ...Array.from(root.querySelectorAll("*")).slice(0, 8)];
      for (const node of nodes) {
        if (typeof node.getAnimations === "function") {
          for (const animation of node.getAnimations()) {
            if ("animationName" in animation && animation.playState !== "paused") return true;
          }
          continue;
        }
        const style = getComputedStyle(node);
        if (style.animationName !== "none" && style.animationPlayState !== "paused") return true;
      }
      return false;
    };
    const isActuallyVisible = (el) => {
      const rect = el.getBoundingClientRect();
      if (rect.width <= 1 || rect.height <= 1 || rect.bottom <= 0 || rect.right <= 0 || rect.top >= innerHeight || rect.left >= innerWidth) {
        return false;
      }
      let current2 = el;
      while (current2) {
        const style = getComputedStyle(current2);
        if (style.display === "none" || style.visibility === "hidden" || style.visibility === "collapse" || Number(style.opacity) <= 0) {
          return false;
        }
        current2 = current2.parentElement;
      }
      return true;
    };
    const loadingSpinnerVisible = () => {
      try {
        for (const el of document.querySelectorAll('[role="progressbar"], [role="status"]')) {
          if (hasRunningAnimation(el) && isActuallyVisible(el)) return true;
        }
      } catch (_) {
      }
      return false;
    };
    const SYNC_BANNER_ID = "chatpane-sync-banner";
    let manualRetryPending = false;
    const showSyncBanner = (limited = false) => {
      try {
        const existing = document.getElementById(SYNC_BANNER_ID);
        const banner = existing || document.createElement("div");
        banner.id = SYNC_BANNER_ID;
        let label = banner.querySelector("span");
        if (!label) {
          label = document.createElement("span");
          label.setAttribute("role", "alert");
          banner.appendChild(label);
        }
        const message = limited ? rateLimitRemainingMs() > 0 ? tn("page.sync.rate_limited", Math.max(1, Math.ceil(rateLimitRemainingMs() / 6e4))) : t("page.sync.cooldown_ended") : recoveryFailed ? t("page.sync.reconnect_failed") : syncProcessingStalled ? t("page.sync.slow") : t("page.sync.broken");
        if (label.textContent !== message) label.textContent = message;
        const buttonStyle = {
          background: "#1c1e21",
          color: "#fff",
          border: "none",
          borderRadius: "6px",
          padding: "6px 10px",
          font: "inherit",
          flexShrink: "0",
          cursor: "pointer",
          pointerEvents: "auto"
        };
        let retry = banner.querySelector("button:not([data-chatpane-reload])");
        if ((limited || recoveryFailed) && !retry) {
          retry = document.createElement("button");
          retry.type = "button";
          retry.textContent = t("page.sync.try_again");
          Object.assign(retry.style, buttonStyle);
          retry.addEventListener("click", (event) => {
            if (!event.isTrusted || manualRetryPending) return;
            if (sawRateLimit) retryRateLimitNow();
            else window.dispatchEvent(new Event(SILENT_RECOVERY_RETRY_EVENT));
          });
          banner.appendChild(retry);
        }
        const protectedNow = !!window.__chatpaneInCall || [...document.querySelectorAll('[contenteditable="true"]')].some(
          (element2) => !!element2.textContent?.trim()
        );
        if (retry) {
          retry.hidden = !limited && !recoveryFailed;
          retry.disabled = limited ? manualRetryPending || rateLimitRemainingMs() <= 0 : protectedNow || !navigator.onLine;
          retry.textContent = limited ? retry.disabled ? t("page.sync.retry_pending") : t("page.sync.try_again") : t("page.sync.reconnect");
        }
        let reload = banner.querySelector("[data-chatpane-reload]");
        if ((recoveryFailed || syncProcessingStalled) && !reload) {
          reload = document.createElement("button");
          reload.type = "button";
          reload.dataset.chatpaneReload = "";
          reload.textContent = t("page.sync.reload");
          Object.assign(reload.style, buttonStyle);
          reload.addEventListener("click", (event) => {
            if (event.isTrusted) window.dispatchEvent(new Event(SILENT_RECOVERY_RELOAD_EVENT));
          });
          banner.appendChild(reload);
        }
        if (reload) {
          reload.hidden = limited || !recoveryFailed && !syncProcessingStalled;
          reload.disabled = protectedNow || !navigator.onLine;
        }
        if (existing) return;
        Object.assign(banner, language());
        Object.assign(banner.style, {
          display: "flex",
          alignItems: "center",
          gap: "12px",
          boxSizing: "border-box",
          position: "fixed",
          top: "10px",
          left: "50%",
          transform: "translateX(-50%)",
          zIndex: "2147483646",
          background: "#ffba00",
          color: "#1c1e21",
          padding: "6px 14px",
          borderRadius: "12px",
          boxShadow: "0 4px 16px rgba(0,0,0,.35)",
          font: "600 12px -apple-system, system-ui, sans-serif",
          pointerEvents: "none",
          maxWidth: "90vw",
          whiteSpace: "normal",
          overflow: "hidden",
          textOverflow: "ellipsis"
        });
        (document.body || document.documentElement).appendChild(banner);
        bannerShown = true;
      } catch (_) {
      }
    };
    window.addEventListener(RATE_LIMIT_RETRY_STATE_EVENT, (event) => {
      manualRetryPending = event.detail === true;
      showSyncBanner(true);
    });
    let bannerShown = false;
    const hideSyncBanner = () => {
      if (!bannerShown) return;
      bannerShown = false;
      try {
        document.getElementById(SYNC_BANNER_ID)?.remove();
      } catch (_) {
      }
    };
    window.addEventListener(SILENT_RECOVERY_EVENT, (event) => {
      recoveryFailed = event.detail === true;
      if (sawRateLimit) showSyncBanner(true);
      else if (recoveryFailed || degraded || syncProcessingStalled) showSyncBanner();
      else hideSyncBanner();
    });
    window.addEventListener("offline", () => tracker3.abandonOutstanding());
    let degraded = false;
    const showRateLimit = () => {
      if (rateLimitRemainingMs() > 0) {
        recoveryObservedAt = null;
        if (!sawRateLimit) emitSyncAlert("rate-limited");
        sawRateLimit = true;
        tracker3.abandonOutstanding();
        stuckLoading.observe(false);
      }
      if (sawRateLimit) showSyncBanner(true);
    };
    window.addEventListener(RATE_LIMIT_EVENT, showRateLimit);
    showRateLimit();
    setInterval(() => {
      if (rateLimitRemainingMs() > 0) {
        showRateLimit();
        return;
      }
      if (!navigator.onLine) {
        tracker3.abandonOutstanding();
        return;
      }
      const now = Date.now();
      tracker3.sweep(now);
      if (recoveryObservedAt !== null && now - recoveryObservedAt >= SYNC_CHECK_INTERVAL_MS && !tracker3.degraded(now)) {
        sawRateLimit = false;
        recoveryObservedAt = null;
        if (clearRateLimitOnRecovery()) {
          serverDelays.clear();
          emitSyncAlert("recovered");
        }
      }
      if (!document.hidden && isMessengerContentPath(location.pathname)) {
        stuckLoading.observe(loadingSpinnerVisible());
      }
      const degradedNow = tracker3.degraded(now) || stuckLoading.persistent() || syncProcessingStalled;
      if (degradedNow && !degraded) {
        degraded = true;
        const reason = syncProcessingStalled ? "message processing stalled" : stuckLoading.persistent() ? "loading UI stuck" : `requests failing (${tracker3.summary(now)})`;
        diag("sync.stalled", `messenger sync degraded: ${reason}`);
        emitSyncAlert("degraded");
      } else if (!degradedNow && degraded) {
        degraded = false;
        diag("sync.stalled", "messenger sync recovered");
        emitSyncAlert("recovered");
      }
      if (sawRateLimit) showSyncBanner(true);
      else if (degraded || recoveryFailed) showSyncBanner();
      else hideSyncBanner();
    }, SYNC_CHECK_INTERVAL_MS);
  }

  // inject/src/messenger/features/system-emoji.ts
  var SOURCE_ATTR = "data-chatpane-emoji-sprite";
  var GLYPH_ATTR = SYSTEM_EMOJI_GLYPH_ATTR;
  var REACTION_ATTR = "data-chatpane-reaction-emoji";
  var CANDIDATE_SEL = `img[alt], [aria-label], [${SOURCE_ATTR}], [${GLYPH_ATTR}]`;
  var MENU = '[role="menu"]';
  var MENU_OR_DIALOG = '[role="menu"], [role="dialog"]';
  var QUEUE_CAP = 50;
  var INTERACTIVE_SEL = 'button, a[href], input, textarea, select, [role="button"], [role="link"], [contenteditable="true"]';
  function initSystemEmoji() {
    whenMessengerReady(startSystemEmoji);
  }
  function startSystemEmoji() {
    const html = document.documentElement;
    let observer = null;
    let pending = false;
    const on2 = () => window.__CHATPANE_SETTINGS__?.system_emoji === true;
    function sourceGlyph(el) {
      if (el.matches?.("img[alt]")) {
        const img = el;
        const src = img.currentSrc || img.src || img.getAttribute("src") || "";
        if (!EMOJI_SOURCE_RE.test(src)) return "";
        return emojiGlyph(img.getAttribute("alt"));
      }
      if (el.matches?.(INTERACTIVE_SEL)) return "";
      const label = emojiGlyph(el.getAttribute("aria-label"));
      if (!label) return "";
      const bg = getComputedStyle(el).backgroundImage || "";
      return EMOJI_SOURCE_RE.test(bg) ? label : "";
    }
    function clearGlyph(el) {
      el.__chatpaneSystemEmojiGlyph?.remove?.();
      el.removeAttribute(SOURCE_ATTR);
      el.removeAttribute("data-chatpane-emoji-glyph");
      delete el.__chatpaneSystemEmojiGlyph;
    }
    function removeOrphanGlyph(glyph) {
      const source = glyph.previousElementSibling;
      if (!source?.hasAttribute(SOURCE_ATTR) || source.__chatpaneSystemEmojiGlyph !== glyph) {
        glyph.remove();
      }
    }
    function ensureGlyph(el) {
      if (el.hasAttribute(GLYPH_ATTR)) return removeOrphanGlyph(el);
      const glyph = sourceGlyph(el);
      if (!glyph || !el.parentNode) {
        if (el?.hasAttribute?.(SOURCE_ATTR)) clearGlyph(el);
        return;
      }
      el.setAttribute(SOURCE_ATTR, "");
      el.setAttribute("data-chatpane-emoji-glyph", glyph);
      let span = el.__chatpaneSystemEmojiGlyph;
      if (!span?.isConnected) {
        span = document.createElement("span");
        span.setAttribute(GLYPH_ATTR, "");
        span.setAttribute("role", "img");
        el.__chatpaneSystemEmojiGlyph = span;
        el.after(span);
      }
      if (span.previousSibling !== el) el.after(span);
      if (span.textContent !== glyph) span.textContent = glyph;
      if (span.getAttribute("aria-label") !== glyph) span.setAttribute("aria-label", glyph);
    }
    function scan(root) {
      if (!on2() || !root || root.nodeType !== 1) return;
      ensureGlyph(root);
      root.querySelectorAll?.(CANDIDATE_SEL).forEach(ensureGlyph);
    }
    function scanShallow(target) {
      if (!on2() || !target.isConnected) return;
      ensureGlyph(target);
      for (const child of [...target.children]) if (child.matches(CANDIDATE_SEL)) ensureGlyph(child);
    }
    function markReactionGlyphs() {
      const reactions = /* @__PURE__ */ new Set();
      for (const menu of document.querySelectorAll(MENU)) {
        const children = [...menu.children].map((child) => ({
          glyphs: child.querySelectorAll(`[${GLYPH_ATTR}]`).length,
          role: child.getAttribute("role")
        }));
        if (!isReactionMenuShape(children)) continue;
        menu.querySelectorAll(`[${GLYPH_ATTR}]`).forEach((glyph) => reactions.add(glyph));
      }
      document.querySelectorAll(`[${REACTION_ATTR}]`).forEach((glyph) => {
        if (!reactions.has(glyph)) glyph.removeAttribute(REACTION_ATTR);
      });
      reactions.forEach((glyph) => glyph.setAttribute(REACTION_ATTR, ""));
    }
    const touchesMenu = (root) => root.closest(MENU_OR_DIALOG) !== null || root.querySelector(MENU) !== null;
    const queuedRoots = /* @__PURE__ */ new Set();
    const queuedTargets = /* @__PURE__ */ new Set();
    let menusChanged = false;
    function drain() {
      pending = false;
      const roots = connectedRoots(queuedRoots);
      const targets = [...queuedTargets].filter(
        (target) => !roots.some((root) => root.contains(target))
      );
      queuedRoots.clear();
      queuedTargets.clear();
      let menus = menusChanged;
      for (const root of roots) {
        scan(root);
        if (!menus && touchesMenu(root)) menus = true;
      }
      for (const target of targets) {
        scanShallow(target);
        if (!menus && target.isConnected && target.closest(MENU_OR_DIALOG)) menus = true;
      }
      if (menus) markReactionGlyphs();
      menusChanged = false;
      observer?.takeRecords();
    }
    function flush() {
      if (pending) return;
      pending = true;
      requestAnimationFrame(drain);
    }
    function collapseIfFull() {
      if (queuedRoots.size + queuedTargets.size <= QUEUE_CAP) return;
      queuedRoots.clear();
      queuedTargets.clear();
      queuedRoots.add(document.documentElement);
      menusChanged = true;
    }
    function schedule2(root = document.documentElement) {
      if (!on2()) return;
      queuedRoots.add(root);
      if (root === document.documentElement) menusChanged = true;
      collapseIfFull();
      flush();
    }
    const isGlyph = (node) => node instanceof Element && node.hasAttribute(GLYPH_ATTR);
    function start2() {
      if (observer) return;
      observer = new MutationObserver((muts) => {
        if (!on2()) return;
        for (const m of muts) {
          const target = m.target;
          if (m.type === "attributes") {
            if (isGlyph(target) || target.id === SCROLL_INDICATOR_ID) continue;
            if (m.attributeName === "style" && !target.hasAttribute("aria-label") && !target.hasAttribute(SOURCE_ATTR)) {
              continue;
            }
            if (m.attributeName === "role") menusChanged = true;
            queuedTargets.add(target);
            continue;
          }
          let changed = !!m.nextSibling && isGlyph(m.nextSibling);
          for (const n of m.removedNodes) {
            if (n.nodeType !== 1 || isGlyph(n)) continue;
            changed = true;
            if (n instanceof Element && (n.matches(MENU) || n.querySelector(MENU)))
              menusChanged = true;
          }
          for (const n of m.addedNodes) {
            if (n.nodeType !== 1) continue;
            changed = true;
            queuedRoots.add(n);
          }
          if (changed || [...m.removedNodes].some(isGlyph)) queuedTargets.add(target);
        }
        collapseIfFull();
        if (queuedRoots.size || queuedTargets.size || menusChanged) flush();
      });
      observer.observe(document.documentElement, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["alt", "aria-label", "src", "style", "role"]
      });
    }
    function stop() {
      observer?.disconnect();
      observer = null;
      pending = false;
      queuedRoots.clear();
      queuedTargets.clear();
      menusChanged = false;
      document.querySelectorAll(`[${GLYPH_ATTR}]`).forEach((el) => el.remove());
      document.querySelectorAll(`[${SOURCE_ATTR}]`).forEach((el) => {
        clearGlyph(el);
      });
    }
    const apply2 = () => {
      html.toggleAttribute("data-chatpane-system-emoji", on2());
      if (on2()) {
        start2();
        schedule2();
      } else {
        stop();
      }
    };
    apply2();
    window.addEventListener("chatpane:settings", apply2);
    if (document.readyState === "loading")
      document.addEventListener("DOMContentLoaded", () => on2() && schedule2(), { once: true });
  }

  // inject/src/messenger/lib/telemetry.ts
  var TELEMETRY_BLOCK_RE = new RegExp(
    [
      "^/ajax/bz(/|$)",
      // Banzai batch logging — the main telemetry firehose
      "^/a/bz(/|$)",
      // newer short Banzai alias
      "^/ajax/bnzai(/|$)",
      // legacy Banzai path
      "^/ajax/qm(\\.php)?(/|$)",
      // Quick Metrics performance beacons
      "^/common/scribe_endpoint(\\.php)?$",
      // legacy Scribe logging sink
      "^/security/hsts-pixel\\.gif$",
      // HSTS beacon
      "^/tr(/|$)",
      // Meta Pixel
      "^/ajax/error/"
      // browser JS-error reporting
    ].join("|")
  );
  var RESOURCE_TIMING_BUFFER_CAP = 50;
  function installResourceTimingBufferCap(perf, shouldBlockTelemetry, onSettingsChange) {
    if (!perf) return () => {
    };
    let appliedCap = false;
    let clearedOnce = false;
    let clearPending = false;
    let requestedSize;
    const hasOwnSetSize = Object.prototype.hasOwnProperty.call(perf, "setResourceTimingBufferSize");
    const proto = Object.getPrototypeOf(perf);
    const patchTarget = hasOwnSetSize && typeof perf.setResourceTimingBufferSize === "function" ? perf : proto && proto !== Object.prototype && // biome-ignore lint/suspicious/noPrototypeBuiltins: Object.hasOwn is ES2022; the inject target is ES2020.
    Object.prototype.hasOwnProperty.call(proto, "setResourceTimingBufferSize") && typeof proto.setResourceTimingBufferSize === "function" ? proto : perf;
    const nativeSetSize = typeof patchTarget.setResourceTimingBufferSize === "function" ? patchTarget.setResourceTimingBufferSize : typeof perf.setResourceTimingBufferSize === "function" ? perf.setResourceTimingBufferSize : void 0;
    const resize = (size, blocked) => {
      if (!nativeSetSize) return;
      const effective = blocked ? Math.min(size, RESOURCE_TIMING_BUFFER_CAP) : size;
      Reflect.apply(nativeSetSize, perf, [effective]);
      requestedSize = size;
      appliedCap = effective !== size;
    };
    if (nativeSetSize) {
      try {
        patchTarget.setResourceTimingBufferSize = function(...args) {
          if (this !== perf || args.length === 0) return Reflect.apply(nativeSetSize, this, args);
          const requested = +args[0] >>> 0;
          let blocked = false;
          try {
            blocked = shouldBlockTelemetry();
          } catch (_) {
          }
          resize(requested, blocked);
        };
      } catch (_) {
      }
    }
    const sync2 = () => {
      let blocked = false;
      try {
        blocked = shouldBlockTelemetry();
      } catch (_) {
        return;
      }
      if (requestedSize !== void 0 && requestedSize > RESOURCE_TIMING_BUFFER_CAP && blocked !== appliedCap) {
        try {
          resize(requestedSize, blocked);
        } catch (_) {
        }
      }
      if (!blocked) clearedOnce = false;
      else if (!clearedOnce && requestedSize !== 0) {
        try {
          perf.clearResourceTimings?.();
          clearedOnce = true;
        } catch (_) {
        }
      }
    };
    try {
      perf.addEventListener?.("resourcetimingbufferfull", (event) => {
        try {
          if (!event.isTrusted || clearPending || requestedSize === 0 || !shouldBlockTelemetry())
            return;
          if (requestedSize === void 0) {
            const capacity = perf.getEntriesByType?.("resource").length;
            if (capacity) requestedSize = capacity;
          }
          clearPending = true;
          setTimeout(() => {
            clearPending = false;
            clearedOnce = false;
            sync2();
          }, 0);
        } catch (_) {
        }
      });
    } catch (_) {
    }
    sync2();
    try {
      onSettingsChange?.(sync2);
    } catch (_) {
    }
    return sync2;
  }
  function installUserTimingGuard(perf, shouldBlockTelemetry, onSettingsChange) {
    if (!perf) return () => {
    };
    const blocked = () => {
      try {
        return shouldBlockTelemetry();
      } catch (_) {
        return false;
      }
    };
    let everBlocked = false;
    for (const key of ["mark", "measure"]) {
      const native = perf[key];
      if (typeof native !== "function") continue;
      try {
        perf[key] = function(...args) {
          if (blocked()) {
            everBlocked = true;
            return void 0;
          }
          try {
            return Reflect.apply(native, this, args);
          } catch (error) {
            const name = error?.name;
            if (everBlocked && key === "measure" && name === "SyntaxError") return void 0;
            throw error;
          }
        };
      } catch (_) {
      }
    }
    let cleared = false;
    const sync2 = () => {
      if (!blocked()) {
        cleared = false;
        return;
      }
      everBlocked = true;
      if (cleared) return;
      cleared = true;
      try {
        perf.clearMarks?.();
        perf.clearMeasures?.();
      } catch (_) {
      }
    };
    sync2();
    try {
      onSettingsChange?.(sync2);
    } catch (_) {
    }
    return sync2;
  }
  function isBlockedTelemetryUrl(raw, base) {
    let u;
    try {
      u = new URL(raw, base);
    } catch (_) {
      return false;
    }
    if (!/(^|\.)(facebook\.com|messenger\.com)$/.test(u.hostname)) return false;
    if (u.hostname === "pixel.facebook.com") return true;
    return TELEMETRY_BLOCK_RE.test(u.pathname);
  }

  // inject/src/messenger/features/telemetry.ts
  function initTelemetryBlocking() {
    const on2 = () => window.__CHATPANE_SETTINGS__?.block_telemetry === true;
    const shouldBlock = (raw) => on2() && isBlockedTelemetryUrl(raw, location.href);
    try {
      const origFetch = window.fetch;
      window.fetch = function(...args) {
        try {
          const input = args[0];
          const raw = typeof input === "string" ? input : input && input.url || String(input);
          if (raw && shouldBlock(raw)) return Promise.resolve(new Response(null, { status: 204 }));
        } catch (_) {
        }
        return origFetch.apply(this, args);
      };
    } catch (_) {
    }
    try {
      const proto = XMLHttpRequest.prototype;
      const origOpen = proto.open;
      const origSend = proto.send;
      proto.open = function(...args) {
        try {
          this.__chatpaneBlocked = shouldBlock(args[1]);
        } catch (_) {
          this.__chatpaneBlocked = false;
        }
        return origOpen.apply(this, args);
      };
      proto.send = function(...args) {
        if (this.__chatpaneBlocked && on2()) {
          setTimeout(() => {
            try {
              for (const [k, v] of [
                ["readyState", 4],
                ["status", 200],
                ["statusText", "OK"],
                ["responseText", ""],
                ["response", ""],
                ["responseURL", ""]
              ]) {
                Object.defineProperty(this, k, { value: v, configurable: true });
              }
              this.dispatchEvent(new Event("readystatechange"));
              this.dispatchEvent(new ProgressEvent("load"));
              this.dispatchEvent(new ProgressEvent("loadend"));
            } catch (_) {
            }
          }, 0);
          return;
        }
        return origSend.apply(this, args);
      };
    } catch (_) {
    }
    try {
      const origBeacon = Navigator.prototype.sendBeacon;
      Navigator.prototype.sendBeacon = function(...args) {
        try {
          if (shouldBlock(args[0])) return true;
        } catch (_) {
        }
        return origBeacon.apply(this, args);
      };
    } catch (_) {
    }
    try {
      installResourceTimingBufferCap(
        typeof performance !== "undefined" ? performance : void 0,
        on2,
        (listener) => window.addEventListener("chatpane:settings", listener)
      );
    } catch (_) {
    }
    try {
      installUserTimingGuard(
        typeof performance !== "undefined" ? performance : void 0,
        on2,
        (listener) => window.addEventListener("chatpane:settings", listener)
      );
    } catch (_) {
    }
  }

  // inject/src/messenger/lib/typing-block.ts
  /*! Includes code adapted from fMess (https://github.com/toanbku/fmess).
   *
   * MIT License
   *
   * Copyright (c) 2026 fMess contributors
   *
   * Permission is hereby granted, free of charge, to any person obtaining a copy
   * of this software and associated documentation files (the "Software"), to deal
   * in the Software without restriction, including without limitation the rights
   * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
   * copies of the Software, and to permit persons to whom the Software is
   * furnished to do so, subject to the following conditions:
   *
   * The above copyright notice and this permission notice shall be included in all
   * copies or substantial portions of the Software.
   *
   * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
   * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
   * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
   * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
   * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
   * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
   * SOFTWARE.
   */
  function parseJson(text2) {
    try {
      return JSON.parse(text2);
    } catch {
      return null;
    }
  }
  function nested(object, key) {
    const value = object?.[key];
    const parsed = typeof value === "string" ? parseJson(value) : value;
    return parsed && typeof parsed === "object" ? parsed : null;
  }
  var TYPING_REQUEST = 4;
  var TYPING_LABEL = "3";
  var IS_TYPING = /(is_typing(?:\\)*":)1(?![0-9])/g;
  function clearTyping(text2) {
    const request3 = parseJson(text2);
    if (request3?.type !== TYPING_REQUEST) return null;
    const update = nested(request3, "payload");
    if (update?.label !== TYPING_LABEL || !nested(update, "payload")?.is_typing) return null;
    const edited = text2.replace(IS_TYPING, "$10");
    return edited === text2 ? null : edited;
  }
  var PART_DATA = 13;
  var PART_CLOSE = 14;
  function clearTypingInFrame(bytes) {
    const parts = [];
    let edited = false;
    for (let pos = 0; pos < bytes.length; ) {
      if (bytes[pos] === PART_CLOSE) {
        parts.push(bytes.subarray(pos, pos + 3));
        pos += 3;
        continue;
      }
      if (pos + 6 > bytes.length) return null;
      const end = pos + 6 + ((bytes[pos + 3] ?? 0) | (bytes[pos + 4] ?? 0) << 8 | (bytes[pos + 5] ?? 0) << 16);
      if (end > bytes.length) return null;
      let part = bytes.subarray(pos, end);
      const json = bytes[pos] === PART_DATA && end > pos + 8 ? new TextDecoder().decode(bytes.subarray(pos + 8, end)) : null;
      const request3 = json && clearTyping(json);
      if (request3) {
        const encoded = new TextEncoder().encode(request3);
        const length = encoded.length + 2;
        part = new Uint8Array(8 + encoded.length);
        part.set(bytes.subarray(pos, pos + 3));
        part.set([length & 255, length >> 8 & 255, length >> 16], 3);
        part.set(bytes.subarray(pos + 6, pos + 8), 6);
        part.set(encoded, 8);
        edited = true;
      }
      parts.push(part);
      pos = end;
    }
    if (!edited) return null;
    const frame = new Uint8Array(parts.reduce((size, part) => size + part.length, 0));
    let offset = 0;
    for (const part of parts) {
      frame.set(part, offset);
      offset += part.length;
    }
    return frame;
  }
  var CHAT_STATE = "sendChatStateFromComposer";
  var CHAT_IDLE = "idle";
  function idleChatStates(message) {
    if (!Array.isArray(message)) return null;
    const isTypingState = (item) => {
      const content = item?.content;
      return content?.name === CHAT_STATE && content.arg?.state !== CHAT_IDLE;
    };
    if (!message.some(isTypingState)) return null;
    return message.map((item) => {
      if (!isTypingState(item)) return item;
      const content = item.content ?? {};
      return {
        ...item,
        content: { ...content, arg: { ...content.arg, state: CHAT_IDLE } }
      };
    });
  }

  // inject/src/messenger/features/typing-block.ts
  var on = () => window.__CHATPANE_SETTINGS__?.block_typing_indicator === true;
  function bytesOf(data) {
    if (data instanceof ArrayBuffer) return new Uint8Array(data);
    if (ArrayBuffer.isView(data))
      return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    return null;
  }
  function initTypingBlock() {
    const nativeSend = WebSocket.prototype.send;
    WebSocket.prototype.send = function(data) {
      if (on() && String(this.url).includes("/ws/lightspeed")) {
        const bytes = bytesOf(data);
        const edited = bytes && clearTypingInFrame(bytes);
        if (edited) {
          diag("privacy.typing-blocked", "socket");
          return nativeSend.call(this, edited);
        }
      }
      return nativeSend.call(this, data);
    };
    const nativePostMessage = MessagePort.prototype.postMessage;
    MessagePort.prototype.postMessage = function(message, ...rest) {
      const edited = on() ? idleChatStates(message) : null;
      if (edited) diag("privacy.typing-blocked", "worker");
      return Reflect.apply(nativePostMessage, this, [edited ?? message, ...rest]);
    };
  }

  // inject/src/messenger/features/unread-badge.ts
  function initUnreadBadge() {
    if (!window.__TAURI_INTERNALS__) return;
    const unreadStorage = pageReloadSafeStorage();
    const accountStorageKey = mutedUnreadStorageKey(document.cookie);
    const listReadiness = new UnreadListReadiness();
    let inbox = null;
    const readInbox = createInboxReader(() => {
      stateEpoch++;
      lastAppliedVersion = -1;
      schedule2();
    });
    const THREAD_STATE_LIMIT = 500;
    const threadStates = /* @__PURE__ */ new Map();
    const pendingUnreads = /* @__PURE__ */ new Set();
    let refreshingStates = false;
    let pendingStateIds = null;
    let statesFailing = false;
    let stateEpoch = 0;
    const MUTE_ACTION_HOLD_MS = 5e3;
    const muteActions = /* @__PURE__ */ new Map();
    const heldMute = (id, muted, now) => {
      const action2 = muteActions.get(id);
      if (!action2) return muted;
      if (now - action2.at < MUTE_ACTION_HOLD_MS) return action2.muted;
      muteActions.delete(id);
      return muted;
    };
    const activeMute = (id, state3, now) => heldMute(id, state3.muted && (state3.muteUntil ?? Infinity) > now, now);
    const inboxMute = (id) => {
      const state3 = inbox?.states.get(id);
      return state3 && activeMute(id, state3, Date.now());
    };
    const refreshThreadStates = (ids) => {
      if (!isMessengerContentPath(location.pathname)) return;
      if (refreshingStates) {
        pendingStateIds = ids;
        return;
      }
      refreshingStates = true;
      const epoch2 = stateEpoch;
      const load = pageRequire();
      readInbox(load, Date.now()).then(async (snapshot) => {
        if (epoch2 !== stateEpoch) return;
        const missing = snapshot ? ids.filter((id) => !snapshot.states.has(id)) : ids;
        const states = missing.length ? await readThreadStates(missing, load, Date.now()) : null;
        if (epoch2 !== stateEpoch) return;
        if (!snapshot && states === null && ids.length) {
          if (!statesFailing) diag("badge.thread-state", "Messenger database unavailable");
          statesFailing = true;
        } else statesFailing = false;
        let changed = inbox !== snapshot;
        if (changed) {
          inbox = snapshot;
          mutedThreads.setInbox(inbox ? inboxMute : void 0);
        }
        const now = Date.now();
        for (const id of ids) {
          const read = states?.get(id);
          if (!read) {
            if (threadStates.delete(id)) changed = true;
            continue;
          }
          const expiry = read.muteUntil ?? Infinity;
          const muted = activeMute(id, read, now);
          const state3 = { unread: read.unread, muted };
          if (muted && expiry > now && Number.isFinite(expiry)) state3.muteUntil = expiry;
          const old = threadStates.get(id);
          if (old?.unread !== state3.unread || old?.muted !== state3.muted || old?.muteUntil !== state3.muteUntil) {
            changed = true;
          }
          threadStates.delete(id);
          threadStates.set(id, state3);
          if (threadStates.size > THREAD_STATE_LIMIT) {
            threadStates.delete(threadStates.keys().next().value);
          }
        }
        if (changed) apply2(false, false);
      }).finally(() => {
        refreshingStates = false;
        if (pendingStateIds) {
          const pending2 = pendingStateIds;
          pendingStateIds = null;
          refreshThreadStates(pending2);
        }
      });
    };
    const chatList = sharedChatListCache();
    let scrolledList = null;
    const onScroll = () => {
      if (scrolledList && scrolledList.scrollTop <= CHAT_LIST_TOP_TOLERANCE) schedule2();
    };
    const unreadConversationState = (snapshot, skipScrollCheck = false) => {
      const now = Date.now();
      const resolveKnownState = (id) => {
        const state3 = inbox?.states.get(id);
        if (state3) return { unread: state3.unread, muted: activeMute(id, state3, now) };
        let known = threadStates.get(id);
        if (!known) return void 0;
        if (known.muted && known.muteUntil !== void 0 && known.muteUntil <= now) {
          known = { unread: known.unread, muted: heldMute(id, false, now) };
          threadStates.set(id, known);
        }
        observeDatabaseMute(id, known.muted);
        return known;
      };
      const ignoreMuted = badgeIgnoresMutedConversations(window.__CHATPANE_SETTINGS__);
      const openId = threadIdFromHref(location.pathname);
      if (openId && !inbox?.states.has(openId)) resolveKnownState(openId);
      const listedIds = [];
      const seen = /* @__PURE__ */ new Set();
      let count = inbox?.unread.size ?? 0;
      let hasMutedUnread = false;
      const rowObservations = [];
      for (const entry of snapshot.rows) {
        const { id } = entry;
        if (seen.has(id)) continue;
        seen.add(id);
        listedIds.push(id);
        const known = resolveKnownState(id);
        let unread;
        let hydrated;
        let hasTitle;
        let muted;
        if (known) {
          unread = known.unread;
          hydrated = true;
          hasTitle = true;
          muted = known.muted;
        } else {
          const scraped = entry.scrape();
          unread = scraped.unread;
          hydrated = conversationTextParts(scraped.candidates).body.length > 0;
          hasTitle = scraped.candidates.length > 0;
          muted = observeConversationMuteSignal(id, entry.hasMutedIcon());
        }
        rowObservations.push({ id, unread, muted, hydrated, hasTitle });
        if (inbox?.states.has(id) || inbox?.excluded.has(id)) continue;
        if (!unread) {
          pendingUnreads.delete(id);
          continue;
        }
        if (inbox) {
          pendingUnreads.add(id);
          if (pendingUnreads.size > THREAD_STATE_LIMIT) {
            pendingUnreads.delete(pendingUnreads.keys().next().value);
          }
        }
        if (ignoreMuted && muted) hasMutedUnread = true;
        else count++;
      }
      let nextExpiry = Infinity;
      for (const id of pendingUnreads) {
        if (!inbox || inbox.states.has(id) || inbox.excluded.has(id)) {
          pendingUnreads.delete(id);
          continue;
        }
        if (seen.has(id)) continue;
        const state3 = resolveKnownState(id);
        if (state3?.unread === false) pendingUnreads.delete(id);
        else if (ignoreMuted && (state3?.muted ?? mutedThreads.isMuted(id))) {
          hasMutedUnread = true;
          nextExpiry = Math.min(nextExpiry, state3?.muteUntil ?? Infinity);
        } else count++;
      }
      const checkList = !inbox?.unread.size && !pendingUnreads.size;
      const scrolled = skipScrollCheck || !checkList ? null : snapshot.scrolledContainer();
      if (scrolled !== scrolledList) {
        scrolledList?.removeEventListener("scroll", onScroll);
        scrolledList = scrolled;
        scrolledList?.addEventListener("scroll", onScroll, { passive: true });
      }
      const listHydrated = rowObservations.length > 0 && rowObservations.every(({ hydrated }) => hydrated === true);
      const ready2 = listReadiness.observe(checkList ? rowObservations : []);
      if (inbox && ignoreMuted) {
        for (const [id, state3] of inbox.unread) {
          if (!activeMute(id, state3, now)) continue;
          count--;
          hasMutedUnread = true;
          const expiry = state3.muteUntil ?? Infinity;
          if (expiry > now) nextExpiry = Math.min(nextExpiry, expiry);
        }
      }
      return {
        count,
        hasMutedUnread,
        nextExpiry,
        stateIds: openId && !seen.has(openId) ? [...listedIds, openId] : listedIds,
        // Settled title-only rows can drive the badge, but keep the stricter
        // preview requirement before retiring persisted muted-unread evidence.
        muteObservations: rowObservations.map((observation) => ({
          ...observation,
          hydrated: listHydrated
        })),
        ready: !!inbox || ready2,
        trustworthy: !!inbox || ready2 && !scrolled,
        // During startup a positive title can precede the first local unreads.
        canReconcileTitle: !checkList || ready2 && !scrolled
      };
    };
    let last = null;
    let lastDockError = false;
    const isMac4 = /mac/i.test(navigator.platform);
    let filteredUnreadBaseline = null;
    const knownMutedUnreads = new MutedUnreadStore(
      accountStorageKey ? unreadStorage : null,
      accountStorageKey || "__chatpane_muted_unreads_anonymous__"
    );
    let ignoreMutedPolicy = null;
    const markUnread = (n) => {
      const dot = window.__CHATPANE_SETTINGS__?.badge_mode === "dot";
      if (n > 0) document.documentElement.setAttribute("data-chatpane-unread", dot ? "•" : String(n));
      else document.documentElement.removeAttribute("data-chatpane-unread");
    };
    const setBadge = (n, force) => {
      const dockError = isMac4 && rateLimitRemainingMs() > 0;
      if (n === last && dockError === lastDockError && !force) return;
      last = n;
      lastDockError = dockError;
      const dot = window.__CHATPANE_SETTINGS__?.badge_mode === "dot";
      const command = isMac4 ? "plugin:window|set_badge_label" : "plugin:window|set_badge_count";
      const value = isMac4 ? dockError ? "ERR" : n > 0 ? dot ? "•" : String(n) : null : n > 0 && !dot ? n : null;
      invoke(command, { value })?.catch?.(() => diag("badge.set", "badge update failed"));
      invoke("plugin:event|emit", { event: "chatpane:unread", payload: n })?.catch?.(
        () => diag("badge.emit", "chatpane:unread emit failed")
      );
      markUnread(n);
    };
    const MAX_TIMEOUT_MS = 2147483647;
    let retryTimer;
    let lastAppliedVersion = -1;
    let lastAppliedBadgeOff = false;
    let nextInboxExpiry = Infinity;
    const hasExpiredDbMute = (mountedIds, now) => {
      for (const id of mountedIds) {
        const state3 = threadStates.get(id);
        if (state3?.unread && state3.muted && state3.muteUntil !== void 0 && state3.muteUntil <= now) {
          return true;
        }
      }
      return false;
    };
    const nextMuteExpiryDelay = (mountedIds, now, badgeDisabled, ignoreMuted) => {
      if (badgeDisabled && knownMutedUnreads.size === 0) return null;
      if (!badgeDisabled && !ignoreMuted && knownMutedUnreads.size === 0) return null;
      let soonest = ignoreMuted && !badgeDisabled ? Math.max(50, nextInboxExpiry - now + 50) : Infinity;
      for (const id of mountedIds) {
        const state3 = threadStates.get(id);
        if (!state3?.unread || !state3.muted || state3.muteUntil === void 0) continue;
        const remaining = state3.muteUntil - now;
        soonest = Math.min(soonest, remaining <= 0 ? 50 : remaining + 50);
      }
      return Number.isFinite(soonest) ? Math.min(MAX_TIMEOUT_MS, soonest) : null;
    };
    const syncRetryTimer = (badgeDisabled, ignoreMuted, mountedIds) => {
      if (retryTimer !== void 0) {
        clearTimeout(retryTimer);
        retryTimer = void 0;
      }
      const now = Date.now();
      const clearDelay = knownMutedUnreads.nextClearCheckDelay(now, mountedIds);
      const settleDelay = badgeDisabled ? null : listReadiness.nextSettleDelay(now);
      const absenceDelay = mutedThreads.nextAbsenceCheckDelay(mountedIds, now);
      const muteExpiryDelay = nextMuteExpiryDelay(mountedIds, now, badgeDisabled, ignoreMuted);
      let delay = null;
      for (const candidate of [clearDelay, settleDelay, absenceDelay, muteExpiryDelay]) {
        if (candidate !== null && (delay === null || candidate < delay)) {
          delay = candidate;
        }
      }
      if (delay !== null) {
        retryTimer = setTimeout(() => {
          retryTimer = void 0;
          apply2(false);
        }, delay);
      }
    };
    const apply2 = (force, refreshStates = true) => {
      const s = window.__CHATPANE_SETTINGS__ || {};
      const badgeDisabled = s.unread_badge === false;
      const ignoreMuted = badgeIgnoresMutedConversations(s);
      if (didMutedFilterPolicyChange(ignoreMutedPolicy, ignoreMuted)) {
        filteredUnreadBaseline = null;
      }
      ignoreMutedPolicy = ignoreMuted;
      const snapshot = chatList.snapshot();
      const mountedIds = new Set(snapshot.rows.map((entry) => entry.id));
      const now = Date.now();
      if (badgeDisabled && refreshStates && !force && lastAppliedBadgeOff && lastAppliedVersion === snapshot.version && knownMutedUnreads.nextClearCheckDelay(now, mountedIds) === null && mutedThreads.nextAbsenceCheckDelay(mountedIds, now) === null && !hasExpiredDbMute(mountedIds, now)) {
        setBadge(0, false);
        syncRetryTimer(true, ignoreMuted, mountedIds);
        return;
      }
      const conversations = unreadConversationState(snapshot, badgeDisabled);
      nextInboxExpiry = conversations.nextExpiry;
      if (refreshStates) refreshThreadStates(conversations.stateIds);
      lastAppliedVersion = snapshot.version;
      lastAppliedBadgeOff = badgeDisabled;
      knownMutedUnreads.reconcile(conversations.muteObservations);
      if (badgeDisabled) {
        setBadge(0, force);
        syncRetryTimer(true, ignoreMuted, mountedIds);
        return;
      }
      const titleCount = unreadCountFromTitle(document.title || "");
      if (ignoreMuted && conversations.trustworthy) {
        filteredUnreadBaseline = conversations.count;
      }
      const conv = s.badge_mode === "conversations";
      const n = conv ? reconcileUnreadConversationCount(
        conversations.count,
        conversations.trustworthy,
        ignoreMuted,
        filteredUnreadBaseline
      ) : reconcileUnreadMessageCount(
        titleCount,
        conversations.count,
        conversations.canReconcileTitle,
        ignoreMuted && (inbox ? conversations.hasMutedUnread : knownMutedUnreads.size > 0),
        filteredUnreadBaseline
      );
      const ready2 = conv ? conversations.ready : document.readyState === "complete" && (document.title || "").trim().length > 0;
      if (n === null || n === 0 && !ready2) {
        if (isMac4 && rateLimitRemainingMs() > 0) setBadge(last ?? 0, force);
        else if (last !== null) markUnread(last);
        syncRetryTimer(false, ignoreMuted, mountedIds);
        return;
      }
      setBadge(n, force);
      syncRetryTimer(false, ignoreMuted, mountedIds);
    };
    window.addEventListener("chatpane:thread-mute", (event) => {
      const detail = event.detail;
      if (typeof detail?.muted !== "boolean" || typeof detail.id !== "string") return;
      if (!detail.muted) knownMutedUnreads.invalidate(detail.id);
      stateEpoch++;
      muteActions.set(detail.id, { muted: detail.muted, at: Date.now() });
      mutedThreads.observe(detail.id, detail.muted);
      if (muteActions.size > THREAD_STATE_LIMIT) {
        muteActions.delete(muteActions.keys().next().value);
      }
      const cached = threadStates.get(detail.id);
      if (cached) {
        threadStates.set(detail.id, {
          unread: cached.unread,
          muted: detail.muted,
          ...detail.muted && cached.muteUntil !== void 0 ? { muteUntil: cached.muteUntil } : {}
        });
      }
      setTimeout(() => apply2(true), 500);
      setTimeout(() => apply2(true), MUTE_ACTION_HOLD_MS);
    });
    let pending = false;
    let scrollDeferred = false;
    let scheduleToken = 0;
    let followUpRequested = false;
    let followUpTimer;
    const flushScheduledApply = (token) => {
      if (!pending || token !== scheduleToken) return;
      pending = false;
      scrollDeferred = false;
      apply2(false);
      if (followUpRequested) {
        followUpRequested = false;
        if (followUpTimer !== void 0) clearTimeout(followUpTimer);
        followUpTimer = setTimeout(() => {
          followUpTimer = void 0;
          apply2(false);
        }, 800);
      }
    };
    const schedule2 = (withFollowUp = false) => {
      followUpRequested || (followUpRequested = withFollowUp);
      if (pending) {
        if (withFollowUp && scrollDeferred) {
          scrollDeferred = false;
          const token2 = ++scheduleToken;
          setTimeout(() => flushScheduledApply(token2), 120);
        }
        return;
      }
      pending = true;
      const token = ++scheduleToken;
      setTimeout(() => {
        if (!followUpRequested && isScrolling()) {
          scrollDeferred = true;
          afterScroll(() => flushScheduledApply(token));
        } else {
          flushScheduledApply(token);
        }
      }, 120);
    };
    let lastObservedTitle = document.title || "";
    const headObserver = new MutationObserver(() => {
      const title = document.title || "";
      if (title === lastObservedTitle) return;
      lastObservedTitle = title;
      schedule2(true);
    });
    const observeHead = () => {
      if (!document.head) return false;
      headObserver.observe(document.head, { childList: true, subtree: true, characterData: true });
      return true;
    };
    if (!observeHead()) {
      const waitForHead = new MutationObserver(() => {
        if (observeHead()) waitForHead.disconnect();
      });
      waitForHead.observe(document.documentElement, { childList: true });
    }
    chatList.subscribe(() => schedule2(false));
    window.addEventListener(RATE_LIMIT_EVENT, () => apply2(true));
    window.addEventListener("chatpane:settings", () => apply2(true));
    window.addEventListener("focus", () => apply2(false));
    if (document.readyState !== "complete") {
      window.addEventListener("load", () => apply2(false), { once: true });
    }
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) {
        chatList.reconcile(false);
        apply2(false);
      }
    });
    apply2(true);
    setTimeout(() => apply2(true), 1500);
    setTimeout(() => apply2(true), 4e3);
  }

  // inject/src/messenger/lib/viewer-controls.ts
  var SAFE_TOP = 8;
  var MAX_OFFSET = 64;
  function viewerControlOffset(controlTops, appliedOffset = 0, reserved = 0) {
    const naturalTops = controlTops.filter(Number.isFinite).map((top) => top - (Number.isFinite(appliedOffset) ? appliedOffset : 0));
    if (!naturalTops.length) return 0;
    return Math.min(
      MAX_OFFSET + Math.max(0, reserved),
      Math.max(0, Math.ceil(SAFE_TOP + reserved - Math.min(...naturalTops)))
    );
  }

  // inject/src/messenger/features/viewer-controls.ts
  var DIALOG2 = '[role="dialog"]';
  var BANNER = 'div[role="banner"]';
  var CONTROL2 = 'a[href], button, [role="button"]';
  var BANNER_ATTR = "data-chatpane-media-controls";
  var ACTIONS_ATTR = "data-chatpane-media-actions";
  var OFFSET = "--chatpane-media-controls-offset";
  var MEDIA_ATTR = "data-chatpane-media";
  var toggleRootAttr = (name, present) => {
    if (document.documentElement.hasAttribute(name) !== present) {
      document.documentElement.toggleAttribute(name, present);
    }
  };
  var sameElements2 = (a, b) => {
    if (a.size !== b.size) return false;
    for (const el of a) if (!b.has(el)) return false;
    return true;
  };
  var visibleControls = (root) => [...root.querySelectorAll(CONTROL2)].map((control) => control.getBoundingClientRect()).filter(
    (rect) => rect.width >= 16 && rect.height >= 16 && rect.bottom > 0 && // Controls sit near the top; Chatpane's strip (and the offset clearing
    // it) can move them further down, so the band grows with it.
    rect.top < 96 + windowControlsInset() && rect.right > 0 && rect.left < window.innerWidth
  );
  var applyOffset = (element2, controlTops, attr) => {
    const currentOffset = Number.parseFloat(element2.style.getPropertyValue(OFFSET)) || 0;
    const offset = viewerControlOffset(controlTops, currentOffset, windowControlsInset());
    if (!offset) return false;
    if (!element2.hasAttribute(attr)) element2.setAttribute(attr, "");
    const value = `${offset}px`;
    if (element2.style.getPropertyValue(OFFSET) !== value) {
      element2.style.setProperty(OFFSET, value);
    }
    return true;
  };
  var actionGroupFor = (download, viewer) => {
    let candidate = download;
    for (let parent = download.parentElement; parent && parent !== viewer; parent = parent.parentElement) {
      const rect = parent.getBoundingClientRect();
      const controls = visibleControls(parent);
      if (controls.length >= 2 && rect.width <= 240 && rect.height <= 96) return parent;
      if (rect.width <= 240 && rect.height <= 96) candidate = parent;
    }
    return candidate;
  };
  function initViewerControls() {
    if (!isMessengerSurfaceReady()) reportMediaViewer(false);
    whenMessengerReady(startViewerControls);
  }
  function startViewerControls() {
    let frame = 0;
    let viewers = /* @__PURE__ */ new Set();
    let markedControls = /* @__PURE__ */ new Set();
    let candidates = /* @__PURE__ */ new Set();
    let surface = null;
    let observedSubtrees = /* @__PURE__ */ new Set();
    let observedAncestors = /* @__PURE__ */ new Set();
    const schedule2 = () => {
      if (!frame) frame = requestAnimationFrame(refresh);
    };
    const resizeObserver2 = new ResizeObserver(schedule2);
    const styleObserver = new MutationObserver(schedule2);
    const syncStyleObserver = () => {
      const nextSubtrees = /* @__PURE__ */ new Set();
      const nextAncestors = /* @__PURE__ */ new Set();
      for (const candidate of candidates) {
        if (candidate.isConnected) nextSubtrees.add(candidate);
      }
      const addAncestors = (start2, includeSelf) => {
        let node = includeSelf ? start2 : start2?.parentElement ?? null;
        while (node && node !== document.documentElement) {
          if (!nextSubtrees.has(node)) nextAncestors.add(node);
          if (node === document.body) break;
          node = node.parentElement;
        }
      };
      if (surface?.isConnected) addAncestors(surface, true);
      for (const candidate of nextSubtrees) addAncestors(candidate, false);
      for (const control of markedControls) {
        if (!control.isConnected) continue;
        let insideCandidate = false;
        for (const candidate of nextSubtrees) {
          if (candidate.contains(control)) {
            insideCandidate = true;
            break;
          }
        }
        if (!insideCandidate) addAncestors(control, true);
      }
      if (viewers.size) {
        nextAncestors.add(document.documentElement);
        for (const banner of document.querySelectorAll(BANNER)) {
          nextSubtrees.add(banner);
          nextAncestors.delete(banner);
          addAncestors(banner, false);
        }
      }
      if (sameElements2(nextSubtrees, observedSubtrees) && sameElements2(nextAncestors, observedAncestors))
        return;
      styleObserver.disconnect();
      for (const el of nextSubtrees) {
        styleObserver.observe(el, {
          attributes: true,
          subtree: true,
          attributeFilter: ["class", "style"]
        });
      }
      for (const el of nextAncestors) {
        styleObserver.observe(el, {
          attributes: true,
          attributeFilter: ["class", "style"]
        });
      }
      observedSubtrees = nextSubtrees;
      observedAncestors = nextAncestors;
    };
    const syncRootFlags = () => {
      const hasMedia = viewers.size > 0;
      reportMediaViewer(hasMedia);
      toggleRootAttr(MEDIA_ATTR, hasMedia);
    };
    const pruneDetached = () => {
      let changed = false;
      if (surface && !surface.isConnected) {
        surface = null;
        changed = true;
      }
      for (const candidate of candidates) {
        if (!candidate.isConnected) {
          resizeObserver2.unobserve(candidate);
          candidates.delete(candidate);
          changed = true;
        }
      }
      for (const viewer of viewers) {
        if (!viewer.isConnected) {
          viewer.removeAttribute(MEDIA_VIEWER_ATTR);
          viewers.delete(viewer);
          changed = true;
        }
      }
      for (const control of markedControls) {
        if (!control.isConnected) {
          control.removeAttribute(BANNER_ATTR);
          control.removeAttribute(ACTIONS_ATTR);
          control.style.removeProperty(OFFSET);
          markedControls.delete(control);
          changed = true;
        }
      }
      if (changed) {
        syncRootFlags();
        syncStyleObserver();
      }
    };
    const refresh = () => {
      frame = 0;
      surface = document.querySelector(SURFACE);
      const nextCandidates = mediaViewerCandidates(surface);
      for (const candidate of candidates) {
        if (!nextCandidates.has(candidate)) resizeObserver2.unobserve(candidate);
      }
      for (const candidate of nextCandidates) {
        if (!candidates.has(candidate)) resizeObserver2.observe(candidate);
      }
      candidates = nextCandidates;
      const nextViewers = /* @__PURE__ */ new Set();
      for (const candidate of candidates) {
        if (isMediaViewer(candidate, surface)) nextViewers.add(candidate);
      }
      for (const viewer of viewers) {
        if (!nextViewers.has(viewer)) viewer.removeAttribute(MEDIA_VIEWER_ATTR);
      }
      for (const viewer of nextViewers) {
        if (!viewer.hasAttribute(MEDIA_VIEWER_ATTR)) viewer.setAttribute(MEDIA_VIEWER_ATTR, "");
      }
      viewers = nextViewers;
      syncRootFlags();
      const previouslyMarked = markedControls;
      markedControls = /* @__PURE__ */ new Set();
      if (viewers.size) {
        for (const banner of document.querySelectorAll(BANNER)) {
          if (applyOffset(
            banner,
            visibleControls(banner).map((rect) => rect.top),
            BANNER_ATTR
          )) {
            markedControls.add(banner);
          }
        }
        for (const viewer of viewers) {
          for (const download of viewer.querySelectorAll("a[download]")) {
            if (!ownsViewerElement(viewer, download)) continue;
            const group = actionGroupFor(download, viewer);
            if (applyOffset(
              group,
              visibleControls(group).map((rect) => rect.top),
              ACTIONS_ATTR
            )) {
              markedControls.add(group);
            }
          }
        }
      }
      for (const element2 of previouslyMarked) {
        if (markedControls.has(element2)) continue;
        element2.removeAttribute(BANNER_ATTR);
        element2.removeAttribute(ACTIONS_ATTR);
        element2.style.removeProperty(OFFSET);
        if (viewers.size && element2.isConnected) schedule2();
      }
      syncStyleObserver();
      styleObserver.takeRecords();
    };
    const affectsControls = (element2) => {
      if (element2.matches(SURFACE) || element2.closest(`${DIALOG2}, ${BANNER}`)) return true;
      for (const candidate of candidates) {
        if (candidate.contains(element2) || element2.contains(candidate)) return true;
      }
      for (const control of markedControls) {
        if (element2.contains(control)) return true;
      }
      return !!surface && element2.contains(surface);
    };
    const hasRelevantNode = (nodes) => {
      for (const node of nodes) {
        if (node instanceof Element && (affectsControls(node) || node.querySelector(`${DIALOG2}, ${BANNER}, ${SURFACE}`)))
          return true;
      }
      return false;
    };
    const DIALOG_OR_BANNER = `${DIALOG2}, ${BANNER}`;
    const SCROLL_LIST_SEL = '[role="log"], [role="grid"]';
    const hasDialogOrBanner = (nodes) => {
      for (const node of nodes) {
        if (node instanceof Element && (node.matches(DIALOG_OR_BANNER) || node.querySelector(DIALOG_OR_BANNER)))
          return true;
      }
      return false;
    };
    new MutationObserver((records) => {
      const idle = viewers.size === 0 && candidates.size === 0 && !!surface?.isConnected;
      for (const record5 of records) {
        const target = record5.target;
        if (idle && target instanceof Element && target.closest(SCROLL_LIST_SEL)) {
          if (record5.type === "attributes" && (record5.attributeName === "role" || target.closest(DIALOG_OR_BANNER)) && affectsControls(target)) {
            schedule2();
            return;
          }
          if (record5.type === "childList" && hasDialogOrBanner(record5.addedNodes)) {
            schedule2();
            return;
          }
          continue;
        }
        if (target instanceof Element && affectsControls(target)) {
          schedule2();
          return;
        }
        if (record5.type === "childList" && (hasRelevantNode(record5.addedNodes) || hasRelevantNode(record5.removedNodes))) {
          schedule2();
          return;
        }
      }
    }).observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: [
        "hidden",
        "aria-hidden",
        "inert",
        "role",
        "aria-modal",
        "download",
        "controls"
      ]
    });
    const mediaLoaded = (event) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (viewers.size === 0 && candidates.size === 0 && !target.closest(`${DIALOG2}, ${BANNER}`)) {
        return;
      }
      if (affectsControls(target)) schedule2();
    };
    document.addEventListener("load", mediaLoaded, true);
    document.addEventListener("loadedmetadata", mediaLoaded, true);
    window.addEventListener("resize", schedule2, { passive: true });
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) pruneDetached();
      else schedule2();
    });
    schedule2();
  }

  // inject/src/messenger/lib/storage-migration.ts
  function chatpaneStorageKey(key) {
    if (key.startsWith("__carrier_")) return `__chatpane_${key.slice("__carrier_".length)}`;
    if (key.startsWith("carrier-")) return `chatpane-${key.slice("carrier-".length)}`;
    if (key === "carrier:login-redirect") return "chatpane:login-redirect";
    return null;
  }
  function migrateStorageKeys(storage) {
    if (!storage) return;
    const keys = [];
    try {
      for (let i = 0; i < storage.length; i++) {
        const key = storage.key(i);
        if (key !== null) keys.push(key);
      }
    } catch (_) {
      return;
    }
    for (const key of keys) {
      const renamed = chatpaneStorageKey(key);
      if (!renamed) continue;
      try {
        const value = storage.getItem(key);
        if (value !== null && storage.getItem(renamed) === null) storage.setItem(renamed, value);
        storage.removeItem(key);
      } catch (_) {
      }
    }
  }
  function migratePageStorage() {
    for (const name of ["localStorage", "sessionStorage"]) {
      try {
        migrateStorageKeys(window[name]);
      } catch (_) {
      }
    }
  }

  // inject/src/messenger/index.ts
  function initFeature(name, init) {
    try {
      init();
    } catch (error) {
      const detail = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
      diag(`init.${name}`, detail.slice(0, 500));
    }
  }
  function initMessengerFeature(name, init) {
    whenMessengerReady(() => initFeature(name, init));
  }
  function main2() {
    initFeature("storage-migration", migratePageStorage);
    initFeature("rate-limit", initRateLimit);
    initFeature("title-bar", initTitleBar);
    initFeature("facebook-workers", initFacebookWorkerOptimization);
    initFeature("facebook-modules", initFacebookModuleInterception);
    initFeature("facebook-bootloader", initFacebookBootloader);
    initFeature("facebook-stores", initFacebookStores);
    initFeature("typing-block", initTypingBlock);
    initFeature("emoji-images", initEmojiImageLoading);
    initFeature("composer-keys", initComposerKeys);
    initFeature("image-paste", initImagePaste);
    initMessengerFeature("composer-focus", initComposerFocus);
    initFeature("selection", initSelection);
    initFeature("shortcuts", initShortcuts);
    initFeature("zoom", initZoom);
    initFeature("selector-health", initSelectorHealth);
    initMessengerFeature("settings-button", initSettingsButton);
    initFeature("function-keys", initFunctionKeys);
    initFeature("shortcut-registry", initShortcutRegistry);
    initFeature("link-handling", initLinkHandling);
    initFeature("context-menu", initContextMenu);
    initMessengerFeature("download-anchors", initDownloadAnchors);
    initFeature("spellcheck", initSpellcheck);
    initFeature("telemetry", initTelemetryBlocking);
    initFeature("media-autoplay", initMediaAutoplay);
    initFeature("messenger-dnd", initMessengerDnd);
    initFeature("account-requests", initAccountRequests);
    initFeature("notifications", initNotificationBridge);
    initFeature("share-intake", initShareIntake);
    initFeature("sync-health", initSyncHealth);
    initFeature("auto-refresh", initAutoRefresh);
    initFeature("force-theme", initForceTheme);
    initFeature("theme-markers", initThemeMarkers);
    initFeature("scrollbars", initScrollbars);
    initFeature("chat-gradient", initChatGradient);
    initFeature("unread-badge", initUnreadBadge);
    initFeature("recent-threads", initRecentThreads);
    initFeature("pinned-chats", initPinnedChats);
    initFeature("unsent-messages", initUnsentMessages);
    initFeature("thread-nav", initThreadNav);
    initFeature("conversation-export", initConversationExport);
    initFeature("quick-reply", initQuickReply);
    initFeature("quick-mute", initQuickMute);
    initFeature("read-ahead", initReadAhead);
    initFeature("notification-actions", initNotificationActions);
    initFeature("incoming-calls", initIncomingCalls);
    initMessengerFeature("scheduled-send", initScheduledSend);
    initFeature("hide-names", initHideNames);
    initFeature("pane-resize", initPaneResize);
    initMessengerFeature("theme-marks", initThemeMarks);
    initMessengerFeature("message-marks", initMessageMarks);
    initMessengerFeature("list-row-marks", initListRowMarks);
    initMessengerFeature("system-emoji", initSystemEmoji);
    initFeature("media-permissions", initMediaPermissionWarning);
    initMessengerFeature("linux-call-notice", initLinuxCallNotice);
    initFeature("cookie-consent", initCookieAutoDecline);
    initFeature("login-tidy", initLoginTidy);
    initFeature("passkey-login-notice", initPasskeyLoginNotice);
    initFeature("media-viewer", initMediaViewer);
    initFeature("message-reply", initMessageReply);
    initFeature("viewer-controls", initViewerControls);
    initFeature("fullscreen", initFullscreenPolyfill);
  }
  if (window.top === window.self) main2();
})();
