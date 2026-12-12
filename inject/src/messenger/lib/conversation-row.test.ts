import { describe, expect, test } from "bun:test";
import {
  type ConversationTextCandidate,
  type ConversationTextNode,
  conversationNodeText,
  conversationTextParts,
  hasCandidateTextChild,
  isUnreadConversationText,
  scrapeConversationRow,
} from "./conversation-row";

const textNode = (value: string): ConversationTextNode => ({ nodeType: 3, nodeValue: value });

const element = (
  tagName: string,
  attributes: Record<string, string>,
  children: ConversationTextNode[] = [],
): ConversationTextNode => ({
  nodeType: 1,
  tagName,
  childNodes: children,
  getAttribute: (name) => attributes[name] ?? null,
});

const emojiSprite = (glyph: string) =>
  element("IMG", {
    alt: glyph,
    src: "https://static.xx.fbcdn.net/images/emoji.php/v9/t4b/1/16/1f622.png",
  });

const candidate = (
  text: string,
  overrides: Partial<ConversationTextCandidate> = {},
): ConversationTextCandidate => ({
  text,
  x: 0,
  y: 0,
  width: 100,
  height: 20,
  ariaHidden: false,
  inAbbreviation: false,
  hasTextChild: false,
  ...overrides,
});

describe("conversationTextParts", () => {
  test("orders visible deepest leaves and removes adjacent wrapper duplicates", () => {
    expect(
      conversationTextParts([
        candidate("10:30", { y: 0, inAbbreviation: true }),
        candidate("Preview", { y: 20 }),
        candidate("Jane", { y: 0 }),
        candidate("Jane", { y: 0, x: 20 }),
        candidate("wrapper", { y: 0, hasTextChild: true }),
        candidate("hidden", { y: 0, ariaHidden: true }),
      ]),
    ).toEqual({ title: "Jane", body: "Preview" });
  });

  test("folds a nested emoji into the line it belongs to", () => {
    // A title with a background-image emoji renders the glyph as its own span
    // inside the title; left standing it would displace the preview.
    expect(
      conversationTextParts([
        candidate("Kim 😀", { y: 0 }),
        candidate("😀", { y: 0, x: 40 }),
        candidate("Preview", { y: 20 }),
      ]),
    ).toEqual({ title: "Kim 😀", body: "Preview" });
    // Whichever of the pair sorts first, the fuller text is what survives.
    expect(
      conversationTextParts([
        candidate("😀", { y: 0 }),
        candidate("Kim 😀", { y: 0, x: 40 }),
        candidate("Preview", { y: 20 }),
      ]),
    ).toEqual({ title: "Kim 😀", body: "Preview" });
  });

  test("keeps a preview identical to the title on its own line", () => {
    expect(conversationTextParts([candidate("OK", { y: 0 }), candidate("OK", { y: 20 })])).toEqual({
      title: "OK",
      body: "OK",
    });
  });

  test("does not mistake an offset title emoji for the message preview", () => {
    const sprite = element("SPAN", { "aria-label": "🍗" });
    const title = element("SPAN", {}, [textNode("Weekend trip 🍗 "), sprite]);
    sprite.parentNode = title;
    for (const y of [-2, 3, 24]) {
      expect(
        conversationTextParts([
          candidate(conversationNodeText(title), { node: title, height: 40 }),
          candidate(conversationNodeText(sprite), { node: sprite, x: 80, y }),
          candidate("Kim: Shared a link. (youtube.com)", { y: 44 }),
        ]),
      ).toEqual({ title: "Weekend trip 🍗 🍗", body: "Kim: Shared a link. (youtube.com)" });
    }
  });

  test("keeps a standalone emoji preview matching a nested title emoji", () => {
    const sprite = element("SPAN", { "aria-label": "🍗" });
    const title = element("SPAN", {}, [textNode("Weekend trip "), sprite]);
    sprite.parentNode = title;
    const surfaces = [
      candidate(conversationNodeText(title), { node: title }),
      candidate("🍗", { node: sprite, y: 3, x: 80 }),
    ];
    expect(conversationTextParts(surfaces)).toEqual({ title: "Weekend trip 🍗", body: "" });
    expect(conversationTextParts([...surfaces, candidate("🍗", { y: 24 })])).toEqual({
      title: "Weekend trip 🍗",
      body: "🍗",
    });
  });

  test("uses safe defaults and caps scraped text", () => {
    expect(conversationTextParts([])).toEqual({
      title: "Messenger",
      body: "",
    });
    const parts = conversationTextParts([
      candidate("T".repeat(100)),
      candidate("B".repeat(300), { y: 20 }),
    ]);
    expect(parts.title).toHaveLength(80);
    expect(parts.body).toHaveLength(240);
  });
});

describe("conversationNodeText", () => {
  test("restores emoji sprites inside a preview", () => {
    expect(conversationNodeText(element("SPAN", {}, [textNode("Kim: "), emojiSprite("😢")]))).toBe(
      "Kim: 😢",
    );
  });

  test("reads an emoji-only preview that textContent would leave empty", () => {
    expect(conversationNodeText(element("SPAN", {}, [emojiSprite("😢")]))).toBe("😢");
  });

  test("keeps legacy thumbs-up previews hydrated for badges and notifications", () => {
    const preview = element("SPAN", {}, [emojiSprite("(Y)")]);
    const text = conversationNodeText(preview);
    expect(hasCandidateTextChild(preview)).toBe(false);
    expect(conversationTextParts([candidate("Jane"), candidate(text, { y: 24 })])).toEqual({
      title: "Jane",
      body: "👍",
    });
    expect(isUnreadConversationText("600", text)).toBe(true);
    expect(conversationNodeText(element("SPAN", {}, [textNode("Jane: "), preview]))).toBe(
      "Jane: 👍",
    );
    expect(conversationNodeText(element("IMG", { alt: "(Y)", src: "/avatar.jpg" }))).toBe("");
  });

  test("counts a deferred sprite by its alt and skips real images", () => {
    expect(conversationNodeText(element("IMG", { alt: "😢" }))).toBe("😢");
    expect(
      conversationNodeText(element("IMG", { alt: "Kim Andersen", src: "https://cdn/avatar.jpg" })),
    ).toBe("");
  });

  test("takes a background-image emoji from its aria-label", () => {
    expect(conversationNodeText(element("SPAN", { "aria-label": "😢" }))).toBe("😢");
    expect(conversationNodeText(element("SPAN", { "aria-label": "Kim Andersen" }))).toBe("");
  });

  test("ignores Chatpane's injected system-emoji glyphs", () => {
    expect(
      conversationNodeText(
        element("SPAN", {}, [
          emojiSprite("😢"),
          element("SPAN", { "data-chatpane-system-emoji-glyph": "" }, [textNode("😢")]),
        ]),
      ),
    ).toBe("😢");
  });
});

describe("hasCandidateTextChild", () => {
  test("treats a nested text span as the real candidate", () => {
    expect(
      hasCandidateTextChild(element("SPAN", {}, [element("SPAN", {}, [textNode("Preview")])])),
    ).toBe(true);
  });

  test("keeps a sprite leaf a candidate, glyph span and all", () => {
    // What System emoji renders: "Kim: " + sprite + Chatpane's own glyph span.
    const glyph = element("SPAN", { "data-chatpane-system-emoji-glyph": "" }, [
      textNode("\u{1F622}"),
    ]);
    expect(
      hasCandidateTextChild(
        element("SPAN", {}, [textNode("Kim: "), emojiSprite("\u{1F622}"), glyph]),
      ),
    ).toBe(false);
    expect(hasCandidateTextChild(element("SPAN", {}, [emojiSprite("\u{1F622}"), glyph]))).toBe(
      false,
    );
  });
});

describe("isUnreadConversationText", () => {
  test("accepts semibold meaningful text", () => {
    expect(isUnreadConversationText("600", "Jane")).toBe(true);
    expect(isUnreadConversationText(700, "Preview")).toBe(true);
  });

  test("rejects light, empty, and one-character surfaces", () => {
    expect(isUnreadConversationText("500", "Jane")).toBe(false);
    expect(isUnreadConversationText("bold", "Jane")).toBe(false);
    expect(isUnreadConversationText("700", " ")).toBe(false);
    expect(isUnreadConversationText("700", "·")).toBe(false);
  });
});

describe("scrapeConversationRow", () => {
  // A span as the row scrape reads it: its box, weight and place in the row.
  interface FakeSpan extends ConversationTextNode {
    box: { x: number; y: number; width: number; height: number };
    weight: number;
    inAbbreviation: boolean;
    closest(selector: string): unknown;
    getBoundingClientRect(): FakeSpan["box"];
  }
  const span = (
    children: ConversationTextNode[],
    options: {
      y?: number;
      width?: number;
      weight?: number;
      attributes?: Record<string, string>;
      inAbbreviation?: boolean;
    } = {},
  ): FakeSpan => {
    const node: FakeSpan = {
      ...element("SPAN", options.attributes ?? {}, children),
      box: { x: 0, y: options.y ?? 0, width: options.width ?? 100, height: 20 },
      weight: options.weight ?? 400,
      inAbbreviation: options.inAbbreviation ?? false,
      closest: (selector) => (selector === "abbr" && node.inAbbreviation ? {} : null),
      getBoundingClientRect: () => node.box,
    };
    return node;
  };
  const scrape = (spans: FakeSpan[]) => {
    const row = { querySelectorAll: () => spans } as unknown as Element;
    const original = globalThis.getComputedStyle;
    globalThis.getComputedStyle = ((el: FakeSpan) => ({
      fontWeight: String(el.weight),
    })) as unknown as typeof getComputedStyle;
    try {
      return scrapeConversationRow(row);
    } finally {
      globalThis.getComputedStyle = original;
    }
  };

  const title = span([textNode("Jane")], { weight: 700 });
  const preview = span([textNode("Kim: "), emojiSprite("😢")], { y: 20 });
  const wrapper = span([title, preview]);
  const time = span([textNode("5m")], { y: 20, inAbbreviation: true });
  const hidden = span([textNode("Active")], { attributes: { "aria-hidden": "true" } });
  const collapsed = span([textNode("Seen")], { width: 0 });
  const spans = [wrapper, title, preview, time, hidden, collapsed];

  test("display names skip aria-only icons while previews keep their emoji", () => {
    const icon = span([], { attributes: { "aria-label": "😢" } });
    const name = span([textNode("Jane "), emojiSprite("🎉")]);
    const row = scrape([icon, name]);
    expect(row.name).toBe("Jane 🎉");
    expect(row.candidates[0]?.text).toBe("😢");
  });

  test("keeps exactly the surfaces conversationTextParts would", () => {
    // What callers used to build: every span, flagged, for the parts to filter.
    const every = spans.map((node) => ({
      node,
      text: conversationNodeText(node),
      ...node.box,
      ariaHidden: node.getAttribute?.("aria-hidden") === "true",
      inAbbreviation: node.inAbbreviation,
      hasTextChild: hasCandidateTextChild(node),
    }));
    const { candidates } = scrape(spans);
    expect(candidates.map(({ node }) => node)).toEqual([title, preview]);
    expect(conversationTextParts(candidates)).toEqual(conversationTextParts(every));
    expect(conversationTextParts(candidates)).toEqual({ title: "Jane", body: "Kim: 😢" });
  });

  test("reads a row as unread from any bold span with text", () => {
    expect(scrape(spans).unread).toBe(true);
    title.weight = 400;
    expect(scrape(spans).unread).toBe(false);
    // One bold character is a badge or a glyph, not an unread line.
    expect(scrape([span([textNode("•")], { weight: 700 })]).unread).toBe(false);
  });
});
