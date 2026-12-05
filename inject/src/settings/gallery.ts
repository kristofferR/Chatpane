// Which themes the gallery shows, and in what order: your themes in the
// Appearance tab, the catalog in the Browse sheet (index.ts draws both).
import type { ThemeInfo } from "./native-types";

export type Sort = "catalog" | "newest" | "name";
export type Filter = "all" | "both" | "dark" | "translucent" | "downloaded";

/** What the Browse sheet is showing. */
export interface BrowseState {
  query: string;
  sort: Sort;
  filter: Filter;
}

const FILTERS: Record<Filter, (theme: ThemeInfo) => boolean> = {
  all: () => true,
  both: (theme) => !theme.mode,
  dark: (theme) => theme.mode === "dark",
  translucent: (theme) => theme.translucent,
  downloaded: (theme) => theme.downloaded,
};

export const FILTER_ORDER = Object.keys(FILTERS) as Filter[];

const isCatalog = (theme: ThemeInfo) => theme.source.kind === "catalog";

/** Themes from a catalog, in catalog order. */
export function catalogThemes(themes: readonly ThemeInfo[]): ThemeInfo[] {
  return themes.filter(isCatalog);
}

/**
 * The Appearance tab's themes: built-ins, then downloaded catalog themes,
 * then imported ones. Each group but the built-ins is by name.
 */
export function yourThemes(themes: readonly ThemeInfo[], locale: string): ThemeInfo[] {
  const byName = new Intl.Collator(locale).compare;
  const sorted = (list: ThemeInfo[]) => list.sort((a, b) => byName(a.name, b.name));
  return [
    ...themes.filter((theme) => theme.source.kind === "builtIn"),
    ...sorted(themes.filter((theme) => isCatalog(theme) && theme.downloaded)),
    ...sorted(themes.filter((theme) => theme.source.kind === "imported")),
  ];
}

// Case- and accent-insensitive.
const fold = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLocaleLowerCase();

function matches(theme: ThemeInfo, query: string) {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const haystack = fold([theme.name, theme.author ?? "", theme.description ?? ""].join("\n"));
  return words.every((word) => haystack.includes(word));
}

/**
 * The Browse sheet's cards, and each filter's count among the themes the
 * search matches. "Newest" is the catalog's order reversed: catalogs add
 * new themes at the end.
 */
export function browse(themes: readonly ThemeInfo[], state: BrowseState, locale: string) {
  const all = catalogThemes(themes);
  const found = all.filter((theme) => matches(theme, state.query));
  const counts = Object.fromEntries(
    FILTER_ORDER.map((filter) => [filter, found.filter(FILTERS[filter]).length]),
  ) as Record<Filter, number>;
  const shown = found.filter(FILTERS[state.filter]);
  if (state.sort === "newest") shown.reverse();
  else if (state.sort === "name") {
    const byName = new Intl.Collator(locale).compare;
    shown.sort((a, b) => byName(a.name, b.name));
  }
  return { total: all.length, counts, shown };
}
