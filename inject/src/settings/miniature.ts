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

type Rgba = [number, number, number, number];

/** A hex or `rgb()` color, the kinds a palette holds (themes.rs), as 0–255
 * channels and 0–1 alpha; null otherwise. */
function parse(color: string): Rgba | null {
  const hex = /^#([0-9a-f]{3,8})$/i.exec(color)?.[1];
  if (hex && hex.length !== 5 && hex.length !== 7) {
    const full = hex.length <= 4 ? [...hex].map((c) => c + c).join("") : hex;
    const [r = 0, g = 0, b = 0, a = 255] = (full.match(/../g) ?? []).map((pair) =>
      parseInt(pair, 16),
    );
    return [r, g, b, a / 255];
  }
  const parts = /^rgba?\(([^)]*)\)$/i
    .exec(color)?.[1]
    ?.split(/[\s,/]+/)
    .filter(Boolean);
  if (!parts || parts.length < 3) return null;
  // As CSS does: percentages scale, and values clamp to the range.
  const read = (part: string, scale: number) =>
    Math.min(
      scale,
      Math.max(0, part.endsWith("%") ? (parseFloat(part) / 100) * scale : parseFloat(part)),
    );
  const [r = 0, g = 0, b = 0] = parts.slice(0, 3).map((part) => read(part, 255));
  const a = parts[3] === undefined ? 1 : read(parts[3], 1);
  return [r, g, b, a].some(Number.isNaN) ? null : [r, g, b, a];
}

const over = (under: readonly number[], [r, g, b, a]: Rgba) =>
  [r, g, b].map((value, i) => value * a + under[i]! * (1 - a));

/** `color` as it shows over `layers` (bottom first), over the mode's page. */
function shown(color: string, layers: readonly string[], mode: Mode) {
  const fg = parse(color);
  if (!fg) return null;
  const below = layers
    .map(parse)
    .reduce<number[]>(
      (under, layer) => (layer ? over(under, layer) : under),
      [...parse(MESSENGER[mode].page)!],
    );
  return over(below, fg);
}

/** Whether `color`, over `layers`, is dark; the mode's guess when unreadable. */
function isDark(color: string, mode: Mode, layers: readonly string[] = []): boolean {
  const rgb = shown(color, layers, mode);
  if (!rgb) return mode === "dark";
  const [r = 0, g = 0, b = 0] = rgb.map((value) => {
    const c = value / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b <= 0.179;
}

/** Messenger's text color for whichever mode reads better on `background`,
 * over `layers`. */
function textOn(
  background: string,
  layers: readonly string[],
  mode: Mode,
  secondary = false,
): string {
  const scheme = MESSENGER[isDark(background, mode, layers) ? "dark" : "light"];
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
  const wash = tokens.wash ?? preview?.[0] ?? base.wash;
  const darkPage = isDark(page, mode, [wash]);
  const field = tokens.field ?? (darkPage ? "rgba(255, 255, 255, 0.1)" : "rgba(0, 0, 0, 0.05)");
  return {
    wash,
    page,
    chat,
    field,
    line: tokens.line ?? (darkPage ? "rgba(255, 255, 255, 0.1)" : "rgba(0, 0, 0, 0.1)"),
    selected: tokens.brandSoft ?? tokens.hover ?? field,
    text: tokens.text ?? textOn(page, [wash], mode),
    text2: tokens.text2 ?? textOn(page, [wash], mode, true),
    out,
    outText:
      (!accent && tokens.outText) || (isDark(out, mode, [wash, chat]) ? "#ffffff" : "#000000"),
    in: incoming,
    inText: tokens.inText ?? textOn(incoming, [wash, chat], mode),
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
