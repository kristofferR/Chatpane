import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  buildIndex,
  type CatalogIndex,
  checkCss,
  formatIndex,
  INDEX_FORMAT,
  isCatalogId,
  isPng,
  parseCommittedIndex,
  parseHeader,
  sha256Hex,
  THEME_HOOKS_VERSION,
} from "./index";

const PNG = new Uint8Array(readFileSync(join(import.meta.dir, "../../src-tauri/icons/32x32.png")));
const THEME = `/* Chatpane theme
   name: Fjord
   author: ingrid
   mode: dark
   translucent: yes
   preview: #242933 #2e3440 #2e3440 #5e81ac #3b4252
*/
:root { --chatpane-out: #5e81ac; }
`;

const tempDirs: string[] = [];

function tempCatalog(): string {
  const dir = mkdtempSync(join(tmpdir(), "chatpane-theme-index-"));
  mkdirSync(join(dir, "previews"));
  tempDirs.push(dir);
  return dir;
}

function emptyIndex(): CatalogIndex {
  return { version: INDEX_FORMAT, themes: [] };
}

function crc32(bytes: Uint8Array, start: number, end: number): number {
  let c = 0xffffffff;
  for (let i = start; i < end; i++) {
    c ^= bytes[i]!;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("buildIndex", () => {
  test("matches the committed themes/index.json byte for byte", () => {
    const dir = join(import.meta.dir, "../../themes");
    const committedText = readFileSync(join(dir, "index.json"), "utf8").replaceAll("\r\n", "\n");
    const committed = parseCommittedIndex(JSON.parse(committedText));
    const { index, problems } = buildIndex(dir, committed);

    expect(problems).toEqual([]);
    expect(formatIndex(index)).toBe(committedText);
  });

  test("builds entries for new themes and preserves author-maintained fields", () => {
    const dir = tempCatalog();
    writeFileSync(join(dir, "fjord.css"), THEME);
    writeFileSync(join(dir, "previews", "fjord-dark.png"), PNG);

    const { index, problems } = buildIndex(dir, emptyIndex());
    const entry = index.themes[0]!;
    expect(entry.name).toBe("Fjord");
    expect(entry.author).toBe("ingrid");
    expect(entry.mode).toBe("dark");
    expect(entry.translucent).toBe(true);
    expect(entry.version).toBe(1);
    expect(entry.hooks).toBe(THEME_HOOKS_VERSION);
    expect(entry.sha256).toBe(sha256Hex(new TextEncoder().encode(THEME)));
    expect(entry.bytes).toBe(Buffer.byteLength(THEME, "utf8"));
    expect(entry.colors?.[3]).toBe("#5e81ac");
    expect(entry.preview).toEqual({ light: null, dark: "previews/fjord-dark.png" });
    expect(problems).toEqual(["fjord: write its description in themes/index.json"]);

    const committed: CatalogIndex = {
      version: INDEX_FORMAT,
      themes: [{ ...entry, description: "Nordic blues", credit: "Custom", version: 3 }],
    };
    const rebuilt = buildIndex(dir, committed);
    expect(rebuilt.problems).toEqual([]);
    expect(rebuilt.index).toEqual(committed);
  });

  test("rejects disallowed CSS, invalid ids, stray previews, and corrupt PNGs", () => {
    const dir = tempCatalog();
    writeFileSync(
      join(dir, "leaky.css"),
      `${THEME}a { background: url(https://example.com/x.png); }`,
    );
    writeFileSync(join(dir, "graphite.css"), THEME);
    writeFileSync(join(dir, "fjord.css"), THEME);
    // Header-only PNG is not a valid PNG; wrong mode for dark-only theme; stray preview.
    writeFileSync(
      join(dir, "previews", "fjord-light.png"),
      new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    );
    writeFileSync(join(dir, "previews", "gone-dark.png"), PNG);

    const first = buildIndex(dir, emptyIndex());
    const committed: CatalogIndex = {
      version: INDEX_FORMAT,
      themes: first.index.themes.map((e) => ({
        ...e,
        description: "x",
        hooks: THEME_HOOKS_VERSION + 1,
      })),
    };
    const { problems } = buildIndex(dir, committed);
    const has = (needle: string) => problems.some((p) => p.includes(needle));
    expect(has("leaky.css: Couldn't add leaky.css: line 9")).toBe(true);
    expect(has("graphite.css: an id is")).toBe(true);
    expect(has("previews/fjord-light.png: fjord has no such mode")).toBe(true);
    expect(has("fjord: add previews/fjord-dark.png")).toBe(true);
    expect(has("previews/gone-dark.png belongs to no theme")).toBe(true);
    expect(has("fjord: needs hooks")).toBe(true);
    expect(has("previews/fjord-light.png: not a PNG")).toBe(true);
  });
});

describe("theme validation rules", () => {
  test("rejects Windows reserved ids and built-in ids", () => {
    for (const id of ["con", "prn", "aux", "nul", "com1", "com9", "lpt1", "lpt9", "warm"]) {
      expect(isCatalogId(id)).toBe(false);
    }
    for (const id of ["aux-dark", "com10", "lpt0", "fjord"]) {
      expect(isCatalogId(id)).toBe(true);
    }
  });

  test("catches CSS escape tricks, U+FEFF in data URLs, @import, blocked functions, and deep nesting", () => {
    expect(() => checkCss('@import "a.css";', "t.css")).toThrow(/@import/);
    expect(() => checkCss("@\\69 mport 'a.css';", "t.css")).toThrow(/@import/);
    expect(() => checkCss("a { background: \\75 rl(https://evil.test/a); }", "t.css")).toThrow(
      /external URL/,
    );
    expect(() => checkCss('a { background: src("https://evil.test/a"); }', "t.css")).toThrow(
      /external URL/,
    );
    // Rust's str::trim_start() does not treat U+FEFF as whitespace, so it rejects this.
    expect(() => checkCss('a { background: url("\\FEFF data:,x"); }', "t.css")).toThrow(
      /external URL/,
    );
    expect(() =>
      checkCss("a { background: image-set(url(data:image/png;base64,AA)); }", "t.css"),
    ).toThrow(/image-set\(\)/);
    expect(() => checkCss(`${"(".repeat(65)}${")".repeat(65)}`, "t.css")).toThrow(/too deep/);
    expect(() =>
      checkCss('a { background: url("data:image/png;base64,AA=="); }', "t.css"),
    ).not.toThrow();
    expect(() =>
      checkCss("a { background: url(data:image/png;base64,AA==); }", "t.css"),
    ).not.toThrow();
  });

  test("validates committed index author-maintained field types", () => {
    const validEntry = {
      id: "fjord",
      name: "Fjord",
      author: null,
      credit: null,
      description: "Nordic blues",
      mode: "dark",
      translucent: false,
      version: 1,
      hooks: 1,
      css: "fjord.css",
      sha256: "0".repeat(64),
      bytes: 10,
      colors: null,
      preview: { light: null, dark: "previews/fjord-dark.png" },
    };

    expect(() => parseCommittedIndex({ version: 1, themes: [validEntry] })).not.toThrow();
    expect(() =>
      parseCommittedIndex({ version: 1, themes: [{ ...validEntry, version: "2" }] }),
    ).toThrow(/version must be a non-negative 32-bit integer/);
    expect(() =>
      parseCommittedIndex({ version: 1, themes: [{ ...validEntry, hooks: -1 }] }),
    ).toThrow(/hooks must be a non-negative 32-bit integer/);
    expect(() =>
      parseCommittedIndex({ version: 1, themes: [{ ...validEntry, credit: 123 }] }),
    ).toThrow(/credit must be a string or null/);
  });

  test("validates headers and PNG decoding (including corrupted IDAT with valid CRC)", () => {
    expect(parseHeader(THEME, "fjord.css").name).toBe("Fjord");
    expect(() => parseHeader("/* not a header */\n:root {}", "x.css")).toThrow(/header/);
    expect(isPng(PNG)).toBe(true);

    const badCrc = new Uint8Array(PNG);
    badCrc[badCrc.length - 1]! ^= 0xff;
    expect(isPng(badCrc)).toBe(false);

    // Zero IDAT payload and recompute a valid CRC: zlib decode must still reject it.
    const badIdat = new Uint8Array(PNG);
    const view = new DataView(badIdat.buffer);
    let offset = 8;
    while (offset + 12 <= badIdat.length) {
      const length = view.getUint32(offset, false);
      const type = String.fromCharCode(
        badIdat[offset + 4]!,
        badIdat[offset + 5]!,
        badIdat[offset + 6]!,
        badIdat[offset + 7]!,
      );
      if (type === "IDAT") {
        badIdat.fill(0, offset + 8, offset + 8 + length);
        view.setUint32(offset + 8 + length, crc32(badIdat, offset + 4, offset + 8 + length), false);
        break;
      }
      offset += 12 + length;
    }
    expect(isPng(badIdat)).toBe(false);
  });
});
