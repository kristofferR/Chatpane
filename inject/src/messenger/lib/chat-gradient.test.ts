import { describe, expect, test } from "bun:test";
import {
  chatGradientCss,
  collectBubbleClasses,
  collectOverflowHiddenClasses,
  type RuleLike,
} from "./chat-gradient";

const rule = (selectorText: string, props: Record<string, string>): RuleLike => ({
  selectorText,
  style: { getPropertyValue: (name) => props[name] ?? "" },
});

describe("collectBubbleClasses", () => {
  test("finds single-class rules colored with the outgoing bubble color, nested ones too", () => {
    const found = new Set<string>();
    collectBubbleClasses(
      [
        rule(".x1abc", {
          "background-color": "var(--chat-outgoing-message-bubble-background-color)",
        }),
        rule(".x2def", {
          "background-color": "var( --chat-outgoing-message-bubble-background-color , #0866ff )",
        }),
        {
          cssRules: [
            rule(".x3ghi", {
              "background-color": "var(--chat-outgoing-message-bubble-background-color)",
            }),
          ],
        },
      ],
      found,
    );
    expect([...found]).toEqual([".x1abc", ".x2def", ".x3ghi"]);
  });

  test("ignores other colors, other variables and compound selectors", () => {
    const found = new Set<string>();
    collectBubbleClasses(
      [
        rule(".x1", {
          "background-color": "var(--chat-incoming-message-bubble-background-color)",
        }),
        rule(".x2", {
          "background-color": "var(--chat-outgoing-message-bubble-background-color-hover)",
        }),
        rule(".x3:hover", {
          "background-color": "var(--chat-outgoing-message-bubble-background-color)",
        }),
        rule(".x4 .x5", {
          "background-color": "var(--chat-outgoing-message-bubble-background-color)",
        }),
        rule(".x6", { "background-color": "#0866ff" }),
      ],
      found,
    );
    expect(found.size).toBe(0);
  });
});

describe("collectOverflowHiddenClasses", () => {
  test("finds single-class overflow-x/y hidden rules per axis and ignores compound selectors", () => {
    const found = { x: new Set<string>(), y: new Set<string>() };
    collectOverflowHiddenClasses(
      [
        rule(".xox", { "overflow-x": "hidden" }),
        rule(".xoy", { "overflow-y": "hidden" }),
        rule(".xboth", { "overflow-x": "hidden", "overflow-y": "hidden" }),
        rule(".xauto", { "overflow-y": "auto" }),
        rule(".xcomp .child", { "overflow-y": "hidden" }),
        { cssRules: [rule(".xnested", { "overflow-x": "hidden" })] },
      ],
      found,
    );
    expect([...found.x]).toEqual([".xox", ".xboth", ".xnested"]);
    expect([...found.y]).toEqual([".xoy", ".xboth"]);
  });
});

describe("chatGradientCss", () => {
  test("moves the gradient onto the bubbles using view() positioning and off the box", () => {
    const css = chatGradientCss([".x1abc", ".x2def"], [".xox"], [".xoy"]);
    expect(css).toContain(":is(.x1abc, .x2def)");
    expect(css).toContain("background-image: var(--chat-outgoing-message-background-gradient)");
    expect(css).toContain("background-size: 100% var(--chatpane-grad-h, 100vh)");
    // Fallback position must stay non-!important so @keyframes can animate it.
    expect(css).toContain("background-position: 0% 50%;");
    expect(css).toContain("@supports (animation-timeline: view())");
    expect(css).toContain("background-position: 0 calc(-1 * var(--chatpane-grad-h, 100vh));");
    expect(css).toContain("background-position: 0 var(--chatpane-grad-h, 100vh);");
    expect(css).toContain("animation-timeline: view() !important;");
    expect(css).toContain(
      "animation-range: cover 0px cover calc(2 * var(--chatpane-grad-h, 100vh)) !important;",
    );
    expect(css).toContain(
      ":is(.xox):is(.xoy):has(:is(.x1abc, .x2def)) {\n    overflow: clip !important;",
    );
    // background-attachment: fixed disables GPU-composited scrolling in WebKit and Blink.
    expect(css).not.toContain("background-attachment");
    // The box rule must carry no specificity, so themes that paint it win.
    expect(css).toMatch(/^:where\(.*\) \{\n {2}background-image: none !important;/m);
  });

  test("omits the clip rule when only one axis has hidden classes", () => {
    expect(chatGradientCss([".x1abc"], [".xox"], [])).not.toContain("overflow: clip");
    expect(chatGradientCss([".x1abc"], [], [".xoy"])).not.toContain("overflow: clip");
  });

  test("nothing without bubble classes, so the box keeps its gradient", () => {
    expect(chatGradientCss([])).toBe("");
  });
});
