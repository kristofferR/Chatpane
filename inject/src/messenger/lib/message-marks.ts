/* ---------------------------- Message marks ----------------------------- */
// Marks on each message for layout themes that draw messages without
// bubbles: lines with the sender and the time (Terminal), or runs with the
// sender's picture and name over the first message (Slack). Prior art:
// darkpiv's fork (github.com/darkpiv/fmess) and lyng148's Slack theme
// (github.com/lyng148/fmess/pull/1), both MIT; notice in lib/typing-block.ts.
//
// Nothing here reads Facebook's text, which is translated ("You sent"): who
// sent a message comes from Messenger's database or, for one it no longer
// holds, from your rows' read-receipt column; names from Messenger's contacts
// and the sender pictures.

/** A message row in the open chat's log; a date between messages is one too. */
export const MESSAGE_ROW = '[data-scope="messages_table"]';
/** Your rows' read-receipt column, first in one of a row's parts. */
export const OWN_COLUMN =
  ':scope > [role="presentation"]:first-child > [role="presentation"] > [role="none"]';
/** The sender's picture, beside the last message of their run. */
export const SENDER_PICTURE = '[role="button"] > img[style*="border-radius: 50%"]';
export const REACTION_PILL = '[role="button"] > span > div[role="none"] > div > div > span > img';
/** A message's bubble: the box around its text. */
export const BUBBLE = '[role="none"] > div:not([role]) > [role="presentation"]';

/** What one row shows, read from the page. */
export interface MessageRow {
  /** Its message id; null for a row without one (a date). */
  id: string | null;
  /** A date between messages: it ends a run. */
  date: boolean;
  /** Messenger's heading over the first message of each run (for screen readers). */
  heading: boolean;
  /** Your read-receipt column is in the row. */
  own: boolean;
  /** The sender's picture in the row, with its alt text: their name. */
  picture: { src: string; name: string } | null;
  /** Reaction pills under the message. */
  reactions: boolean;
}

/** What Messenger's database says about a message. */
export interface Sent {
  sender: string;
  /** Milliseconds since 1970. */
  at: number;
}

export interface MessageContext {
  /** The account's id. */
  me: string | null;
  meName: string | null;
  /** By message id. */
  sent: ReadonlyMap<string, Sent>;
  /** Contact names by id. */
  names: ReadonlyMap<string, string>;
}

/** The marks a row gets; null and false ones are left off. */
export interface RowMarks {
  sender: "me" | "them" | null;
  name: string | null;
  repeat: boolean;
  /** "14:32", local, 24-hour. */
  time: string | null;
  /** When it was sent, in milliseconds since 1970, for the user's clock. */
  at: number | null;
  date: boolean;
  reactions: boolean;
  runStart: boolean;
  /** The last message of a run: the next one is someone else's, a date, or none. */
  runEnd: boolean;
  /** On the first message of someone else's run: their picture's URL. */
  picture: string | null;
}

/** A time of day as "14:32", local and 24-hour. */
export function clock(ms: number): string {
  const at = new Date(ms);
  return `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;
}

/**
 * The marks for each row, in the log's order. A run is one sender's
 * messages in a row as Messenger groups them: it starts each with a
 * heading, and a date or a change of sender in its database ends one. A
 * message repeats the one before when they have the same sender, whatever
 * Messenger's grouping (it starts a new run after a pause too).
 */
export function messageMarks(rows: readonly MessageRow[], context: MessageContext): RowMarks[] {
  const marks: RowMarks[] = rows.map((row) => ({
    sender: null,
    name: null,
    repeat: false,
    time: null,
    at: null,
    date: row.date,
    reactions: false,
    runStart: false,
    runEnd: false,
    picture: null,
  }));
  // Who sent each message: "me", someone's id, or their run's when unknown.
  const who: (string | null)[] = rows.map(() => null);
  let run: number[] = [];
  let runSender: string | null = null;
  let runs = 0;
  const close = () => {
    let sender: string | null = null;
    let own = false;
    let picture: MessageRow["picture"] = null;
    for (const at of run) {
      const row = rows[at]!;
      sender ??= (row.id && context.sent.get(row.id)?.sender) || null;
      own ||= row.own;
      picture = row.picture ?? picture;
    }
    // The database knows; a read-receipt column is only on some of your rows.
    if (sender !== null && context.me !== null) own = sender === context.me;
    const name = own
      ? context.meName
      : ((sender !== null ? context.names.get(sender) : undefined) ?? picture?.name ?? null);
    const unknown = `run ${runs++}`;
    run.forEach((at, index) => {
      const row = rows[at]!;
      const sent = row.id ? context.sent.get(row.id) : undefined;
      who[at] = own ? "me" : (sent?.sender ?? sender ?? unknown);
      Object.assign(marks[at]!, {
        sender: own ? "me" : "them",
        name: name || null,
        time: sent ? clock(sent.at) : null,
        at: sent?.at ?? null,
        reactions: row.reactions,
        runStart: index === 0,
        runEnd: index === run.length - 1,
        picture: index === 0 && !own ? (picture?.src ?? null) : null,
      });
    });
    run = [];
    runSender = null;
  };
  rows.forEach((row, at) => {
    if (row.date || !row.id) {
      close();
      return;
    }
    // Your read-receipt column also separates runs when this message has
    // fallen out of the database. Missing columns say nothing about ownership.
    const sender = context.sent.get(row.id)?.sender ?? (row.own ? context.me : null);
    if (row.heading || (sender && runSender && sender !== runSender)) close();
    run.push(at);
    runSender ??= sender;
  });
  close();
  rows.forEach((_, at) => {
    marks[at]!.repeat = at > 0 && who[at] !== null && who[at] === who[at - 1];
  });
  return marks;
}

/** A one-to-one chat or a group, as themes tell them apart. */
export type ChatKind = "direct" | "group";

/** Messenger's own thread-type tests (`LSMessagingThreadTypeUtil`). */
export interface ThreadTypes {
  isOneToOne?(threadType: unknown): unknown;
  isGroup?(threadType: unknown): unknown;
}

/**
 * A chat's kind from its thread type, by Messenger's own tests, so new
 * encrypted or community types count as Messenger counts them. Null for
 * kinds that are neither (pages, channels) and when the tests are missing.
 */
export function chatKind(threadType: unknown, types: ThreadTypes | null): ChatKind | null {
  if (threadType == null || !types) return null;
  try {
    if (types.isOneToOne?.(threadType) === true) return "direct";
    if (types.isGroup?.(threadType) === true) return "group";
  } catch {}
  return null;
}

/**
 * Where a message's reaction pills sit: the nearest box that holds both the
 * bubble and the pills, and its child that holds the pills. Messenger nests
 * the pills differently in one-to-one chats and groups, so they are found
 * from the pill up. Null without a text bubble or pills.
 */
export function reactionBoxes(row: Element): { bubbleBox: Element; reactionsBox: Element } | null {
  const pill = row.querySelector(REACTION_PILL);
  const bubble = row.querySelector(BUBBLE);
  if (!pill || !bubble) return null;
  let box: Element = pill;
  while (box.parentElement && box.parentElement !== row && !box.parentElement.contains(bubble))
    box = box.parentElement;
  const bubbleBox = box.parentElement;
  // The row itself is no box: its reactions would sit at its top, not the bubble's.
  return bubbleBox && bubbleBox !== row ? { bubbleBox, reactionsBox: box } : null;
}

/**
 * The handle a theme shows for you (an IRC-style nick): your Facebook
 * username, else your name lower-cased without accents or spaces. At most 24
 * characters.
 */
export function handleFor(username: string | null, name: string | null): string | null {
  const plain = username && /^[\w.]+$/.test(username) ? username : null;
  const fromName = name?.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, "");
  return (plain ?? fromName)?.slice(0, 24) || null;
}
