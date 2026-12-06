import { expect, test } from "bun:test";
import { timeOfDayFormat } from "./i18n";

const afternoon = new Date(2026, 11, 3, 14, 32).getTime();
const morning = new Date(2026, 11, 3, 9, 5).getTime();
// Intl puts a narrow no-break space before AM/PM in some engines.
const plain = (text: string) => text.replace(/\s/g, " ");

test("times of day follow the locale's clock unless the OS chose one", () => {
  expect(plain(timeOfDayFormat("en-US").format(afternoon))).toBe("2:32 PM");
  expect(timeOfDayFormat("nb-NO").format(morning)).toBe("09:05");
  // English with Norwegian time settings (LANG=en_US, LC_TIME=nb_NO).
  expect(timeOfDayFormat("en-US", "h23").format(morning)).toBe("09:05");
  expect(timeOfDayFormat("en-US", "h23").format(afternoon)).toBe("14:32");
  expect(plain(timeOfDayFormat("en-GB", "h12").format(morning)).toLowerCase()).toBe("9:05 am");
});
