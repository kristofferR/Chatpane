import { EMOJI_SOURCE_RE, emojiGlyph, SYSTEM_EMOJI_GLYPH_ATTR } from "./emoji";
import { SEPARATOR_RE } from "./threads";

/** The DOM surface conversationNodeText walks (a Node in production). */
export interface ConversationTextNode {
  nodeType: number;
  nodeValue?: string | null;
  tagName?: string;
  childNodes?: ArrayLike<ConversationTextNode> | null;
  parentNode?: ConversationTextNode | null;
  getAttribute?: (name: string) => string | null;
}

/**
 * A row node's text with Facebook's emoji restored. Messenger renders emoji as
 * sprite images (and background-image spans), which `textContent` drops
 * entirely: a "Kim: 😢" preview would notify as "Kim:" and an emoji-only
 * preview would read as an unhydrated row and never notify at all.
 */
export function conversationNodeText(node: ConversationTextNode | null | undefined): string {
  return nodeText(node);
}

/** conversationNodeText, memoized per element across one row's nested spans. */
function nodeText(
  node: ConversationTextNode | null | undefined,
  cache?: Map<ConversationTextNode, string>,
  mode: "preview" | "name" = "preview",
): string {
  if (!node) return "";
  if (node.nodeType === 3) return node.nodeValue || "";
  if (node.nodeType !== 1) return "";
  const cached = cache?.get(node);
  if (cached !== undefined) return cached;
  // Skip Chatpane's own System emoji glyphs: the sprite they sit next to
  // contributes the same character below, so counting both would double it.
  if (node.getAttribute?.(SYSTEM_EMOJI_GLYPH_ATTR) != null) {
    cache?.set(node, "");
    return "";
  }
  if ((node.tagName || "").toUpperCase() === "IMG") {
    // A sprite URL is the reliable signal, but features/emoji-images.ts defers
    // `src` on off-screen emoji, so a bare-emoji alt counts on its own too.
    const source = node.getAttribute?.("src") || "";
    const result =
      mode === "name" || !source || EMOJI_SOURCE_RE.test(source)
        ? emojiGlyph(node.getAttribute?.("alt"))
        : "";
    cache?.set(node, result);
    return result;
  }
  let text = "";
  const children = node.childNodes;
  if (children) {
    for (let index = 0; index < children.length; index++) {
      const child = children[index];
      if (child) text += nodeText(child, cache, mode);
    }
  }
  // Emoji drawn as a background image carry their glyph only on aria-label.
  const result = text || (mode === "preview" ? emojiGlyph(node.getAttribute?.("aria-label")) : "");
  cache?.set(node, result);
  return result;
}

/** A display name includes image emoji, but not status icons' aria-labels. */
export function chatNameFromSpan(span: ConversationTextNode): string {
  const text = nodeText(span, undefined, "name").replace(/\s+/g, " ").trim();
  return text && !SEPARATOR_RE.test(text) ? [...text].slice(0, 60).join("") : "";
}

/** Whether a node contains any non-whitespace plain text (sprites excluded). */
function hasPlainNodeText(
  node: ConversationTextNode,
  cache?: Map<ConversationTextNode, boolean>,
): boolean {
  if (node.nodeType === 3) return !!node.nodeValue && node.nodeValue.trim().length > 0;
  if (node.nodeType !== 1) return false;
  const cached = cache?.get(node);
  if (cached !== undefined) return cached;
  const children = node.childNodes;
  let found = false;
  if (children) {
    for (let index = 0; index < children.length; index++) {
      const child = children[index];
      if (child && hasPlainNodeText(child, cache)) {
        found = true;
        break;
      }
    }
  }
  cache?.set(node, found);
  return found;
}

/**
 * Whether a child element carries text of its own — that is, this node is a
 * wrapper whose text belongs to a deeper candidate. Chatpane's own System emoji
 * glyphs never count: they sit beside a sprite *inside* the leaf, and reading
 * one as nested text would discard the whole preview (the sprite is not a
 * candidate itself, so nothing else would report that text).
 */
export function hasCandidateTextChild(node: ConversationTextNode): boolean {
  return candidateTextChild(node);
}

function candidateTextChild(
  node: ConversationTextNode,
  plainTextCache?: Map<ConversationTextNode, boolean>,
): boolean {
  const children = node.childNodes;
  if (!children) return false;
  for (let index = 0; index < children.length; index++) {
    const child = children[index];
    if (child?.nodeType !== 1) continue;
    if (child.getAttribute?.(SYSTEM_EMOJI_GLYPH_ATTR) != null) continue;
    if (hasPlainNodeText(child, plainTextCache)) return true;
  }
  return false;
}

export interface ConversationTextCandidate {
  node?: ConversationTextNode;
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
  ariaHidden: boolean;
  inAbbreviation: boolean;
  hasTextChild: boolean;
}

/** Build the sender/title and preview from Messenger's nested text surfaces. */
/** Row previews are capped here, without a truncation marker of their own. */
export const ROW_BODY_LIMIT = 240;

export function conversationTextParts(
  candidates: ConversationTextCandidate[],
  canonicalBody?: (body: string) => string,
): {
  title: string;
  body: string;
} {
  const values: { text: string; y: number }[] = [];
  const eligible = candidates.filter(
    ({ text, width, height, ariaHidden, inAbbreviation, hasTextChild }) =>
      !ariaHidden &&
      !inAbbreviation &&
      !hasTextChild &&
      width > 1 &&
      height > 1 &&
      text.trim().length > 0,
  );
  const textNodes = new Set(eligible.map(({ node }) => node).filter(Boolean));
  for (const candidate of eligible
    .filter(({ node }) => {
      // A nested sprite is already included in its text-bearing ancestor,
      // even when its baseline differs or the title wraps onto another line.
      for (let parent = node?.parentNode; parent; parent = parent.parentNode) {
        if (textNodes.has(parent)) return false;
      }
      return true;
    })
    .sort((left, right) => left.y - right.y || left.x - right.x)) {
    const text = candidate.text.replace(/\s+/g, " ").trim();
    if (!text) continue;
    // Collapse wrapper duplicates: text rendered at the same vertical position
    // that one of the pair already contains. An emoji drawn as a nested span
    // is part of its parent's line, not a surface of its own — left standing it
    // would displace the preview. The same text on a different line is real
    // content: a contact named "OK" sending "OK" keeps both title and preview.
    const last = values[values.length - 1];
    if (last && Math.abs(last.y - candidate.y) < 1) {
      if (last.text.includes(text)) continue;
      if (text.includes(last.text)) {
        values[values.length - 1] = { text, y: candidate.y };
        continue;
      }
    }
    values.push({ text, y: candidate.y });
  }
  // An empty body means the row's preview has not hydrated yet — callers use
  // that to defer notification decisions instead of acting on placeholder text.
  const body = values[1]?.text || "";
  return {
    title: (values[0]?.text || "Messenger").slice(0, 80),
    body: (canonicalBody ? canonicalBody(body) : body).slice(0, ROW_BODY_LIMIT),
  };
}

/** Messenger marks unread row text with a semibold-or-heavier computed weight. */
export function isUnreadConversationText(fontWeight: string | number, text: string): boolean {
  const weight = typeof fontWeight === "number" ? fontWeight : Number.parseInt(fontWeight, 10) || 0;
  return weight >= 600 && text.trim().length > 1;
}

export interface ScrapedConversationRow {
  candidates: ConversationTextCandidate[];
  unread: boolean;
  /** First non-separator span text (with emoji restored), matching chatRowName. */
  name: string;
}

/**
 * A conversation row's text surfaces, display name, and whether it reads as
 * unread, in one pass over its spans. Returns only the candidates
 * conversationTextParts keeps, and measures only those: nested text is memoized
 * across the row's spans, and a span's font weight is read only when it has
 * text enough to count as unread.
 */
export function scrapeConversationRow(row: Element): ScrapedConversationRow {
  const spans = row.querySelectorAll<HTMLElement>("span");
  const textCache = new Map<ConversationTextNode, string>();
  const plainTextCache = new Map<ConversationTextNode, boolean>();
  const candidates: ConversationTextCandidate[] = [];
  let unread = false;
  let name = "";
  for (let index = 0; index < spans.length; index++) {
    const span = spans[index]!;
    const text = nodeText(span, textCache);
    const trimmed = text.trim();
    const trimmedLength = trimmed.length;
    if (!name) name = chatNameFromSpan(span);
    if (
      !unread &&
      trimmedLength > 1 &&
      isUnreadConversationText(getComputedStyle(span).fontWeight, text)
    ) {
      unread = true;
    }
    if (
      trimmedLength === 0 ||
      span.getAttribute("aria-hidden") === "true" ||
      span.closest("abbr") !== null ||
      candidateTextChild(span, plainTextCache)
    ) {
      continue;
    }
    const rect = span.getBoundingClientRect();
    if (rect.width <= 1 || rect.height <= 1) continue;
    candidates.push({
      node: span,
      text,
      x: rect.x,
      y: rect.y,
      width: rect.width,
      height: rect.height,
      ariaHidden: false,
      inAbbreviation: false,
      hasTextChild: false,
    });
  }
  return { candidates, unread, name };
}
