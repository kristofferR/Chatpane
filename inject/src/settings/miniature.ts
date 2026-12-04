// A theme's preview in Settings: a miniature Messenger, with the chat list
// and a chat, drawn in the theme's colors. The sample people and messages
// are the landing page's, in the UI language; nothing comes from the
// account. Every size scales with the box (settings.html, `.mini`), so a
// card and the expanded preview draw the same picture.
import { settingsText as t } from "../i18n";
import type { PaletteColors, ThemeInfo } from "./native-types";

/** The colors a miniature is drawn in. */
export interface MiniColors {
  wash: string;
  page: string;
  chat: string;
  field: string;
  line: string;
  selected: string;
  text: string;
  text2: string;
  out: string;
  outText: string;
  in: string;
  inText: string;
}

type Mode = "light" | "dark";

// Messenger's own colors (Default), as the landing page's replica measured them.
const MESSENGER: Record<Mode, MiniColors> = {
  light: {
    wash: "#f0f2f5",
    page: "#ffffff",
    chat: "#ffffff",
    field: "#f0f2f5",
    line: "rgba(0, 0, 0, 0.1)",
    selected: "#ebf5ff",
    text: "#080809",
    text2: "#65686c",
    out: "#0866ff",
    outText: "#ffffff",
    in: "#f0f0f0",
    inText: "#1c1e21",
  },
  dark: {
    wash: "#1c1c1d",
    page: "#242526",
    chat: "#242526",
    field: "#333334",
    line: "rgba(255, 255, 255, 0.1)",
    selected: "#3a3a3a",
    text: "#e2e5e9",
    text2: "#b0b3b8",
    out: "#0866ff",
    outText: "#ffffff",
    in: "#303030",
    inText: "#e4e6eb",
  },
};

/** The sRGB channels of a hex or `rgb()` color, the kinds a palette holds
 * (themes.rs), without alpha; null otherwise. */
function channels(color: string): [number, number, number] | null {
  const hex = /^#([0-9a-f]{3,8})$/i.exec(color)?.[1];
  if (hex && hex.length !== 5 && hex.length !== 7) {
    const full = hex.length <= 4 ? [...hex].map((c) => c + c).join("") : hex;
    return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16)) as [number, number, number];
  }
  const rgb = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(color);
  return rgb ? [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])] : null;
}

/** WCAG relative luminance, or null for a color it can't read. */
function luminance(color: string): number | null {
  const rgb = channels(color);
  if (!rgb) return null;
  const [r, g, b] = rgb.map((value) => {
    const c = value / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Whether `color` is dark; `fallback` when it can't be read. */
export function isDark(color: string, fallback = false): boolean {
  const l = luminance(color);
  return l === null ? fallback : l <= 0.179;
}

/** Messenger's text color for whichever mode reads better on `background`. */
function textOn(background: string, mode: Mode, secondary = false): string {
  const scheme = MESSENGER[isDark(background, mode === "dark") ? "dark" : "light"];
  return secondary ? scheme.text2 : scheme.text;
}

/** The mode a theme's preview shows: its own when it has only one. */
export function previewMode(theme: ThemeInfo, dark: boolean): Mode {
  return theme.mode ?? (dark ? "dark" : "light");
}

/**
 * A theme's miniature colors: its palette tokens where it sets them, else
 * the header's five preview colors (window, list, chat, yours, theirs),
 * else Messenger's. Text that the theme doesn't color takes whichever of
 * Messenger's light or dark text reads on its background. `accent`, the
 * accent color setting, recolors your messages.
 */
export function miniColors(theme: ThemeInfo, dark: boolean, accent: string): MiniColors {
  const mode = previewMode(theme, dark);
  const base = MESSENGER[mode];
  const tokens: Partial<PaletteColors> = theme.palette?.[mode] ?? {};
  const preview = theme.preview;
  const page = tokens.page ?? preview?.[1] ?? base.page;
  const chat = tokens.chat ?? preview?.[2] ?? tokens.page ?? base.chat;
  const incoming = tokens.in ?? preview?.[4] ?? base.in;
  const out = accent || (tokens.out ?? tokens.brand ?? preview?.[3] ?? base.out);
  const darkPage = isDark(page, mode === "dark");
  const field = tokens.field ?? (darkPage ? "rgba(255, 255, 255, 0.1)" : "rgba(0, 0, 0, 0.05)");
  return {
    wash: tokens.wash ?? preview?.[0] ?? base.wash,
    page,
    chat,
    field,
    line: tokens.line ?? (darkPage ? "rgba(255, 255, 255, 0.1)" : "rgba(0, 0, 0, 0.1)"),
    selected: tokens.brandSoft ?? tokens.hover ?? field,
    text: tokens.text ?? textOn(page, mode),
    text2: tokens.text2 ?? textOn(page, mode, true),
    out,
    outText: (!accent && tokens.outText) || (isDark(out, true) ? "#ffffff" : "#000000"),
    in: incoming,
    inText: tokens.inText ?? textOn(incoming, mode),
  };
}

const CSS_NAMES: Record<keyof MiniColors, string> = {
  wash: "--wash",
  page: "--page",
  chat: "--chat",
  field: "--field",
  line: "--line",
  selected: "--selected",
  text: "--text",
  text2: "--text-2",
  out: "--out",
  outText: "--out-text",
  in: "--in",
  inText: "--in-text",
};

let template: HTMLElement | null = null;

function span(className: string, text = "") {
  const node = document.createElement("span");
  node.className = className;
  node.textContent = text;
  return node;
}

function buildTemplate() {
  const mini = span("mini");
  mini.setAttribute("aria-hidden", "true");
  const list = span("m-list");
  list.append(
    span("m-title", t("settings.preview.chats")),
    span("m-search", t("settings.preview.search")),
  );
  const rows = [
    ["mom", t("settings.preview.name.mom"), t("settings.preview.last.mom")],
    ["alex", t("settings.preview.name.alex"), "🎉🎉🎉"],
    ["maya", t("settings.preview.name.crew"), t("settings.preview.last.crew")],
    ["nana", t("settings.preview.name.nana"), t("settings.preview.last.nana")],
    ["sam", t("settings.preview.name.sam"), t("settings.preview.last.sam")],
  ] as const;
  for (const [avatar, name, last] of rows) {
    const row = span(avatar === "mom" ? "m-row on" : "m-row");
    const text = span("m-text");
    text.append(span("m-name", name), span("m-last", last));
    row.append(span(`m-av av-${avatar}`), text);
    list.append(row);
  }
  const chat = span("m-chat");
  const head = span("m-head");
  head.append(span("m-av av-mom"), span("m-name", t("settings.preview.name.mom")));
  const log = span("m-log");
  log.append(
    span("m-msg in", t("settings.preview.message.dinner")),
    span("m-msg out", t("settings.preview.message.bring")),
    span("m-msg in", t("settings.preview.message.yourself")),
    span("m-msg out", t("settings.preview.message.brownies")),
  );
  const composer = span("m-composer");
  composer.append(span("m-field"));
  chat.append(head, log, composer);
  mini.append(list, chat);
  return mini;
}

/** A miniature Messenger in `colors`. */
export function miniature(colors: MiniColors): HTMLElement {
  template ??= buildTemplate();
  const mini = template.cloneNode(true) as HTMLElement;
  for (const [key, name] of Object.entries(CSS_NAMES) as [keyof MiniColors, string][]) {
    mini.style.setProperty(name, colors[key]);
  }
  return mini;
}
