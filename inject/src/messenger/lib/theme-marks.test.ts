import { expect, test } from "bun:test";
import { type ComposerButton, composerButtonMark } from "./theme-marks";

const button = (path: string, rest: Partial<ComposerButton> = {}): ComposerButton => ({
  path,
  svg: Boolean(path),
  picture: false,
  inField: false,
  inTail: false,
  recording: false,
  ...rest,
});

test("composer buttons are named by their icons", () => {
  expect(composerButtonMark(button("M7 4.25a1.25 1.25 0 1 1-2.5 0 1.25"))).toBe("attach");
  expect(composerButtonMark(button("M8.305 1h-.61c-1.368 0-2.47 0-3.33"))).toBe("sticker");
  expect(composerButtonMark(button("M7.695 1h.61c1.367 0 2.47 0 3.337."))).toBe("gif");
  expect(composerButtonMark(button("M210.5,405 C209.121,405 208", { inField: true }))).toBe(
    "emoji",
  );
  // The plus of more actions shares the cancel cross's circle, not its cross.
  expect(composerButtonMark(button("M8 .5a7.5 7.5 0 1 0 0 15 7.5 7.5 0 0 0 0-15zM8.75"))).toBe(
    "more-actions",
  );
});

test("the last part holds like, or send once there is text", () => {
  expect(composerButtonMark(button("M16,9.1c0-0.8-0.3-1.1", { inTail: true }))).toBe("like");
  // A chat's own like is an emoji picture.
  expect(composerButtonMark(button("", { inTail: true, picture: true }))).toBe("like");
  expect(composerButtonMark(button("M16.6915026,12.4744748", { inTail: true }))).toBe("send");
  expect(composerButtonMark(button("M2 3a1 1 0 0 1", { inTail: true }))).toBe("send");
});

test("a voice clip's buttons while recording and replaying", () => {
  const recording = { recording: true };
  expect(
    composerButtonMark(
      button("M8 .5a7.5 7.5 0 1 0 0 15 7.5 7.5 0 0 0 0-15zm2.78 4.72a.75", recording),
    ),
  ).toBe("record-cancel");
  // Stop draws a square, which has no path.
  expect(composerButtonMark({ ...button(""), svg: true, recording: true })).toBe("record-stop");
  expect(
    composerButtonMark(button("M10 25.5v-15a1.5 1.5 0 012.17-1.34l15 7.5a1.5 1.5", recording)),
  ).toBe("record-play");
  // Pause, once the clip plays, has no entry of its own.
  expect(composerButtonMark(button("M5 3h2v10H5z", recording))).toBe("record-play");
});

test("an unknown button in the field is left alone", () => {
  expect(composerButtonMark(button("M1 1h2", { inField: true }))).toBeNull();
});
