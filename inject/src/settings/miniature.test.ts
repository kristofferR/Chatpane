import { expect, test } from "bun:test";
import { miniColors } from "./miniature";
import type { PaletteColors, ThemeInfo } from "./native-types";

const none: PaletteColors = {
  wash: null,
  page: null,
  chat: null,
  field: null,
  hover: null,
  line: null,
  text: null,
  text2: null,
  brand: null,
  brandSoft: null,
  out: null,
  outText: null,
  in: null,
  inText: null,
};

function theme(fields: Partial<ThemeInfo>): ThemeInfo {
  return {
    id: "fixture",
    name: "Fixture",
    author: null,
    mode: null,
    preview: null,
    translucent: false,
    source: { kind: "imported", from: null },
    downloaded: true,
    available: true,
    description: null,
    bytes: null,
    palette: null,
    ...fields,
  };
}

test("palette tokens win, per mode", () => {
  const palette = {
    light: { ...none, page: "#fafafa", text: "#111111" },
    dark: { ...none, page: "#101010", out: "#ff8800" },
  };
  const fixture = theme({
    palette,
    preview: ["#000000", "#222222", "#333333", "#444444", "#555555"],
  });
  expect(miniColors(fixture, false, "").page).toBe("#fafafa");
  expect(miniColors(fixture, false, "").text).toBe("#111111");
  const dark = miniColors(fixture, true, "");
  expect(dark.page).toBe("#101010");
  expect(dark.out).toBe("#ff8800");
  // Unset tokens fall back to the header's colors.
  expect(dark.wash).toBe("#000000");
});

test("header colors get readable text", () => {
  const colors = miniColors(
    theme({ preview: ["#000000", "#0b0b0b", "#111111", "#f5f5f5", "#202020"] }),
    false,
    "",
  );
  expect(colors.page).toBe("#0b0b0b");
  expect(colors.text).toBe("#e2e5e9");
  expect(colors.outText).toBe("#000000");
  expect(colors.inText).toBe("#e2e5e9");
  // Hex with alpha and rgb() are read too.
  const palette = { light: { ...none, page: "#fafafaff", in: "rgb(20, 20, 20)" }, dark: none };
  expect(miniColors(theme({ palette }), false, "").text).toBe("#080809");
  expect(miniColors(theme({ palette }), false, "").inText).toBe("#e2e5e9");
  // Percentages, and a see-through page read over the wash below it.
  const white = { ...none, page: "rgb(100%, 100%, 100%)" };
  expect(miniColors(theme({ palette: { light: none, dark: white } }), true, "").text).toBe(
    "#080809",
  );
  const clear = { ...none, wash: "#ffffff", page: "#00000000" };
  expect(miniColors(theme({ palette: { light: none, dark: clear } }), true, "").text).toBe(
    "#080809",
  );
  // Bubbles over a see-through chat over the wash; channels clamp as in CSS.
  const layered = { ...none, wash: "#ffffff", chat: "#00000000", in: "#00000000" };
  expect(miniColors(theme({ palette: { light: none, dark: layered } }), true, "").inText).toBe(
    "#080809",
  );
  const bright = { ...none, wash: "#000000", page: "rgb(300 300 300 / 40%)" };
  expect(miniColors(theme({ palette: { light: bright, dark: bright } }), true, "").text).toBe(
    "#e2e5e9",
  );
});

test("a dark-only theme shows dark, and the accent recolors your messages", () => {
  const palette = { light: { ...none, page: "#ffffff" }, dark: { ...none, page: "#000000" } };
  const colors = miniColors(theme({ mode: "dark", palette }), false, "#f5c400");
  expect(colors.page).toBe("#000000");
  expect(colors.out).toBe("#f5c400");
  expect(colors.outText).toBe("#000000");
  expect(miniColors(theme({ id: "default" }), true, "").page).toBe("#242526");
});
