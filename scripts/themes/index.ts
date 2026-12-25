// Rebuild and validate the theme catalog index (themes/index.json) without
// compiling Rust. Mirrors src-tauri/src/theme_catalog.rs and
// src-tauri/src/themes.rs so `cargo test --lib` stays the canonical CI check
// while authors get instant local feedback.
//
// Usage: bun run build:themes [--check]

import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { inflateSync } from "node:zlib";

export const THEME_HOOKS_VERSION = 1;
export const INDEX_FORMAT = 1;
export const THEME_MAX_BYTES = 2 * 1024 * 1024;
export const PREVIEW_MAX_BYTES = 1024 * 1024;
const MAX_CSS_DEPTH = 64;
const U32_MAX = 0xffff_ffff;

const BUILT_IN_IDS = new Set([
  "default",
  "oled-black",
  "terminal",
  "graphite",
  "warm",
  "pink",
  "lavender",
  "sage",
  "slate",
]);

const WINDOWS_RESERVED_IDS = new Set(["con", "prn", "aux", "nul"]);

const BLOCKED_FUNCTIONS = new Set([
  "image-set",
  "-webkit-image-set",
  "image",
  "cross-fade",
  "-webkit-cross-fade",
  "element",
  "-moz-element",
  "expression",
]);

// Match Rust's `str::trim_start` / `str::trim` (`char::is_whitespace`, which
// follows Unicode `White_Space` and intentionally excludes U+FEFF). All Unicode
// `White_Space` code points are in the BMP, so single-code-unit scans are exact
// and strictly linear.
const RUST_WS_CHAR = /\p{White_Space}/u;
// Cap inflated PNG scanline buffers (previews are ~640x400 RGBA ≈ 1 MB).
const MAX_DECODED_PNG_BYTES = 64 * 1024 * 1024;

function trimRustStart(value: string): string {
  let start = 0;
  while (start < value.length && RUST_WS_CHAR.test(value[start]!)) start += 1;
  return start === 0 ? value : value.slice(start);
}

function trimRust(value: string): string {
  let start = 0;
  while (start < value.length && RUST_WS_CHAR.test(value[start]!)) start += 1;
  let end = value.length;
  while (end > start && RUST_WS_CHAR.test(value[end - 1]!)) end -= 1;
  return start === 0 && end === value.length ? value : value.slice(start, end);
}

export type ThemeMode = "light" | "dark";
export type FiveColors = [string, string, string, string, string];

export interface Previews {
  light: string | null;
  dark: string | null;
}

export interface CatalogEntry {
  id: string;
  name: string;
  author: string | null;
  credit: string | null;
  description: string;
  mode: ThemeMode | null;
  translucent: boolean;
  version: number;
  hooks: number;
  css: string;
  sha256: string;
  bytes: number;
  colors: FiveColors | null;
  preview: Previews;
}

export interface CatalogIndex {
  version: number;
  themes: CatalogEntry[];
}

export interface ThemeHeader {
  name: string;
  author: string | null;
  mode: ThemeMode | null;
  preview: FiveColors | null;
  translucent: boolean;
  tallTitleBar: boolean;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseU32(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > U32_MAX) {
    throw new Error(`${field} must be a non-negative 32-bit integer`);
  }
  return value;
}

function parseU64(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new Error(`${field} must be a non-negative integer`);
  }
  return value;
}

function parseOptionalString(value: unknown, field: string): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") throw new Error(`${field} must be a string or null`);
  return value;
}

function parseMode(value: unknown, field: string): ThemeMode | null {
  if (value === undefined || value === null) return null;
  if (value === "light" || value === "dark") return value;
  throw new Error(`${field} must be "light", "dark", or null`);
}

function parseColors(value: unknown, field: string): FiveColors | null {
  if (value === undefined || value === null) return null;
  if (!Array.isArray(value) || value.length !== 5 || !value.every((v) => typeof v === "string")) {
    throw new Error(`${field} must be an array of 5 strings or null`);
  }
  return value as FiveColors;
}

function parsePreviews(value: unknown, field: string): Previews {
  if (value === undefined) return { light: null, dark: null };
  if (!isPlainObject(value)) throw new Error(`${field} must be an object`);
  return {
    light: parseOptionalString(value.light, `${field}.light`),
    dark: parseOptionalString(value.dark, `${field}.dark`),
  };
}

/** Validate a committed `themes/index.json` value against Rust's `CatalogIndex` serde schema. */
export function parseCommittedIndex(raw: unknown): CatalogIndex {
  if (!isPlainObject(raw)) {
    throw new Error("themes/index.json: root must be a JSON object");
  }
  const version = parseU32(raw.version, "themes/index.json: version");
  if (!Array.isArray(raw.themes)) {
    throw new Error("themes/index.json: themes must be an array");
  }
  const themes: CatalogEntry[] = raw.themes.map((item, idx) => {
    const label = `themes/index.json: themes[${idx}]`;
    if (!isPlainObject(item)) throw new Error(`${label} must be an object`);
    if (typeof item.id !== "string") throw new Error(`${label}.id must be a string`);
    if (typeof item.name !== "string") throw new Error(`${label}.name must be a string`);
    if (item.description !== undefined && typeof item.description !== "string") {
      throw new Error(`${label}.description must be a string`);
    }
    if (item.translucent !== undefined && typeof item.translucent !== "boolean") {
      throw new Error(`${label}.translucent must be a boolean`);
    }
    if (typeof item.css !== "string") throw new Error(`${label}.css must be a string`);
    if (typeof item.sha256 !== "string") throw new Error(`${label}.sha256 must be a string`);
    return {
      id: item.id,
      name: item.name,
      author: parseOptionalString(item.author, `${label}.author`),
      credit: parseOptionalString(item.credit, `${label}.credit`),
      description: item.description ?? "",
      mode: parseMode(item.mode, `${label}.mode`),
      translucent: item.translucent ?? false,
      version: parseU32(item.version, `${label}.version`),
      hooks: parseU32(item.hooks, `${label}.hooks`),
      css: item.css,
      sha256: item.sha256,
      bytes: parseU64(item.bytes, `${label}.bytes`),
      colors: parseColors(item.colors, `${label}.colors`),
      preview: parsePreviews(item.preview, `${label}.preview`),
    };
  });
  return { version, themes };
}

export function previewFile(id: string, mode: ThemeMode): string {
  return `previews/${id}-${mode}.png`;
}

export function isHexColor(value: string): boolean {
  return /^#[0-9a-fA-F]{6}$/.test(value);
}

export function isCatalogId(id: string): boolean {
  return (
    id.length >= 1 &&
    id.length <= 50 &&
    /^[a-z0-9-]+$/.test(id) &&
    !BUILT_IN_IDS.has(id) &&
    !WINDOWS_RESERVED_IDS.has(id) &&
    !/^(com|lpt)[1-9]$/.test(id)
  );
}

/** Parse the leading `/* ... theme` header comment, matching `themes::parse_header`. */
export function parseHeader(css: string, file: string): ThemeHeader {
  // Match Rust's `css.trim_start_matches('\u{feff}').trim_start()`.
  const body = trimRustStart(css.replace(/^\uFEFF+/, ""));
  if (!body.startsWith("/*")) {
    throw new Error(
      `Couldn't add ${file}: missing a /* Chatpane theme ... */ header comment with a name: line`,
    );
  }
  const end = body.indexOf("*/", 2);
  if (end === -1) {
    throw new Error(
      `Couldn't add ${file}: missing a /* Chatpane theme ... */ header comment with a name: line`,
    );
  }
  const lines = body.slice(2, end).split(/\r?\n/);
  const first = trimRust(lines[0] ?? "");
  if (!first.toLowerCase().endsWith(" theme")) {
    throw new Error(
      `Couldn't add ${file}: missing a /* Chatpane theme ... */ header comment with a name: line`,
    );
  }

  let name: string | null = null;
  let author: string | null = null;
  let mode: ThemeMode | null = null;
  let preview: FiveColors | null = null;
  let translucent = false;
  let tallTitleBar = false;

  for (const line of lines.slice(1)) {
    const colon = line.indexOf(":");
    if (colon === -1) continue;
    const key = trimRust(line.slice(0, colon)).toLowerCase();
    const value = trimRust(line.slice(colon + 1));
    switch (key) {
      case "name":
        if (value) name = [...value].slice(0, 60).join("");
        break;
      case "author":
        if (value) author = [...value].slice(0, 60).join("");
        break;
      case "mode": {
        const lower = value.toLowerCase();
        if (lower === "light" || lower === "dark") {
          mode = lower;
        } else {
          throw new Error(`Couldn't add ${file}: mode "${value}" must be light or dark`);
        }
        break;
      }
      case "preview": {
        const colors = value
          .split(/\p{White_Space}+/u)
          .filter(Boolean)
          .map((c) => c.toLowerCase());
        if (colors.length !== 5 || !colors.every(isHexColor)) {
          throw new Error(`Couldn't add ${file}: preview must be five #rrggbb colors`);
        }
        preview = colors as FiveColors;
        break;
      }
      case "translucent":
        if (value.toLowerCase() === "yes") translucent = true;
        break;
      case "title-bar":
        if (value.toLowerCase() === "tall") tallTitleBar = true;
        break;
    }
  }

  if (!name) {
    throw new Error(`Couldn't add ${file}: header is missing a name: line`);
  }
  return { name, author, mode, preview, translucent, tallTitleBar };
}

function isDataUrl(value: string): boolean {
  return trimRustStart(value).slice(0, 5).toLowerCase() === "data:";
}

function isHexDigit(code: number): boolean {
  return (
    (code >= 0x30 && code <= 0x39) ||
    (code >= 0x41 && code <= 0x46) ||
    (code >= 0x61 && code <= 0x66)
  );
}

function isNewline(code: number): boolean {
  return code === 0x0a || code === 0x0d || code === 0x0c;
}

function isWhitespace(code: number): boolean {
  return code === 0x20 || code === 0x09 || isNewline(code);
}

function isIdentChar(code: number): boolean {
  return (
    (code >= 0x41 && code <= 0x5a) ||
    (code >= 0x61 && code <= 0x7a) ||
    (code >= 0x30 && code <= 0x39) ||
    code === 0x5f ||
    code === 0x2d ||
    code >= 0x80
  );
}

function isIdentStart(css: string, pos: number): boolean {
  const c0 = css.charCodeAt(pos);
  if (Number.isNaN(c0)) return false;
  if (c0 === 0x5c) {
    const next = css.charCodeAt(pos + 1);
    return !Number.isNaN(next) && !isNewline(next);
  }
  if (c0 === 0x2d) {
    const c1 = css.charCodeAt(pos + 1);
    if (Number.isNaN(c1)) return false;
    if (c1 === 0x2d) return true;
    if (c1 === 0x5c) {
      const c2 = css.charCodeAt(pos + 2);
      return !Number.isNaN(c2) && !isNewline(c2);
    }
    return isIdentStartChar(c1);
  }
  return isIdentStartChar(c0);
}

function isIdentStartChar(code: number): boolean {
  return (
    (code >= 0x41 && code <= 0x5a) ||
    (code >= 0x61 && code <= 0x7a) ||
    code === 0x5f ||
    code >= 0x80
  );
}

/**
 * Validate CSS against Chatpane's theme safety rules (`themes::check_css`):
 * size <= 2 MB, no `@import`, only `data:` in `url()` / `src()`, no blocked
 * functions, valid strings/URLs/nesting, and max nesting depth 64.
 */
export function checkCss(css: string, file: string, byteLength?: number): void {
  const size = byteLength ?? Buffer.byteLength(css, "utf8");
  if (size > THEME_MAX_BYTES) {
    throw new Error(`Couldn't add ${file}: larger than 2 MB`);
  }

  let pos = 0;
  let line = 1;
  const len = css.length;
  // Each stack entry records the expected closing delimiter and whether we are
  // waiting for the first argument of a quoted `url(...)` or `src(...)`.
  const stack: Array<{ close: string; expectUrlStringLine: number | null }> = [];

  const advanceNewline = (): void => {
    if (css.charCodeAt(pos) === 0x0d && css.charCodeAt(pos + 1) === 0x0a) {
      pos += 2;
    } else {
      pos += 1;
    }
    line += 1;
  };

  const skipWhitespaceAndComments = (): void => {
    while (pos < len) {
      const c = css.charCodeAt(pos);
      if (isWhitespace(c)) {
        if (isNewline(c)) advanceNewline();
        else pos += 1;
      } else if (c === 0x2f && css.charCodeAt(pos + 1) === 0x2a) {
        pos += 2;
        while (pos < len) {
          if (css.charCodeAt(pos) === 0x2a && css.charCodeAt(pos + 1) === 0x2f) {
            pos += 2;
            break;
          }
          if (isNewline(css.charCodeAt(pos))) advanceNewline();
          else pos += 1;
        }
      } else {
        break;
      }
    }
  };

  const readEscape = (): string => {
    // Assumes css[pos] === '\\' and next char is not a newline.
    pos += 1;
    if (pos >= len) return "\uFFFD";
    if (isHexDigit(css.charCodeAt(pos))) {
      let hex = "";
      while (pos < len && hex.length < 6 && isHexDigit(css.charCodeAt(pos))) {
        hex += css[pos]!;
        pos += 1;
      }
      if (pos < len && isWhitespace(css.charCodeAt(pos))) {
        if (isNewline(css.charCodeAt(pos))) advanceNewline();
        else pos += 1;
      }
      const cp = Number.parseInt(hex, 16);
      if (cp === 0 || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) return "\uFFFD";
      return String.fromCodePoint(cp);
    }
    const ch = css[pos]!;
    pos += 1;
    return ch;
  };

  const readIdent = (): string => {
    let out = "";
    while (pos < len) {
      const c = css.charCodeAt(pos);
      if (c === 0x5c) {
        if (pos + 1 >= len || isNewline(css.charCodeAt(pos + 1))) break;
        out += readEscape();
      } else if (isIdentChar(c)) {
        out += css[pos]!;
        pos += 1;
      } else {
        break;
      }
    }
    return out;
  };

  const readString = (quote: number, tokenLine: number): string => {
    pos += 1; // opening quote
    let out = "";
    while (pos < len) {
      const c = css.charCodeAt(pos);
      if (c === quote) {
        pos += 1;
        return out;
      }
      if (isNewline(c)) {
        throw new Error(`Couldn't add ${file}: line ${tokenLine}: broken string`);
      }
      if (c === 0x5c) {
        if (pos + 1 >= len) {
          pos += 1;
          return out;
        }
        if (isNewline(css.charCodeAt(pos + 1))) {
          pos += 1;
          advanceNewline();
        } else {
          out += readEscape();
        }
      } else {
        out += css[pos]!;
        pos += 1;
      }
    }
    // CSS Syntax Level 3 closes a string at EOF cleanly.
    return out;
  };

  const readUnquotedUrl = (tokenLine: number): string => {
    let out = "";
    while (pos < len && isWhitespace(css.charCodeAt(pos))) {
      if (isNewline(css.charCodeAt(pos))) advanceNewline();
      else pos += 1;
    }
    while (pos < len) {
      const c = css.charCodeAt(pos);
      if (c === 0x29) {
        pos += 1;
        return out;
      }
      if (isWhitespace(c)) {
        while (pos < len && isWhitespace(css.charCodeAt(pos))) {
          if (isNewline(css.charCodeAt(pos))) advanceNewline();
          else pos += 1;
        }
        if (pos >= len || css.charCodeAt(pos) === 0x29) {
          if (pos < len) pos += 1;
          return out;
        }
        throw new Error(`Couldn't add ${file}: line ${tokenLine}: broken url`);
      }
      if (
        c === 0x22 ||
        c === 0x27 ||
        c === 0x28 ||
        c <= 0x08 ||
        c === 0x0b ||
        (c >= 0x0e && c <= 0x1f) ||
        c === 0x7f
      ) {
        throw new Error(`Couldn't add ${file}: line ${tokenLine}: broken url`);
      }
      if (c === 0x5c) {
        if (pos + 1 >= len || isNewline(css.charCodeAt(pos + 1))) {
          throw new Error(`Couldn't add ${file}: line ${tokenLine}: broken url`);
        }
        out += readEscape();
      } else {
        out += css[pos]!;
        pos += 1;
      }
    }
    // EOF inside unquoted URL returns the URL token in CSS Syntax Level 3.
    return out;
  };

  const pushBlock = (close: string, tokenLine: number, expectUrlStringLine: number | null) => {
    if (stack.length + 1 > MAX_CSS_DEPTH) {
      throw new Error(`Couldn't add ${file}: line ${tokenLine}: CSS nested too deep`);
    }
    stack.push({ close, expectUrlStringLine });
  };

  while (pos < len) {
    skipWhitespaceAndComments();
    if (pos >= len) break;

    const tokenLine = line;
    const c = css.charCodeAt(pos);
    const top = stack[stack.length - 1];

    // If inside url(...) or src(...) awaiting its string argument, the first
    // non-whitespace/comment token MUST be a string with a data: URL.
    if (top && top.expectUrlStringLine !== null) {
      const urlLine = top.expectUrlStringLine;
      top.expectUrlStringLine = null;
      if (c !== 0x22 && c !== 0x27) {
        throw new Error(`Couldn't add ${file}: line ${urlLine}: unreadable URL`);
      }
      const value = readString(c, tokenLine);
      if (!isDataUrl(value)) {
        throw new Error(`Couldn't add ${file}: line ${urlLine}: external URL is not allowed`);
      }
      continue;
    }

    if (c === 0x22 || c === 0x27) {
      readString(c, tokenLine);
      continue;
    }

    if (c === 0x40) {
      // @keyword
      pos += 1;
      if (isIdentStart(css, pos)) {
        const name = readIdent().toLowerCase();
        if (name === "import") {
          throw new Error(`Couldn't add ${file}: line ${tokenLine}: @import is not allowed`);
        }
      }
      continue;
    }

    if (isIdentStart(css, pos)) {
      const name = readIdent();
      if (pos < len && css.charCodeAt(pos) === 0x28) {
        // Function or url()
        pos += 1;
        const lower = name.toLowerCase();
        if (BLOCKED_FUNCTIONS.has(lower)) {
          throw new Error(`Couldn't add ${file}: line ${tokenLine}: ${lower}() is not allowed`);
        }
        if (lower === "url") {
          // Peek past whitespace (not comments) per CSS Syntax Level 3.
          let peek = pos;
          while (peek < len && isWhitespace(css.charCodeAt(peek))) peek += 1;
          const next = css.charCodeAt(peek);
          if (next === 0x22 || next === 0x27) {
            pushBlock(")", tokenLine, tokenLine);
          } else {
            const url = readUnquotedUrl(tokenLine);
            if (!isDataUrl(url)) {
              throw new Error(
                `Couldn't add ${file}: line ${tokenLine}: external URL is not allowed`,
              );
            }
          }
        } else if (lower === "src") {
          pushBlock(")", tokenLine, tokenLine);
        } else {
          pushBlock(")", tokenLine, null);
        }
      }
      continue;
    }

    if (c === 0x28) {
      pos += 1;
      pushBlock(")", tokenLine, null);
      continue;
    }
    if (c === 0x5b) {
      pos += 1;
      pushBlock("]", tokenLine, null);
      continue;
    }
    if (c === 0x7b) {
      pos += 1;
      pushBlock("}", tokenLine, null);
      continue;
    }

    if (c === 0x29 || c === 0x5d || c === 0x7d) {
      const ch = css[pos]!;
      pos += 1;
      if (stack.length > 0 && stack[stack.length - 1]!.close === ch) {
        stack.pop();
      } else {
        throw new Error(`Couldn't add ${file}: line ${tokenLine}: invalid CSS`);
      }
      continue;
    }

    // Any other delimiter / number / hash / punctuation.
    pos += 1;
  }

  // If the file ended immediately after `url(` or `src(` awaiting a string,
  // cssparser's expect_string_cloned() fails with UnreadableUrl.
  for (const frame of stack) {
    if (frame.expectUrlStringLine !== null) {
      throw new Error(`Couldn't add ${file}: line ${frame.expectUrlStringLine}: unreadable URL`);
    }
  }
}

const PNG_SIG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array, start: number, end: number): number {
  let c = 0xffffffff;
  for (let i = start; i < end; i++) {
    c = CRC_TABLE[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChannels(colorType: number): number {
  switch (colorType) {
    case 0:
    case 3:
      return 1;
    case 2:
      return 3;
    case 4:
      return 2;
    case 6:
      return 4;
    default:
      return 0;
  }
}

function validPngBitDepth(colorType: number, bitDepth: number): boolean {
  switch (colorType) {
    case 0:
      return (
        bitDepth === 1 || bitDepth === 2 || bitDepth === 4 || bitDepth === 8 || bitDepth === 16
      );
    case 2:
    case 4:
    case 6:
      return bitDepth === 8 || bitDepth === 16;
    case 3:
      return bitDepth === 1 || bitDepth === 2 || bitDepth === 4 || bitDepth === 8;
    default:
      return false;
  }
}

const ADAM7_PASSES: ReadonlyArray<readonly [number, number, number, number]> = [
  [0, 0, 8, 8],
  [4, 0, 8, 8],
  [0, 4, 4, 8],
  [2, 0, 4, 4],
  [0, 2, 2, 4],
  [1, 0, 2, 2],
  [0, 1, 1, 2],
];

function pngPasses(
  width: number,
  height: number,
  interlace: number,
): ReadonlyArray<readonly [number, number]> {
  return interlace === 0
    ? [[width, height]]
    : ADAM7_PASSES.map(([x0, y0, dx, dy]) => [
        width > x0 ? Math.floor((width - 1 - x0) / dx) + 1 : 0,
        height > y0 ? Math.floor((height - 1 - y0) / dy) + 1 : 0,
      ]);
}

function expectedScanlineBytes(
  passes: ReadonlyArray<readonly [number, number]>,
  bitsPerPixel: number,
): number | null {
  let total = 0;
  for (const [passW, passH] of passes) {
    if (passW === 0 || passH === 0) continue;
    const rowBytes = Math.ceil((passW * bitsPerPixel) / 8);
    total += passH * (1 + rowBytes);
    if (!Number.isSafeInteger(total) || total > MAX_DECODED_PNG_BYTES) return null;
  }
  return total > 0 ? total : null;
}

function validateDecodedScanlines(
  raw: Uint8Array,
  passes: ReadonlyArray<readonly [number, number]>,
  bitsPerPixel: number,
): boolean {
  let offset = 0;
  for (const [passW, passH] of passes) {
    if (passW === 0 || passH === 0) continue;
    const rowBytes = Math.ceil((passW * bitsPerPixel) / 8);
    const passBytes = passH * (1 + rowBytes);
    if (offset + passBytes > raw.length) return false;
    for (let y = 0; y < passH; y++) {
      const filter = raw[offset + y * (1 + rowBytes)]!;
      if (filter > 4) return false;
    }
    offset += passBytes;
  }
  return offset === raw.length;
}

/** Structural, CRC, and zlib/scanline PNG validation (full pixel decode also runs in `cargo test`). */
export function isPng(bytes: Uint8Array): boolean {
  if (bytes.length < 33) return false;
  for (let i = 0; i < PNG_SIG.length; i++) {
    if (bytes[i] !== PNG_SIG[i]) return false;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 8;
  let chunkIndex = 0;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  let hasPlte = false;
  const idatChunks: Uint8Array[] = [];
  let hasIend = false;

  while (offset + 12 <= bytes.length) {
    const length = view.getUint32(offset, false);
    if (length > 0x7fffffff || offset + 12 + length > bytes.length) return false;
    const type = String.fromCharCode(
      bytes[offset + 4]!,
      bytes[offset + 5]!,
      bytes[offset + 6]!,
      bytes[offset + 7]!,
    );
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    const expectedCrc = view.getUint32(dataEnd, false);
    if (crc32(bytes, offset + 4, dataEnd) !== expectedCrc) return false;

    if (chunkIndex === 0) {
      if (type !== "IHDR" || length !== 13) return false;
      width = view.getUint32(dataStart, false);
      height = view.getUint32(dataStart + 4, false);
      bitDepth = bytes[dataStart + 8]!;
      colorType = bytes[dataStart + 9]!;
      const compression = bytes[dataStart + 10]!;
      const filter = bytes[dataStart + 11]!;
      interlace = bytes[dataStart + 12]!;
      if (
        width === 0 ||
        height === 0 ||
        !validPngBitDepth(colorType, bitDepth) ||
        compression !== 0 ||
        filter !== 0 ||
        (interlace !== 0 && interlace !== 1)
      ) {
        return false;
      }
    } else if (type === "PLTE") {
      if (length === 0 || length % 3 !== 0) return false;
      hasPlte = true;
    } else if (type === "IDAT") {
      idatChunks.push(bytes.subarray(dataStart, dataEnd));
    } else if (type === "IEND") {
      if (length !== 0) return false;
      hasIend = true;
      offset = dataEnd + 4;
      break;
    }

    offset = dataEnd + 4;
    chunkIndex += 1;
  }

  if (idatChunks.length === 0 || !hasIend || offset !== bytes.length) return false;
  if (colorType === 3 && !hasPlte) return false;

  const bitsPerPixel = pngChannels(colorType) * bitDepth;
  const passes = pngPasses(width, height, interlace);
  const expectedBytes = expectedScanlineBytes(passes, bitsPerPixel);
  if (expectedBytes === null) return false;
  try {
    const raw = inflateSync(Buffer.concat(idatChunks), { maxOutputLength: expectedBytes });
    return validateDecodedScanlines(raw, passes, bitsPerPixel);
  } catch {
    return false;
  }
}

export function sha256Hex(bytes: Uint8Array): string {
  const hasher = new Bun.CryptoHasher("sha256");
  hasher.update(bytes);
  return hasher.digest("hex");
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function checkEntry(entry: CatalogEntry): string | null {
  if (!isCatalogId(entry.id)) {
    return `"${entry.id}" is not a theme id: lowercase letters, digits and dashes, not a built-in theme's or a reserved Windows filename`;
  }
  if (!trimRust(entry.name)) return "no name";
  if (entry.css !== `${entry.id}.css`) return `css must be ${entry.id}.css`;
  if (!/^[0-9a-f]{64}$/.test(entry.sha256)) return "sha256 must be 64 lowercase hex digits";
  if (entry.bytes === 0 || entry.bytes > THEME_MAX_BYTES) {
    return "bytes must be between 1 and 2 MB";
  }
  if (entry.version === 0) return "versions start at 1";
  if (entry.colors && !entry.colors.every(isHexColor)) return "colors must be #rrggbb";
  for (const mode of ["light", "dark"] as const) {
    const file = entry.preview[mode];
    if (file !== null && file !== previewFile(entry.id, mode)) {
      return `the preview must be ${previewFile(entry.id, mode)}`;
    }
  }
  return null;
}

function entryFor(dir: string, id: string, old: CatalogEntry | undefined): CatalogEntry {
  const file = `${id}.css`;
  if (!isCatalogId(id)) {
    throw new Error(
      "an id is lowercase letters, digits and dashes, and not a built-in theme's or a reserved Windows filename",
    );
  }
  const bytes = new Uint8Array(readFileSync(join(dir, file)));
  let css: string;
  try {
    css = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new Error("not UTF-8 text");
  }
  const header = parseHeader(css, file);
  checkCss(css, file, bytes.byteLength);

  const previewFor = (mode: ThemeMode): string | null => {
    const rel = previewFile(id, mode);
    return isFile(join(dir, rel)) ? rel : null;
  };

  return {
    id,
    name: header.name,
    author: header.author,
    credit: old?.credit ?? null,
    description: old?.description ?? "",
    mode: header.mode,
    translucent: header.translucent,
    version: old?.version ?? 1,
    hooks: old?.hooks ?? THEME_HOOKS_VERSION,
    css: file,
    sha256: sha256Hex(bytes),
    bytes: bytes.byteLength,
    colors: header.preview,
    preview: {
      light: previewFor("light"),
      dark: previewFor("dark"),
    },
  };
}

function entryProblems(dir: string, entry: CatalogEntry): string[] {
  const id = entry.id;
  const problems: string[] = [];
  const checkErr = checkEntry(entry);
  if (checkErr) problems.push(`${id}: ${checkErr}`);
  if (!trimRust(entry.description)) {
    problems.push(`${id}: write its description in themes/index.json`);
  }
  if (entry.hooks > THEME_HOOKS_VERSION) {
    problems.push(
      `${id}: needs hooks ${entry.hooks}, but this Chatpane has ${THEME_HOOKS_VERSION}`,
    );
  }
  for (const mode of ["light", "dark"] as const) {
    const hasMode = entry.mode === null || entry.mode === mode;
    const file = entry.preview[mode];
    if (file === null) {
      if (hasMode) problems.push(`${id}: add ${previewFile(id, mode)}`);
      continue;
    }
    if (!hasMode) {
      problems.push(`${file}: ${id} has no such mode`);
    }
    try {
      const png = new Uint8Array(readFileSync(join(dir, file)));
      if (png.byteLength > PREVIEW_MAX_BYTES) {
        problems.push(`${file}: larger than 1 MB`);
      } else if (!isPng(png)) {
        problems.push(`${file}: not a PNG`);
      }
    } catch (error) {
      problems.push(`${file}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return problems;
}

/** Rebuild the catalog index from `dir`, preserving author-maintained fields from `committed`. */
export function buildIndex(
  dir: string,
  committed: CatalogIndex,
): { index: CatalogIndex; problems: string[] } {
  const problems: string[] = [];
  const files = readdirSync(dir)
    .filter((name) => name.endsWith(".css"))
    .map((name) => name.slice(0, -".css".length))
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  const fileSet = new Set(files);
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const entry of committed.themes) {
    if (fileSet.has(entry.id) && !seen.has(entry.id)) {
      ids.push(entry.id);
      seen.add(entry.id);
    }
  }
  for (const id of files) {
    if (!seen.has(id)) {
      ids.push(id);
      seen.add(id);
    }
  }

  const themes: CatalogEntry[] = [];
  for (const id of ids) {
    const old = committed.themes.find((entry) => entry.id === id);
    try {
      const entry = entryFor(dir, id, old);
      problems.push(...entryProblems(dir, entry));
      themes.push(entry);
    } catch (error) {
      problems.push(`${id}.css: ${error instanceof Error ? error.message : String(error)}`);
      if (old) themes.push(old);
    }
  }

  const previewsDir = join(dir, "previews");
  if (existsSync(previewsDir)) {
    for (const file of readdirSync(previewsDir).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))) {
      const name = `previews/${file}`;
      const used = themes.some(
        (entry) => entry.preview.light === name || entry.preview.dark === name,
      );
      if (!used) problems.push(`${name} belongs to no theme`);
    }
  }

  return {
    index: {
      version: INDEX_FORMAT,
      themes,
    },
    problems,
  };
}

export function formatIndex(index: CatalogIndex): string {
  return `${JSON.stringify(index, null, 2)}\n`;
}

if (import.meta.main) {
  const checkOnly = process.argv.includes("--check");
  const themesDir = join(import.meta.dir, "../../themes");
  const indexPath = join(themesDir, "index.json");
  const text = readFileSync(indexPath, "utf8").replaceAll("\r\n", "\n");
  const committed = parseCommittedIndex(JSON.parse(text));
  const { index, problems } = buildIndex(themesDir, committed);
  const rebuilt = formatIndex(index);

  if (!checkOnly) {
    writeFileSync(indexPath, rebuilt);
  }
  if (problems.length > 0) {
    const prefix = checkOnly ? "" : "themes/index.json is written; ";
    console.error(`${prefix}the theme catalog needs:\n${problems.join("\n")}`);
    process.exit(1);
  }
  if (checkOnly && text !== rebuilt) {
    console.error("themes/index.json is out of date; run bun run build:themes");
    process.exit(1);
  }
  console.log(
    checkOnly
      ? `themes/index.json matches all ${index.themes.length} themes.`
      : `Updated themes/index.json (${index.themes.length} themes).`,
  );
}
