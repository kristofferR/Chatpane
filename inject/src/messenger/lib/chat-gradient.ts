/** The chat-theme gradient Messenger declares on a chat's color host. */
export const GRADIENT_VAR = "--chat-outgoing-message-background-gradient";

/** Scrollport height tracked by `initChatGradient` so `view()` pixel offsets
 * align seamlessly across adjacent bubbles of any height. */
export const GRADIENT_HEIGHT_VAR = "--chatpane-grad-h";

const BUBBLE_COLOUR = /^var\(--chat-outgoing-message-bubble-background-color[,)]/;
const SINGLE_CLASS = /^\.[\w-]+$/;

/** The parts of a CSS rule this reads. */
export interface RuleLike {
  selectorText?: string;
  style?: { getPropertyValue(name: string): string };
  cssRules?: ArrayLike<unknown>;
}

/**
 * Add the selectors of Messenger's atomic classes that color your bubbles
 * with the chat's outgoing color (`.x… { background-color:
 * var(--chat-outgoing-message-bubble-background-color) }`) to `into`. Grouping
 * rules (media, supports) are searched too.
 */
export function collectBubbleClasses(rules: ArrayLike<unknown>, into: Set<string>): void {
  for (let index = 0; index < rules.length; index++) {
    // A CSSRule; style and grouping rules carry these properties.
    const rule = rules[index] as RuleLike | undefined;
    if (!rule) continue;
    if (rule.cssRules && !rule.selectorText) {
      collectBubbleClasses(rule.cssRules, into);
      continue;
    }
    const selector = rule.selectorText ?? "";
    if (!SINGLE_CLASS.test(selector)) continue;
    const colour = rule.style?.getPropertyValue("background-color").replace(/\s/g, "") ?? "";
    if (BUBBLE_COLOUR.test(colour)) into.add(selector);
  }
}

/** Messenger's single-class atomic rules declaring hidden overflow per axis. */
export interface OverflowHiddenClasses {
  readonly x: Set<string>;
  readonly y: Set<string>;
}

/**
 * Add Messenger's single-class atomic rules that declare `overflow-x: hidden`
 * or `overflow-y: hidden` to `into` per axis. Messenger wraps each outgoing
 * bubble in an `overflow-x: hidden; overflow-y: hidden` container, which per
 * CSS Overflow creates a scroll container and traps `animation-timeline:
 * view()`. Requiring hidden classes on both axes before switching outgoing
 * bubble ancestors to `overflow: clip` unblocks `view()` while leaving
 * non-bubble elements and single-axis `overflow-x: hidden` vertical scrollers
 * (whose `overflow-y: visible` computes to `auto`) untouched.
 */
export function collectOverflowHiddenClasses(
  rules: ArrayLike<unknown>,
  into: OverflowHiddenClasses,
): void {
  for (let index = 0; index < rules.length; index++) {
    const rule = rules[index] as RuleLike | undefined;
    if (!rule) continue;
    if (rule.cssRules && !rule.selectorText) {
      collectOverflowHiddenClasses(rule.cssRules, into);
      continue;
    }
    const selector = rule.selectorText ?? "";
    if (!SINGLE_CLASS.test(selector)) continue;
    if (rule.style?.getPropertyValue("overflow-x").trim() === "hidden") into.x.add(selector);
    if (rule.style?.getPropertyValue("overflow-y").trim() === "hidden") into.y.add(selector);
  }
}

/**
 * Bubbles carrying those classes paint the chat's gradient themselves, sized
 * to the chat scrollport height (`--chatpane-grad-h`, falling back to `100vh`)
 * and positioned with pixel offsets via `animation-timeline: view()` over
 * `cover 0px cover calc(2 * <H>)`. Measuring both endpoints from `cover 0px`
 * keeps the 2H travel distance independent of bubble height (even for bubbles
 * taller than the scrollport), so at vertical offset `y` from the scrollport
 * top each bubble gets `background-position-y: -y` and adjacent bubbles of any
 * height sample one continuous scrollport-locked gradient without
 * `background-attachment: fixed` (which disables composited scrolling in
 * WebKit and Blink). On engines without `view()`, bubbles render a smooth
 * centered slice (`0% 50%`). The fallback `background-position` must stay
 * non-`!important` so the `@keyframes` animation wins per CSS Cascade. The box
 * goes without its gradient so fast scrolls never flash behind unpainted rows;
 * the box rule carries no specificity, so a theme that paints the box still
 * wins.
 */
export function chatGradientCss(
  bubbleClasses: readonly string[],
  overflowHiddenX: readonly string[] = [],
  overflowHiddenY: readonly string[] = [],
): string {
  if (!bubbleClasses.length) return "";
  const chat = `html[data-chatpane-chats] [role="main"] [style*="${GRADIENT_VAR}"]`;
  const bubbleSelector = `:is(${bubbleClasses.join(", ")})`;
  const bubbles = `${chat} ${bubbleSelector}`;
  const height = `var(${GRADIENT_HEIGHT_VAR}, 100vh)`;
  const clip =
    overflowHiddenX.length && overflowHiddenY.length
      ? `  ${chat} [role="log"] [data-scope="messages_table"] :is(${overflowHiddenX.join(", ")}):is(${overflowHiddenY.join(", ")}):has(${bubbleSelector}) {
    overflow: clip !important;
  }
`
      : "";
  return `${bubbles} {
  background-image: var(${GRADIENT_VAR}) !important;
  background-size: 100% ${height} !important;
  background-position: 0% 50%;
}
@supports (animation-timeline: view()) {
  @keyframes chatpane-bubble-gradient {
    from {
      background-position: 0 calc(-1 * ${height});
    }
    to {
      background-position: 0 ${height};
    }
  }
${clip}  ${bubbles} {
    animation: chatpane-bubble-gradient linear both !important;
    animation-timeline: view() !important;
    animation-range: cover 0px cover calc(2 * ${height}) !important;
  }
}
:where(${chat}:is([style*="background-image: linear-gradient"], [style*="background-image:linear-gradient"])) {
  background-image: none !important;
}
`;
}
