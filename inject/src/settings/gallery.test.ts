import { expect, test } from "bun:test";
import { browse, yourThemes } from "./gallery";
import type { ThemeInfo } from "./native-types";

const catalog = { kind: "catalog", id: "chatpane", name: "Chatpane", added: false } as const;
const added = { kind: "catalog", id: "aiko", name: "aiko/themes", added: true } as const;

function theme(id: string, fields: Partial<ThemeInfo> = {}): ThemeInfo {
  return {
    id,
    name: id,
    author: null,
    mode: null,
    preview: null,
    translucent: false,
    source: catalog,
    downloaded: false,
    available: true,
    description: null,
    bytes: null,
    palette: null,
    ...fields,
  };
}

const themes = [
  theme("default", { name: "Default", source: { kind: "builtIn" }, downloaded: true }),
  theme("warm", { name: "Warm", source: { kind: "builtIn" }, downloaded: true }),
  theme("mine", { name: "Mine", source: { kind: "imported", from: null }, downloaded: true }),
  theme("linked", {
    name: "Linked",
    source: { kind: "imported", from: "aiko/x" },
    downloaded: true,
  }),
  theme("aiko:dune", { name: "Dune", source: added, downloaded: true }),
  theme("aiko:moss", { name: "Moss", source: added }),
  theme("chatpane:teams", { name: "Teams", author: "toanbku", downloaded: true }),
  theme("chatpane:amber", { name: "Terminal Amber", mode: "dark", downloaded: true }),
  theme("chatpane:fjord", { name: "Fjörd", description: "Cool blues", translucent: true }),
  theme("chatpane:ember", { name: "Ember", author: "tomasz", mode: "dark" }),
];

test("the tab lists built-ins, downloaded catalog themes, then imported and third-party ones", () => {
  expect(yourThemes(themes, "en").map((theme) => theme.id)).toEqual([
    "default",
    "warm",
    "chatpane:teams",
    "chatpane:amber",
    "aiko:dune",
    "linked",
    "mine",
  ]);
});

test("the sheet searches, counts each filter and sorts", () => {
  const all = { query: "", sort: "catalog", filter: "all", source: "chatpane" } as const;
  const shown = (state: Parameters<typeof browse>[1]) =>
    browse(themes, state, "en").shown.map((theme) => theme.name);
  expect(browse(themes, all, "en").total).toBe(4);
  expect(browse(themes, all, "en").counts).toEqual({
    all: 4,
    both: 2,
    dark: 2,
    translucent: 1,
    downloaded: 2,
  });
  expect(shown(all)).toEqual(["Teams", "Terminal Amber", "Fjörd", "Ember"]);
  expect(shown({ ...all, sort: "newest" })).toEqual(["Ember", "Fjörd", "Terminal Amber", "Teams"]);
  expect(shown({ ...all, sort: "name" })).toEqual(["Ember", "Fjörd", "Teams", "Terminal Amber"]);
  expect(shown({ ...all, filter: "dark" })).toEqual(["Terminal Amber", "Ember"]);
  // Name, author and description, without case or accents.
  expect(shown({ ...all, query: "FJORD" })).toEqual(["Fjörd"]);
  expect(shown({ ...all, query: "tomasz" })).toEqual(["Ember"]);
  expect(shown({ ...all, query: "cool blue" })).toEqual(["Fjörd"]);
  const searched = browse(themes, { ...all, query: "te" }, "en");
  expect(searched.counts.all).toBe(2);
  expect(searched.total).toBe(4);
  // Every source, or one.
  expect(browse(themes, { ...all, source: "" }, "en").total).toBe(6);
  expect(shown({ ...all, source: "aiko" })).toEqual(["Dune", "Moss"]);
});
