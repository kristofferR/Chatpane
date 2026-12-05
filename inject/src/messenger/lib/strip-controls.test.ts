import { describe, expect, test } from "bun:test";
import { stripControlRects } from "./strip-controls";

type Fake = {
  getBoundingClientRect(): {
    left: number;
    right: number;
    top: number;
    bottom: number;
    width: number;
    height: number;
  };
  contains(other: Fake | null): boolean;
};

function control(left: number, top: number, width: number, height: number): Fake {
  const self: Fake = {
    getBoundingClientRect: () => ({
      left,
      top,
      width,
      height,
      right: left + width,
      bottom: top + height,
    }),
    contains: (other) => other === self,
  };
  return self;
}

describe("stripControlRects", () => {
  const button = control(380, 11, 34, 34);
  const below = control(20, 40, 30, 30);

  test("keeps the part of a shown control inside the strip", () => {
    expect(stripControlRects([button, below], 28, 1000, () => button)).toEqual([[380, 11, 34, 17]]);
  });

  test("skips a control something else covers there", () => {
    expect(stripControlRects([button], 28, 1000, () => below)).toEqual([]);
  });

  test("keeps only the part a clip leaves showing", () => {
    const clipped = control(100, 0, 100, 20);
    // A list whose edge at x=175 clips the control, and a cover over its last rows.
    const topmost = (x: number, y: number) => (x < 175 && y < 16 ? clipped : null);
    expect(stripControlRects([clipped], 28, 1000, topmost)).toEqual([[100, 0, 75, 16]]);
  });

  test("clips to the page and skips what is out of sight", () => {
    const wide = control(-10, -5, 2000, 20);
    const above = control(0, -40, 50, 30);
    expect(stripControlRects([wide, above], 28, 1000, (_x, y) => (y >= 0 ? wide : null))).toEqual([
      [0, 0, 1000, 15],
    ]);
  });
});
