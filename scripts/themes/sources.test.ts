import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { builtThemes } from "./sources";

test("catalog themes built from sources match them", () => {
  const stale = [...builtThemes()]
    .filter(([path, css]) => readFileSync(path, "utf8") !== css)
    .map(([path]) => `${basename(path)} is out of date: run bun run build:theme-sources`);
  expect(stale).toEqual([]);
});
