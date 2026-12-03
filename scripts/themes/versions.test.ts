import { expect, test } from "bun:test";
import { versionProblems } from "./versions";

const index = (...themes: [string, number, string][]) => ({
  themes: themes.map(([id, version, sha256]) => ({ id, version, sha256 })),
});

test("a changed theme needs a higher version", () => {
  const before = index(["fjord", 2, "aaa"], ["sand", 1, "bbb"]);
  expect(versionProblems(before, index(["fjord", 3, "ccc"], ["sand", 1, "bbb"]))).toEqual([]);
  expect(versionProblems(before, index(["fjord", 2, "ccc"]))).toEqual([
    "fjord: its CSS changed, so raise its version above 2",
  ]);
  expect(versionProblems(before, index(["fjord", 1, "aaa"]))).toEqual([
    "fjord: version went down from 2 to 1",
  ]);
});

test("new and removed themes need nothing", () => {
  expect(versionProblems(index(["gone", 4, "aaa"]), index(["new", 1, "bbb"]))).toEqual([]);
});
